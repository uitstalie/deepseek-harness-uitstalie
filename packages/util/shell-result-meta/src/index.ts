/**
 * The terminal fields a settled shell result records in its persisted
 * presentation metadata, and the narrowing that reads them back.
 *
 * Host renderers and Client cards present the same settled shell result, so the
 * reader lives here instead of in either renderer: a command whose own output
 * ends in a marker-like line keeps that line, and a card never invents a status
 * it was not told.
 * @module @deepseek-ai/dsh-shell-result-meta
 */

/**
 * The terminal fields one settled foreground run records in its persisted
 * presentation metadata: the marker-free output body and how the process ended.
 */
export interface ShellResultMeta {
  /** The output body the producing renderer wrote for this run. */
  output: string
  /** The process exit code, `null` when it ended without one; absent for a signal kill. */
  exitCode?: number | null
  /** The signal that killed the process; absent for an exit. */
  signal?: string
}

/**
 * Narrow a settled result's persisted presentation metadata to its terminal
 * fields. Presentation reads them instead of re-parsing the model-facing text,
 * so a command whose own output ends in a marker-like line keeps that line.
 * @param meta - the settled tool result's persisted `meta` payload.
 * @returns the recorded output and exit status, or `undefined` for metadata
 *   recorded before these fields existed or with a malformed payload, where
 *   presentation falls back to the model-facing text and no exit pill.
 */
export function shellResultMeta(meta: unknown): ShellResultMeta | undefined {
  if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) return undefined
  const { output, exitCode, signal } = meta as Record<string, unknown>
  if (typeof output !== 'string') return undefined
  // The producer records exactly one of the two: a signal kill has no exit code,
  // and an exit has no signal.
  if (typeof signal === 'string') return exitCode === undefined ? { output, signal } : undefined
  if (signal !== undefined) return undefined
  if (typeof exitCode === 'number' && Number.isInteger(exitCode)) return { output, exitCode }
  if (exitCode === null) return { output, exitCode }
  return undefined
}
