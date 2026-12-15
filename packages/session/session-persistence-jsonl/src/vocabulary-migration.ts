/**
 * Startup stored-event-type check for the JSONL backend.
 *
 * A build can stop declaring a `SessionEvent` type that an earlier build
 * already wrote to disk at the same format version. The read path refuses such
 * logs, because an unmarked unknown type may be a required event. This pass runs
 * once per installed event vocabulary: it finds current-generation rows whose
 * type this build does not declare and marks them `ignorable` — the envelope's
 * own compatibility marker, which every reader already skips — after backing up
 * each affected log. A migration it cannot complete refuses startup and names
 * the affected sessions, types, sequence numbers, and backup paths; a log it
 * cannot decode is reported without refusing, because the read path already
 * refuses that one session while the root's other sessions stay reachable.
 * `DSH_SKIP_VOCAB_MIGRATION=1` skips the pass for an operator recovering a root
 * by hand.
 *
 * Only the current generation is scanned: older generations are rewritten by the
 * format catalog, whose migration is the vocabulary mapping for their types.
 * @module @deepseek-ai/dsh-session-persistence-jsonl/vocabulary-migration
 */

import { createHash, randomBytes } from 'node:crypto'
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import { tryLockExclusive } from '@deepseek-ai/node-addon-system/flock'
import type { JsonlCompression } from './format.ts'
import { readStableJsonlFile } from './generation.ts'
import { LEASE_FILENAME } from './lease.ts'
import { acquireLockHandleWin32, releaseLockHandleWin32 } from './win32.ts'
import { compressZstdFrame, createZstdFrameDecoder, decompressZstdPrefix, scanZstdFrames } from './zstd.ts'

/** Plugin label these diagnostics are reported under. */
const NAME = 'session-persistence-jsonl'

/**
 * Environment variable that skips the pass. Set to `1` when an operator must
 * start once against a root this build cannot migrate, for example to export
 * sessions or restore a backup.
 */
export const VOCABULARY_MIGRATION_SKIP_ENV = 'DSH_SKIP_VOCAB_MIGRATION'

/**
 * Marker and report file inside the configured root. Generation discovery lists
 * directories only, so a dotfile at the root is never mistaken for a session.
 */
export const REPORT_FILENAME = '.vocabulary-migration.json'

/**
 * Directory inside a Session's artifact directory that holds an undecodable log
 * the pass moved out of discovery. The move is reversible: the artifact keeps its
 * bytes and a reason file sits beside it.
 */
export const QUARANTINE_DIRNAME = 'rejected'

const NEWLINE = 0x0A
const NEWLINE_BYTES = Buffer.from([NEWLINE])

/** One stored event type this pass marked `ignorable` in one session log. */
export interface VocabularyTypeMigration {
  /** Stored event type absent from the installed vocabulary. */
  readonly type: string
  /** Stored rows of this type in the log. */
  readonly count: number
  /** Lowest stored sequence number among them. */
  readonly firstSeq: number
  /** Highest stored sequence number among them. */
  readonly lastSeq: number
}


/** Stored rows of one type no released generation declared. */
export interface VocabularyTypeRefusal {
  /** Stored event type this build cannot attribute to any released generation. */
  readonly type: string
  /** Stored rows of this type in the log. */
  readonly count: number
  /** Lowest stored sequence number among them. */
  readonly firstSeq: number
  /** Highest stored sequence number among them. */
  readonly lastSeq: number
}

/** One log this pass left untouched because it stores a type no released generation wrote. */
export interface VocabularyLogRefusal {
  /** Absolute path of the log left as found. */
  readonly path: string
  /** Session identity taken from the log's header line. */
  readonly sessionId?: string
  /** Unknown types found in this log. */
  readonly types: readonly VocabularyTypeRefusal[]
}

/** One migrated session log and where its pre-migration bytes were saved. */
export interface VocabularyLogMigration {
  /** Session identity taken from the log's header line. */
  readonly sessionId: string
  /** Absolute path of the migrated current generation. */
  readonly path: string
  /** Absolute path of the byte-exact backup written before the rewrite. */
  readonly backupPath: string
  /** Types marked ignorable in this log. */
  readonly types: readonly VocabularyTypeMigration[]
  /** What the pass re-read from the rewritten bytes before publishing them. */
  readonly verification: VocabularyRewriteVerification
}

/** Post-rewrite checks the pass ran on the bytes it was about to publish. */
export interface VocabularyRewriteVerification {
  /** Stored rows after the rewrite; equal to the pre-rewrite count. */
  readonly rows: number
  /** Rows this pass did not touch, compared byte for byte with their input bytes. */
  readonly unchangedRows: number
}

/** One completed pass. */
export interface VocabularyMigrationRun {
  /** ISO completion time. */
  readonly completedAt: string
  /** Vocabulary fingerprint the pass ran for. */
  readonly fingerprint: string
  /** Logs this pass migrated; empty when the root already matched the vocabulary. */
  readonly migrated: readonly VocabularyLogMigration[]
  /** Logs left for a later start because a live writer held their lease. */
  readonly deferred: readonly VocabularyLogDeferred[]
  /** Undecodable logs the pass moved into the Session's quarantine directory. */
  readonly quarantined: readonly VocabularyLogQuarantine[]
  /** Undecodable logs the read-only escape hatch classified without moving them. */
  readonly unreadable: readonly VocabularyLogUnreadable[]
  /** Logs left untouched because they store types no released generation declared. */
  readonly refused: readonly VocabularyLogRefusal[]
}

/**
 * One current log the pass skipped because another process held the session's
 * write lease. It is migrated by a later start, so the marker stays unset.
 */
export interface VocabularyLogDeferred {
  /** Absolute path of the log left untouched. */
  readonly path: string
}

/**
 * One undecodable current log the escape hatch classified without touching it.
 * Startup continues under that switch, so the listing shows the Session with this
 * reason instead of dropping it.
 */
export interface VocabularyLogUnreadable {
  /** Absolute path of the undecodable log. */
  readonly path: string
  /** Session identity when its header decoded. */
  readonly sessionId?: string
  /** Why the log could not be classified. */
  readonly reason: string
}

/**
 * One undecodable current log the pass moved into the Session's `rejected/`
 * directory. The artifact keeps its bytes and the listing shows the Session with
 * this reason instead of dropping it.
 */
export interface VocabularyLogQuarantine {
  /** Absolute path the log occupied before the move. */
  readonly path: string
  /** Absolute path of the moved artifact. */
  readonly quarantinePath: string
  /** Session identity when its header decoded before the move. */
  readonly sessionId?: string
  /** Why the log was quarantined. */
  readonly reason: string
}

/** Marker and migration report; one run per installed event vocabulary. */
export interface VocabularyMigrationReport {
  /** Report format version. */
  readonly schemaVersion: 1
  /** Session format version the pass inspected. */
  readonly formatVersion: number
  /** Fingerprint of the vocabulary this root was last checked against. */
  readonly fingerprint: string
  /** Completion time of the latest run. */
  readonly completedAt: string
  /** Every recorded pass, oldest first, so earlier backup paths stay discoverable. */
  readonly runs: readonly VocabularyMigrationRun[]
}

/** Outcome of one {@link migrateStoredVocabulary} call. */
export interface VocabularyMigrationOutcome {
  /** `skipped` by the environment switch, `current` when the marker matched, `scanned` when the root was inspected. */
  readonly status: 'skipped' | 'current' | 'scanned'
  /** Absolute path of the marker and report file. */
  readonly reportPath: string
  /** Logs migrated by this call. */
  readonly migrated: readonly VocabularyLogMigration[]
  /** Undecodable logs this root carries in quarantine, including earlier runs. */
  readonly quarantined: readonly VocabularyLogQuarantine[]
  /** Logs left untouched because they store types no released generation declared. */
  readonly refused: readonly VocabularyLogRefusal[]
  /** Undecodable logs the read-only pass identified, for the listing to show. */
  readonly unreadable: readonly VocabularyLogUnreadable[]
}

/** Where the startup check refused, and what an operator must decide. */
export interface VocabularyMigrationFailure {
  /** Stored session identity, when the log's header was readable. */
  readonly sessionId?: string
  /** Absolute path of the artifact that failed. */
  readonly path: string
  /** Failure class: damage, an unreadable or unwritable log, or an unavailable report. */
  readonly kind: 'corrupt-log' | 'unreadable-log' | 'unwritable-log' | 'unverified-rewrite' | 'unreadable-report' | 'unwritable-report'
  /** Most specific available detail, including the underlying I/O or parse error. */
  readonly detail: string
  /** Stored event type that triggered the migration, when the failure is a rewrite. */
  readonly eventType?: string
  /** Lowest stored sequence number that triggered the migration. */
  readonly seq?: number
  /** Byte-exact backup written before the migration attempt, when one exists. */
  readonly backupPath?: string
}

/** Diagnostic sink; the backend passes `ctx.logger`. */
export interface VocabularyMigrationLogger {
  /** Report a completed migration or a condition an operator should know about. */
  warn(message: string): void
}

/** One selected generation, as the backend's discovery reports it. */
export interface VocabularyMigrationGeneration {
  /** Absolute path of the artifact. */
  readonly sourcePath: string
  /** Physical format version its filename identifies. */
  readonly sourceVersion: number
}

/** Inputs for one startup pass. */
export interface VocabularyMigrationOptions {
  /** The backend's configured session root. */
  readonly root: string
  /** Configured physical encoding of every artifact under the root. */
  readonly compression: JsonlCompression
  /** Generations selected by the backend's discovery pass. */
  readonly currentGenerations: readonly VocabularyMigrationGeneration[]
  /** Event vocabulary this build understands. */
  readonly knownEventTypes: ReadonlySet<string>
  /** Types a released generation declared that this build no longer declares. */
  readonly retiredEventTypes: ReadonlySet<string>
  /** Diagnostic sink. */
  readonly logger: VocabularyMigrationLogger
  /** Optional cancellation; an abort leaves the root as it was found. */
  readonly signal?: AbortSignal
}

/**
 * Startup refusal: at least one stored log cannot be classified or migrated.
 * The message lists every affected session, type, sequence number, backup, and
 * the recovery path, because the backend must not start on a root it would
 * misread.
 */
export class SessionVocabularyMigrationError extends /* plain-error: legacy */ Error {
  /**
   * @param root - the configured session root the pass refused.
   * @param failures - every artifact that needs an operator decision.
   */
  constructor(readonly root: string, readonly failures: readonly VocabularyMigrationFailure[]) {
    super(describeFailures(root, failures))
    this.name = 'SessionVocabularyMigrationError'
  }
}

/**
 * Run the startup stored-event-type pass over one root.
 *
 * Ordering per affected log: write the byte-exact backup, rewrite the log, and
 * only then record the marker. Every step is idempotent, so a crash between them
 * re-runs the pass instead of losing a migration.
 * @param options - root, encoding, selected generations, vocabulary, and diagnostics sink.
 * @returns the pass outcome, including every migration it performed.
 * @throws {SessionVocabularyMigrationError} when a log is damaged, unreadable, or cannot be rewritten.
 */
export async function migrateStoredVocabulary(
  options: VocabularyMigrationOptions,
): Promise<VocabularyMigrationOutcome> {
  const reportPath = join(options.root, REPORT_FILENAME)
  const readOnly = process.env[VOCABULARY_MIGRATION_SKIP_ENV] === '1'
  if (readOnly) {
    options.logger.warn(
      `${NAME}: ${VOCABULARY_MIGRATION_SKIP_ENV}=1 skips every migration and refuses nothing; `
      + 'logs that do not decode are only classified so the listing can show them, and their bytes are left alone',
    )
    const unreadable: VocabularyLogUnreadable[] = []
    for (const generation of options.currentGenerations) {
      options.signal?.throwIfAborted()
      if (generation.sourceVersion !== SESSION_FORMAT_VERSION) continue
      const classification = await classifyOneLog(generation.sourcePath, options)
      if (classification !== undefined) unreadable.push(classification)
    }
    return { status: 'skipped', reportPath, migrated: [], quarantined: [], unreadable, refused: [] }
  }
  const fingerprint = vocabularyFingerprint(options.knownEventTypes)
  // An absent root holds no sessions and the backend creates it on first
  // materialization, so there is nothing to check and nowhere to record a run.
  if (!await directoryExists(options.root)) {
    return { status: 'scanned', reportPath, migrated: [], quarantined: [], unreadable: [], refused: [] }
  }
  const previous = await readReport(reportPath)
  if (previous !== undefined
    && previous.fingerprint === fingerprint
    && previous.formatVersion === SESSION_FORMAT_VERSION) {
    return {
      status: 'current',
      reportPath,
      migrated: [],
      quarantined: previous.runs.at(-1)?.quarantined ?? [],
      unreadable: previous.runs.at(-1)?.unreadable ?? [],
      refused: [],
    }
  }

  const failures: VocabularyMigrationFailure[] = []
  const migrated: VocabularyLogMigration[] = []
  const deferred: VocabularyLogDeferred[] = []
  const quarantined: VocabularyLogQuarantine[] = []
  const refused: VocabularyLogRefusal[] = []
  for (const generation of options.currentGenerations) {
    options.signal?.throwIfAborted()
    if (generation.sourceVersion !== SESSION_FORMAT_VERSION) continue
    const migration = await migrateOneLog(generation.sourcePath, options, failures, deferred, quarantined, refused)
    if (migration !== undefined) migrated.push(migration)
  }
  if (failures.length > 0) throw new SessionVocabularyMigrationError(options.root, failures)
  for (const entry of deferred) {
    options.logger.warn(
      `${NAME}: ${entry.path} is held by a live writer, so its stored event types are not checked yet; `
      + 'the pass runs again on the next start and migrates the log once the writer has closed it',
    )
  }

  const completedAt = new Date().toISOString()
  // A pass that deferred a live log is incomplete: leaving the marker unset is
  // what makes the next start retry, so the fingerprint only records a complete
  // classification of every current log.
  const marker = deferred.length === 0 && refused.length === 0 ? fingerprint : ''
  const report: VocabularyMigrationReport = {
    schemaVersion: 1,
    formatVersion: SESSION_FORMAT_VERSION,
    fingerprint: marker,
    completedAt,
    runs: [...(previous?.runs ?? []), { completedAt, fingerprint, migrated, deferred, quarantined, unreadable: [], refused }],
  }
  try {
    await writeReport(reportPath, report)
  } catch (error: unknown) {
    failures.push({
      path: reportPath,
      kind: 'unwritable-report',
      detail: `cannot record the migration marker: ${describeError(error)}`,
    })
    throw new SessionVocabularyMigrationError(options.root, failures)
  }
  if (refused.length > 0) {
    options.logger.warn(
      `${NAME}: refused ${refused.reduce((total, entry) => total + entry.types.reduce((sum, type) => sum + type.count, 0), 0)} `
      + `stored event(s) of types no released format generation declares in ${refused.length} session log(s); `
      + `the read path refuses those sessions until the writing build is used; report: ${reportPath}`,
    )
  }
  if (migrated.length > 0) {
    options.logger.warn(
      `${NAME}: marked ${migrated.reduce((total, entry) => total + entry.types.reduce((sum, type) => sum + type.count, 0), 0)} `
      + `stored event(s) of retired types as ignorable in ${migrated.length} session log(s); report: ${reportPath}; `
      + `backups: ${migrated.map(entry => entry.backupPath).join(', ')}`,
    )
  }
  return { status: 'scanned', reportPath, migrated, quarantined, unreadable: [], refused }
}

/**
 * Fingerprint the installed event vocabulary. The session format version alone
 * cannot identify the check: retiring a declared type at an unchanged version is
 * exactly the case this pass exists for.
 * @param knownEventTypes - event vocabulary this build declares.
 * @returns a stable hex digest over the format version and the sorted vocabulary.
 */
export function vocabularyFingerprint(knownEventTypes: ReadonlySet<string>): string {
  const digest = createHash('sha256')
  digest.update(String(SESSION_FORMAT_VERSION))
  for (const type of [...knownEventTypes].sort()) digest.update(`\u0000${type}`)
  return digest.digest('hex').slice(0, 16)
}

/** One decoded stored row: its exact bytes, envelope fields, and parsed record for rewriting. */
interface StoredRow {
  readonly line: Buffer
  readonly record: Record<string, unknown>
  readonly type: string
  readonly seq: number
  readonly ignorable: boolean
}

/** Decode refusal that names the session as soon as its header identified one. */
class LogDecodeError extends /* plain-error: legacy */ Error {
  constructor(message: string, readonly sessionId: string | undefined, options?: ErrorOptions) {
    super(message, options)
    this.name = 'LogDecodeError'
  }
}

/** One fully decoded current generation. */
interface DecodedLog {
  readonly sessionId: string
  readonly headerLine: Buffer
  readonly rows: readonly StoredRow[]
  /** Bytes dropped from an interrupted final record; zero for a clean log. */
  readonly droppedTailBytes: number
}

/**
 * Classify one current log without touching it: undefined when it decodes, or the
 * reason it does not. The escape hatch uses this so the listing can still show a
 * Session whose log this build cannot read.
 * @param path - the selected current generation.
 * @param options - root, encoding, and diagnostics sink.
 * @returns the unreadable classification, or undefined for a log that decodes.
 */
async function classifyOneLog(
  path: string,
  options: VocabularyMigrationOptions,
): Promise<VocabularyLogUnreadable | undefined> {
  let bytes: Buffer
  try {
    bytes = (await readStableJsonlFile(path, options.signal)).bytes
  } catch (error: unknown) {
    // The read-only classification cannot inspect a log it cannot read either, so
    // it reports the same way rather than refusing the launch.
    return { path, reason: `cannot read the log: ${describeError(error)}` }
  }
  try {
    await decodeLog(bytes, options.compression)
    return undefined
  } catch (error: unknown) {
    const sessionId = error instanceof LogDecodeError ? error.sessionId : undefined
    return { path, ...(sessionId === undefined ? {} : { sessionId }), reason: describeError(error) }
  }
}

/** Migrate one log when it holds a type this build does not declare. */
async function migrateOneLog(
  path: string,
  options: VocabularyMigrationOptions,
  failures: VocabularyMigrationFailure[],
  deferred: VocabularyLogDeferred[],
  quarantined: VocabularyLogQuarantine[],
  refused: VocabularyLogRefusal[],
): Promise<VocabularyLogMigration | undefined> {
  let bytes: Buffer
  try {
    bytes = (await readStableJsonlFile(path, options.signal)).bytes
  } catch (error: unknown) {
    if (isENOENT(error)) return undefined
    failures.push({ path, kind: 'unreadable-log', detail: describeError(error) })
    return undefined
  }
  options.signal?.throwIfAborted()

  let decoded: DecodedLog
  try {
    decoded = await decodeLog(bytes, options.compression)
  } catch (error: unknown) {
    const sessionId = error instanceof LogDecodeError ? error.sessionId : undefined
    const reason = describeError(error)
    // Damage is isolated rather than fatal: the log moves beside the Session with
    // its bytes intact, and the listing keeps showing the Session as unreadable.
    try {
      const quarantinePath = await quarantineLog(path, reason)
      quarantined.push({ path, quarantinePath, ...(sessionId === undefined ? {} : { sessionId }), reason })
      options.logger.warn(
        `${NAME}: ${path} does not decode and was moved to ${quarantinePath}; the Session stays listed as `
        + 'unreadable and nothing was deleted',
      )
    } catch (quarantineError: unknown) {
      failures.push({
        path,
        ...(sessionId === undefined ? {} : { sessionId }),
        kind: 'unreadable-log',
        detail: `the log does not decode (${reason}) and cannot be moved to ${QUARANTINE_DIRNAME}/: `
          + describeError(quarantineError),
      })
    }
    return undefined
  }

  const pending = new Set<number>()
  const byType = new Map<string, { count: number; firstSeq: number; lastSeq: number }>()
  const unknownByType = new Map<string, { count: number; firstSeq: number; lastSeq: number }>()
  for (const [index, row] of decoded.rows.entries()) {
    if (options.knownEventTypes.has(row.type) || row.ignorable) continue
    // Only a type an earlier generation actually declared is retired history;
    // one no generation declared came from a newer build and must stay fatal.
    if (!options.retiredEventTypes.has(row.type)) {
      const unknown = unknownByType.get(row.type)
      if (unknown === undefined) unknownByType.set(row.type, { count: 1, firstSeq: row.seq, lastSeq: row.seq })
      else {
        unknown.count += 1
        unknown.firstSeq = Math.min(unknown.firstSeq, row.seq)
        unknown.lastSeq = Math.max(unknown.lastSeq, row.seq)
      }
      continue
    }
    pending.add(index)
    const summary = byType.get(row.type)
    if (summary === undefined) byType.set(row.type, { count: 1, firstSeq: row.seq, lastSeq: row.seq })
    else {
      summary.count += 1
      summary.firstSeq = Math.min(summary.firstSeq, row.seq)
      summary.lastSeq = Math.max(summary.lastSeq, row.seq)
    }
  }
  if (unknownByType.size > 0) {
    refused.push({
      path,
      sessionId: decoded.sessionId,
      types: [...unknownByType.entries()]
        .map(([type, summary]) => ({ type, ...summary }))
        .sort((left, right) => left.type.localeCompare(right.type)),
    })
    return undefined
  }
  if (pending.size === 0) return undefined

  const types: VocabularyTypeMigration[] = [...byType.entries()]
    .map(([type, summary]) => ({ type, ...summary }))
    .sort((left, right) => left.type.localeCompare(right.type))
  const trigger = types[0]
  /* v8 ignore next -- pending.size > 0 guarantees at least one type summary. */
  if (trigger === undefined) throw /* plain-error: legacy */ new Error('stored vocabulary migration planned rows without a type')

  let held: boolean
  try {
    held = await isWriteLeaseHeld(dirname(path))
  } catch (error: unknown) {
    /* v8 ignore start -- an unreadable lock file is an external I/O fault; the Windows probe never opens one. */
    failures.push({
      path, sessionId: decoded.sessionId, eventType: trigger.type, seq: trigger.firstSeq, kind: 'unreadable-log',
      detail: `cannot tell whether a live writer owns this log: ${describeError(error)}`,
    })
    return undefined
    /* v8 ignore stop */
  }
  if (held) {
    deferred.push({ path })
    return undefined
  }

  let backupPath: string
  try {
    backupPath = await writeBackup(path, bytes)
  } catch (error: unknown) {
    failures.push({
      path, sessionId: decoded.sessionId, eventType: trigger.type, seq: trigger.firstSeq, kind: 'unwritable-log',
      detail: `cannot back up the log before rewriting it: ${describeError(error)}`,
    })
    return undefined
  }
  let migratedBytes: Buffer
  try {
    migratedBytes = await encodeMigratedLog(decoded, pending, options.compression)
  } catch (error: unknown) {
    /* v8 ignore start -- the encoder only fails on a codec fault no portable test can inject. */
    failures.push({
      path, sessionId: decoded.sessionId, eventType: trigger.type, seq: trigger.firstSeq, kind: 'unwritable-log', backupPath,
      detail: `cannot encode the migrated log: ${describeError(error)}`,
    })
    return undefined
    /* v8 ignore stop */
  }
  let verification: VocabularyRewriteVerification
  try {
    verification = await verifyMigratedLog(migratedBytes, decoded, pending, options.compression)
  } catch (error: unknown) {
    failures.push({
      path, sessionId: decoded.sessionId, eventType: trigger.type, seq: trigger.firstSeq, kind: 'unverified-rewrite', backupPath,
      detail: 'the rewritten log failed verification, so it was not published; restore the backup with a file copy over '
        + `${path} if the log itself needs to change: ${describeError(error)}`,
    })
    return undefined
  }
  try {
    await replaceFile(path, migratedBytes)
  } catch (error: unknown) {
    failures.push({
      path, sessionId: decoded.sessionId, eventType: trigger.type, seq: trigger.firstSeq, kind: 'unwritable-log', backupPath,
      detail: 'cannot publish the migrated log; the original bytes are in the backup, so restore it with a file copy '
        + `over ${path}: ${describeError(error)}`,
    })
    return undefined
  }
  if (decoded.droppedTailBytes > 0) {
    options.logger.warn(
      `${NAME}: session "${decoded.sessionId}" ended in an interrupted record; ${decoded.droppedTailBytes} incomplete `
      + 'byte(s) were dropped while marking retired event types as ignorable',
    )
  }
  return { sessionId: decoded.sessionId, path, backupPath, types, verification }
}

/**
 * Re-read the bytes about to replace a log and prove the rewrite kept the log
 * interpretable: the same session, the same number of rows, a contiguous seq
 * range, the marked rows carrying `ignorable`, and every other row byte for
 * byte identical to its input.
 * @param content - encoded replacement bytes.
 * @param original - the decoded source the bytes were produced from.
 * @param marked - row indexes this pass rewrote.
 * @param compression - physical encoding of `content`.
 * @returns the verified row counts recorded in the report.
 */
async function verifyMigratedLog(
  content: Buffer,
  original: DecodedLog,
  marked: ReadonlySet<number>,
  compression: JsonlCompression,
): Promise<VocabularyRewriteVerification> {
  const rewritten = await decodeLog(content, compression)
  /* v8 ignore next 2 -- the encoder re-emits the original header line, so the session cannot change. */
  if (rewritten.sessionId !== original.sessionId) {
    throw /* plain-error: legacy */ new Error(`rewritten log names session "${rewritten.sessionId}" instead of "${original.sessionId}"`)
  }
  /* v8 ignore next 2 -- the encoder emits exactly one row per input row. */
  if (rewritten.rows.length !== original.rows.length) {
    throw /* plain-error: legacy */ new Error(`rewritten log holds ${rewritten.rows.length} rows instead of ${original.rows.length}`)
  }
  let unchangedRows = 0
  for (const [index, row] of rewritten.rows.entries()) {
    const before = original.rows[index]
    /* v8 ignore next -- the row counts are equal, so the index always resolves. */
    if (before === undefined) throw /* plain-error: legacy */ new Error(`rewritten log lost row ${index}`)
    if (row.seq !== index) throw /* plain-error: legacy */ new Error(`rewritten log row ${index} carries seq ${row.seq}`)
    if (marked.has(index)) {
      /* v8 ignore next 2 -- the encoder sets the marker and keeps the type; a difference is an encoder defect. */
      if (!row.ignorable || row.type !== before.type) {
        throw /* plain-error: legacy */ new Error(`rewritten log row ${index} lost its ignorable marker or changed type`)
      }
      continue
    }
    /* v8 ignore next 2 -- the encoder copies unmarked rows verbatim; a difference is an encoder defect. */
    if (!row.line.equals(before.line)) throw /* plain-error: legacy */ new Error(`rewritten log row ${index} changed bytes`)
    unchangedRows += 1
  }
  return { rows: rewritten.rows.length, unchangedRows }
}

/** Read and validate the marker and report file, or report that none exists. */
async function readReport(path: string): Promise<VocabularyMigrationReport | undefined> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error: unknown) {
    if (isENOENT(error)) return undefined
    throw new SessionVocabularyMigrationError(dirname(path), [{
      path,
      kind: 'unreadable-report',
      detail: `cannot read the migration marker, so the pass cannot tell whether it already ran: ${describeError(error)}`,
    }])
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    // A partially written marker only means the last pass never completed; the
    // pass is idempotent, so re-running it is the recovery, not a silent skip.
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
  const candidate = parsed as Record<string, unknown>
  const fingerprint = candidate['fingerprint']
  const formatVersion = candidate['formatVersion']
  const completedAt = candidate['completedAt']
  if (typeof fingerprint !== 'string' || typeof formatVersion !== 'number'
    || typeof completedAt !== 'string') return undefined
  return {
    schemaVersion: 1,
    formatVersion,
    fingerprint,
    completedAt,
    runs: readRuns(candidate['runs']),
  }
}

/**
 * Keep the refusals of an earlier pass so an operator can find the sessions a
 * newer build left behind, and read them as an empty list when they are absent.
 * @param value - stored `refused` value.
 * @returns the stored refusals in log order.
 */
function readRefusedLogs(value: unknown): readonly VocabularyLogRefusal[] {
  if (!Array.isArray(value)) return []
  const refused: VocabularyLogRefusal[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    const path = record['path']
    if (typeof path !== 'string') continue
    const sessionId = record['sessionId']
    const types: VocabularyTypeRefusal[] = []
    if (Array.isArray(record['types'])) {
      for (const item of record['types']) {
        if (typeof item !== 'object' || item === null) continue
        const summary = item as Record<string, unknown>
        if (typeof summary['type'] !== 'string'
          || typeof summary['count'] !== 'number'
          || typeof summary['firstSeq'] !== 'number'
          || typeof summary['lastSeq'] !== 'number') continue
        types.push({
          type: summary['type'],
          count: summary['count'],
          firstSeq: summary['firstSeq'],
          lastSeq: summary['lastSeq'],
        })
      }
    }
    refused.push({ path, ...(typeof sessionId === 'string' ? { sessionId } : {}), types })
  }
  return refused
}

/** Keep the earlier passes of a well-formed report so their backup paths survive a later pass. */
function readRuns(value: unknown): readonly VocabularyMigrationRun[] {
  if (!Array.isArray(value)) return []
  const runs: VocabularyMigrationRun[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    const completedAt = record['completedAt']
    const fingerprint = record['fingerprint']
    if (typeof completedAt !== 'string' || typeof fingerprint !== 'string') continue
    runs.push({
      completedAt,
      fingerprint,
      migrated: readLogMigrations(record['migrated']),
      deferred: readDeferredLogs(record['deferred']),
      quarantined: readQuarantinedLogs(record['quarantined']),
      unreadable: readUnreadableLogs(record['unreadable']),
      refused: readRefusedLogs(record['refused']),
    })
  }
  return runs
}

/** Keep the deferred-log records of a well-formed run entry. */
function readDeferredLogs(value: unknown): readonly VocabularyLogDeferred[] {
  if (!Array.isArray(value)) return []
  const deferred: VocabularyLogDeferred[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    const path = record['path']
    if (typeof path !== 'string') continue
    deferred.push({ path })
  }
  return deferred
}

/** Keep the quarantined-log records of a well-formed run entry. */
function readQuarantinedLogs(value: unknown): readonly VocabularyLogQuarantine[] {
  if (!Array.isArray(value)) return []
  const quarantined: VocabularyLogQuarantine[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    const path = record['path']
    const quarantinePath = record['quarantinePath']
    const reason = record['reason']
    const sessionId = record['sessionId']
    if (typeof path !== 'string' || typeof quarantinePath !== 'string' || typeof reason !== 'string') continue
    quarantined.push({
      path,
      quarantinePath,
      reason,
      ...(typeof sessionId === 'string' ? { sessionId } : {}),
    })
  }
  return quarantined
}

/** Keep the unreadable-log records of a well-formed run entry. */
function readUnreadableLogs(value: unknown): readonly VocabularyLogUnreadable[] {
  if (!Array.isArray(value)) return []
  const unreadable: VocabularyLogUnreadable[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    const path = record['path']
    const reason = record['reason']
    const sessionId = record['sessionId']
    if (typeof path !== 'string' || typeof reason !== 'string') continue
    unreadable.push({ path, reason, ...(typeof sessionId === 'string' ? { sessionId } : {}) })
  }
  return unreadable
}


/** Keep the migration records of a well-formed run entry. */
function readLogMigrations(value: unknown): readonly VocabularyLogMigration[] {
  if (!Array.isArray(value)) return []
  const migrations: VocabularyLogMigration[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    const sessionId = record['sessionId']
    const path = record['path']
    const backupPath = record['backupPath']
    if (typeof sessionId !== 'string' || typeof path !== 'string' || typeof backupPath !== 'string') continue
    const verification = readVerification(record['verification'])
    if (verification === undefined) continue
    migrations.push({ sessionId, path, backupPath, types: readTypeMigrations(record['types']), verification })
  }
  return migrations
}

/** Keep a well-formed post-rewrite verification record. */
function readVerification(value: unknown): VocabularyRewriteVerification | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  const rows = record['rows']
  const unchangedRows = record['unchangedRows']
  if (typeof rows !== 'number' || typeof unchangedRows !== 'number') return undefined
  return { rows, unchangedRows }
}

/** Keep the type summaries of a well-formed migration record. */
function readTypeMigrations(value: unknown): readonly VocabularyTypeMigration[] {
  if (!Array.isArray(value)) return []
  const types: VocabularyTypeMigration[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    const type = record['type']
    const count = record['count']
    const firstSeq = record['firstSeq']
    const lastSeq = record['lastSeq']
    if (typeof type !== 'string' || typeof count !== 'number'
      || typeof firstSeq !== 'number' || typeof lastSeq !== 'number') continue
    types.push({ type, count, firstSeq, lastSeq })
  }
  return types
}

/** Write the marker and report durably; a crash only causes the next pass to re-run. */
async function writeReport(path: string, report: VocabularyMigrationReport): Promise<void> {
  const handle = await open(path, 'w', 0o600)
  try {
    await handle.writeFile(`${JSON.stringify(report, null, 2)}\n`)
    await handle.sync()
  } finally {
    await handle.close()
  }
}


/**
 * Move an undecodable log into the Session's quarantine directory without
 * deleting it, and record the reason beside the moved artifact.
 * @param path - the selected current generation that does not decode.
 * @param reason - operator-facing explanation written next to the artifact.
 * @returns the absolute path of the moved artifact.
 */
async function quarantineLog(path: string, reason: string): Promise<string> {
  const directory = join(dirname(path), QUARANTINE_DIRNAME)
  await mkdir(directory, { recursive: true })
  const quarantinePath = join(directory, `${basename(path)}.${backupTimestamp()}.rejected`)
  await rename(path, quarantinePath)
  const handle = await open(`${quarantinePath}.reason`, 'w', 0o600)
  try {
    await handle.writeFile(`${reason}\n`)
    await handle.sync()
  } finally {
    await handle.close()
  }
  return quarantinePath
}

/** Save the pre-migration bytes beside the log under a name generation discovery ignores. */
async function writeBackup(path: string, bytes: Buffer): Promise<string> {
  const backupPath = `${path}.${backupTimestamp()}.vocab-backup`
  const handle = await open(backupPath, 'wx', 0o600)
  let written = false
  try {
    await handle.writeFile(bytes)
    await handle.sync()
    written = true
  } finally {
    await handle.close()
    // A partial backup that an operator could mistake for restorable history is
    // worse than none; the log itself is untouched at this point.
    if (!written) {
      try {
        await rm(backupPath, { force: true })
      } catch (_unableToRemovePartialBackup) {
        // The log is untouched and the empty backup is inert.
      }
    }
  }
  return backupPath
}

/** Replace one log with its migrated bytes through a synced temporary file, so readers never see a partial log. */
async function replaceFile(path: string, content: Buffer): Promise<void> {
  const temp = join(dirname(path), `.${basename(path)}.${randomBytes(6).toString('hex')}.tmp`)
  const handle = await open(temp, 'wx', 0o600)
  try {
    await handle.writeFile(content)
    await handle.sync()
  } finally {
    await handle.close()
  }
  // A failed rename leaves one inert dotfile beside the log, and the caller
  // reports the failure; the log itself is untouched.
  await rename(temp, path)
}

/** Encode the header plus every row, replacing only the rows this pass marked ignorable. */
async function encodeMigratedLog(
  decoded: DecodedLog,
  marked: ReadonlySet<number>,
  compression: JsonlCompression,
): Promise<Buffer> {
  const parts: Buffer[] = []
  for (const [index, row] of decoded.rows.entries()) {
    parts.push(marked.has(index) ? Buffer.from(JSON.stringify({ ...row.record, ignorable: true })) : row.line)
    parts.push(NEWLINE_BYTES)
  }
  const body = Buffer.concat(parts)
  if (compression === 'none') return Buffer.concat([decoded.headerLine, body])
  const headerFrame = await compressZstdFrame(decoded.headerLine)
  return Buffer.concat([headerFrame, await compressZstdFrame(body)])
}

/** Decode one artifact into its header, rows, and any interrupted tail. */
async function decodeLog(bytes: Buffer, compression: JsonlCompression): Promise<DecodedLog> {
  if (compression === 'none') {
    const headerEnd = bytes.indexOf(NEWLINE)
    if (headerEnd === -1) throw new LogDecodeError('empty or header-less session log', undefined)
    return finishDecode(bytes.subarray(0, headerEnd + 1), bytes.subarray(headerEnd + 1), true)
  }
  const { frames, tornStart } = scanZstdFrames(bytes)
  if (frames.length === 0) throw new LogDecodeError('empty or header-less Zstandard session log', undefined)
  const decoder = createZstdFrameDecoder()
  const plaintexts: Buffer[] = []
  try {
    for (const plaintext of decoder.decode(bytes, frames)) plaintexts.push(Buffer.from(plaintext))
  } finally {
    decoder.close()
  }
  const headerFrame = plaintexts[0]
  /* v8 ignore next -- a non-empty complete frame list always yields one header frame. */
  if (headerFrame === undefined) throw new LogDecodeError('empty or header-less Zstandard session log', undefined)
  if (headerFrame.length === 0 || headerFrame.at(-1) !== NEWLINE
    || headerFrame.indexOf(NEWLINE) !== headerFrame.length - 1) {
    throw new LogDecodeError('corrupt Zstandard session log: first frame is not exactly one header line', undefined)
  }
  let body = Buffer.concat(plaintexts.slice(1))
  if (tornStart !== undefined) {
    try {
      body = Buffer.concat([body, await decompressZstdPrefix(bytes.subarray(tornStart))])
    } catch (_tornTail: unknown) {
      // An interrupted final frame can yield no plaintext at all; the complete
      // frames before it remain authoritative, exactly as the reader treats them.
    }
  }
  return finishDecode(headerFrame, body, tornStart !== undefined)
}

/** Split the body into complete rows and decode them. */
function finishDecode(headerLine: Buffer, body: Buffer, allowTornTail: boolean): DecodedLog {
  let header: unknown
  try {
    header = JSON.parse(headerLine.subarray(0, -1).toString('utf8'))
  } catch {
    throw new LogDecodeError('corrupt session log: header line is not valid JSON', undefined)
  }
  if (typeof header !== 'object' || header === null || Array.isArray(header)) {
    throw new LogDecodeError('corrupt session log: header line is not a session header', undefined)
  }
  const sessionId = (header as Record<string, unknown>)['id']
  if (typeof sessionId !== 'string' || sessionId.length === 0) {
    throw new LogDecodeError('corrupt session log: header line does not name a session', undefined)
  }
  try {
    const { lines, droppedTailBytes } = splitRows(body, allowTornTail)
    const rows = lines.map((line, index) => parseRow(line, index + 2))
    return { sessionId, headerLine: Buffer.from(headerLine), rows, droppedTailBytes }
  } catch (error: unknown) {
    throw new LogDecodeError(describeError(error), sessionId, { cause: error })
  }
}

/**
 * Whether a live writer currently owns this session directory's write lease.
 * The write path's own arbiter answers it: a missing POSIX lock file proves no
 * writer ever materialized a log here, because releasing a lease never removes
 * that file; an existing file is probed with the same non-blocking exclusive
 * lock, and the Windows semaphore is taken and dropped. Probing never writes.
 * @param dir - the session's artifact directory.
 * @returns whether another holder keeps the lock.
 */
async function isWriteLeaseHeld(dir: string): Promise<boolean> {
  const path = join(dir, LEASE_FILENAME)
  /* v8 ignore start -- native Windows coverage exercises this platform branch; Linux covers the POSIX peer */
  if (process.platform === 'win32') {
    let handle: number
    try {
      handle = await acquireLockHandleWin32(path)
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException | null)?.code === 'EBUSY') return true
      throw error
    }
    await releaseLockHandleWin32(handle)
    return false
  }
  /* v8 ignore stop */
  let handle: FileHandle
  try {
    handle = await open(path, 'r')
  } catch (error: unknown) {
    if (isENOENT(error)) return false
    throw error
  }
  try {
    try {
      await tryLockExclusive(handle.fd)
      return false
    } catch (error: unknown) {
      if (isLockContention(error)) return true
      throw error
    }
  } finally {
    // Closing the descriptor drops the probe's own lock, if it took one.
    await handle.close()
  }
}

/** Whether a flock failure means another descriptor holds the lock. */
function isLockContention(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  // flock(2) reports EAGAIN; some libcs spell it EWOULDBLOCK.
  return code === 'EAGAIN' || code === 'EWOULDBLOCK'
}

/**
 * Split committed JSONL rows, keeping only complete newline-terminated records.
 * An interrupted final record is dropped only where the caller established a
 * torn tail; otherwise a committed record without its newline is damage.
 * @param body - plaintext after the header line.
 * @param allowTornTail - whether an incomplete final record may be dropped.
 * @returns complete row bytes and the dropped byte count.
 */
function splitRows(body: Buffer, allowTornTail: boolean): { lines: Buffer[]; droppedTailBytes: number } {
  if (body.length === 0) return { lines: [], droppedTailBytes: 0 }
  let end = body.length
  let droppedTailBytes = 0
  if (body[end - 1] !== NEWLINE) {
    if (!allowTornTail) throw /* plain-error: legacy */ new Error('corrupt session log: committed event is missing its newline terminator')
    end = body.lastIndexOf(NEWLINE) + 1
    droppedTailBytes = body.length - end
  }
  const lines: Buffer[] = []
  let start = 0
  for (let index = 0; index < end; index += 1) {
    if (body[index] !== NEWLINE) continue
    lines.push(body.subarray(start, index))
    start = index + 1
  }
  return { lines, droppedTailBytes }
}

/** Decode one stored row's envelope fields and keep its exact bytes. */
function parseRow(line: Buffer, lineNumber: number): StoredRow {
  let parsed: unknown
  try {
    parsed = JSON.parse(line.toString('utf8'))
  } catch (error: unknown) {
    throw /* plain-error: legacy */ new Error(`corrupt session log: unparsable committed event at line ${lineNumber}`, { cause: error })
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw /* plain-error: legacy */ new Error(`corrupt session log: committed event at line ${lineNumber} is not a JSON object`)
  }
  const record = parsed as Record<string, unknown>
  const type = record['type']
  if (typeof type !== 'string') {
    throw /* plain-error: legacy */ new Error(`corrupt session log: committed event at line ${lineNumber} has no type`)
  }
  const seq = record['seq']
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) {
    throw /* plain-error: legacy */ new Error(`corrupt session log: committed event at line ${lineNumber} has no valid seq`)
  }
  return { line, record, type, seq, ignorable: record['ignorable'] === true }
}

/** One-line-per-artifact refusal text: every failure, its recovery, and the escape hatch. */
function describeFailures(root: string, failures: readonly VocabularyMigrationFailure[]): string {
  const lines = failures.map((failure) => {
    const subject = failure.sessionId === undefined ? 'log' : `session "${failure.sessionId}"`
    const stored = failure.eventType === undefined || failure.seq === undefined
      ? ''
      : ` [event type "${failure.eventType}" at seq ${failure.seq}]`
    const backup = failure.backupPath === undefined ? '' : ` [backup: ${failure.backupPath}]`
    return `- ${subject} (${failure.path}): ${failure.kind}: ${failure.detail}${stored}${backup}`
  })
  const backups = failures.flatMap(failure => failure.backupPath ?? [])
  return [
    `stored session event-type check refused to start on ${root}: `
    + `${failures.length} artifact(s) need an operator decision before this build can open them.`,
    ...lines,
    ...backups.length === 0
      ? []
      : [`Restore a migrated log from its backup by copying the backup over the log path: ${backups.join(', ')}.`],
    'Recovery: repair or move the artifacts above, then start again. To start once without this check, set '
    + `${VOCABULARY_MIGRATION_SKIP_ENV}=1.`,
  ].join('\n')
}

/** ISO 8601 basic UTC stamp usable inside a filename. */
function backupTimestamp(): string {
  return new Date().toISOString().replaceAll('-', '').replaceAll(':', '').replace(/\.\d+Z$/u, 'Z')
}

/** Stable text for a thrown value. */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Whether `root` exists as a directory; every failure other than absence surfaces. */
async function directoryExists(root: string): Promise<boolean> {
  try {
    return (await stat(root)).isDirectory()
  } catch (error: unknown) {
    if (isENOENT(error)) return false
    /* v8 ignore next -- a root that exists but cannot be stat'ed is an external I/O fault. */
    throw error
  }
}

/** Whether a filesystem error means absence; every other failure must surface. */
function isENOENT(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}
