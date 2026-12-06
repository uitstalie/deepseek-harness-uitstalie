/**
 * `workspace_context` — the state card a session reads at start and writes at
 * each milestone.
 *
 * The card is the workspace's durable answer to "where was this work": it
 * survives the Session that wrote it, and a session that is interrupted leaves
 * the last milestone on disk unchanged. Writes are explicit and versioned: each
 * one mints the next version, and a receipt cites the version it worked from,
 * so a later reader can tell whether the card moved under it.
 *
 * Nothing here runs on a turn boundary. An ordinary turn writes no card, and a
 * milestone write is the caller's decision — which is what lets an interrupted
 * session keep the milestones it already reached.
 *
 * @module @deepseek-ai/dsh-workspace-tools/context
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import { WorkspaceScopeError } from './errors.ts'
import { listTasks, readTask } from './store.ts'
import type { TaskRecord } from './records.ts'
import { caseCardText, readCaseCard, writeCaseState } from './state.ts'
import type { CaseCard } from './state.ts'
import { resolveWorkspace } from './scope.ts'

/** Section limits, so one milestone cannot turn the card into a transcript. */
const ITEM_LIMIT = 240
const ITEMS_LIMIT = 8

/**
 * Build `workspace_context`.
 * @param ctx - context carrying the store and the workspace registry.
 * @returns the tool definition.
 */
export function workspaceContextTool(ctx: Context): ToolDefinition {
  return defineTool({
    lease: 'exempt',
    name: 'workspace_context',
    description:
      'Read or write the state card of one dispatch task. `read` returns the card and its version; `write` records '
      + 'a milestone — settled conclusions, open questions, failed paths, key files, next step — and mints the next '
      + 'version. The card is a workspace file, so a milestone survives an interrupted session; a done receipt must '
      + 'cite the version it worked from. Omit `taskId` for this session\'s task. Write at milestones.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['read', 'write'],
        description: '`read` the card; `write` a milestone.',
      },
      workspace: {
        type: 'string',
        description: 'Workspace id; defaults to the caller\'s.',
      },
      taskId: {
        type: 'string',
        description: 'Task; defaults to this session\'s task.',
      },
      request: {
        type: 'string',
        description: '`write`: the current task in one line; defaults to the goal.',
      },
      judgment: {
        type: 'string',
        description: '`write`: settled conclusion and reason; keeps the current value.',
      },
      open: {
        type: 'array',
        items: { type: 'string' },
        description: `\`write\`: open questions (max ${String(ITEMS_LIMIT)}); replaces the list.`,
      },
      failed: {
        type: 'array',
        items: { type: 'string' },
        description: `\`write\`: tried and rejected paths (max ${String(ITEMS_LIMIT)}); replaces the list.`,
      },
      files: {
        type: 'array',
        items: { type: 'string' },
        description: `\`write\`: key files (max ${String(ITEMS_LIMIT)}); replaces the list.`,
      },
      next: {
        type: 'string',
        description: '`write`: the one-line next step.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          workspace: { type: 'string', required: true },
          taskId: { type: 'string', required: true },
          version: { type: 'integer', required: true },
          hash: { type: 'string', required: true },
          card: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: `state card ${value.taskId} v${String(value.version)} (${value.hash})\n${value.card}` }],
    },
    async execute(args, exec) {
      const session = exec.agent?.session
      if (session === undefined) throw new WorkspaceScopeError('workspace_context requires a caller Session', 'WORKSPACE_UNKNOWN')
      const scope = await resolveWorkspace(ctx, session, `context.${args.action}`, args.workspace)
      const taskId = await resolveTaskId(ctx, String(scope.workspace.id), args.taskId, exec)
      const previous = await readCaseCard(ctx, String(scope.workspace.id), taskId, exec.signal)
      if (args.action === 'read') {
        return {
          workspace: String(scope.workspace.id),
          taskId,
          version: previous?.parsed.version ?? 0,
          hash: previous?.parsed.bodyHash ?? '',
          card: previous?.text ?? '',
        }
      }
      const stored = await readTask(ctx, String(scope.workspace.id), taskId, exec.signal)
      if (stored === undefined) throw new ToolArgsError([`task ${taskId} does not exist in this workspace`])
      const { task } = stored
      const parsed = previous?.parsed
      // A write that names a section replaces it; one that omits it keeps what
      // the card already said.
      const open = args.open === undefined ? parsed?.card.open : bounded(args.open)
      const failed = args.failed === undefined ? parsed?.card.failed : bounded(args.failed)
      const files = args.files === undefined ? parsed?.card.files : bounded(args.files)
      const card: CaseCard = {
        taskId,
        request: args.request ?? task.goal,
        judgment: args.judgment ?? parsed?.card.judgment ?? 'approved',
        target: task.targetSessionId ?? parsed?.card.target ?? 'new',
        status: task.status,
        next: args.next ?? parsed?.card.next ?? '-',
        decisions: task.decisions ?? parsed?.card.decisions ?? [],
        updatedAt: new Date().toISOString(),
        ...open === undefined ? {} : { open },
        ...failed === undefined ? {} : { failed },
        ...files === undefined ? {} : { files },
      }
      const version = await writeCaseState(ctx, String(scope.workspace.id), card, {
        ...(exec.agent?.session === undefined ? {} : { session: exec.agent.session }),
        signal: exec.signal,
      })
      return {
        workspace: String(scope.workspace.id),
        taskId,
        version: version.version,
        hash: version.hash,
        card: caseCardText(card, version.version),
      }
    },
  })
}

/**
 * Carry one milestone section into the next card.
 *
 * A write that names a section replaces it; one that omits it keeps whatever the
 * card already said, so a milestone can move one section without restating the
 * others.
 * @param provided - the caller's items for this section, when it sent any.
 * @param current - the section the card currently holds.
 * @returns the spread carrying that section, or nothing when neither exists.
 */
/**
 * Bound one milestone list so a card stays a card.
 * @param items - the caller's items.
 * @returns the items, trimmed, without blanks, at most the section limit.
 * @throws ToolArgsError when an item is longer than one line's worth.
 */
function bounded(items: readonly string[]): readonly string[] {
  const trimmed = items.map(item => item.trim()).filter(item => item !== '')
  const tooLong = trimmed.find(item => item.length > ITEM_LIMIT)
  if (tooLong !== undefined) {
    throw new ToolArgsError([`each milestone item is at most ${String(ITEM_LIMIT)} characters; "${tooLong}" is longer`])
  }
  return trimmed.slice(0, ITEMS_LIMIT)
}

/**
 * Resolve the task a context action addresses.
 * @param ctx - context carrying the store.
 * @param workspaceId - workspace that owns the task.
 * @param requested - the id the caller named, when it named one.
 * @param exec - tool execution, supplying the caller Session and cancellation.
 * @returns the task id.
 * @throws ToolArgsError when the caller named no task and runs none.
 */
async function resolveTaskId(
  ctx: Context,
  workspaceId: string,
  requested: string | undefined,
  exec: { readonly agent?: { readonly session: { readonly id: string } } | undefined; readonly signal: AbortSignal },
): Promise<string> {
  if (requested !== undefined && requested !== '') return requested
  const sessionId = exec.agent === undefined ? undefined : exec.agent.session.id
  if (sessionId !== undefined) {
    const tasks = await listTasks(ctx, workspaceId, exec.signal)
    const mine = tasks.find((task: TaskRecord) => task.targetSessionId === sessionId && task.status !== 'done' && task.status !== 'cancelled')
    if (mine !== undefined) return mine.taskId
  }
  throw new ToolArgsError(['name `taskId`: this session runs no open task, so the card it should read or write is ambiguous'])
}
