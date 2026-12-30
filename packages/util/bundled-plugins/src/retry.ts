/**
 * Bounded retries for Windows filesystem operations that other processes
 * transiently deny while a freshly extracted tree is scanned or indexed.
 *
 * Only rename failures with a retryable busy/permission code are retried; a
 * persistent failure is rethrown unchanged after the retry budget is spent.
 * @module @deepseek-ai/dsh-bundled-plugins/retry
 */

import { renameSync, rmSync } from 'node:fs'

const RETRYABLE_RENAME_CODES: ReadonlySet<string> = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'])

/** Delays between rename attempts; the last element is the final retry delay. */
export const RENAME_RETRY_DELAYS_MS: readonly number[] = Object.freeze([25, 50, 100, 200, 400, 800, 1600, 2000])

/** Options used by tests to observe retry behavior without real waiting or filesystem faults. */
export interface RenameRetryOptions {
  /** Synchronous rename implementation; defaults to `node:fs.renameSync`. */
  readonly rename?: (from: string, to: string) => void
  /** Synchronous wait implementation; defaults to an `Atomics.wait` sleep. */
  readonly wait?: (milliseconds: number) => void
  /** Delays between retries; defaults to {@link RENAME_RETRY_DELAYS_MS}. */
  readonly delaysMs?: readonly number[]
}

function sleepSync(milliseconds: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds)
}

/** Whether a filesystem error is one Windows may return while another process still holds a transient handle. */
export function isRetryableRenameError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false
  return typeof error.code === 'string' && RETRYABLE_RENAME_CODES.has(error.code)
}

/**
 * Rename one path, retrying only transient busy/permission failures with bounded backoff.
 * @param from - existing source path.
 * @param to - destination path.
 * @param options - test seams; production callers omit them.
 */
export function renameWithRetry(from: string, to: string, options: RenameRetryOptions = {}): void {
  const rename = options.rename ?? renameSync
  const wait = options.wait ?? sleepSync
  const delays = options.delaysMs ?? RENAME_RETRY_DELAYS_MS
  for (let attempt = 0; ; attempt += 1) {
    try {
      rename(from, to)
      return
    } catch (error) {
      const delay = delays[attempt]
      if (!isRetryableRenameError(error) || delay === undefined) throw error
      wait(delay)
    }
  }
}

/**
 * Remove a generated tree, letting Node retry transient Windows handle releases while completing the removal.
 * @param path - directory to remove recursively.
 */
export function removeGeneratedTree(path: string): void {
  rmSync(path, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 })
}
