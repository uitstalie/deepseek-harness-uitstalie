/**
 * Learned questioning heuristics and the read-only verdict checker.
 *
 * The checker classifies one user message as `answer`, `clarify`, or `act`
 * without writing the Session, changing another tool, or touching stored
 * entries. Enabled heuristics are consulted newest first and supply the
 * verdict they recorded; the generic fallback then separates a greeting, a
 * message naming a concrete object, a short topic of at most
 * {@link SHORT_REQUEST_LIMIT} characters, and everything else.
 *
 * Entries live in one user-level JSON document, read and written through the
 * Harness home so the model's learned preferences apply across processes,
 * Sessions, and workspaces. Writes replace the document atomically and hold
 * the cross-process writer lock around the read-modify-write cycle.
 * @module @deepseek-ai/dsh-agent-loop/intent-heuristics
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { writeFileAtomic, withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { dshPath } from '@deepseek-ai/dsh-home-paths'

/** Document version this build reads and writes. */
export const INTENT_HEURISTICS_SCHEMA_VERSION = 1

/** Longest message still treated as a short topic rather than an explicit command. */
export const SHORT_REQUEST_LIMIT = 24

/** Verdict one message receives. */
export type IntentVerdict = 'answer' | 'clarify' | 'act'

/** Every verdict, in declaration order. */
export const INTENT_VERDICTS: readonly IntentVerdict[] = ['answer', 'clarify', 'act']

/** How an entry recognizes its situation. */
export type HeuristicMatchKind = 'contains' | 'regex'

/** Every match kind, in declaration order. */
export const HEURISTIC_MATCH_KINDS: readonly HeuristicMatchKind[] = ['contains', 'regex']

/** One match expression. */
export interface IntentHeuristicMatch {
  /** Whether the pattern is a literal substring or a regular expression. */
  readonly kind: HeuristicMatchKind
  /** Literal substring for `contains`; source text for `regex`. */
  readonly pattern: string
}

/** One learned questioning heuristic. */
export interface IntentHeuristic {
  /** Stable identifier, unique within the store. */
  readonly id: string
  /** How the message is recognized. */
  readonly match: IntentHeuristicMatch
  /** Verdict this situation receives; omission leaves the generic fallback in charge. */
  readonly verdict?: IntentVerdict
  /** Work to finish before asking: read the workspace, the history, or a named document. */
  readonly before: string[]
  /** The question this situation calls for. */
  readonly ask: string
  /** What not to ask in this situation. */
  readonly avoid: string
  /** Why the entry exists, naming the observed instance. */
  readonly reason: string
  /** Example messages that belong to this situation. */
  readonly examples: string[]
  /** Where the entry came from, such as `agent` or a user correction. */
  readonly source: string
  /** ISO timestamp of the insertion. */
  readonly createdAt: string
  /** Matches recorded by a writer; the read-only checker never increments it. */
  readonly hits: number
  /** Whether the entry is excluded from matching. */
  readonly disabled: boolean
}

/** Outcome of one read-only classification. */
export interface IntentCheckResult {
  /** What to do with the message. */
  readonly verdict: IntentVerdict
  /** Dimensions still missing, or the pre-ask work and question a matched entry records. */
  readonly missing: string[]
  /** Identifiers of every enabled heuristic the message matched, newest first. */
  readonly matched: string[]
}

/** Mutation input for {@link runIntentHeuristicAction}. */
export interface IntentHeuristicActionInput {
  /** `list` reads; the other actions replace the stored document. */
  readonly action: 'add' | 'list' | 'disable' | 'enable'
  /** Entry to insert, or identifier of the entry to enable or disable. */
  readonly id?: string
  /** Literal substring or regular-expression source, required by `add`. */
  readonly match?: string
  /** Match kind for `add`; defaults to `contains`. */
  readonly matchKind?: HeuristicMatchKind
  /** Verdict for `add`; omission leaves the generic fallback in charge. */
  readonly verdict?: IntentVerdict
  /** Work to finish before asking. */
  readonly before?: readonly string[]
  /** The question the situation calls for, required by `add`. */
  readonly ask?: string
  /** What not to ask. */
  readonly avoid?: string
  /** Why the entry exists, naming the observed instance, required by `add`. */
  readonly reason?: string
  /** Example messages that belong to the situation. */
  readonly examples?: readonly string[]
  /** Where the entry came from; defaults to `agent`. */
  readonly source?: string
}

/** Result of one {@link runIntentHeuristicAction} call. */
export interface IntentHeuristicActionResult {
  /** Action that ran. */
  readonly action: 'add' | 'list' | 'disable' | 'enable'
  /** Document the action read or wrote. */
  readonly path: string
  /** Every entry for `list`, otherwise the affected entry. */
  readonly heuristics: IntentHeuristic[]
}

/** Path of the user-level heuristic document. */
export function intentHeuristicsPath(): string {
  return dshPath('data', 'agent-loop', 'intent-heuristics.json')
}

/**
 * Classify one user message against the enabled heuristics and the generic fallback.
 * @param text - user message text; surrounding whitespace is ignored.
 * @param heuristics - stored entries in insertion order.
 * @returns the verdict, the missing dimensions or pre-ask work, and the matched entry identifiers.
 */
export function checkIntent(text: string, heuristics: readonly IntentHeuristic[]): IntentCheckResult {
  const trimmed = text.trim()
  if (trimmed === '') return { verdict: 'answer', missing: [], matched: [] }
  const matched = heuristics.filter(entry => !entry.disabled && matches(entry.match, trimmed)).reverse()
  const chosen = matched.find(entry => entry.verdict !== undefined)
  const matchedIds = matched.map(entry => entry.id)
  if (chosen?.verdict !== undefined) {
    return {
      verdict: chosen.verdict,
      missing: chosen.verdict === 'clarify' ? clarifyMissing(chosen) : [],
      matched: matchedIds,
    }
  }
  const verdict = genericVerdict(trimmed)
  return {
    verdict,
    missing: verdict === 'clarify' ? ['deliverable', 'target'] : [],
    matched: matchedIds,
  }
}

/**
 * Read every stored heuristic.
 * @param path - document path; defaults to {@link intentHeuristicsPath}.
 * @returns the entries in insertion order; an absent document reads as empty.
 * @throws {HarnessError} `INTENT_HEURISTICS_READ` when the document cannot be read,
 * `INTENT_HEURISTICS_INVALID` when its content is malformed, and
 * `INTENT_HEURISTICS_VERSION` when it was written by another schema version.
 */
export async function loadIntentHeuristics(path: string = intentHeuristicsPath()): Promise<readonly IntentHeuristic[]> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw new HarnessError(`intent heuristics: cannot read ${path}`, 'INTENT_HEURISTICS_READ', { cause: error })
  }
  return parseDocument(text, path)
}

/**
 * Run one list or mutation action against the user-level document.
 * @param input - action and its fields.
 * @param path - document path; defaults to {@link intentHeuristicsPath}.
 * @param signal - caller cancellation for the writer-lock wait and file operations.
 * @returns the affected entries.
 * @throws {HarnessError} when the document is unreadable, malformed, of another
 * schema version, or the action names an unknown or duplicate entry.
 */
export async function runIntentHeuristicAction(
  input: IntentHeuristicActionInput,
  path: string = intentHeuristicsPath(),
  signal?: AbortSignal,
): Promise<IntentHeuristicActionResult> {
  if (input.action === 'list') {
    const heuristics = await loadIntentHeuristics(path)
    return { action: input.action, path, heuristics: [...heuristics].reverse() }
  }
  const action = input.action
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  return withFileLock(path, async (): Promise<IntentHeuristicActionResult> => {
    const heuristics = await loadIntentHeuristics(path)
    switch (action) {
      case 'add': {
        const entry = buildEntry(input, heuristics, path)
        await writeDocument(path, [...heuristics, entry])
        return { action, path, heuristics: [entry] }
      }
      case 'disable':
      case 'enable': {
        const id = input.id?.trim()
        if (id === undefined || id === '') throw invalid('id is required for disable and enable', path)
        const index = heuristics.findIndex(entry => entry.id === id)
        const existing = heuristics[index]
        if (existing === undefined) throw invalid(`no heuristic has id "${id}"`, path)
        const updated: IntentHeuristic = { ...existing, disabled: action === 'disable' }
        const next = heuristics.map((entry, position) => position === index ? updated : entry)
        await writeDocument(path, next)
        return { action, path, heuristics: [updated] }
      }
    }
  }, signal === undefined ? {} : { signal })
}

/** Whether one match expression recognizes the message. */
function matches(match: IntentHeuristicMatch, text: string): boolean {
  if (match.kind === 'contains') return text.toLowerCase().includes(match.pattern.toLowerCase())
  return new RegExp(match.pattern, 'iu').test(text)
}

/** The pre-ask work and question a matched clarifying entry records. */
function clarifyMissing(entry: IntentHeuristic): string[] {
  const missing = entry.before.map(step => step.trim()).filter(step => step !== '')
  const ask = entry.ask.trim()
  if (ask !== '' && !missing.includes(ask)) missing.push(ask)
  return missing
}

/** Classify a message no enabled heuristic claimed. */
function genericVerdict(trimmed: string): IntentVerdict {
  if (GREETING.test(trimmed)) return 'answer'
  if (hasExplicitObject(trimmed)) return 'act'
  return Array.from(trimmed).length <= SHORT_REQUEST_LIMIT ? 'clarify' : 'act'
}

/** Whether the message names a concrete object to act on. */
function hasExplicitObject(text: string): boolean {
  return PATH_OR_EXTENSION.test(text) || NAMED_TARGET.test(text) || CAPITALIZED_NAME.test(text)
}

/** A complete greeting or acknowledgement with no topic. */
const GREETING = /^(?:hi|hello|hey|你好|您好|在吗|谢谢|多谢|好的|收到|ok|okay|嗯|啊)\s*[!！。.]*$/iu

/** A path separator or a file extension. */
const PATH_OR_EXTENSION = /[\\/]|\.(?:[a-z0-9]{1,6})\b/iu

/** An explicit file, line, symbol, or directory target. */
const NAMED_TARGET = /第\s*\d+\s*行|文件|函数|变量|目录|files?\b|lines?\b/iu

/** An upper-case identifier, which names a conventional file or symbol. */
const CAPITALIZED_NAME = /\b[A-Z][A-Z0-9_-]{2,}\b/u

/** Build one entry from a validated `add` input. */
function buildEntry(
  input: IntentHeuristicActionInput,
  existing: readonly IntentHeuristic[],
  path: string,
): IntentHeuristic {
  const pattern = input.match?.trim()
  if (pattern === undefined || pattern === '') throw invalid('match is required for add', path)
  const kind = input.matchKind ?? 'contains'
  if (kind === 'regex') {
    try {
      new RegExp(pattern, 'iu')
    } catch (error) {
      throw invalid(`match is not a valid regular expression: ${pattern}`, path, error)
    }
  }
  const ask = input.ask?.trim()
  if (ask === undefined || ask === '') throw invalid('ask is required for add', path)
  const reason = input.reason?.trim()
  if (reason === undefined || reason === '') throw invalid('reason is required for add', path)
  const id = input.id?.trim() || nextId(pattern, existing)
  if (existing.some(entry => entry.id === id)) throw invalid(`id "${id}" already exists`, path)
  return {
    id,
    match: { kind, pattern },
    ...input.verdict === undefined ? {} : { verdict: input.verdict },
    before: cleanList(input.before),
    ask,
    avoid: input.avoid?.trim() ?? '',
    reason,
    examples: cleanList(input.examples),
    source: input.source?.trim() || 'agent',
    createdAt: new Date().toISOString(),
    hits: 0,
    disabled: false,
  }
}

/** Generate a stable identifier from the match expression, suffixing on collision. */
function nextId(pattern: string, existing: readonly IntentHeuristic[]): string {
  const slug = pattern.toLowerCase().replaceAll(/[^a-z0-9]+/gu, '-').replaceAll(/^-+|-+$/gu, '').slice(0, 24)
  const digest = createHash('sha1').update(pattern).digest('hex').slice(0, 8)
  const base = slug === '' ? `h-${digest}` : `h-${slug}`
  if (!existing.some(entry => entry.id === base)) return base
  for (let suffix = 2;; suffix += 1) {
    const candidate = `${base}-${String(suffix)}`
    if (!existing.some(entry => entry.id === candidate)) return candidate
  }
}

/** Trim each item and drop the empty ones. */
function cleanList(values: readonly string[] | undefined): string[] {
  return (values ?? []).map(value => value.trim()).filter(value => value !== '')
}

/** Replace the document atomically. */
async function writeDocument(path: string, heuristics: readonly IntentHeuristic[]): Promise<void> {
  const document = { version: INTENT_HEURISTICS_SCHEMA_VERSION, heuristics }
  await writeFileAtomic(path, `${JSON.stringify(document, null, 2)}\n`, { mode: 0o600, dirMode: 0o700 })
}

/** A malformed document or action. */
function invalid(message: string, path: string, cause?: unknown): HarnessError {
  return new HarnessError(`intent heuristics: ${message} (${path})`, 'INTENT_HEURISTICS_INVALID', { cause })
}

/** Parse and validate one stored document. */
function parseDocument(text: string, path: string): IntentHeuristic[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw invalid('document is not valid JSON', path, error)
  }
  if (!isRecord(parsed)) throw invalid('document must be a JSON object', path)
  if (parsed.version !== INTENT_HEURISTICS_SCHEMA_VERSION) {
    throw new HarnessError(
      `intent heuristics: unsupported schema version ${String(parsed.version)} (${path})`,
      'INTENT_HEURISTICS_VERSION',
    )
  }
  const heuristics = parsed.heuristics
  if (!Array.isArray(heuristics)) throw invalid('document.heuristics must be an array', path)
  return heuristics.map((entry, index) => parseEntry(entry, `heuristics[${String(index)}]`, path))
}

/** Parse one stored entry. */
function parseEntry(value: unknown, where: string, path: string): IntentHeuristic {
  if (!isRecord(value)) throw invalid(`${where} must be an object`, path)
  const match = value.match
  if (!isRecord(match)) throw invalid(`${where}.match must be an object`, path)
  const kind = match.kind
  if (kind !== 'contains' && kind !== 'regex') {
    throw invalid(`${where}.match.kind must be "contains" or "regex"`, path)
  }
  const verdict = value.verdict
  if (verdict !== undefined && verdict !== 'answer' && verdict !== 'clarify' && verdict !== 'act') {
    throw invalid(`${where}.verdict must be answer, clarify, or act`, path)
  }
  const hits = value.hits
  if (typeof hits !== 'number' || !Number.isInteger(hits) || hits < 0) {
    throw invalid(`${where}.hits must be a non-negative integer`, path)
  }
  const disabled = value.disabled
  if (typeof disabled !== 'boolean') throw invalid(`${where}.disabled must be a boolean`, path)
  const id = readString(value, 'id', where, path)
  if (id === '') throw invalid(`${where}.id must not be empty`, path)
  const pattern = readString(match, 'pattern', `${where}.match`, path)
  if (pattern === '') throw invalid(`${where}.match.pattern must not be empty`, path)
  if (kind === 'regex') {
    try {
      new RegExp(pattern, 'iu')
    } catch (error) {
      throw invalid(`${where}.match.pattern is not a valid regular expression`, path, error)
    }
  }
  return {
    id,
    match: { kind, pattern },
    ...verdict === undefined ? {} : { verdict },
    before: readStrings(value, 'before', where, path),
    ask: readString(value, 'ask', where, path),
    avoid: readString(value, 'avoid', where, path),
    reason: readString(value, 'reason', where, path),
    examples: readStrings(value, 'examples', where, path),
    source: readString(value, 'source', where, path),
    createdAt: readString(value, 'createdAt', where, path),
    hits,
    disabled,
  }
}

/** Whether one parsed value is a plain object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Read one required string field. */
function readString(record: Record<string, unknown>, key: string, where: string, path: string): string {
  const value = record[key]
  if (typeof value !== 'string') throw invalid(`${where}.${key} must be a string`, path)
  return value
}

/** Read one required string-array field. */
function readStrings(record: Record<string, unknown>, key: string, where: string, path: string): string[] {
  const value = record[key]
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
    throw invalid(`${where}.${key} must be an array of strings`, path)
  }
  return value.filter((item): item is string => typeof item === 'string')
}
