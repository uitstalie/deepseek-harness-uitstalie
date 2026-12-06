/**
 * Two-level workspace state card: one open-case index plus one card per case.
 *
 * The index (`state/workspace.md`) stays a few lines by listing only open cases;
 * the case cards (`state/cases/<task-id>.md`) carry the request, the judgment,
 * the target Session, the status, the next step, and the decision ids. Every
 * write mints a new version — a monotonic integer and the first 12 hex digits of
 * the body's SHA-256 — and the task records that version, so a receipt can cite
 * the version it worked from and a dispatcher can spot a stale reference.
 * @module @deepseek-ai/dsh-workspace-tools/state
 */

import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type { Workspace } from '@deepseek-ai/dsh-workspace'
import type { StateVersion } from './records.ts'
import { oneLine } from './tooling.ts'
import {
  caseStatePath,
  listCaseStatePaths,
  readStateText,
  workspaceStatePath,
  writeStateText,
} from './store.ts'

/** Longest next-step line one case card keeps. */
export const CASE_NEXT_LIMIT = 200

/** Longest request line one case card keeps. */
export const CASE_REQUEST_LIMIT = 200

/** Rows the workspace index keeps before it drops the oldest closed cases. */
export const WORKSPACE_INDEX_ROWS = 20

/** Statuses the workspace index still lists; a closed case leaves the index. */
const CLOSED_STATUSES: ReadonlySet<string> = new Set(['done', 'cancelled'])

/** One case: what was asked, what was judged, where it runs, and what is next. */
export interface CaseCard {
  /** Task the case belongs to. */
  readonly taskId: string
  /** The request, as the task records it. */
  readonly request: string
  /** The dispatcher's judgment, such as `approved`. */
  readonly judgment: string
  /** Target Session id, or `new` while the case names none. */
  readonly target: string
  /** Current task status. */
  readonly status: string
  /** One-line next step. */
  readonly next: string
  /** Decision ids the case cites. */
  readonly decisions: readonly string[]
  /** ISO-8601 instant of the state write. */
  readonly updatedAt: string
  // uitstalie-deepseek-flash, 2026/12/06, P33, 里程碑卡的三段：未决、失败路径、关键文件
  /** Open questions the next session still has to answer. */
  readonly open?: readonly string[]
  /** Paths already tried and rejected, kept so they are not re-tried. */
  readonly failed?: readonly string[]
  /** Files that carry the work, so a successor reads them first. */
  readonly files?: readonly string[]
}

/** One parsed case card: its body, version, and hash. */
export interface ParsedCaseCard {
  /** Parsed card body. */
  readonly card: CaseCard
  /** Version read from the header. */
  readonly version: number
  /** Hash read from the header. */
  readonly hash: string
  /** Hash recomputed from the body, which a body edited without its header changes. */
  readonly bodyHash: string
}

/** Header line of one case card. */
const CASE_HEADER = /^<!-- state version: ([1-9][0-9]*) hash: ([0-9a-f]{12}) -->$/u

/**
 * Hash one card body.
 * @param body - the card text without its header.
 * @returns the first 12 hex digits of the SHA-256.
 */
export function cardHash(body: string): string {
  return createHash('sha256').update(body).digest('hex').slice(0, 12)
}

/**
 * Split one card file into its header line and its body.
 * @param text - complete file text.
 * @returns the header line and the body that follows its blank separator line.
 */
function splitCard(text: string): { readonly header: string; readonly body: string } | undefined {
  const end = text.indexOf('\n')
  if (end < 0) return undefined
  const rest = text.slice(end + 1)
  return { header: text.slice(0, end), body: rest.startsWith('\n') ? rest.slice(1) : rest }
}

/**
 * Render one case card body.
 * @param card - the case to render.
 * @returns the markdown body, one paragraph line per field.
 */
export function caseBody(card: CaseCard): string {
  return [
    `# Case ${card.taskId}`,
    '',
    `- request: ${oneLine(card.request, CASE_REQUEST_LIMIT)}`,
    `- judgment: ${card.judgment}`,
    `- target: ${card.target}`,
    `- status: ${card.status}`,
    `- next: ${oneLine(card.next, CASE_NEXT_LIMIT) || '-'}`,
    `- updated: ${card.updatedAt}`,
    `- decisions: ${card.decisions.length === 0 ? '-' : card.decisions.join(', ')}`,
    ...milestoneBullets(card),
    '',
  ].join('\n')
}

/**
 * Render the milestone bullets a card carries.
 *
 * Absent and empty are the same thing here: a card that names no open question
 * writes no `open` bullet, so an older card and a card written without them
 * read identically.
 * @param card - the case to render.
 * @returns one bullet per non-empty milestone section.
 */
function milestoneBullets(card: CaseCard): readonly string[] {
  return ([['open', card.open], ['failed', card.failed], ['files', card.files]] as const)
    .filter(([, values]) => values !== undefined && values.length > 0)
    .map(([name, values]) => `- ${name}: ${(values ?? []).map(item => oneLine(item, CASE_NEXT_LIMIT)).join('; ')}`)
}

/**
 * Read one milestone section back.
 * @param value - the bullet's value, or undefined when the card has none.
 * @returns the items, or undefined when the section is absent or `-`.
 */
function milestoneItems(value: string | undefined): readonly string[] | undefined {
  if (value === undefined || value === '-') return undefined
  const items = value.split(';').map(item => item.trim()).filter(item => item !== '')
  return items.length === 0 ? undefined : items
}

/**
 * Render one complete card file.
 * @param card - the case to render.
 * @param version - version this write mints.
 * @returns the header line, a blank line, and the body.
 */
export function caseCardText(card: CaseCard, version: number): string {
  const body = caseBody(card)
  return `<!-- state version: ${String(version)} hash: ${cardHash(body)} -->\n\n${body}`
}

/**
 * Read one case card file.
 * @param text - complete file text.
 * @returns the parsed card, or undefined when the file has no valid header.
 */
export function parseCaseCard(text: string): ParsedCaseCard | undefined {
  const split = splitCard(text)
  if (split === undefined) return undefined
  const matched = CASE_HEADER.exec(split.header)
  if (matched === null) return undefined
  const lines = split.body.split('\n')
  const fields = new Map<string, string>()
  for (const line of lines) {
    const field = /^- ([A-Za-z]+): (.*)$/u.exec(line)
    if (field === null) continue
    fields.set(field[1] ?? '', field[2] ?? '')
  }
  const taskId = (lines.find(line => line.startsWith('# Case ')) ?? '').slice('# Case '.length).trim()
  const open = milestoneItems(fields.get('open'))
  const failed = milestoneItems(fields.get('failed'))
  const files = milestoneItems(fields.get('files'))

  const decisions = (fields.get('decisions') ?? '-') === '-'
    ? []
    : (fields.get('decisions') ?? '').split(',').map(part => part.trim()).filter(part => part !== '')
  return {
    card: {
      taskId,
      request: fields.get('request') ?? '',
      judgment: fields.get('judgment') ?? 'approved',
      target: fields.get('target') ?? 'new',
      status: fields.get('status') ?? 'pending',
      next: fields.get('next') ?? '-',
      decisions,
      updatedAt: fields.get('updated') ?? '',
      ...open === undefined ? {} : { open },
      ...failed === undefined ? {} : { failed },
      ...files === undefined ? {} : { files },
    },
    version: Number(matched[1]),
    hash: matched[2] ?? '',
    bodyHash: cardHash(split.body),
  }
}

/**
 * Read the current version of one case card.
 *
 * The hash is recomputed from the body rather than read from the header, so a
 * body edited without its header still changes the version a caller compares.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace that owns the case.
 * @param taskId - task the case belongs to.
 * @param signal - cancellation for the store read.
 * @returns the version and hash, or undefined when no card exists yet.
 */
export async function readCaseVersion(
  ctx: Context,
  workspaceId: string,
  taskId: string,
  signal?: AbortSignal,
): Promise<StateVersion | undefined> {
  const stored = await readStateText(ctx, caseStatePath(workspaceId, taskId), signal)
  if (stored === undefined) return undefined
  const parsed = parseCaseCard(stored.text)
  return parsed === undefined ? undefined : { version: parsed.version, hash: parsed.bodyHash }
}

/**
 * Read one case card with its parsed content.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspaceId - workspace that owns the card.
 * @param taskId - task whose card is read.
 * @param signal - cancellation for the store read.
 * @returns the text and its parse, or undefined when the card is absent or unparseable.
 */
export async function readCaseCard(
  ctx: Context,
  workspaceId: string,
  taskId: string,
  signal?: AbortSignal,
): Promise<{ readonly text: string; readonly parsed: ParsedCaseCard } | undefined> {
  const stored = await readStateText(ctx, caseStatePath(workspaceId, taskId), signal)
  if (stored === undefined) return undefined
  const parsed = parseCaseCard(stored.text)
  return parsed === undefined ? undefined : { text: stored.text, parsed }
}

/**
 * Report whether a recorded state version still describes the current case card.
 *
 * Either half of the pair decides: a body edit that kept the header moved the
 * hash, and an edit that moved the header changed the version. A record whose
 * card is gone is stale.
 * @param recorded - version a task or a receipt reports, or undefined when it reports none.
 * @param current - version the card now has, or undefined when no card exists.
 * @returns true when the record no longer matches the card.
 */
export function isStateStale(
  recorded: StateVersion | undefined,
  current: StateVersion | undefined,
): boolean {
  if (recorded === undefined) return false
  if (current === undefined) return true
  return recorded.version !== current.version || recorded.hash !== current.hash
}

/**
 * Write one case card and refresh the workspace index.
 *
 * The version is the previous card's version plus one; a card written without a
 * preceding version starts at 1. The task stores the returned version, so the
 * receipt and the dispatcher compare the same pair.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspace - workspace that owns the case.
 * @param card - the complete case to write.
 * @param options - Session supplying the store mode, and cancellation.
 * @returns the version this write minted.
 */
export async function writeCaseState(
  ctx: Context,
  workspace: Workspace,
  card: CaseCard,
  options: { readonly session?: Session; readonly signal?: AbortSignal } = {},
): Promise<StateVersion> {
  const path = caseStatePath(workspace.id, card.taskId)
  const previous = await readCaseVersion(ctx, String(workspace.id), card.taskId, options.signal)
  const version = (previous?.version ?? 0) + 1
  const body = caseBody(card)
  await writeStateText(ctx, path, `<!-- state version: ${String(version)} hash: ${cardHash(body)} -->\n\n${body}`, options)
  await refreshWorkspaceIndex(ctx, workspace, options)
  return { version, hash: cardHash(body) }
}

/**
 * Rewrite the workspace case index from the case cards on disk.
 * @param ctx - context carrying the `.dsh` store.
 * @param workspace - workspace whose index is written.
 * @param options - Session supplying the store mode, and cancellation.
 */
export async function refreshWorkspaceIndex(
  ctx: Context,
  workspace: Workspace,
  options: { readonly session?: Session; readonly signal?: AbortSignal } = {},
): Promise<void> {
  const paths = await listCaseStatePaths(ctx, workspace.id, options.signal)
  const cards: CaseCard[] = []
  for (const path of paths) {
    const stored = await readStateText(ctx, path, options.signal)
    if (stored === undefined) continue
    const parsed = parseCaseCard(stored.text)
    if (parsed !== undefined) cards.push(parsed.card)
  }
  const open = cards
    .filter(card => !CLOSED_STATUSES.has(card.status))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.taskId.localeCompare(right.taskId))
    .slice(0, WORKSPACE_INDEX_ROWS)
  const rows = open.map(card => `| \`${card.taskId}\` | \`${card.target}\` | ${cell(card.status)} | ${cell(card.next)} | ${cell(decisionsCell(card.decisions))} |`)
  const text = [
    '# Workspace cases',
    '',
    'Open dispatch cases, newest first. The per-case cards under `cases/` carry the full state; this index lists one line per open case.',
    '',
    '| case | target | status | next | decisions |',
    '| --- | --- | --- | --- | --- |',
    ...rows,
    ...open.length === 0 ? ['| - | - | - | - | - |'] : [],
    '',
  ].join('\n')
  await writeStateText(ctx, workspaceStatePath(workspace.id), text, options)
}

/** Render one table cell without breaking the table. */
function cell(value: string): string {
  return oneLine(value, CASE_NEXT_LIMIT).replace(/\|/gu, '\\|')
}

/** Render the decision-id cell. */
function decisionsCell(decisions: readonly string[]): string {
  return decisions.length === 0 ? '-' : decisions.map(id => `\`${id}\``).join(', ')
}
