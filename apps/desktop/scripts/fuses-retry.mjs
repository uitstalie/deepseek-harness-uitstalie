/** Flip Electron fuses with bounded retries for a transient file lock. */
import { flipFuses, FuseState, FuseV1Options, FuseVersion, getCurrentFuseWire } from '@electron/fuses'

/** Retry attempts for one fuse flip; the lock a scanner takes on a freshly written binary is short-lived. */
export const FUSES_RETRY_ATTEMPTS = 12

/** Pause between attempts; twelve one-second pauses outlast an observed scan window. */
export const FUSES_RETRY_DELAY_MS = 1_000

/** Overrides the attempt count; a release runner scanning more slowly can raise it. */
export const FUSES_ATTEMPTS_ENV = 'DSH_DESKTOP_FUSES_ATTEMPTS'

/** Overrides the pause between attempts. */
export const FUSES_RETRY_DELAY_ENV = 'DSH_DESKTOP_FUSES_RETRY_DELAY_MS'

/** Fuses this product requires: the executable must also run as plain Node for the Host. */
export const HARNESS_FUSES = Object.freeze({
  version: FuseVersion.V1,
  [FuseV1Options.RunAsNode]: true,
})

/**
 * Read one integer setting, keeping the reviewed default when unset.
 * @param {string} name - Environment variable name.
 * @param {number} fallback - Reviewed default.
 * @param {number} minimum - Smallest accepted value.
 * @param {Readonly<Record<string, string | undefined>>} env - Environment to read.
 * @returns {number} The resolved value.
 * @throws {Error} when a set value is not an integer at least `minimum`.
 */
function setting(name, fallback, minimum, env) {
  const raw = env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < minimum) {
    throw new Error(`electron fuses: ${name} must be an integer >= ${String(minimum)}, got ${JSON.stringify(raw)}`)
  }
  return value
}

/**
 * Resolve the retry policy sent to the flip, including the release runner's overrides.
 * @param {Readonly<Record<string, string | undefined>>} [env] - Environment to read.
 * @returns {{attempts: number, delayMs: number}} Validated retry policy.
 * @throws {Error} when an override is malformed.
 */
export function fusesRetryPolicy(env = process.env) {
  return {
    attempts: setting(FUSES_ATTEMPTS_ENV, FUSES_RETRY_ATTEMPTS, 1, env),
    delayMs: setting(FUSES_RETRY_DELAY_ENV, FUSES_RETRY_DELAY_MS, 0, env),
  }
}

/**
 * Flip the configured fuses, retrying while another process holds the executable.
 *
 * electron-builder's own fuse step opens the just-written binary once and fails the whole packaging run when a
 * scanner holds it; retrying converts that transient window into a longer packaging run instead of a failure.
 * @param {string} executablePath - absolute path to the built Electron executable.
 * @param {object} [options] - retry policy and progress reporting.
 * @param {number} [options.attempts] - total attempts, at least one.
 * @param {number} [options.delayMs] - pause between failed attempts.
 * @param {typeof HARNESS_FUSES} [options.fuses] - fuse configuration to apply.
 * @param {(attempt: number, error: Error) => void} [options.onRetry] - called after each failed attempt.
 * @returns {Promise<number>} the fuse wire's resulting state from the successful flip.
 * @throws {Error} when every attempt failed, carrying the last error's message.
 */
export async function flipFusesWithRetry(executablePath, options = {}) {
  const attempts = options.attempts ?? FUSES_RETRY_ATTEMPTS
  const delayMs = options.delayMs ?? FUSES_RETRY_DELAY_MS
  const fuses = options.fuses ?? HARNESS_FUSES
  const onRetry = options.onRetry ?? (() => {})
  if (!Number.isInteger(attempts) || attempts < 1) throw new Error('electron fuses: attempts must be a positive integer')
  if (!Number.isInteger(delayMs) || delayMs < 0) throw new Error('electron fuses: delayMs must be a non-negative integer')
  let lastError
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await flipFuses(executablePath, fuses)
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      onRetry(attempt, lastError)
      if (attempt < attempts) await new Promise(resolve => { setTimeout(resolve, delayMs) })
    }
  }
  throw new Error(`electron fuses: failed after ${String(attempts)} attempt(s): ${lastError instanceof Error ? lastError.message : String(lastError)}`)
}

/**
 * Read the packaged executable back and reject a build whose fuses did not land.
 *
 * The retry can succeed after a scanner released the file, but only this read proves the artifact carries the
 * fuse the Host needs; packaging must not finish on the flip call's return value alone.
 * @param {string} executablePath - absolute path to the packaged Electron executable.
 * @returns {Promise<void>} resolves when every required fuse is enabled.
 * @throws {Error} naming the fuse that is not enabled.
 */
export async function verifyHarnessFuses(executablePath) {
  const wire = await getCurrentFuseWire(executablePath)
  if (wire[FuseV1Options.RunAsNode] !== FuseState.ENABLE) {
    throw new Error(`electron fuses: RunAsNode is ${String(wire[FuseV1Options.RunAsNode])}, not enabled, in ${executablePath}`)
  }
}
