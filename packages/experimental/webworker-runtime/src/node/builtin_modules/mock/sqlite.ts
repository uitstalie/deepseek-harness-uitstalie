/**
 * `node:sqlite` stub. The image no longer composes `storage-sqlite` and the web
 * profile leaves `session-query-sqlite` at `openAt: never`, so no database is
 * opened during boot; reaching a constructor means a composed row opened one,
 * which this host cannot do.
 */
import { notAvailableError, notImplementedFail } from '../../notImplementedFail.ts'

const MODULE = 'node:sqlite'

/**
 * Synchronous database handle (unavailable). A construction here means a
 * composed row opened its database at startup — the refusal names the row that
 * does that, because a caller only sees the throw far from the composition that
 * caused it.
 */
export const DatabaseSync: typeof import('node:sqlite').DatabaseSync = notImplementedFail(
  MODULE,
  'DatabaseSync',
  'the composed storage-sqlite row opens its database when it loads, and this host has no node:sqlite; '
  + 'the image does not compose that row, so this deployment composed it again',
)

/** Prepared statement handle (unavailable). */
export const StatementSync: typeof import('node:sqlite').StatementSync = notImplementedFail(MODULE, 'StatementSync')

/**
 * Backup helper (unavailable).
 * @returns Never — it throws naming the unavailable member.
 */
export function backup(): never {
  throw notAvailableError(MODULE, 'backup')
}

/** CommonJS interop marker: the worker loader hands `default` to default imports (see ./builtins.ts). */
export const __esModule = true

/** The `node:sqlite` declarations this module stands in for. */
type NodeFace = Partial<typeof import('node:sqlite')>

/** CommonJS default export: the members `require()` hands a caller of this module. */
export default { DatabaseSync, StatementSync, backup } satisfies NodeFace
