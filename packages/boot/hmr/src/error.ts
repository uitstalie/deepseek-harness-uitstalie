import { Context, type Fiber } from '@deepseek-ai/cordis'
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
  return /* plain-error: legacy */ new AggregateError([error, ...rollbackErrors],
    'module replacement failed and the previous plugins could not be restored', { cause: error })
}

/**
 * Aggregate a teardown that reported failures instead of rejecting.
 * @param failures - the failures the fiber logger or the stop step reported.
 * @returns an aggregate naming the unfinished teardown and keeping every failure.
 */
export function disposalFailure(failures: readonly unknown[]): AggregateError {
  return /* plain-error: legacy */ new AggregateError(failures, 'the previous plugins could not be disposed', { cause: failures[0] })
}

/**
 * Run a fiber teardown and fail with what it reported.
 *
 * Cordis runs each disposer inside the fiber that registered it and reports a throwing one to that fiber's logger, so
 * the fiber settles as disposed whether or not its listeners, tools, and services were released. A stop that returns
 * normally can therefore leave the previous plugin in place, and a replacement started on top of it duplicates them.
 * @param ctx Context whose logger receives the teardown reports.
 * @param fibers Fibers the stop step tears down, with every registered fiber below them.
 * @param stop The step that disposes them.
 * @returns the stop step's result.
 * @throws the stop step's failure, or an aggregate of the failures the teardown reported.
 */
export async function stopReportingFailures<T>(
  ctx: Context,
  fibers: Iterable<Fiber>,
  stop: () => Promise<T>,
): Promise<T> {
  const teardown = teardownFibers(ctx, fibers)
  const failures: unknown[] = []
  const remove = ctx.logger.exporter({
    export: (message) => {
      const fiber = message.fiber?.deref()
      if (message.type !== 'error' || fiber === undefined || !teardown.has(fiber)) return
      failures.push(message.args[0])
    },
  })
  try {
    const result = await stop()
    if (failures.length === 0) return result
  } catch (error) {
    throw failures.length === 0 ? error : disposalFailure([error, ...failures])
  } finally {
    await remove()
  }
  throw disposalFailure(failures)
}

/**
 * The fibers a teardown covers: the given fibers and every registered fiber below them.
 * @param ctx Context holding the plugin registry.
 * @param roots Fibers the stop step disposes.
 * @returns The fibers whose reported teardown failures belong to that stop.
 */
function teardownFibers(ctx: Context, roots: Iterable<Fiber>): Set<Fiber> {
  const covering = new Set<Fiber>()
  const cover = (fiber: Fiber) => {
    covering.add(fiber)
    // The registry keeps a wrapper fiber per registration; the fiber that runs the plugin and reports its teardown is
    // the one its own context points at.
    covering.add(fiber.ctx.fiber)
  }
  for (const root of roots) cover(root)
  if (covering.size === 0) return covering
  for (const runtime of ctx.registry.values()) {
    for (const fiber of runtime.fibers) if (!covering.has(fiber) && below(fiber, covering)) cover(fiber)
  }
  return covering
}

/** Whether `fiber` is one of `roots` or runs below one of them. */
function below(fiber: Fiber, roots: ReadonlySet<Fiber>): boolean {
  for (let current = fiber; ;) {
    if (roots.has(current)) return true
    if (current.uid === 0) return false
    current = current.parent.fiber
  }
}
