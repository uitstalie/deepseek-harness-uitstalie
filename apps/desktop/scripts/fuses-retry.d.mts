/** Retry attempts for one fuse flip before packaging fails. */
export const FUSES_RETRY_ATTEMPTS: number

/** Pause between failed fuse flips. */
export const FUSES_RETRY_DELAY_MS: number

/** Environment variable overriding the attempt count. */
export const FUSES_ATTEMPTS_ENV: string

/** Environment variable overriding the pause between attempts. */
export const FUSES_RETRY_DELAY_ENV: string

/** Fuses this product requires. */
export const HARNESS_FUSES: Readonly<Record<number | 'version', number | boolean>>

/**
 * Resolve the retry policy, including release-runner overrides.
 * @param env - Environment to read.
 * @returns Validated attempt count and delay.
 */
export function fusesRetryPolicy(env?: NodeJS.ProcessEnv): { attempts: number, delayMs: number }

/**
 * Flip the fuses, retrying while another process holds the executable.
 * @param executablePath - Absolute path to the built Electron executable.
 * @param options - Retry policy and progress reporting.
 * @returns The fuse wire's resulting state.
 */
export function flipFusesWithRetry(
  executablePath: string,
  options?: {
    attempts?: number
    delayMs?: number
    fuses?: typeof HARNESS_FUSES
    onRetry?: (attempt: number, error: Error) => void
  },
): Promise<number>

/**
 * Read the packaged executable back and reject a build whose fuses did not land.
 * @param executablePath - Absolute path to the packaged Electron executable.
 */
export function verifyHarnessFuses(executablePath: string): Promise<void>
