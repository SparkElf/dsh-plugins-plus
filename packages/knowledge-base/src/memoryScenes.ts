/**
 * Scene clustering for dream internalization (derived view, no new engine).
 *
 * Storage stays per-type drawers; the graph organizes memory BY SCENE. A scene
 * approximates one task: entries are clustered by `sourceSession` (one session
 * ≈ one task) plus shared `entities` / `tags`, then materialized as a kg topic
 * node (`scenes/<id>.md`, body = scene cues) with `has_member` edges to the
 * member document nodes. The clustering here is a pure deterministic function;
 * the guardian LLM refines titles/cues afterwards (bilingual alias trigger words
 * are required by the write template) and may hand-edit a scene — a refined
 * scene survives re-sync. Cross-scene relations ride the overview graph links
 * (`kg_add` kind=edge graph=总图), not this module.
 *
 * @module @sparkelf/dsh-knowledge-base/memory-scenes
 */
import { createHash } from 'node:crypto'
import type { MemorySceneSpec } from './memoryGraphWriter.ts'

/** One entry as the clustering needs to see it (structural, store-agnostic). */
export interface SceneMemberInput {
  id: string
  type: string
  /** Document path relative to the memory root; members dedupe by this. */
  path: string
  title: string
  sourceSession?: string
  entities?: string[]
  tags?: string[]
}

/** One derived cluster before it becomes a scene spec. */
export interface SceneCluster {
  id: string
  /** Distinct member documents, sorted by path. */
  members: SceneMemberInput[]
  entities: string[]
  tags: string[]
  sourceSessions: string[]
}

const normalizeToken = (value: string): string => value.trim().toLowerCase()

const sharedCount = (left: readonly string[] | undefined, right: readonly string[] | undefined): number => {
  if (left === undefined || right === undefined) return 0
  const set = new Set(left.map(normalizeToken).filter(token => token !== ''))
  let count = 0
  for (const token of new Set(right.map(normalizeToken))) {
    if (token !== '' && set.has(token)) count += 1
  }
  return count
}

/**
 * Cluster entries into scenes.
 *
 * Link rule (deterministic): two entries join one cluster when they share a
 * non-empty `sourceSession`, at least one `entity`, or at least two `tags`.
 * Only clusters spanning ≥2 distinct documents become scenes — a single
 * document needs no scene view. The scene id is a content hash of the sorted
 * member paths, so an unchanged membership keeps its id (and its hand-refined
 * cues) across runs.
 */
export function clusterMemoryScenes(entries: readonly SceneMemberInput[]): SceneCluster[] {
  const sorted = [...entries].sort((left, right) => (
    left.path < right.path ? -1 : left.path > right.path ? 1 : left.id < right.id ? -1 : left.id > right.id ? 1 : 0
  ))
  const parent = sorted.map((_entry, index) => index)
  const find = (index: number): number => {
    let root = index
    while (parent[root] !== root) root = parent[root]!
    let current = index
    while (parent[current] !== current) {
      const next = parent[current]!
      parent[current] = root
      current = next
    }
    return root
  }
  const union = (left: number, right: number): void => {
    const a = find(left)
    const b = find(right)
    if (a === b) return
    // Smaller index wins so the representative is deterministic.
    if (a < b) parent[b] = a
    else parent[a] = b
  }
  for (let i = 0; i < sorted.length; i += 1) {
    for (let j = i + 1; j < sorted.length; j += 1) {
      const left = sorted[i]!
      const right = sorted[j]!
      const sameSession = left.sourceSession !== undefined && left.sourceSession.trim() !== ''
        && left.sourceSession === right.sourceSession
      if (sameSession || sharedCount(left.entities, right.entities) >= 1 || sharedCount(left.tags, right.tags) >= 2) {
        union(i, j)
      }
    }
  }
  const groups = new Map<number, SceneMemberInput[]>()
  for (const [index, entry] of sorted.entries()) {
    const root = find(index)
    const bucket = groups.get(root)
    if (bucket === undefined) groups.set(root, [entry])
    else bucket.push(entry)
  }
  const clusters: SceneCluster[] = []
  for (const group of groups.values()) {
    const byPath = new Map<string, SceneMemberInput>()
    for (const member of group) if (!byPath.has(member.path)) byPath.set(member.path, member)
    if (byPath.size < 2) continue
    const members = [...byPath.values()].sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
    const entities = [...new Set(group.flatMap(member => member.entities ?? []).map(normalizeToken).filter(token => token !== ''))].sort()
    const tags = [...new Set(group.flatMap(member => member.tags ?? []).map(normalizeToken).filter(token => token !== ''))].sort()
    const sourceSessions = [...new Set(group.map(member => member.sourceSession?.trim() ?? '').filter(value => value !== ''))].sort()
    const hash = createHash('sha1').update(members.map(member => member.path).join('\u0000')).digest('hex').slice(0, 10)
    clusters.push({ id: `scene-${hash}`, members, entities, tags, sourceSessions })
  }
  return clusters.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
}

/**
 * Default scene spec from one cluster. The title/cues are a derived DRAFT: the
 * guardian refines them through `memory_scenes(update)` with bilingual alias
 * trigger words (the write template requires zh+en synonyms in cues).
 */
export function sceneSpecFromCluster(cluster: SceneCluster): MemorySceneSpec {
  const first = cluster.members[0]!
  const title = `场景：${first.title} 等 ${String(cluster.members.length)} 片段`
  const cueParts: string[] = []
  if (cluster.sourceSessions.length > 0) cueParts.push(`来源会话任务（source session）: ${cluster.sourceSessions.join(', ')}`)
  if (cluster.entities.length > 0) cueParts.push(`共享实体（entities）: ${cluster.entities.join(', ')}`)
  if (cluster.tags.length > 0) cueParts.push(`共享标签（tags）: ${cluster.tags.join(', ')}`)
  cueParts.push(`成员（members）: ${cluster.members.map(member => member.title).join('；')}`)
  cueParts.push('提示：本 cues 为派生草稿，守护须补中英别名/同义触发词（aliases/synonyms）后更新。')
  return {
    id: cluster.id,
    title,
    cues: cueParts.join('\n'),
    memberPaths: cluster.members.map(member => member.path),
  }
}