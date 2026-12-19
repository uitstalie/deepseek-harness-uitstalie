/**
 * Fine-grained projections of the composite workspace tools.
 *
 * Each projection fixes one `action` and keeps only that action's parameters,
 * so a preset can allow one action without paying for the composite schema.
 * The composite tools stay registered beside the projections for presets
 * whose face keeps the full action set; both forms call the same
 * implementation.
 * @module @deepseek-ai/dsh-workspace-tools/split
 */

import type { AgentRole } from '@deepseek-ai/dsh-agent'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'

/** One fine-grained projection of a composite tool. */
export interface ActionSplit {
  /** Action the projection passes to the composite implementation. */
  readonly action: string
  /** Tool-name suffix appended to the composite name. */
  readonly suffix: string
  /** Model-facing description of this single action. */
  readonly description: string
  /** Parameter names the action accepts, in declaration order. */
  readonly fields: readonly string[]
  /** Declarative role floor for this action. */
  readonly minRole: AgentRole
}

/**
 * Build the fine-grained tools of one composite definition.
 * @param base - the composite tool definition.
 * @param splits - one entry per accepted action.
 * @returns the projected tool definitions, in table order.
 * @throws Error when the table names a parameter the composite does not declare.
 */
export function actionTools(base: ToolDefinition, splits: readonly ActionSplit[]): ToolDefinition[] {
  return splits.map(split => ({
    ...base,
    // Every projected action of these composites writes control-plane records
    // outside the checkout, so the projection never joins the write lease.
    lease: 'exempt',
    name: `${base.name}_${split.suffix}`,
    description: split.description,
    parameters: actionParameters(base, split.fields),
    minRole: split.minRole,
    // Opt-in projection: registered everywhere, loaded only once a request
    // activates it (a preset tool-face activates its declared allow list), so
    // the split never enlarges a first-request face that does not allow it.
    deferLoading: true,
    async execute(args, exec) {
      return await base.execute(typeof args === 'object' && args !== null ? { ...args, action: split.action } : args, exec)
    },
  }))
}

/**
 * Keep only the named parameters of a composite schema.
 * @param base - the composite tool definition.
 * @param fields - parameter names the action keeps.
 * @returns an object schema with those properties and their own required flags.
 * @throws Error when the composite does not declare one of the names.
 */
function actionParameters(base: ToolDefinition, fields: readonly string[]): ToolDefinition['parameters'] {
  const declared = (base.parameters as { properties?: Record<string, unknown> }).properties
  const properties: Record<string, unknown> = {}
  for (const field of fields) {
    const property = declared?.[field]
    if (property === undefined) throw /* plain-error: legacy */ new Error(`workspace tool split: ${base.name} declares no "${field}" parameter`)
    properties[field] = property
  }
  return { type: 'object', properties }
}

/** Fine-grained projections of `workspace_sessions`. */
export const WORKSPACE_SESSIONS_SPLITS: readonly ActionSplit[] = [
  {
    action: 'list_workspaces', suffix: 'list_workspaces', minRole: 'subagent', fields: [],
    description: 'List the registered workspaces with id, title, role, and session count.',
  },
  {
    action: 'list', suffix: 'list', minRole: 'subagent', fields: ['workspace', 'status', 'cursor', 'limit'],
    description: 'List the sessions of a workspace with status, activity, and recent progress.',
  },
  {
    action: 'get', suffix: 'get', minRole: 'subagent', fields: ['workspace', 'sessionId'],
    description: 'Read one workspace session: status, composition, and recent progress.',
  },
  {
    action: 'run', suffix: 'run', minRole: 'agent',
    fields: ['workspace', 'sessionId', 'task', 'title', 'text', 'delivery', 'new_session', 'agentPreset', 'taskId', 'handover', 'provider', 'model', 'reasoning_effort'],
    description: 'Start a new session by default (optionally from a structured handover), or reuse the session named by sessionId.',
  },
  {
    action: 'start', suffix: 'start', minRole: 'agent',
    fields: ['workspace', 'task', 'title', 'agentPreset', 'taskId', 'handover', 'provider', 'model', 'reasoning_effort'],
    description: 'Start a new session in a workspace with a first task or a structured handover.',
  },
  {
    action: 'append', suffix: 'append', minRole: 'agent',
    fields: ['workspace', 'sessionId', 'text', 'delivery', 'provider', 'model', 'reasoning_effort'],
    description: 'Continue an existing session with new text.',
  },
  {
    action: 'prompt', suffix: 'prompt', minRole: 'agent',
    fields: ['workspace', 'sessionId', 'text', 'delivery', 'provider', 'model', 'reasoning_effort'],
    description: 'Send text to an explicit session.',
  },
  {
    action: 'stop', suffix: 'stop', minRole: 'agent', fields: ['workspace', 'sessionId', 'scope'],
    description: 'Stop a session with a scope (turn, work, all) without admitting new input.',
  },
  {
    action: 'abort', suffix: 'abort', minRole: 'agent', fields: ['workspace', 'sessionId', 'text'],
    description: 'Stop the running turn of a session, then deliver text.',
  },
  {
    action: 'fork', suffix: 'fork', minRole: 'agent', fields: ['workspace', 'sessionId', 'atSeq'],
    description: 'Fork a session at a recorded event sequence.',
  },
  {
    action: 'archive', suffix: 'archive', minRole: 'agent', fields: ['workspace', 'sessionId'],
    description: 'Archive a stored session.',
  },
  {
    action: 'compact', suffix: 'compact', minRole: 'agent', fields: ['workspace', 'sessionId'],
    description: 'Compact a session history.',
  },
  {
    action: 'delete', suffix: 'delete', minRole: 'agent', fields: ['workspace', 'sessionId', 'confirm'],
    description: 'Delete a stored session when the host exposes deletion.',
  },
  {
    action: 'job_kill', suffix: 'job_kill', minRole: 'agent', fields: ['workspace', 'sessionId', 'jobId'],
    description: 'Kill a background job bound to a stopped turn of a session.',
  },
  {
    action: 'job_adopt', suffix: 'job_adopt', minRole: 'agent', fields: ['workspace', 'sessionId', 'jobId'],
    description: 'Adopt a background job bound to a stopped turn so the bound-work window no longer reaps it.',
  },
]

/** Fine-grained projections of `workspace_tasks`. */
export const WORKSPACE_TASKS_SPLITS: readonly ActionSplit[] = [
  {
    action: 'list', suffix: 'list', minRole: 'subagent', fields: ['workspace', 'status', 'assignee', 'cursor', 'limit'],
    description: 'List the dispatch tasks of a workspace.',
  },
  {
    action: 'get', suffix: 'get', minRole: 'subagent', fields: ['workspace', 'taskId'],
    description: 'Read one dispatch task with its receipts.',
  },
  {
    action: 'create', suffix: 'create', minRole: 'agent',
    fields: ['workspace', 'taskId', 'status', 'assignee', 'title', 'goal', 'acceptance', 'boundaries', 'outputForm',
      'intentId', 'intentVersion', 'coverage', 'nonCoverage', 'taskType', 'targetSessionId', 'note', 'requestId'],
    description: 'Create a dispatch task, optionally against an active intent card.',
  },
  {
    action: 'update', suffix: 'update', minRole: 'agent',
    fields: ['workspace', 'taskId', 'status', 'assignee', 'note'],
    description: 'Move a dispatch task to another state or assignee.',
  },
  {
    action: 'receipt', suffix: 'receipt', minRole: 'agent',
    fields: ['workspace', 'taskId', 'status', 'alignment', 'note', 'requestId'],
    description: 'Append the executor receipt that checks a task against its intent card.',
  },
]

/** Fine-grained projections of `workspace_message`. */
export const WORKSPACE_MESSAGE_SPLITS: readonly ActionSplit[] = [
  {
    action: 'send', suffix: 'send', minRole: 'agent',
    fields: ['workspace', 'targetSessionId', 'text', 'kind', 'priority', 'urgentReason', 'mode', 'replyTo', 'references',
      'taskId', 'requestId'],
    description: 'Send one message to a session.',
  },
  {
    action: 'read', suffix: 'read', minRole: 'subagent',
    fields: ['workspace', 'targetSessionId', 'messageId', 'cursor', 'limit'],
    description: 'Read one message or a page of a session inbox.',
  },
  {
    action: 'status', suffix: 'status', minRole: 'subagent',
    fields: ['workspace', 'targetSessionId', 'messageId'],
    description: 'Read one message delivery status and receipts.',
  },
  {
    action: 'retry', suffix: 'retry', minRole: 'agent', fields: ['workspace', 'messageId'],
    description: 'Re-deliver one failed message under its original identity.',
  },
  {
    action: 'edit', suffix: 'edit', minRole: 'agent', fields: ['workspace', 'messageId', 'text'],
    description: 'Rewrite the body of your own still-pending next-turn queued message, keeping its id, position, and header.',
  },
  {
    action: 'retract', suffix: 'retract', minRole: 'agent', fields: ['workspace', 'messageId'],
    description: 'Withdraw your own still-pending next-turn queued message and mark its ledger record retracted.',
  },
]

/** Fine-grained projections of `workspace_intents`. */
export const WORKSPACE_INTENTS_SPLITS: readonly ActionSplit[] = [
  {
    action: 'create', suffix: 'create', minRole: 'agent',
    fields: ['workspace', 'rawUserText', 'items', 'sourceSessionId', 'sourceTurn', 'requestId'],
    description: 'Record what the user asked for as an intent card.',
  },
  {
    action: 'get', suffix: 'get', minRole: 'subagent', fields: ['workspace', 'intentId', 'version'],
    description: 'Read one intent card version.',
  },
  {
    action: 'confirm', suffix: 'confirm', minRole: 'agent',
    fields: ['workspace', 'intentId', 'version', 'decision', 'note', 'requestId'],
    description: 'Confirm or reject the proposed parts of an intent card.',
  },
  {
    action: 'correct', suffix: 'correct', minRole: 'agent',
    fields: ['workspace', 'intentId', 'version', 'correctionText', 'reason', 'taskId', 'taskType', 'requestId'],
    description: 'Append a corrected intent card version.',
  },
  {
    action: 'history', suffix: 'history', minRole: 'subagent',
    fields: ['workspace', 'intentId', 'cursor', 'limit'],
    description: 'List the recorded intent card versions.',
  },
  {
    action: 'metrics', suffix: 'metrics', minRole: 'subagent', fields: ['workspace'],
    description: 'Summarize dispatch alignment against intent cards.',
  },
]
