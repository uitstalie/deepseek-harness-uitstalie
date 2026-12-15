/**
 * Cordis-free storage mechanics for the local spill backend: private
 * session-scoped directory selection, safe-name derivation, path-traversal
 * protection, the exclusive owner-only write, and this process's owner marker
 * in every root it writes into.
 *
 * A root belongs to the processes that established it. The marker
 * `<root>/.owner-<pid>.json` records one such establishment, so a root removed
 * externally is reported instead of being silently rebuilt by the next write.
 * Several processes may share a configured root: each writes its own marker,
 * and a process never reads or removes another process's marker.
 *
 * @module @deepseek-ai/dsh-spill-local/store
 */

import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, open, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

/** Prefix shared by default-root creation and startup discovery. */
export const DEFAULT_ROOT_PREFIX = 'dsh-spill-'

/** Stable `code` of {@link SpillRootRemovedError}. */
export const SPILL_ROOT_REMOVED = 'SPILL_ROOT_REMOVED'

/**
 * The root this process established is gone, so a write would rebuild a root
 * that another process removed on purpose. Recovery is a fresh establishment —
 * a new store, a new plugin instance, or a new process — never a retry of the
 * failing write, which is why the error is separate from a transient storage
 * failure.
 */
export class SpillRootRemovedError extends /* plain-error: legacy */ Error {
  /** Stable machine-routable failure class; route on this, never on `message`. */
  readonly code = SPILL_ROOT_REMOVED

  /** The spill root whose ownership was lost. */
  readonly root: string

  /**
   * @param root The spill root that disappeared or lost this process's marker.
   * @param detail The condition found instead: the missing or unreadable marker.
   * @param options Standard `ErrorOptions`; carries the causing filesystem error.
   */
  constructor(root: string, detail: string, options?: ErrorOptions) {
    super(`spill root ${root} was removed externally: ${detail}; reinitialize the spill store (a new process or plugin instance) to establish a fresh root`, options)
    this.name = 'SpillRootRemovedError'
    this.root = root
  }
}

/**
 * Test a caught value for a Node system error code.
 *
 * @param error The caught value.
 * @param code The expected system error code.
 * @returns Whether the code matches.
 */
export function isErrno(error: unknown, code: string): boolean {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === code
}

/** One `<root>/.owner-<pid>.json` record: which process established the root, and its start identity. */
interface OwnerMarker {
  /** Process that established, and still owns, the root. */
  pid: number
  /** ISO timestamp of when that process began using spill roots, so a reused pid stays readable as a later one. */
  startedAt: string
  /**
   * Platform process-start identity, written by current versions. Linux records
   * the boot id and `/proc/self/stat` starttime; other platforms record the
   * wall-clock start. Absent markers predate this field and cannot be proved dead.
   */
  processStart?: string
}

/** When this process began using spill roots; every marker this process writes records it. */
const PROCESS_STARTED_AT = new Date().toISOString()

/** This process's platform start identity, or undefined when the platform cannot supply one. */
const PROCESS_START = processStartIdentity()

/**
 * Read this process's start identity.
 * @returns the identity in the form `<platform>:<value>`, or undefined when it
 *   cannot be read reliably; such a marker stays unprovable and is never swept.
 */
function processStartIdentity(): string | undefined {
  if (process.platform === 'linux') {
    try {
      const bootId = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()
      const ticks = procStartTicks(readFileSync('/proc/self/stat', 'utf8'))
      if (bootId !== '' && ticks !== undefined) return `linux:${bootId}:${ticks}`
    } catch (_unreadableProc) {
      // Without /proc, a later sweep cannot verify this process's start time.
      return undefined
    }
  }
  return `${process.platform}:${String(Math.round(Date.now() - process.uptime() * 1000))}`
}

/**
 * Read the starttime field (22) from Linux `/proc/<pid>/stat`, tolerating a
 * parenthesized command name.
 * @param stat - complete stat line.
 * @returns the starttime ticks, or undefined for malformed input.
 */
export function procStartTicks(stat: string): string | undefined {
  const close = stat.lastIndexOf(')')
  if (close < 0) return undefined
  const fields = stat.slice(close + 2).trim().split(/\s+/)
  return fields[19]
}

/**
 * File name of one process's owner marker inside a spill root.
 *
 * @param pid The owning process; defaults to this process.
 * @returns The marker's leaf name.
 */
export function ownerMarkerName(pid: number = process.pid): string {
  return `.owner-${String(pid)}.json`
}

/**
 * Path of one process's owner marker inside a spill root.
 *
 * @param root The spill root.
 * @param pid The owning process; defaults to this process.
 * @returns The marker path, `join`ed onto `root` as given.
 */
export function ownerMarkerPath(root: string, pid: number = process.pid): string {
  return join(root, ownerMarkerName(pid))
}

/** One root this process established, with the marker that proves it. */
interface EstablishedRoot {
  /** The root as its caller named it. */
  root: string
  /** This process's owner marker inside that root. */
  markerPath: string
}

/**
 * Roots this process established, keyed by resolved path. Ownership is
 * process-wide because the marker is: a second store sharing a configured root
 * reuses the marker this process already wrote instead of claiming a second one.
 */
const establishedRoots = new Map<string, EstablishedRoot>()

/** Encode one marker body for this process. */
function serializeMarker(): string {
  const marker: OwnerMarker = { pid: process.pid, startedAt: PROCESS_STARTED_AT }
  if (PROCESS_START !== undefined) marker.processStart = PROCESS_START
  return `${JSON.stringify(marker)}\n`
}

/** Whether a decoded marker body carries the record fields. */
function isOwnerMarker(value: unknown): value is OwnerMarker {
  return typeof value === 'object' && value !== null
    && 'pid' in value && typeof value.pid === 'number'
    && 'startedAt' in value && typeof value.startedAt === 'string'
    && (!('processStart' in value) || typeof value.processStart === 'string')
}

/**
 * Decode one marker body.
 *
 * @param raw The marker file content.
 * @param root The spill root the marker belongs to, named in the failure.
 * @param markerPath The marker file that held `raw`.
 * @returns The decoded marker.
 * @throws {SpillRootRemovedError} when the body is not a marker record.
 */
function decodeMarker(raw: string, root: string, markerPath: string): OwnerMarker {
  let decoded: unknown
  try {
    decoded = JSON.parse(raw)
  } catch (corruptBody) {
    throw new SpillRootRemovedError(root, `this process's owner marker ${markerPath} is corrupt`, { cause: corruptBody })
  }
  if (!isOwnerMarker(decoded)) {
    throw new SpillRootRemovedError(root, `this process's owner marker ${markerPath} is corrupt`)
  }
  return decoded
}

/**
 * Record that this process owns `root`, creating the root directory (0700) and
 * this process's owner marker when they are new. A later write then proves the
 * root still exists before recreating anything inside it.
 *
 * Idempotent within one process: an existing marker for this pid is reused, and
 * rewritten when its body is corrupt. The marker file name carries the pid, so
 * only its owner ever writes it — another process's marker is left untouched.
 *
 * @param root The spill root to establish.
 * @throws The filesystem error when the root or the marker cannot be created.
 */
export function establishSpillRoot(root: string): void {
  const markerPath = ownerMarkerPath(root)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  try {
    writeFileSync(markerPath, serializeMarker(), { flag: 'wx', mode: 0o600 })
  } catch (markerExists) {
    /* v8 ignore next -- mkdir just succeeded, so a marker write fails other than
       by an existing marker only through an external permission or IO fault. */
    if (!isErrno(markerExists, 'EEXIST')) throw markerExists
    // An earlier establishment in this process already wrote this pid's marker
    // (a second store sharing the same root, or a reused private root). Rewriting
    // is also the repair path for external corruption, which only this pid may do.
    writeFileSync(markerPath, serializeMarker(), { mode: 0o600 })
  }
  establishedRoots.set(resolve(root), { root, markerPath })
}

/**
 * Prove this process still owns `root` before a write goes into it.
 *
 * @param record The root as this process established it.
 * @returns Resolves when the marker is present, readable, and this process's.
 * @throws {SpillRootRemovedError} when the marker — and so the root it lives in —
 *   is gone, unreadable, or no longer this process's record.
 */
async function verifyEstablishedRoot(record: EstablishedRoot): Promise<void> {
  let raw: string
  try {
    raw = await readFile(record.markerPath, 'utf8')
  } catch (markerUnusable) {
    // A missing marker means the root that held it is gone, and a write would
    // rebuild it. Any other failure on this process's own 0600 marker is external
    // interference with the same consequence for the write.
    throw new SpillRootRemovedError(record.root, `this process's owner marker ${record.markerPath} is missing or unreadable`, { cause: markerUnusable })
  }
  const marker = decodeMarker(raw, record.root, record.markerPath)
  if (marker.pid !== process.pid) {
    throw new SpillRootRemovedError(record.root, `this process's owner marker ${record.markerPath} names pid ${String(marker.pid)}`)
  }
}

/**
 * Establish `root` on first use in this process and verify it on every later use.
 *
 * @param root The spill root the caller writes into.
 * @returns Resolves when the root is established and still this process's.
 * @throws {SpillRootRemovedError} when this process established the root before
 *   and it has since disappeared; the root is never recreated here.
 */
async function claimEstablishedRoot(root: string): Promise<void> {
  const record = establishedRoots.get(resolve(root))
  if (record === undefined) {
    establishSpillRoot(root)
    return
  }
  await verifyEstablishedRoot(record)
}

let defaultRoot: string | undefined

/**
 * Return the lazily-created private per-process spill root, establishing this
 * process's owner marker in it when it is created.
 *
 * @returns The private root path.
 */
export function privateRoot(): string {
  if (defaultRoot === undefined) {
    const created = mkdtempSync(join(tmpdir(), DEFAULT_ROOT_PREFIX))
    establishSpillRoot(created)
    defaultRoot = created
  }
  return defaultRoot
}

/**
 * Forget the private default root and this process's record for it, so the next
 * {@link privateRoot} call creates and establishes a fresh one. Test seam only: a
 * process keeps one private root for its whole lifetime.
 */
export function resetPrivateRoot(): void {
  if (defaultRoot === undefined) return
  establishedRoots.delete(resolve(defaultRoot))
  defaultRoot = undefined
}

// Spill keeps its empty-name policy local so storage backends stay decoupled.
/* jscpd:ignore-start */
/**
 * Encode an arbitrary string as one safe path segment, injectively over ALL JS
 * (UTF-16) strings. A session id / suggested name is untrusted input, so this
 * neutralizes `../`, absolute paths, NUL, and separators before any filesystem
 * use. Each code unit is kept literal (`[A-Za-z0-9._-]`, minus `~`) or escaped
 * as `~XXXX`; `~` is itself escaped, so the mapping is reversible and distinct
 * inputs never collide. The whole-segment tokens `.`/`..` are escaped so they
 * can never traverse. An empty string encodes to `~` (never an empty segment).
 *
 * @param raw Untrusted text.
 * @returns One injective filesystem-safe path segment.
 */
export function encodeSegment(raw: string): string {
  if (raw.length === 0) return '~'
  if (raw === '.') return '~002E'
  if (raw === '..') return '~002E~002E'
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    const ch = String.fromCharCode(code)
    out += ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch)
      ? ch
      : '~' + code.toString(16).toUpperCase().padStart(4, '0')
  }
  return out
}
/* jscpd:ignore-end */

/**
 * Derive the stable session-scoped directory under a spill root.
 *
 * @param root The spill root.
 * @param sessionId The owning session id.
 * @returns The stable session-scoped directory.
 */
export function sessionDir(root: string, sessionId: string): string {
  const hash = createHash('sha256').update(sessionId).digest('hex').slice(0, 12)
  return join(root, `session-${hash}`)
}

/** Inputs needed to save a local spill file. */
export interface SaveTextOptions {
  /** Spill root. */
  root: string
  /** Owning session id. */
  sessionId: string
  /** Caller-suggested filename. */
  suggestedName: string
  /** Full text to persist. */
  content: string
}

/** A written spill file. */
export interface SavedText {
  /** Absolute saved path. */
  path: string
  /** UTF-8 content length. */
  bytes: number
}

/**
 * Write text to a fresh 0600 file below its private session directory.
 *
 * The root is established on first use and verified before every attempt, so a
 * root this process already established and that was then removed externally is
 * reported rather than recreated. A session directory under an intact root is
 * still recreated: the startup sweep prunes empty ones, and a write may race it.
 *
 * @param options The save request.
 * @returns The saved path and UTF-8 byte length.
 * @throws {SpillRootRemovedError} when the established root is gone; read
 *   {@link SpillRootRemovedError.code} to route on it.
 */
export async function saveTextFile(options: SaveTextOptions): Promise<SavedText> {
  const dir = sessionDir(options.root, options.sessionId)
  const path = join(dir, `${randomBytes(6).toString('hex')}-${encodeSegment(options.suggestedName)}`)
  let handle
  for (;;) {
    // Verify ownership BEFORE mkdir: mkdir recreates the whole chain, and the
    // removed root would be rebuilt silently — the failure this guards.
    await claimEstablishedRoot(options.root)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    try {
      handle = await open(path, 'wx', 0o600)
      break
    } catch (error: unknown) {
      /* v8 ignore start -- requires another process to remove the directory
         between mkdir and open, or an external permission/IO race. */
      // A concurrent startup sweep pruned this session directory; the next
      // attempt re-verifies the root before recreating anything under it.
      if (isErrno(error, 'ENOENT')) continue
      throw error
      /* v8 ignore stop */
    }
  }
  try {
    await handle.writeFile(options.content)
  } finally {
    await handle.close()
  }
  return { path, bytes: Buffer.byteLength(options.content, 'utf8') }
}
