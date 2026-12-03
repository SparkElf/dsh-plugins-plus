import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MemoryStore } from '../src/memoryStore.ts'
import { MemoryGraphWriter, SCENE_MEMBER_EDGE_TYPE } from '../src/memoryGraphWriter.ts'
import { clusterMemoryScenes, sceneSpecFromCluster, type SceneMemberInput } from '../src/memoryScenes.ts'
import { createMemoryRecordTools, type MemoryRecordToolHost } from '../src/memoryRecordTool.ts'
import { isMemoryDocPath } from '../src/ftsIndex.ts'
import { loadGraph, validateGraph } from '../src/graphModel.ts'

const roots: string[] = []
const NOW = new Date('2026-12-03T10:00:00+08:00')
async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'kb-memory-scenes-'))
  roots.push(root)
  return root
}
afterEach(async () => {
  while (roots.length > 0) await rm(roots.pop()!, { recursive: true, force: true })
})

const member = (id: string, path: string, extra: Partial<SceneMemberInput> = {}): SceneMemberInput => ({
  id, type: 'fact', path, title: `标题-${id}`, ...extra,
})

describe('scene clustering (pure)', () => {
  it('clusters by sourceSession and by shared entities/tags; singletons are not scenes', () => {
    const clusters = clusterMemoryScenes([
      member('a', 'fact/a.md', { sourceSession: 'session-1' }),
      member('b', 'lesson/b.md', { sourceSession: 'session-1' }),
      member('c', 'fact/c.md', { entities: ['DataOps'] }),
      member('d', 'preference/d.md', { entities: ['dataops'] }),
      member('e', 'fact/e.md', { tags: ['迁移', 'rollback'] }),
      member('f', 'fact/f.md', { tags: ['迁移', 'rollback'] }),
      member('solo', 'fact/solo.md', { tags: ['只有一个'] }),
    ])
    expect(clusters).toHaveLength(3)
    const paths = clusters.map(cluster => cluster.members.map(m => m.path).sort())
    expect(paths).toContainEqual(['fact/a.md', 'lesson/b.md'])
    expect(paths).toContainEqual(['fact/c.md', 'preference/d.md'])
    expect(paths).toContainEqual(['fact/e.md', 'fact/f.md'])
  })

  it('is deterministic and keeps a stable id for unchanged membership', () => {
    const input = [
      member('a', 'fact/a.md', { sourceSession: 's' }),
      member('b', 'fact/b.md', { sourceSession: 's' }),
    ]
    const first = clusterMemoryScenes(input)
    const second = clusterMemoryScenes([...input].reverse())
    expect(first).toEqual(second)
    expect(first[0]!.id).toMatch(/^scene-[0-9a-f]{10}$/)
    const spec = sceneSpecFromCluster(first[0]!)
    expect(spec.memberPaths).toEqual(['fact/a.md', 'fact/b.md'])
    expect(spec.cues).toContain('成员')
  })

  it('dedupes members by document (daily-log entries share one node)', () => {
    const clusters = clusterMemoryScenes([
      member('a', '记忆日志/2026-12-03.md', { sourceSession: 's' }),
      member('b', '记忆日志/2026-12-03.md', { sourceSession: 's' }),
      member('c', 'fact/c.md', { sourceSession: 's' }),
    ])
    expect(clusters).toHaveLength(1)
    expect(clusters[0]!.members.map(m => m.path)).toEqual(['fact/c.md', '记忆日志/2026-12-03.md'])
  })
})

describe('scene layer in the personal-memory graph', () => {
  async function fixture() {
    const root = await tempRoot()
    const scopeRoot = join(root, 'personal', 'u1')
    const store = new MemoryStore(join(scopeRoot, '个人记忆图谱'), { now: () => NOW })
    const writer = new MemoryGraphWriter({ scopeRoot, now: () => NOW })
    return { root, scopeRoot, store, writer }
  }

  it('syncScenes writes topic documents with cues and has_member edges; the manifest stays valid', async () => {
    const { scopeRoot, store, writer } = await fixture()
    await store.upsertFact({ type: 'fact', factKind: 'decision', key: 'K1', statement: '甲', sourceSession: 'session-1' })
    await store.upsertLesson({ type: 'lesson', errorSignature: 'E1', context: 'c', solution: 's', aliases: ['踩坑', 'pitfall'], sourceSession: 'session-1' })
    const listed = await store.listEntries()
    const specs = clusterMemoryScenes(listed.map(entry => ({
      id: entry.id, type: entry.type, path: entry.path, title: entry.id,
      ...(entry.sourceSession === undefined ? {} : { sourceSession: entry.sourceSession }),
    }))).map(sceneSpecFromCluster)
    expect(specs).toHaveLength(1)

    const result = await writer.syncScenes(specs)
    expect(result.changed).toBe(true)
    const loaded = await loadGraph(scopeRoot, 'personal-memory')
    expect(validateGraph(loaded)).toEqual([])
    const sceneNode = loaded.nodes.find(node => node.type === 'topic')!
    expect(sceneNode).toBeDefined()
    expect(sceneNode.path).toContain('个人记忆图谱/scenes/')
    const edges = loaded.edges.filter(edge => edge.type === SCENE_MEMBER_EDGE_TYPE)
    expect(edges).toHaveLength(2)
    expect(edges.every(edge => edge.from === sceneNode.id)).toBe(true)
    const doc = await readFile(join(scopeRoot, ...sceneNode.path.split('/')), 'utf8')
    expect(doc).toContain('type: topic')
    expect(doc).toContain('成员')

    // Scene docs are NOT memory-entry documents: the knowledge chunker indexes
    // their cues (FTS alias recall), the memory-entry indexer skips them.
    expect(isMemoryDocPath(sceneNode.path)).toBe(false)
    expect(isMemoryDocPath('personal/u1/个人记忆图谱/lesson/x.md')).toBe(true)
  })

  it('re-sync keeps hand-refined scenes, drops stale derived ones, and recomputes membership', async () => {
    const { scopeRoot, store, writer } = await fixture()
    await store.upsertFact({ type: 'fact', factKind: 'decision', key: 'K1', statement: '甲', sourceSession: 's1' })
    await store.upsertFact({ type: 'fact', factKind: 'decision', key: 'K2', statement: '乙', sourceSession: 's1' })
    const listed = await store.listEntries()
    const specs = clusterMemoryScenes(listed.map(entry => ({
      id: entry.id, type: entry.type, path: entry.path, title: entry.id, sourceSession: entry.sourceSession,
    }))).map(sceneSpecFromCluster)
    await writer.syncScenes(specs)
    const sceneId = specs[0]!.id

    // Hand-refine the cues (bilingual aliases) — origin becomes mixed.
    await writer.updateScene(sceneId, { title: '指标口径任务', cues: '指标口径 / metric definition；别名: 口径, caliber' })
    const refined = await readFile(join(scopeRoot, '个人记忆图谱', 'scenes', `${sceneId}.md`), 'utf8')
    expect(refined).toContain('origin: mixed')
    expect(refined).toContain('caliber')

    // Re-sync with the same membership keeps the refined bytes.
    await writer.syncScenes(specs)
    expect(await readFile(join(scopeRoot, '个人记忆图谱', 'scenes', `${sceneId}.md`), 'utf8')).toBe(refined)

    // A derived scene absent from the new specs is removed; a mixed one survives.
    const removed = await writer.syncScenes([])
    expect(removed.changed).toBe(true)
    const scenes = await writer.listScenes()
    expect(scenes).toHaveLength(1)
    expect(scenes[0]).toMatchObject({ id: sceneId, origin: 'mixed', title: '指标口径任务' })
    expect(scenes[0]!.cues).toContain('caliber')
  })

  it('listScenes reports members from the manifest edges', async () => {
    const { store, writer } = await fixture()
    await store.upsertPreference({ type: 'preference', topic: 'T1', value: 'v1', sourceSession: 's' })
    await store.upsertPreference({ type: 'preference', topic: 'T2', value: 'v2', sourceSession: 's' })
    const listed = await store.listEntries()
    const specs = clusterMemoryScenes(listed.map(entry => ({
      id: entry.id, type: entry.type, path: entry.path, title: entry.id, sourceSession: entry.sourceSession,
    }))).map(sceneSpecFromCluster)
    await writer.syncScenes(specs)
    const scenes = await writer.listScenes()
    expect(scenes).toHaveLength(1)
    expect(scenes[0]!.members).toEqual(listed.map(entry => entry.path).sort())
  })
})

describe('memory_scenes get/list: two-stage recall round 2 (owner read)', () => {
  function hostFor(root: string, guardian = false): MemoryRecordToolHost {
    const scopeRoot = join(root, 'personal', 'u1')
    const store = new MemoryStore(join(scopeRoot, '个人记忆图谱'), { now: () => NOW })
    const writer = new MemoryGraphWriter({ scopeRoot, now: () => NOW })
    return {
      resolveCaller: async () => ({ userId: 'u1' }),
      isGuardianSession: async sessionId => guardian && sessionId === 'guardian-1',
      storeFor: async () => store,
      graphWriterFor: () => writer,
      skillsRootFor: async () => join(root, 'skills'),
    }
  }

  function tool(host: MemoryRecordToolHost) {
    const found = createMemoryRecordTools(host).find(definition => definition.name === 'memory_scenes')
    if (found === undefined) throw new Error('missing tool memory_scenes')
    return found as unknown as { execute(args: Record<string, unknown>, exec: { agent?: { id?: string } }): Promise<Record<string, unknown>> }
  }

  /** Seed two entries sharing one session and sync the scene as the guardian. */
  async function seedScene(root: string, extra?: { sensitive?: boolean }) {
    const guardianHost = hostFor(root, true)
    const store = await guardianHost.storeFor('u1')
    const a = await store.upsertFact({ type: 'fact', factKind: 'decision', key: 'K1', statement: '甲口径', sourceSession: 's1', privacy: 'normal' })
    const b = await store.upsertLesson({ type: 'lesson', errorSignature: 'E1', context: 'c', solution: '先对齐口径', aliases: ['口径', 'caliber'], sourceSession: 's1', privacy: 'normal' })
    const secret = extra?.sensitive === true
      ? await store.upsertFact({ type: 'fact', factKind: 'decision', key: 'K2', statement: '敏感口径', sourceSession: 's1', privacy: 'sensitive' })
      : undefined
    const listed = await store.listEntries()
    const specs = clusterMemoryScenes(listed.map(entry => ({
      id: entry.id, type: entry.type, path: entry.path, title: entry.id, sourceSession: entry.sourceSession,
    }))).map(sceneSpecFromCluster)
    await tool(guardianHost).execute({ action: 'sync' }, { agent: { id: 'guardian-1' } })
    return { sceneId: specs[0]!.id, a, b, secret }
  }

  it('get returns the scene cues plus member full text for an ordinary owner session', async () => {
    const root = await tempRoot()
    const { sceneId, a, b } = await seedScene(root)

    const ownerHost = hostFor(root, false)
    const result = await tool(ownerHost).execute({ action: 'get', sceneId }, { agent: { id: 'ordinary' } })
    expect(result).toMatchObject({ ok: true, action: 'get', sceneId, memberCount: 2 })
    expect(typeof result.cues).toBe('string')
    const members = result.members as Array<{ id: string; body: string }>
    expect(members.map(member => member.id).sort()).toEqual([a.id, b.id].sort())
    expect(members.find(member => member.id === b.id)!.body).toContain('先对齐口径')

    // list is an owner read as well.
    const list = await tool(ownerHost).execute({ action: 'list' }, { agent: { id: 'ordinary' } })
    expect(list).toMatchObject({ ok: true, action: 'list' })
    expect((list.scenes as unknown[])).toHaveLength(1)
  })

  it('get never returns sensitive or secret members', async () => {
    const root = await tempRoot()
    const { sceneId, a, b, secret } = await seedScene(root, { sensitive: true })
    const result = await tool(hostFor(root, false)).execute({ action: 'get', sceneId }, { agent: { id: 'ordinary' } })
    // The scene still counts the member document, but the content stays out.
    expect(result.memberCount).toBe(3)
    const members = result.members as Array<{ id: string }>
    expect(members.map(member => member.id).sort()).toEqual([a.id, b.id].sort())
    expect(members.some(member => member.id === secret!.id)).toBe(false)
    expect(JSON.stringify(result)).not.toContain('敏感口径')
  })

  it('get requires a known sceneId; sync/update still require the guardian session', async () => {
    const root = await tempRoot()
    const ownerHost = hostFor(root, false)
    await expect(tool(ownerHost).execute({ action: 'get' }, { agent: { id: 'ordinary' } }))
      .rejects.toThrow(/sceneId/)
    await expect(tool(ownerHost).execute({ action: 'get', sceneId: 'scene-nope' }, { agent: { id: 'ordinary' } }))
      .rejects.toThrow(/no scene/)
    await expect(tool(ownerHost).execute({ action: 'sync' }, { agent: { id: 'ordinary' } }))
      .rejects.toThrow(/guardian/i)
    await expect(tool(ownerHost).execute({ action: 'update', sceneId: 'scene-nope', cues: 'x' }, { agent: { id: 'ordinary' } }))
      .rejects.toThrow(/guardian/i)
  })
})
