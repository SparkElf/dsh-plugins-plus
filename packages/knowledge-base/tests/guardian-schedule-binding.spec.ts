import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GUARDIAN_SESSION_TITLE, GuardianSessionStore, type GuardianSessionState } from '../src/guardianSession.ts'
import { reconcileGuardianScheduleBinding, type GuardianScheduleFace } from '../src/guardianSchedule.ts'

interface FakeItem { id: string; title: string; target: { kind: string; sessionId?: string; create?: { cwd: string } } }

class FakeSchedule implements GuardianScheduleFace {
  items: FakeItem[] = []
  readonly creates: Array<{ target: { kind: string; sessionId?: string; create?: { cwd: string } } }> = []
  readonly edits: Array<{ id: string; patch: { target: { kind: string; sessionId: string } } }> = []
  editRefusal: string | undefined
  readonly runs: string[] = []

  async run(request: { id: string }): Promise<unknown> {
    this.runs.push(request.id)
    return {}
  }

  async list(): Promise<{ items: FakeItem[] }> {
    return { items: this.items }
  }

  async create(request: {
    title: string
    prompt: string
    timing: { kind: 'daily'; daily: { time: string; time_zone: string } }
    target: { kind: 'new_once'; create: { cwd: string } } | { kind: 'session'; sessionId: string }
  }): Promise<{ id: string; target: { kind: string; sessionId?: string } }> {
    this.creates.push({ target: request.target })
    const id = `task-${this.creates.length}`
    const target = request.target.kind === 'session'
      ? { kind: 'session', sessionId: request.target.sessionId }
      : { kind: 'new_once', sessionId: 'session-reserved', create: request.target.create }
    this.items.push({ id, title: request.title, target })
    return { id, target }
  }

  async edit(request: { id: string; action: 'update'; patch: { target: { kind: 'session'; sessionId: string } } }): Promise<{ id?: string; code?: string; target?: { kind: string; sessionId?: string } }> {
    this.edits.push({ id: request.id, patch: request.patch })
    if (this.editRefusal !== undefined) return { id: request.id, code: this.editRefusal }
    const item = this.items.find(entry => entry.id === request.id)
    if (item === undefined) return { id: request.id, code: 'schedule_not_found' }
    item.target = { kind: 'session', sessionId: request.patch.target.sessionId }
    return { id: request.id, target: item.target }
  }
}

function state(userId: string, sessionId: string): GuardianSessionState {
  return {
    version: 1,
    userId,
    sessionId,
    title: GUARDIAN_SESSION_TITLE,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  }
}

describe('reconcileGuardianScheduleBinding — guardian.json is the binding authority', () => {
  let root: string
  let store: GuardianSessionStore
  let schedule: FakeSchedule
  let logs: { info: string[]; warn: string[] }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'kb-guardian-binding-'))
    store = new GuardianSessionStore(root)
    schedule = new FakeSchedule()
    logs = { info: [], warn: [] }
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  const reconcile = () => reconcileGuardianScheduleBinding({
    store,
    userId: 'u1',
    schedule,
    cwd: '/workspace',
    prompt: 'dream prompt',
    logger: { info: message => logs.info.push(message), warn: message => logs.warn.push(message) },
  })

  it('orphan schedule target follows the live guardian.json; the binding file is never rewritten', async () => {
    await store.write(state('u1', 'session-real'))
    const rawBefore = await readFile(store.filePath('u1'), 'utf8')
    schedule.items = [{ id: 'task-1', title: GUARDIAN_SESSION_TITLE, target: { kind: 'session', sessionId: 'session-orphan' } }]

    const result = await reconcile()

    expect(result.sessionId).toBe('session-real')
    expect(result.taskId).toBe('task-1')
    expect(result.sessionExists).toBe(true)
    expect(schedule.edits).toEqual([{ id: 'task-1', patch: { target: { kind: 'session', sessionId: 'session-real' } } }])
    expect(schedule.creates).toHaveLength(0)
    expect(await readFile(store.filePath('u1'), 'utf8')).toBe(rawBefore)
    expect(logs.info.join('\n')).toContain('session-real')
  })

  it('orphan new_once reservation is retargeted without delivering the prompt again', async () => {
    await store.write(state('u1', 'session-real'))
    const rawBefore = await readFile(store.filePath('u1'), 'utf8')
    schedule.items = [{ id: 'task-1', title: GUARDIAN_SESSION_TITLE, target: { kind: 'new_once', sessionId: 'session-orphan', create: { cwd: '/workspace' } } }]

    const result = await reconcile()

    expect(result.sessionId).toBe('session-real')
    expect(result.sessionExists).toBe(true)
    expect(schedule.edits).toHaveLength(1)
    expect(await readFile(store.filePath('u1'), 'utf8')).toBe(rawBefore)
  })

  it('missing guardian.json falls back to the schedule target and records an audit', async () => {
    schedule.items = [{ id: 'task-1', title: GUARDIAN_SESSION_TITLE, target: { kind: 'session', sessionId: 'session-orphan' } }]

    const result = await reconcile()

    expect(result.sessionId).toBe('session-orphan')
    expect(result.action).toBe('adopted')
    expect((await store.read('u1'))?.sessionId).toBe('session-orphan')
    expect(schedule.edits).toHaveLength(0)
    expect(logs.warn.join('\n')).toContain('guardian.json')
    expect(logs.warn.join('\n')).toContain('session-orphan')
  })

  it('corrupt guardian.json falls back to the schedule target and records an audit', async () => {
    await mkdir(join(root, 'u1'), { recursive: true })
    await writeFile(store.filePath('u1'), '{corrupt', 'utf8')
    schedule.items = [{ id: 'task-1', title: GUARDIAN_SESSION_TITLE, target: { kind: 'session', sessionId: 'session-orphan' } }]

    const result = await reconcile()

    expect(result.sessionId).toBe('session-orphan')
    expect((await store.read('u1'))?.sessionId).toBe('session-orphan')
    expect(logs.warn.join('\n')).toContain('guardian.json')
  })

  it('consistent binding performs zero writes', async () => {
    await store.write(state('u1', 'session-real'))
    const rawBefore = await readFile(store.filePath('u1'), 'utf8')
    schedule.items = [{ id: 'task-1', title: GUARDIAN_SESSION_TITLE, target: { kind: 'session', sessionId: 'session-real' } }]

    const result = await reconcile()

    expect(result).toMatchObject({ taskId: 'task-1', sessionId: 'session-real', sessionExists: true, action: 'consistent' })
    expect(schedule.edits).toHaveLength(0)
    expect(schedule.creates).toHaveLength(0)
    expect(await readFile(store.filePath('u1'), 'utf8')).toBe(rawBefore)
    expect(logs.info.join('\n')).toContain('consistent')
    expect(logs.info.join('\n')).toContain('no writes')
  })

  it('no schedule yet: creates one targeting the authoritative guardian session', async () => {
    await store.write(state('u1', 'session-real'))
    const rawBefore = await readFile(store.filePath('u1'), 'utf8')

    const result = await reconcile()

    expect(result.sessionId).toBe('session-real')
    expect(result.sessionExists).toBe(true)
    expect(schedule.creates).toEqual([{ target: { kind: 'session', sessionId: 'session-real' } }])
    expect(await readFile(store.filePath('u1'), 'utf8')).toBe(rawBefore)
  })

  it('no schedule and no binding: reserves new_once and adopts it with an audit', async () => {
    const result = await reconcile()

    expect(result.sessionId).toBe('session-reserved')
    expect(result.sessionExists).toBe(false)
    expect(result.action).toBe('adopted')
    expect(schedule.creates).toEqual([{ target: { kind: 'new_once', create: { cwd: '/workspace' } } }])
    expect((await store.read('u1'))?.sessionId).toBe('session-reserved')
    expect(logs.warn.join('\n')).toContain('guardian.json')
  })

  it('a refused retarget surfaces as an error and never rewrites guardian.json', async () => {
    await store.write(state('u1', 'session-real'))
    const rawBefore = await readFile(store.filePath('u1'), 'utf8')
    schedule.items = [{ id: 'task-1', title: GUARDIAN_SESSION_TITLE, target: { kind: 'session', sessionId: 'session-orphan' } }]
    schedule.editRefusal = 'session_not_found'

    await expect(reconcile()).rejects.toThrow('session_not_found')
    expect(await readFile(store.filePath('u1'), 'utf8')).toBe(rawBefore)
  })
})
