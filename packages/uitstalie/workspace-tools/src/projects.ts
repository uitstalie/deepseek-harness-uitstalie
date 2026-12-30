/**
 * Workspace project record documents under `<workspace>/.dsh/projects/`:
 * `terms.md` is the workspace terminology truth source; `decisions.md`,
 * `state.md`, and `outputs.md` are generated projections of the toolset's
 * machine records, rebuilt only when a caller runs `workspace_records sync`.
 * @module @deepseek-ai/dsh-workspace-tools/projects
 */

import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { workspaceMainDirectory } from './workspace-root.ts'
import { FsVersion } from '@deepseek-ai/dsh-fs'
import type { Session } from '@deepseek-ai/dsh-session'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { Workspace } from '@deepseek-ai/dsh-workspace'
import {
  isPathInside,
  MAX_TERMS_ENTRIES,
  normalizeStorePath,
  PROJECTS_DIRECTORY,
  renderProjectionDocument,
  resolveSessionStorePolicy,
  resolveStoreTarget,
  TERMS_DOCUMENT_HEADER,
  TERMS_ENTRY_PATTERN,
  validateNamespaceContent,
} from '@deepseek-ai/dsh-store-atom'
import type { ProjectDocumentName, ProjectionDocumentName } from '@deepseek-ai/dsh-store-atom'
import { closureOf } from './decision-closure.ts'
import { readDecisionLedger } from './decision-archive.ts'
import { WorkspaceRecordError, WorkspaceScopeError } from './errors.ts'
import type { DecisionRecord } from './records.ts'
import { resolveWorkspace } from './scope.ts'
import { parseCaseCard } from './state.ts'
import type { ParsedCaseCard } from './state.ts'
import {
  listArtifacts,
  listCaseStatePaths,
  listTasks,
  readStateText,
} from './store.ts'
import { oneLine } from './tooling.ts'

/** The four project record documents. */
export const PROJECT_DOCUMENT_FILES: readonly ProjectDocumentName[] = ['terms', 'decisions', 'state', 'outputs']
/** Closed statuses that leave the open-case list of `state.md`. */
const CLOSED_CASE_STATUSES: ReadonlySet<string> = new Set(['done', 'cancelled'])
/** Open cases `state.md` lists before pointing at the case cards. */
export const STATE_PROJECTION_OPEN_LIMIT = 20
/** Decision rows `decisions.md` keeps beyond the open set. */
export const DECISIONS_PROJECTION_LIMIT = 50
/** Output rows `outputs.md` keeps before pointing at the true records. */
export const OUTPUTS_PROJECTION_LIMIT = 50
/** The ignore entry that keeps project records out of version control. */
export const PROJECTS_IGNORE_LINE = 'projects/'

/** One parsed term entry from `terms.md`. */
export interface TermEntry {
  /** The term the confirmation ring settled. */
  readonly term: string
  /** The object the term points at. */
  readonly target: string
  /** Evidence locating the object. */
  readonly evidence: string
  /** Confirmation date and optional session/seq. */
  readonly confirmed: string
}

/** Outcome of one projection document during a sync. */
export interface ProjectionSyncFile {
  /** Which projection document this outcome belongs to. */
  readonly file: ProjectionDocumentName
  /** Store-relative path of the document. */
  readonly path: string
  /** What the sync did with this document. */
  readonly outcome: 'created' | 'written' | 'unchanged' | 'failed'
  /** Whether the existing document failed validation and was overwritten. */
  readonly drift: boolean
  /** Failure reason when the outcome is `failed`. */
  readonly error?: string
}

/** Result of one explicit projection sync. */
export interface ProjectionSyncResult {
  /** Whether any projection document was created or rewritten. */
  readonly changed: boolean
  /** Per-document outcomes in decision, state, output order. */
  readonly files: readonly ProjectionSyncFile[]
  /** Whether the ignore entry was added to `.dsh/.gitignore`. */
  readonly ignore: 'written' | 'unchanged' | 'failed'
  /** Ignore failure detail when the entry could not be written. */
  readonly ignoreError?: string
  /** Warnings raised while reading true sources. */
  readonly warnings: readonly string[]
}

/** One record document as read from a workspace's own `.dsh/projects/`. */
type ProjectFileRead =
  | { readonly exists: false; readonly text: '' }
  | { readonly exists: true; readonly text: string; readonly version: string }

/** Read one record document from a workspace's own `.dsh/projects/`. */
async function readProjectFile(
  ctx: Context,
  workspace: Workspace,
  name: ProjectDocumentName,
  signal: AbortSignal,
): Promise<ProjectFileRead> {
  const root = join(workspaceMainDirectory(ctx, workspace), '.dsh')
  const normalized = normalizeStorePath(`${PROJECTS_DIRECTORY}/${name}.md`)
  const absolute = resolveStoreTarget(root, normalized, isPathInside)
  const target = await ctx.fs.resolve(absolute, { signal })
  const info = await ctx.fs.stat(target, signal)
  if (info === undefined) return { exists: false, text: '' }
  if (info.type !== 'file') {
    throw new WorkspaceRecordError(
      `.dsh/${normalized.displayPath} under ${workspaceMainDirectory(ctx, workspace)} is not a regular file`,
      'WORKSPACE_RECORD_CORRUPT',
    )
  }
  const text = await ctx.fs.readText(target, signal)
  return { exists: true, text, version: info.version }
}

/** Version guard one record write applies: create only when absent, or replace the version read. */
type RecordWriteGuard = { readonly kind: 'create' } | { readonly kind: 'replace'; readonly version: string }

/**
 * Format one thrown value for a tool message.
 * @param error - thrown value.
 * @returns the error message or the value's string form.
 */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Write one record document into a workspace's own `.dsh/projects/`. */
async function writeProjectFile(
  ctx: Context,
  session: Session,
  workspace: Workspace,
  name: ProjectDocumentName,
  content: string,
  signal: AbortSignal,
  guard: RecordWriteGuard,
): Promise<void> {
  const root = join(workspaceMainDirectory(ctx, workspace), '.dsh')
  const normalized = normalizeStorePath(`${PROJECTS_DIRECTORY}/${name}.md`)
  const absolute = resolveStoreTarget(root, normalized, isPathInside)
  const target = await ctx.fs.resolve(absolute, { signal })
  const policy = resolveSessionStorePolicy(ctx, session)
  const expected = guard.kind === 'create'
    ? { kind: 'createIfAbsent' as const }
    : { kind: 'replaceIfVersion' as const, version: FsVersion(guard.version) }
  await ctx.fs.writeText(target, content, { createMode: 0o644, expected }, signal, policy)
}

/**
 * Ensure `.dsh/.gitignore` keeps `.dsh/projects/` out of version control.
 * Existing entries and comments are preserved; `projects/` is appended once.
 * @param ctx - context carrying the filesystem.
 * @param session - calling session whose policy gates the write.
 * @param workspace - workspace that owns the `.dsh` directory.
 * @param signal - cancellation for the filesystem operations.
 * @returns whether the entry was written and which file carries it.
 */
export async function ensureProjectsIgnored(
  ctx: Context,
  session: Session,
  workspace: Workspace,
  signal: AbortSignal,
): Promise<{ readonly changed: boolean; readonly path: string }> {
  const root = join(workspaceMainDirectory(ctx, workspace), '.dsh')
  const absolute = resolveStoreTarget(root, normalizeStorePath('.gitignore'), isPathInside)
  const target = await ctx.fs.resolve(absolute, { signal })
  const info = await ctx.fs.stat(target, signal)
  let text = ''
  if (info !== undefined) {
    if (info.type !== 'file') {
      throw new WorkspaceRecordError('.dsh/.gitignore is not a regular file', 'WORKSPACE_RECORD_CORRUPT')
    }
    text = await ctx.fs.readText(target, signal)
  }
  const already = text.split('\n').some((line) => {
    const trimmed = line.trim()
    return trimmed === PROJECTS_IGNORE_LINE || trimmed === '/projects/' || trimmed === 'projects'
  })
  if (already) return { changed: false, path: '.dsh/.gitignore' }
  let next: string
  if (text === '') next = `${PROJECTS_IGNORE_LINE}\n`
  else next = `${text}${text.endsWith('\n') ? '' : '\n'}${PROJECTS_IGNORE_LINE}\n`
  const policy = resolveSessionStorePolicy(ctx, session)
  const expected = info === undefined
    ? { kind: 'createIfAbsent' as const }
    : { kind: 'replaceIfVersion' as const, version: info.version }
  await ctx.fs.writeText(target, next, { createMode: 0o644, expected }, signal, policy)
  return { changed: true, path: '.dsh/.gitignore' }
}

/**
 * Parse the term entries of `terms.md`; the document is validated first, so a
 * malformed line is reported instead of skipped.
 * @param text - complete terms document.
 * @returns the entries in document order.
 */
export function parseTermEntries(text: string): TermEntry[] {
  validateNamespaceContent(`${PROJECTS_DIRECTORY}/terms.md`, text)
  const entries: TermEntry[] = []
  for (const line of text.split('\n')) {
    const matched = TERMS_ENTRY_PATTERN.exec(line)
    if (matched === null) continue
    const suffix = matched[5] === undefined ? '' : ` ${matched[5].trim()}`
    entries.push({
      term: (matched[1] as string).trim(),
      target: (matched[2] as string).trim(),
      evidence: (matched[3] as string).trim(),
      confirmed: `${matched[4] as string}${suffix}`,
    })
  }
  return entries
}

/** Render one term entry line. */
function renderTermLine(entry: TermEntry): string {
  return `- ${entry.term} → ${entry.target}｜证据：${entry.evidence}｜确认：${entry.confirmed}`
}

/** Normalize one model-supplied term field to a single clean line, refusing reserved separators. */
function termField(name: string, value: string, forbidden: readonly string[]): string {
  const collapsed = value.replace(/\s+/gu, ' ').trim()
  if (collapsed === '') throw new ToolArgsError([`\`${name}\` must not be empty`])
  for (const marker of forbidden) {
    if (collapsed.includes(marker)) {
      throw new ToolArgsError([`\`${name}\` must not contain ${JSON.stringify(marker)}`])
    }
  }
  return collapsed
}

/**
 * Build one validated term entry from tool arguments.
 * @param args - raw term, target, evidence, and confirmation text.
 * @returns the normalized entry.
 */
function termEntryOf(args: {
  readonly term?: string
  readonly target?: string
  readonly evidence?: string
  readonly confirmed?: string
}): TermEntry {
  if (args.term === undefined) throw new ToolArgsError(['`term` is required for append and upsert'])
  if (args.target === undefined) throw new ToolArgsError(['`target` is required for append and upsert'])
  if (args.evidence === undefined) throw new ToolArgsError(['`evidence` is required for append and upsert'])
  if (args.confirmed === undefined) throw new ToolArgsError(['`confirmed` is required for append and upsert'])
  const term = termField('term', args.term, ['→', '｜'])
  const target = termField('target', args.target, ['｜'])
  const evidence = termField('evidence', args.evidence, ['｜'])
  const confirmed = termField('confirmed', args.confirmed, ['｜'])
  if (!/^\d{4}-\d{2}-\d{2}(?: .+)?$/u.test(confirmed)) {
    throw new ToolArgsError(['`confirmed` must start with a YYYY-MM-DD date, optionally followed by a session or seq'])
  }
  return { term, target, evidence, confirmed }
}

/** Start a missing terms document from its fixed header. */
const TERMS_TEMPLATE = `${TERMS_DOCUMENT_HEADER}\n# 工作区术语\n\n`

/**
 * Apply one term append or upsert to the terms document text.
 * @param existing - current terms document, or undefined when absent.
 * @param entry - validated term entry.
 * @param mode - `append` refuses an existing term; `upsert` replaces its line in place.
 * @returns the next document text and its term count.
 */
function applyTerm(
  existing: string | undefined,
  entry: TermEntry,
  mode: 'append' | 'upsert',
): { readonly text: string; readonly entries: number } {
  const base = existing === undefined ? TERMS_TEMPLATE : existing
  validateNamespaceContent(`${PROJECTS_DIRECTORY}/terms.md`, base)
  const lines = base.split('\n')
  let existingIndex = -1
  let count = 0
  for (const [index, line] of lines.entries()) {
    const matched = TERMS_ENTRY_PATTERN.exec(line)
    if (matched === null) continue
    count += 1
    if ((matched[1] as string).trim() === entry.term) existingIndex = index
  }
  if (existingIndex >= 0 && mode === 'append') {
    throw new ToolArgsError([
      `term ${JSON.stringify(entry.term)} already exists in .dsh/projects/terms.md; use action "upsert" to update it`,
    ])
  }
  if (existingIndex < 0 && count >= MAX_TERMS_ENTRIES) {
    throw new ToolArgsError([
      `.dsh/projects/terms.md holds at most ${String(MAX_TERMS_ENTRIES)} terms; remove an obsolete term before adding another`,
    ])
  }
  const line = renderTermLine(entry)
  let next: string
  if (existingIndex >= 0) {
    const copy = [...lines]
    copy[existingIndex] = line
    next = copy.join('\n')
  } else {
    next = `${base.endsWith('\n') ? base : `${base}\n`}${line}\n`
  }
  validateNamespaceContent(`${PROJECTS_DIRECTORY}/terms.md`, next)
  return { text: next, entries: existingIndex >= 0 ? count : count + 1 }
}

/** Render one decision row as one projection line. */
function decisionLine(record: DecisionRecord): string {
  const kind = record.kind ?? 'dispatch'
  const conclusion = record.kind === 'judgment' && record.conclusion !== undefined && record.conclusion !== ''
    ? record.conclusion
    : record.result
  const rejected = record.judgment === 'rejected'
    ? oneLine(record.reason ?? record.conclusion ?? record.request, 120)
    : '无'
  const evidence = record.reason !== undefined && record.reason !== ''
    ? oneLine(record.reason, 160)
    : pointerEvidence(record)
  return `- ${record.id}｜${record.at}｜${kind}｜${oneLine(record.request, 120)} → ${oneLine(conclusion, 120)}｜否决：${rejected}｜证据：${evidence}`
}

/** Locate the decision's pointer when it carries no reasoning text. */
function pointerEvidence(record: DecisionRecord): string {
  const pointer = record.pointer
  if (pointer === undefined) return '-'
  const range = pointer.seqFrom === undefined && pointer.seqTo === undefined
    ? ''
    : `#${String(pointer.seqFrom ?? '?')}-${String(pointer.seqTo ?? '?')}`
  const task = pointer.taskId === undefined ? '' : ` task=${pointer.taskId}`
  return `pointer ${pointer.sessionId}${range}${task}`
}

/** Render the decisions projection body. */
async function decisionsBody(
  ctx: Context,
  workspaceId: string,
  signal: AbortSignal,
): Promise<{ readonly body: string; readonly warnings: readonly string[] }> {
  const ledger = await readDecisionLedger(ctx, workspaceId, signal)
  const tasks = await listTasks(ctx, workspaceId, signal)
  const taskMap = new Map(tasks.map(task => [task.taskId, task]))
  const open: DecisionRecord[] = []
  const closed: { readonly record: DecisionRecord; readonly closedAt: string }[] = []
  for (const record of ledger.records) {
    const closure = closureOf(record, taskMap.get(record.pointer?.taskId ?? ''))
    if (closure.closed) closed.push({ record, closedAt: closure.closedAt as string })
    else open.push(record)
  }
  const recentClosed = closed
    .sort((left, right) => right.closedAt.localeCompare(left.closedAt))
    .slice(0, DECISIONS_PROJECTION_LIMIT)
  const keep = new Set([...open, ...recentClosed.map(item => item.record)].map(record => record.id))
  const selected = ledger.records.filter(record => keep.has(record.id))
  const lines = ['# 工作区决策', '', ...selected.map(decisionLine)]
  if (selected.length === 0) lines.push('- 无')
  if (ledger.skipped.length > 0) {
    lines.push(`- 未解析行：${String(ledger.skipped.length)}（读取时已跳过，见决策账真源）`)
  }
  const overflow = ledger.records.length - selected.length
  if (overflow > 0) {
    lines.push(`- 其余 ${String(overflow)} 条见决策账（\`workspace_tasks\` action: "decisions", workspace: "${workspaceId}"）`)
  }
  const warnings = ledger.skipped.length === 0
    ? []
    : [`decisions: ${String(ledger.skipped.length)} unreadable ledger lines were skipped while projecting`]
  return { body: `${lines.join('\n')}\n`, warnings }
}

/** Read every parseable case card of one workspace. */
async function readCaseCards(
  ctx: Context,
  workspaceId: string,
  signal: AbortSignal,
): Promise<{ readonly cards: readonly ParsedCaseCard[]; readonly warnings: readonly string[] }> {
  const paths = await listCaseStatePaths(ctx, workspaceId, signal)
  const cards: ParsedCaseCard[] = []
  const warnings: string[] = []
  for (const path of paths) {
    const stored = await readStateText(ctx, path, signal)
    /* v8 ignore next -- a listed case card vanished between listing and reading */
    if (stored === undefined) continue
    const parsed = parseCaseCard(stored.text)
    if (parsed === undefined) {
      warnings.push(`state: case card ${path} has no valid state header and was omitted`)
      continue
    }
    cards.push(parsed)
  }
  return { cards, warnings }
}

/** Join one milestone list for one state section line. */
function milestoneText(items: readonly string[] | undefined): string {
  return items === undefined || items.length === 0 ? '无' : items.map(item => oneLine(item, 120)).join('；')
}

/** Render the state projection body from the case cards and the decision ledger. */
async function stateBody(
  ctx: Context,
  workspaceId: string,
  signal: AbortSignal,
): Promise<{ readonly body: string; readonly warnings: readonly string[] }> {
  const { cards, warnings } = await readCaseCards(ctx, workspaceId, signal)
  const ledger = await readDecisionLedger(ctx, workspaceId, signal)
  const decisions = new Map(ledger.records.map(record => [record.id, record]))
  const open = cards
    .filter(card => !CLOSED_CASE_STATUSES.has(card.card.status))
    .sort((left, right) => right.card.updatedAt.localeCompare(left.card.updatedAt)
      || left.card.taskId.localeCompare(right.card.taskId))
  const rows = open.slice(0, STATE_PROJECTION_OPEN_LIMIT).map(card =>
    `- ${card.card.taskId}：${oneLine(card.card.request, 80)}（${card.card.status}）｜承办：${card.card.target}`
    + `｜下一步：${oneLine(card.card.next, 80)}｜state v${String(card.version)}`)
  const lines = ['# 工作区状态', '', '## 开放案件', ...rows.length === 0 ? ['- 无'] : rows]
  if (open.length > STATE_PROJECTION_OPEN_LIMIT) {
    lines.push(`- 其余 ${String(open.length - STATE_PROJECTION_OPEN_LIMIT)} 个开放案件见案件卡（\`workspace_context\` read）`)
  }
  const current = open[0] ?? [...cards].sort((left, right) =>
    right.card.updatedAt.localeCompare(left.card.updatedAt) || left.card.taskId.localeCompare(right.card.taskId))[0]
  if (current !== undefined) {
    const card = current.card
    const settled = card.decisions.length === 0
      ? oneLine(card.judgment, 120)
      : `${oneLine(card.judgment, 60)}（决定：${card.decisions.map((id) => {
        const record = decisions.get(id)
        if (record === undefined) return id
        const reason = record.reason === undefined || record.reason === ''
          ? record.conclusion ?? record.result
          : `${record.conclusion ?? record.result}：${record.reason}`
        return `${id} ${oneLine(reason, 160)}`
      }).join('；')}）`
    lines.push(
      '',
      `## 当前案件：${card.taskId}`,
      `- 当前任务：${oneLine(card.request, 200)}`,
      `- 已定结论：${settled}`,
      `- 未决问题：${milestoneText(card.open)}`,
      `- 失败路径：${milestoneText(card.failed)}`,
      `- 关键文件：${milestoneText(card.files)}`,
      `- 下一步：${oneLine(card.next, 200)}`,
      `- 状态版本：v${String(current.version)} (${current.bodyHash})`,
    )
  }
  return { body: `${lines.join('\n')}\n`, warnings }
}

/** Render the outputs projection body from task receipts and artifact references. */
async function outputsBody(
  ctx: Context,
  workspaceId: string,
  signal: AbortSignal,
): Promise<{ readonly body: string; readonly warnings: readonly string[] }> {
  const tasks = await listTasks(ctx, workspaceId, signal)
  const artifacts = await listArtifacts(ctx, workspaceId, signal)
  const entries: { readonly at: string; readonly order: string; readonly line: string }[] = []
  for (const task of tasks) {
    for (const receipt of task.receipts) {
      entries.push({
        at: receipt.at,
        order: `receipt ${task.taskId}#${receipt.receiptId}`,
        line: `- ${receipt.at}｜${task.taskId}/${receipt.receiptId}｜${receipt.status}｜${oneLine(receipt.note ?? '-', 100)}`
          + `｜源：receipt ${task.taskId}#${receipt.receiptId}`,
      })
    }
  }
  for (const record of artifacts) {
    for (const latest of record.versions.slice(-1)) {
      entries.push({
        at: latest.createdAt,
        order: `artifact ${record.artifactId}`,
        line: `- ${latest.createdAt}｜${latest.artifactId} v${String(latest.version)}｜${latest.path}`
          + `｜sha256：${latest.sha256}｜状态：${latest.kind}｜源：artifact ${record.artifactId}`,
      })
    }
  }
  entries.sort((left, right) => right.at.localeCompare(left.at) || right.order.localeCompare(left.order))
  const selected = entries.slice(0, OUTPUTS_PROJECTION_LIMIT)
  const lines = ['# 工作区产出', '', ...selected.length === 0 ? ['- 无'] : selected.map(entry => entry.line)]
  if (entries.length > selected.length) {
    lines.push(`- 其余 ${String(entries.length - selected.length)} 条见任务回执与制品（\`workspace_tasks\` / \`workspace_artifacts\`）`)
  }
  return { body: `${lines.join('\n')}\n`, warnings: [] }
}

/** One projection builder. */
const PROJECTION_BUILDERS: Readonly<Record<ProjectionDocumentName, (
  ctx: Context,
  workspaceId: string,
  signal: AbortSignal,
) => Promise<{ readonly body: string; readonly warnings: readonly string[] }>>> = {
  decisions: decisionsBody,
  state: stateBody,
  outputs: outputsBody,
}

/**
 * Rebuild the three projection documents from their true sources and write
 * them into one workspace's own `.dsh/projects/`.
 * @param ctx - context carrying the store, filesystem, and registry.
 * @param session - calling session whose policy gates writes.
 * @param workspace - workspace that owns the project documents.
 * @param workspaceId - workspace id whose machine records are projected.
 * @param signal - cancellation for reads and writes.
 * @returns per-document outcomes, ignore result, and warnings.
 */
export async function syncProjections(
  ctx: Context,
  session: Session,
  workspace: Workspace,
  workspaceId: string,
  signal: AbortSignal,
): Promise<ProjectionSyncResult> {
  const warnings: string[] = []
  let ignore: 'written' | 'unchanged' | 'failed' = 'unchanged'
  let ignoreError: string | undefined
  try {
    const ignored = await ensureProjectsIgnored(ctx, session, workspace, signal)
    ignore = ignored.changed ? 'written' : 'unchanged'
  } catch (error: unknown) {
    ignore = 'failed'
    ignoreError = errorMessage(error)
  }
  const files: ProjectionSyncFile[] = []
  for (const name of ['decisions', 'state', 'outputs'] as const) {
    const path = `${PROJECTS_DIRECTORY}/${name}.md`
    try {
      const projected = await PROJECTION_BUILDERS[name](ctx, workspaceId, signal)
      warnings.push(...projected.warnings)
      const rendered = renderProjectionDocument(name, projected.body)
      const existing = await readProjectFile(ctx, workspace, name, signal)
      if (!existing.exists) {
        await writeProjectFile(ctx, session, workspace, name, rendered, signal, { kind: 'create' })
        files.push({ file: name, path, outcome: 'created', drift: false })
        continue
      }
      let valid = true
      try {
        validateNamespaceContent(path, existing.text)
      } catch {
        valid = false
      }
      if (valid && existing.text === rendered) {
        files.push({ file: name, path, outcome: 'unchanged', drift: false })
        continue
      }
      await writeProjectFile(ctx, session, workspace, name, rendered, signal, {
        kind: 'replace',
        version: existing.version,
      })
      files.push({ file: name, path, outcome: 'written', drift: !valid })
    } catch (error: unknown) {
      files.push({
        file: name,
        path,
        outcome: 'failed',
        drift: false,
        error: errorMessage(error),
      })
    }
  }
  return {
    changed: files.some(file => file.outcome === 'created' || file.outcome === 'written'),
    files,
    ignore,
    ...ignoreError === undefined ? {} : { ignoreError },
    warnings,
  }
}

/** One read result of `workspace_records`. */
export interface ProjectReadResult {
  /** Document name. */
  readonly file: ProjectDocumentName
  /** Store-relative path. */
  readonly path: string
  /** Whether the file exists. */
  readonly exists: boolean
  /** Complete document text when it exists. */
  readonly text: string
}

/**
 * Read one project document through the same validation a write applies.
 * @param ctx - context carrying the store and registry.
 * @param workspace - workspace that owns the documents.
 * @param name - document to read.
 * @param signal - cancellation for the read.
 * @returns whether it exists and its text.
 */
export async function readProjectDocument(
  ctx: Context,
  workspace: Workspace,
  name: ProjectDocumentName,
  signal: AbortSignal,
): Promise<ProjectReadResult> {
  const path = `${PROJECTS_DIRECTORY}/${name}.md`
  const read = await readProjectFile(ctx, workspace, name, signal)
  if (read.exists) validateNamespaceContent(path, read.text)
  return { file: name, path, exists: read.exists, text: read.text }
}

/** Render the model-facing text of one `workspace_records` result. */
/**
 * Render the model-facing text of one `workspace_records` result.
 * @param value - the tool's structured result value.
 * @returns the text the model sees.
 */
export function renderRecordsValue(value: {
  readonly action: string
  readonly path: string
  readonly exists?: boolean
  readonly text?: string
  readonly entries?: number
  readonly files?: readonly {
    readonly file: string
    readonly path: string
    readonly outcome: string
    readonly drift: boolean
    readonly error?: string
  }[]
  readonly ignore?: string
  readonly ignoreError?: string
  readonly warnings?: readonly string[]
}): string {
  if (value.action === 'read') {
    if (value.exists !== true) return `Not recorded: .dsh/${value.path} (absent; nothing is substituted for it).`
    return `.dsh/${value.path}:\n${value.text ?? ''}`
  }
  if (value.action === 'append' || value.action === 'upsert') {
    return `Updated .dsh/${value.path} (${String(value.entries ?? 0)} terms).`
  }
  if (value.action === 'sync') {
    const lines = (value.files ?? []).map((file) => {
      const drift = file.drift ? ' (drift: hand edits overwritten)' : ''
      const error = file.error === undefined ? '' : `: ${file.error}`
      return `- .dsh/${file.path}: ${file.outcome}${drift}${error}`
    })
    lines.push(`- .dsh/.gitignore: ${value.ignore ?? 'unchanged'}${value.ignoreError === undefined ? '' : `: ${value.ignoreError}`}`)
    for (const warning of value.warnings ?? []) lines.push(`- warning: ${warning}`)
    return ['Synced workspace project records.', ...lines].join('\n')
  }
  return `${value.action} .dsh/${value.path}.`
}

/**
 * Build `workspace_records`: read a project document, append or upsert one
 * term, or explicitly rebuild the three generated projections from their true
 * sources. Projection refresh never runs automatically after a true-source
 * write; the caller decides to sync.
 * @param ctx - context carrying the store, filesystem, and registry.
 * @returns the tool definition.
 */
export function workspaceRecordsTool(ctx: Context): ToolDefinition {
  return defineTool({
    lease: 'exempt',
    name: 'workspace_records',
    description:
      'Read or maintain the workspace project records under `.dsh/projects/`: `terms.md` (the workspace terminology '
      + 'source, one `- term → target｜证据：evidence｜确认：YYYY-MM-DD` line each) and three generated projections '
      + '(`decisions.md`, `state.md`, `outputs.md`). `read` returns one document or reports it absent; `append`/`upsert` '
      + 'writes one term; `sync` explicitly rebuilds the three projections from their true sources (the decision '
      + 'ledger, state cards, task receipts, artifacts), overwriting hand edits and reporting drift. True-source writes '
      + 'never refresh projections automatically. Files stay out of version control through `.dsh/.gitignore`.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['read', 'append', 'upsert', 'sync'],
        description: '`read` a document, `append`/`upsert` a term, or `sync` the projections.',
      },
      file: {
        type: 'string',
        enum: [...PROJECT_DOCUMENT_FILES],
        description: '`read`: which project document to read; defaults to `terms`.',
      },
      term: { type: 'string', description: '`append`/`upsert`: the settled term.' },
      target: { type: 'string', description: '`append`/`upsert`: the object the term points at.' },
      evidence: { type: 'string', description: '`append`/`upsert`: the evidence locating the object.' },
      confirmed: { type: 'string', description: '`append`/`upsert`: the confirmation date `YYYY-MM-DD`, optionally a session/seq.' },
      workspace: { type: 'string', description: 'Workspace id; defaults to the caller\'s.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string', required: true },
          path: { type: 'string', required: true },
          file: { type: 'string' },
          exists: { type: 'boolean' },
          text: { type: 'string' },
          entries: { type: 'integer' },
          changed: { type: 'boolean' },
          files: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                file: { type: 'string', required: true },
                path: { type: 'string', required: true },
                outcome: { type: 'string', required: true },
                drift: { type: 'boolean', required: true },
                error: { type: 'string' },
              },
            },
          },
          ignore: { type: 'string' },
          ignoreError: { type: 'string' },
          warnings: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args, value) => {
        return [{ type: 'text', text: renderRecordsValue(value) }]
      },
    },
    async execute(args, exec) {
      const session = exec.agent?.session
      if (session === undefined) {
        throw new WorkspaceScopeError('workspace_records requires a caller Session', 'WORKSPACE_UNKNOWN')
      }
      const scope = await resolveWorkspace(ctx, session, `records.${args.action}`, args.workspace)
      const workspaceId = String(scope.workspace.id)
      if (args.action === 'read') {
        const name = args.file === undefined ? 'terms' : args.file
        const result = await readProjectDocument(ctx, scope.workspace, name, exec.signal)
        return {
          action: 'read',
          path: result.path,
          file: result.file,
          exists: result.exists,
          text: result.text,
        }
      }
      if (args.action === 'append' || args.action === 'upsert') {
        const entry = termEntryOf({
          ...args.term === undefined ? {} : { term: args.term },
          ...args.target === undefined ? {} : { target: args.target },
          ...args.evidence === undefined ? {} : { evidence: args.evidence },
          ...args.confirmed === undefined ? {} : { confirmed: args.confirmed },
        })
        const current = await readProjectFile(ctx, scope.workspace, 'terms', exec.signal)
        const next = applyTerm(current.exists ? current.text : undefined, entry, args.action)
        await writeProjectFile(ctx, session, scope.workspace, 'terms', next.text, exec.signal,
          current.exists ? { kind: 'replace', version: current.version } : { kind: 'create' })
        const warnings: string[] = []
        try {
          await ensureProjectsIgnored(ctx, session, scope.workspace, exec.signal)
        } catch (error: unknown) {
          warnings.push(`could not ensure .dsh/.gitignore ignores projects/: ${errorMessage(error)}`)
        }
        return {
          action: args.action,
          path: `${PROJECTS_DIRECTORY}/terms.md`,
          file: 'terms',
          entries: next.entries,
          ...warnings.length === 0 ? {} : { warnings },
        }
      }
      const synced = await syncProjections(ctx, session, scope.workspace, workspaceId, exec.signal)
      return {
        action: 'sync',
        path: PROJECTS_DIRECTORY,
        changed: synced.changed,
        files: synced.files.map(file => ({
          file: file.file,
          path: file.path,
          outcome: file.outcome,
          drift: file.drift,
          ...file.error === undefined ? {} : { error: file.error },
        })),
        ignore: synced.ignore,
        ...synced.ignoreError === undefined ? {} : { ignoreError: synced.ignoreError },
        ...synced.warnings.length === 0 ? {} : { warnings: [...synced.warnings] },
      }
    },
  })
}
