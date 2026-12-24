/**
 * Immutable archive and audit file operations over the `.dsh` store.
 *
 * Every write is a conditional create (`writeObserved` without an observed
 * version, which uses `createIfAbsent`); an existing path is never overwritten.
 * Archive content is read back and its SHA-256 compared before the caller may
 * retire the active target.
 * @module @deepseek-ai/dsh-refresh-core/file-store
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-store-atom'
import { RefreshError, errorCodeOf, errorMessageOf } from './errors.ts'
import { sha256Hex } from './context.ts'

/** Store scope addressed by an immutable file operation. */
export type RefreshFileScope = 'workspace' | 'global'

/** Options for one immutable write or verified write. */
export interface RefreshWriteOptions {
  /** Workspace or global `.dsh` root. */
  readonly scope: RefreshFileScope
  /** Calling session for workspace policy; omitted for global files. */
  readonly session?: Session | undefined
  /** Cancellation forwarded to the store. */
  readonly signal?: AbortSignal | undefined
  /** Failure code reported for a refused create or verification mismatch. */
  readonly failureCode: 'REFRESH_ARCHIVE_FAILED' | 'REFRESH_AUDIT_FAILED'
  /** Human-readable label used in failure diagnostics. */
  readonly label: string
}

/** Require the `.dsh` store service. */
function requireStore(ctx: Context): Context['dshStore'] {
  const store = ctx.get('dshStore')
  if (store === undefined) {
    throw new RefreshError('the .dsh store service is not mounted', 'REFRESH_DOMAIN_UNAVAILABLE')
  }
  return store
}

/**
 * Read one store-relative text file without creating anything.
 * @param ctx - context carrying `dshStore`.
 * @param scope - workspace or global root.
 * @param session - calling session for a workspace root.
 * @param path - store-relative path.
 * @param signal - cancellation.
 * @returns the text, or undefined when the file is absent.
 */
export async function readRefreshFile(
  ctx: Context,
  scope: RefreshFileScope,
  session: Session | undefined,
  path: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const store = requireStore(ctx)
  const read = await store.readFile(scope === 'global' ? undefined : session, path, {
    scope,
    ...signal === undefined ? {} : { signal },
  })
  return read.text
}

/**
 * Conditionally create one store file and never overwrite an existing path.
 * @param ctx - context carrying `dshStore`.
 * @param path - store-relative path.
 * @param content - complete file text.
 * @param options - scope, session, cancellation, and diagnostic label.
 * @returns the SHA-256 of the created content.
 * @throws RefreshError when the create is refused or fails.
 */
export async function createRefreshFile(
  ctx: Context,
  path: string,
  content: string,
  options: RefreshWriteOptions,
): Promise<string> {
  const store = requireStore(ctx)
  try {
    await store.writeObserved(options.scope === 'global' ? undefined : options.session, path, content, {
      scope: options.scope,
      ...options.signal === undefined ? {} : { signal: options.signal },
    })
  } catch (error: unknown) {
    throw new RefreshError(
      `${options.label} could not be created at ${path} (${errorCodeOf(error) ?? 'no code'}): ${errorMessageOf(error)}`,
      options.failureCode,
    )
  }
  return sha256Hex(content)
}

/**
 * Conditionally create one store file, read it back, and verify exact content
 * and SHA-256. Any mismatch is a failed archive/audit write.
 * @param ctx - context carrying `dshStore`.
 * @param path - store-relative path.
 * @param content - complete file text.
 * @param options - scope, session, cancellation, and diagnostic label.
 * @returns the verified SHA-256.
 */
export async function createVerifiedRefreshFile(
  ctx: Context,
  path: string,
  content: string,
  options: RefreshWriteOptions,
): Promise<string> {
  const expected = sha256Hex(content)
  await createRefreshFile(ctx, path, content, options)
  let readBack: string | undefined
  try {
    readBack = await readRefreshFile(ctx, options.scope, options.session, path, options.signal)
  } catch (error: unknown) {
    throw new RefreshError(
      `${options.label} at ${path} could not be read back for verification: ${errorMessageOf(error)}`,
      options.failureCode,
    )
  }
  if (readBack === undefined) {
    throw new RefreshError(`${options.label} at ${path} disappeared before read-back verification`, options.failureCode)
  }
  if (sha256Hex(readBack) !== expected) {
    throw new RefreshError(`${options.label} at ${path} failed SHA-256 read-back verification`, options.failureCode)
  }
  return expected
}

/**
 * Render compact deterministic JSON with a trailing newline.
 * @param value - JSON-serializable value.
 * @returns pretty-printed JSON text.
 */
export function renderJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`
}
