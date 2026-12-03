import { describe, expect, it } from 'vitest'
import { applyGuardianSubagentLimit } from '../src/guardianSubagentLimit.ts'

// The same commit symbol cosmokit uses for every volatile config reference.
const WRITE = Symbol.for('cosmokit.volatile.write')

/** A stand-in for the runtime's frozen volatile reference. */
function fakeVolatile(initial: number) {
  let current = initial
  return Object.freeze({
    get: () => current,
    [WRITE]: (value: number) => { current = value },
  })
}

const service = (initial: number) => ({ config: { maxActiveSubagents: fakeVolatile(initial) } })

describe('applyGuardianSubagentLimit', () => {
  it('commits the limit onto the volatile config reference', () => {
    const subagents = service(8)
    expect(applyGuardianSubagentLimit(subagents, 4)).toBe(true)
    expect(subagents.config.maxActiveSubagents.get()).toBe(4)
  })

  it('accepts the boundary values 1 and 8', () => {
    const subagents = service(4)
    expect(applyGuardianSubagentLimit(subagents, 1)).toBe(true)
    expect(subagents.config.maxActiveSubagents.get()).toBe(1)
    expect(applyGuardianSubagentLimit(subagents, 8)).toBe(true)
    expect(subagents.config.maxActiveSubagents.get()).toBe(8)
  })

  it('is idempotent when the limit already matches', () => {
    const subagents = service(4)
    expect(applyGuardianSubagentLimit(subagents, 4)).toBe(true)
    expect(subagents.config.maxActiveSubagents.get()).toBe(4)
    // Already in effect even if the reference exposes no commit symbol.
    expect(applyGuardianSubagentLimit({ config: { maxActiveSubagents: { get: () => 4 } } }, 4)).toBe(true)
  })

  it('never applies an invalid limit', () => {
    const subagents = service(4)
    for (const value of [0, -1, 4.5, Number.NaN]) {
      expect(applyGuardianSubagentLimit(subagents, value)).toBe(false)
    }
    expect(subagents.config.maxActiveSubagents.get()).toBe(4)
  })

  it('returns false without throwing when the service is absent or differently shaped', () => {
    expect(applyGuardianSubagentLimit(undefined, 4)).toBe(false)
    expect(applyGuardianSubagentLimit(null, 4)).toBe(false)
    expect(applyGuardianSubagentLimit({}, 4)).toBe(false)
    expect(applyGuardianSubagentLimit({ config: {} }, 4)).toBe(false)
    expect(applyGuardianSubagentLimit({ config: { maxActiveSubagents: {} } }, 4)).toBe(false)
    expect(applyGuardianSubagentLimit({ config: { maxActiveSubagents: null } }, 4)).toBe(false)
    // A reference with get but no commit symbol cannot be written.
    expect(applyGuardianSubagentLimit({ config: { maxActiveSubagents: { get: () => 8 } } }, 4)).toBe(false)
  })
})
