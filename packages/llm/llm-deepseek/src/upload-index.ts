/** Durable DeepSeek attachment-to-file-id index. @module dsh-llm-deepseek/upload-index */

import { createHash } from 'node:crypto'
import { readFile, mkdir, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AttachmentId, ImageVariantId as ImageVariantIdType } from '@deepseek-ai/dsh-attachment/types'
import type { DeepSeekFileId as DeepSeekFileIdType, DeepSeekFileScope as DeepSeekFileScopeType } from './file-id.ts'

/** One durable remote upload mapping. Unix times are milliseconds. */
export interface DeepSeekUploadRecord {
  scope: DeepSeekFileScopeType
  /** Provider-independent normalized attachment from which the uploaded request version was derived. */
  attachmentId: AttachmentId
  /** Complete request transformation identity, including route budgets and encoder parameters. */
  variantId: ImageVariantIdType
  fileId: DeepSeekFileIdType
  bytes: number
  createdAt: number
  expiresAt: number
}

interface StoredIndex {
  formatVersion: 3
  records: DeepSeekUploadRecord[]
}

type UploadIndexFailure = 'corrupt' | 'unsupported-version'

/** A persisted upload index that cannot be used as written. */
export class UploadIndexError extends /* plain-error: legacy */ Error {
  override readonly name = 'UploadIndexError'

  /**
   * @param path - exact index file that failed.
   * @param kind - whether the bytes are damaged or belong to a newer format.
   * @param offset - byte offset of the failing evidence in the stored text.
   * @param detail - concrete parser or validator message.
   */
  constructor(
    readonly path: string,
    readonly kind: UploadIndexFailure,
    readonly offset: number,
    detail: string,
  ) {
    super(kind === 'unsupported-version'
      ? `llm-deepseek: upload index at "${path}" uses a newer format (byte ${String(offset)}): ${detail}`
      : `llm-deepseek: upload index at "${path}" is corrupt (byte ${String(offset)}): ${detail}`)
  }

  /** Whether an explicit rebuild may replace the damaged file; a newer format is owned by another build. */
  get rebuildable(): boolean {
    return this.kind === 'corrupt'
  }
}

/** Internal refusal with the storage-independent coordinates the public error reports. */
class InvalidUploadIndexError extends /* plain-error: legacy */ Error {
  constructor(
    message: string,
    readonly offset: number,
    readonly entryCount: number,
    readonly kind: UploadIndexFailure = 'corrupt',
    options?: ErrorOptions,
  ) {
    super(message, options)
  }
}

/** Candidate commit outcome when another process already published a reusable upload. */
export interface UploadIndexCommit {
  record: DeepSeekUploadRecord
  accepted: boolean
}

/** Result of one explicit rebuild of a damaged index file. */
export interface UploadIndexRebuild {
  /** Quarantined copy of the damaged bytes; undefined when the file was already absent. */
  quarantinedPath: string | undefined
  /** Record entries detected in the damaged file, each of which the empty index no longer maps. */
  lostEntries: number
}

/**
 * Derive a non-secret stable index namespace without persisting or logging authentication headers.
 * @param baseURL - normalized provider endpoint namespace.
 * @param credentials - serialized authentication headers used only as hash input.
 * @returns branded SHA-256 namespace digest.
 */
export function deepSeekFileScope(baseURL: string, credentials: string): DeepSeekFileScopeType {
  const digest = createHash('sha256')
    .update(baseURL.replace(/\/+$/u, ''))
    .update('\0')
    .update(credentials)
    .digest('hex')
  return brandString<DeepSeekFileScopeType>(digest)
}

function absent(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

/**
 * Locate the first byte a JSON syntax error names. V8 reports a position for most syntax
 * errors; when it reports only the quoted remainder, that remainder's first occurrence is
 * the same offset.
 * @param text - the document that failed to parse.
 * @param error - the caught `JSON.parse` failure.
 * @returns a zero-based byte offset into `text`.
 */
function jsonErrorOffset(text: string, error: unknown): number {
  const message = error instanceof Error ? error.message : String(error)
  const position = /position (\d+)/u.exec(message)
  if (position !== null) return Number(position[1])
  const quoted = /"([^"]*)"/u.exec(message)
  if (quoted !== null) {
    const index = text.indexOf(quoted[1] as string)
    if (index !== -1) return index
  }
  return 0
}

/** Byte offset of the `index`-th occurrence of `needle`, or 0 when fewer occur. */
function occurrenceOffset(text: string, needle: string, index: number): number {
  let from = 0
  for (let seen = 0; seen <= index; seen += 1) {
    const found = text.indexOf(needle, from)
    if (found === -1) return 0
    if (seen === index) return found
    from = found + needle.length
  }
  return 0
}

/** Count record entries in damaged or valid text without trusting its structure. */
function countEntries(value: unknown, text: string): number {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const records = (value as { records?: unknown }).records
    if (Array.isArray(records)) return records.length
  }
  let count = 0
  for (let from = 0; ;) {
    const found = text.indexOf('"variantId"', from)
    if (found === -1) return count
    count += 1
    from = found + '"variantId"'.length
  }
}

function parseRecord(value: unknown, text: string, index: number): DeepSeekUploadRecord {
  const offset = occurrenceOffset(text, '"variantId"', index)
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new InvalidUploadIndexError('upload index contains a non-object record', offset, index + 1)
  }
  const record = value as Record<string, unknown>
  if (typeof record.scope !== 'string' || !/^[0-9a-f]{64}$/u.test(record.scope)
    || typeof record.attachmentId !== 'string' || !/^sha256:[0-9a-f]{64}$/u.test(record.attachmentId)
    || typeof record.variantId !== 'string' || !/^sha256:[0-9a-f]{64}$/u.test(record.variantId)
    || typeof record.fileId !== 'string' || record.fileId.length === 0
    || !Number.isSafeInteger(record.bytes) || (record.bytes as number) < 0
    || !Number.isSafeInteger(record.createdAt) || (record.createdAt as number) < 0
    || !Number.isSafeInteger(record.expiresAt) || (record.expiresAt as number) < 0) {
    throw new InvalidUploadIndexError('upload index contains an invalid record', offset, index + 1)
  }
  return {
    scope: brandString<DeepSeekFileScopeType>(record.scope),
    attachmentId: record.attachmentId as AttachmentId,
    variantId: brandString<ImageVariantIdType>(record.variantId),
    fileId: brandString<DeepSeekFileIdType>(record.fileId),
    bytes: record.bytes as number,
    createdAt: record.createdAt as number,
    expiresAt: record.expiresAt as number,
  }
}

function parseIndex(text: string): StoredIndex {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error: unknown) {
    throw new InvalidUploadIndexError('upload index is not valid JSON', jsonErrorOffset(text, error), 0, 'corrupt', { cause: error })
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new InvalidUploadIndexError('upload index is not an object', 0, countEntries(value, text))
  }
  const index = value as { formatVersion?: unknown; records?: unknown }
  if (typeof index.formatVersion === 'number' && index.formatVersion > 3) {
    throw new InvalidUploadIndexError(
      `stored format v${String(index.formatVersion)} is newer than supported v3`,
      occurrenceOffset(text, '"formatVersion"', 0),
      countEntries(value, text),
      'unsupported-version',
    )
  }
  if (index.formatVersion !== 3 || !Array.isArray(index.records)) {
    throw new InvalidUploadIndexError(
      'upload index is not a v3 record array',
      occurrenceOffset(text, '"formatVersion"', 0),
      countEntries(value, text),
    )
  }
  const records = index.records.map((record, entry) => parseRecord(record, text, entry))
  const keys = new Set<string>()
  for (const [entry, record] of records.entries()) {
    const key = `${record.scope}\0${record.variantId}`
    if (keys.has(key)) {
      throw new InvalidUploadIndexError(
        'upload index contains duplicate mappings',
        occurrenceOffset(text, '"variantId"', entry),
        records.length,
      )
    }
    keys.add(key)
  }
  return { formatVersion: 3, records }
}

function reusable(record: DeepSeekUploadRecord, now: number, refreshMarginMs: number): boolean {
  return record.expiresAt - now > refreshMarginMs
}

/** Atomic local index shared by every DeepSeek session in this DSH home. */
export class DeepSeekUploadIndex {
  /** Absolute owner-private JSON index path. */
  readonly path: string

  /**
   * @param path - explicit test path; omission uses `DSH_HOME/llm-deepseek/files-v3.json`.
   */
  constructor(path = join(resolveDshHome(), 'llm-deepseek', 'files-v3.json')) {
    this.path = path
  }

  /**
   * Read the index, or report why its bytes cannot be used. Absence is the only failure
   * that yields an empty index; damaged bytes and newer formats are reported.
   * @param signal - cancellation of the read.
   * @returns the validated v3 index.
   * @throws {@link UploadIndexError} for damaged bytes or a newer stored format.
   */
  private async load(signal?: AbortSignal): Promise<StoredIndex> {
    let text: string
    try {
      text = await readFile(this.path, { encoding: 'utf8', signal })
    } catch (error: unknown) {
      if (absent(error)) return { formatVersion: 3, records: [] }
      throw error
    }
    try {
      return parseIndex(text)
    } catch (error: unknown) {
      if (error instanceof InvalidUploadIndexError) {
        throw new UploadIndexError(this.path, error.kind, error.offset, error.message)
      }
      throw error
    }
  }

  private async save(index: StoredIndex): Promise<void> {
    await writeFileAtomic(this.path, `${JSON.stringify(index, undefined, 2)}\n`, {
      mode: 0o600,
      dirMode: 0o700,
    })
  }

  /**
   * Quarantine a damaged index and start from an empty one. This is the only operation
   * that discards stored mappings, so it is explicit and reports how many were present.
   * The damaged bytes are renamed beside the index and never deleted by this call.
   * @param signal - cancellation of the read.
   * @returns the quarantine path and the number of record entries the damaged file held.
   * @throws {@link UploadIndexError} when the file is absent or a newer format owns it; a
   *   valid file is never quarantined.
   */
  async rebuild(signal?: AbortSignal): Promise<UploadIndexRebuild> {
    let text: string
    try {
      text = await readFile(this.path, { encoding: 'utf8', signal })
    } catch (error: unknown) {
      if (absent(error)) return { quarantinedPath: undefined, lostEntries: 0 }
      throw error
    }
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      /* The damaged bytes still carry every complete record marker; count those. */
      value = undefined
    }
    if (value !== undefined) {
      const failure = (() => {
        try {
          parseIndex(text)
          return undefined
        } catch (error: unknown) {
          return error instanceof InvalidUploadIndexError ? error : undefined
        }
      })()
      if (failure === undefined) {
        throw /* plain-error: legacy */ new Error(`llm-deepseek: upload index at "${this.path}" is valid; refusing to rebuild it`)
      }
      if (failure.kind === 'unsupported-version') {
        throw new UploadIndexError(this.path, failure.kind, failure.offset, failure.message)
      }
    }
    const lostEntries = countEntries(value, text)
    const quarantinedPath = `${this.path}.corrupt-${String(Date.now())}`
    await rename(this.path, quarantinedPath)
    return { quarantinedPath, lostEntries }
  }

  /**
   * Read one reusable mapping.
   * @param scope - endpoint/API-key namespace.
   * @param variantId - complete request-image transformation identity.
   * @param now - current Unix time in milliseconds.
   * @param refreshMarginMs - remaining lifetime below which a mapping is not reused.
   * @param signal - cancellation of the index read.
   * @returns the mapping when it has enough lifetime remaining.
   * @throws {@link UploadIndexError} when the stored index cannot be used.
   */
  async get(
    scope: DeepSeekFileScopeType,
    variantId: ImageVariantIdType,
    now: number,
    refreshMarginMs: number,
    signal?: AbortSignal,
  ): Promise<DeepSeekUploadRecord | undefined> {
    const record = (await this.load(signal)).records.find(candidate => (
      candidate.scope === scope && candidate.variantId === variantId
    ))
    return record !== undefined && reusable(record, now, refreshMarginMs) ? record : undefined
  }

  /**
   * Publish a completed upload unless another process already published a reusable mapping.
   * @param candidate - completed remote upload.
   * @param now - current Unix time in milliseconds.
   * @param refreshMarginMs - minimum reusable remaining lifetime.
   * @returns the winning record and whether the candidate entered the index.
   * @throws {@link UploadIndexError} when the stored index cannot be used; a damaged index
   *   is never overwritten by this call.
   */
  async commit(
    candidate: DeepSeekUploadRecord,
    now: number,
    refreshMarginMs: number,
  ): Promise<UploadIndexCommit> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 })
    return withFileLock(this.path, async () => {
      const index = await this.load()
      const existing = index.records.find(record => (
        record.scope === candidate.scope
        && record.variantId === candidate.variantId
        && reusable(record, now, refreshMarginMs)
      ))
      if (existing !== undefined) return { record: existing, accepted: false }
      const records = index.records.filter(record => (
        reusable(record, now, refreshMarginMs)
        && !(record.scope === candidate.scope && record.variantId === candidate.variantId)
      ))
      records.push(candidate)
      await this.save({ formatVersion: 3, records })
      return { record: candidate, accepted: true }
    })
  }

  /**
   * Remove exact mappings in one locked rewrite without deleting concurrently installed successors.
   * @param scope - endpoint/API-key namespace.
   * @param generations - exact remote generations being invalidated; pairs absent from the index are ignored.
   * @throws {@link UploadIndexError} when the stored index cannot be used.
   */
  async remove(
    scope: DeepSeekFileScopeType,
    generations: readonly Pick<DeepSeekUploadRecord, 'variantId' | 'fileId'>[],
  ): Promise<void> {
    const invalidated = new Set(generations.map(generation => `${generation.variantId}\0${generation.fileId}`))
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 })
    await withFileLock(this.path, async () => {
      const index = await this.load()
      const records = index.records.filter(record => !(
        record.scope === scope && invalidated.has(`${record.variantId}\0${record.fileId}`)
      ))
      if (records.length !== index.records.length) await this.save({ formatVersion: 3, records })
    })
  }

  /**
   * Remove every local mapping for one remote namespace.
   * @param scope - endpoint/API-key namespace.
   * @throws {@link UploadIndexError} when the stored index cannot be used.
   */
  async clear(scope: DeepSeekFileScopeType): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 })
    await withFileLock(this.path, async () => {
      const index = await this.load()
      const records = index.records.filter(record => record.scope !== scope)
      if (records.length !== index.records.length) await this.save({ formatVersion: 3, records })
    })
  }
}
