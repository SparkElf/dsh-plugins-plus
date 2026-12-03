/**
 * Apply the guardian's per-user subagent concurrency to the runtime limit.
 *
 * The guardian is one subagent tree, and `ctx.subagents` caps every tree with the
 * same `maxActiveSubagents` value. Setting that value to the user's
 * `guardianMaxSubagents` therefore bounds the guardian's concurrent children.
 *
 * The limit is a cordis *volatile* config reference: a stable object whose current
 * value the owning runtime commits through the shared `cosmokit.volatile.write`
 * symbol (the same mechanism `updateVolatile` uses). There is no public setter on
 * the reference, and the subagent service lives in the base, so this module reaches
 * the reference through the optionally-resolved service and commits the validated
 * value directly. It never throws into guardian setup: a missing or differently
 * shaped service simply means "not applied yet", and a later setup attempt retries.
 *
 * @module @sparkelf/dsh-knowledge-base/guardian-subagent-limit
 */

/** The cosmokit volatile commit symbol, shared by every config reference. */
const VOLATILE_WRITE = Symbol.for('cosmokit.volatile.write')

/**
 * Commit one guardian concurrency limit onto the subagent service's volatile config.
 *
 * @param subagents - the optionally-resolved `ctx.get('subagents')` service; may be undefined.
 * @param limit - the validated `guardianMaxSubagents` (an integer >= 1).
 * @returns whether the limit is now in effect (already equal, or freshly committed).
 */
export function applyGuardianSubagentLimit(subagents: unknown, limit: number): boolean {
  if (!Number.isInteger(limit) || limit < 1) return false
  const ref = (subagents as { config?: { maxActiveSubagents?: unknown } } | undefined)
    ?.config?.maxActiveSubagents
  if (typeof ref !== 'object' || ref === null) return false
  const get = Reflect.get(ref, 'get')
  if (typeof get !== 'function') return false
  // Idempotent: a re-run with the same value must not rewrite the reference.
  if ((get as () => unknown).call(ref) === limit) return true
  const write = Reflect.get(ref, VOLATILE_WRITE)
  if (typeof write !== 'function') return false
  ;(write as (value: unknown) => void).call(ref, limit)
  return true
}
