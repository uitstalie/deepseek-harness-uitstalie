import { Context } from '@deepseek-ai/cordis'
import type { BuildFailure } from 'esbuild'
import { codeFrameColumns } from '@babel/code-frame'
import { readFileSync } from 'node:fs'

function isBuildFailure(e: unknown): e is BuildFailure {
  return e !== null && typeof e === 'object' && 'errors' in e && Array.isArray(e.errors)
    && e.errors.every((error: unknown) => error !== null && typeof error === 'object'
      && 'text' in error && typeof error.text === 'string')
}

/** Log HMR build failures with code frames when source locations are available.
 * @param ctx Context owning reload diagnostics.
 * @param e Failure from the module loader or compiler.
 */
export function handleError(ctx: Context, e: unknown): void {
  if (!isBuildFailure(e)) {
    ctx.logger.warn(e)
    return
  }

  for (const error of e.errors) {
    if (!error.location) {
      ctx.logger.warn(error.text)
      continue
    }
    try {
      const { file, line, column } = error.location
      const source = readFileSync(file, 'utf8')
      const formatted = codeFrameColumns(source, {
        start: { line, column },
      }, {
        highlightCode: true,
        message: error.text,
      })
      ctx.logger.warn(`File: ${file}:${line}:${column}\n` + formatted)
    } catch (e) {
      ctx.logger.warn(e)
    }
  }
}

/**
 * Combine the failure that ended a module replacement with the failures that
 * prevented restoring the previous plugins.
 * @param error - the replacement failure.
 * @param rollbackErrors - failures raised while re-registering the previous plugins.
 * @returns the original failure when rollback succeeded, otherwise an aggregate naming both.
 */
export function replacementFailure(error: unknown, rollbackErrors: readonly unknown[]): unknown {
  if (rollbackErrors.length === 0) return error
  return new AggregateError([error, ...rollbackErrors],
    'module replacement failed and the previous plugins could not be restored', { cause: error })
}
