/**
 * Model-facing tools of the intent contract: the read-only `intent_check`
 * classifier and the `intent_heuristic` store editor.
 *
 * `intent_check` reads one user message (or the newest user message of the
 * calling Session) and returns a verdict without writing the Session, another
 * tool, or stored entries. `intent_heuristic` is the only writer; it appends,
 * lists, disables, and enables the user-level entries that the checker reads.
 * @module @deepseek-ai/dsh-agent-loop/intent-tools
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import {
  HEURISTIC_MATCH_KINDS,
  INTENT_VERDICTS,
  checkIntent,
  intentHeuristicsPath,
  loadIntentHeuristics,
  runIntentHeuristicAction,
} from './intent-heuristics.ts'
import type { IntentCheckResult, IntentHeuristic } from './intent-heuristics.ts'

/** Model-facing name of the read-only classifier. */
export const INTENT_CHECK_TOOL_NAME = 'intent_check'

/** Model-facing name of the heuristic store editor. */
export const INTENT_HEURISTIC_TOOL_NAME = 'intent_heuristic'

/**
 * Build the read-only `intent_check` tool.
 * @returns the tool definition registered through `ctx.tools`.
 */
export function intentCheckTool(): ToolDefinition {
  return defineTool({
    lease: 'read',
    environment: 'independent',
    name: INTENT_CHECK_TOOL_NAME,
    description:
      'Classify one user message as answer, clarify, or act before deciding whether to ask a question. '
      + 'Enabled learned heuristics are matched newest first and supply the verdict; otherwise greetings answer, '
      + 'a message naming a concrete object acts, a message of at most 24 characters with no object asks for a '
      + 'clarification, and anything longer acts. Read-only: it writes no Session event, changes no other tool, '
      + 'and never modifies the stored heuristics. '
      + '判断一条用户消息该直接回答（answer）、先反问（clarify），还是直接执行（act）；只读，不写会话，'
      + '不改其他工具，也不修改已存储的启发式。',
    parameters: {
      text: {
        type: 'string',
        description: 'User message text to classify. Omit to read the newest user message of this session. 省略时读取本会话最近一条用户消息。',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          verdict: { type: 'string', required: true, enum: [...INTENT_VERDICTS] },
          missing: {
            type: 'array',
            required: true,
            items: { type: 'string' },
          },
          matched: {
            type: 'array',
            required: true,
            items: { type: 'string' },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderCheck(value) }],
    },
    async execute(args, exec) {
      const text = args.text ?? await latestUserText(exec.agent)
      if (text === undefined) {
        throw new ToolArgsError(['text is required: this session has no earlier user message to read'])
      }
      return checkIntent(text, await loadIntentHeuristics())
    },
  })
}

/**
 * Build the `intent_heuristic` store editor.
 * @returns the tool definition registered through `ctx.tools`.
 */
export function intentHeuristicTool(): ToolDefinition {
  return defineTool({
    lease: 'exempt',
    environment: 'independent',
    name: INTENT_HEURISTIC_TOOL_NAME,
    description:
      'Add, list, disable, or enable a learned questioning heuristic. An entry records how to recognize a '
      + 'recurring situation, the verdict to use, the work to finish before asking, the question to ask, what '
      + 'not to ask, and the observation behind it. Entries persist at the user level and apply across '
      + 'processes, Sessions, and workspaces. Use it when the user skips a question or corrects you after '
      + 'answering, to record what you should have asked. '
      + '追加、列出、停用或启用一条可学习的提问启发式；条目记录识别方式、判定、提问前必做动作、该问什么、'
      + '不该问什么，以及观察到的实例；按用户级持久化，跨进程、跨会话、跨工作区生效。',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['add', 'list', 'disable', 'enable'],
        description: 'list reads the entries; add inserts one; disable and enable toggle matching and need id.',
      },
      id: { type: 'string', description: 'Required for disable and enable; optional for add (generated from the match when absent).' },
      match: { type: 'string', description: 'Required for add: the literal substring or regular-expression source that recognizes the situation.' },
      matchKind: { type: 'string', enum: [...HEURISTIC_MATCH_KINDS], description: 'For add: contains (default) or regex.' },
      verdict: { type: 'string', enum: [...INTENT_VERDICTS], description: 'For add: the verdict this situation receives; omit to leave the generic fallback in charge.' },
      before: {
        type: 'array',
        items: { type: 'string' },
        description: 'Work to finish before asking: read the workspace, the Session history, or a named document.',
      },
      ask: { type: 'string', description: 'Required for add: the question this situation calls for.' },
      avoid: { type: 'string', description: 'What not to ask in this situation.' },
      reason: { type: 'string', description: 'Required for add: why the entry exists, naming the observed instance.' },
      examples: {
        type: 'array',
        items: { type: 'string' },
        description: 'Example messages that belong to the situation.',
      },
      source: { type: 'string', description: 'Where the entry came from; defaults to agent.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string', required: true, enum: ['add', 'list', 'disable', 'enable'] },
          path: { type: 'string', required: true },
          heuristics: {
            type: 'array',
            required: true,
            items: heuristicEntrySchema,
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderAction(value.action, value.path, value.heuristics) }],
    },
    async execute(args, exec) {
      return runIntentHeuristicAction({
        action: args.action,
        ...args.id === undefined ? {} : { id: args.id },
        ...args.match === undefined ? {} : { match: args.match },
        ...args.matchKind === undefined ? {} : { matchKind: args.matchKind },
        ...args.verdict === undefined ? {} : { verdict: args.verdict },
        ...args.before === undefined ? {} : { before: args.before },
        ...args.ask === undefined ? {} : { ask: args.ask },
        ...args.avoid === undefined ? {} : { avoid: args.avoid },
        ...args.reason === undefined ? {} : { reason: args.reason },
        ...args.examples === undefined ? {} : { examples: args.examples },
        ...args.source === undefined ? {} : { source: args.source },
      }, intentHeuristicsPath(), exec.signal)
    },
  })
}

/** Canonical output declaration of one stored entry. */
const heuristicEntrySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true },
    match: {
      type: 'object',
      required: true,
      additionalProperties: false,
      properties: {
        kind: { type: 'string', required: true, enum: [...HEURISTIC_MATCH_KINDS] },
        pattern: { type: 'string', required: true },
      },
    },
    verdict: { type: 'string', enum: [...INTENT_VERDICTS] },
    before: { type: 'array', required: true, items: { type: 'string' } },
    ask: { type: 'string', required: true },
    avoid: { type: 'string', required: true },
    reason: { type: 'string', required: true },
    examples: { type: 'array', required: true, items: { type: 'string' } },
    source: { type: 'string', required: true },
    createdAt: { type: 'string', required: true },
    hits: { type: 'integer', required: true },
    disabled: { type: 'boolean', required: true },
  },
} as const

/**
 * Read the newest user message of one Session.
 * @param agent - calling agent, if the execution has one.
 * @returns the text blocks joined by newlines, or undefined when no user message exists.
 */
async function latestUserText(agent: Agent | undefined): Promise<string | undefined> {
  if (agent === undefined) return undefined
  const events = await agent.session.readEvents()
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type !== 'user/message' || event.data.source.kind !== 'user') continue
    return event.data.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
  }
  return undefined
}

/** Render one classification for the model. */
function renderCheck(result: IntentCheckResult): string {
  const lines = [`intent_check: ${result.verdict}`]
  if (result.missing.length > 0) lines.push(`missing: ${result.missing.join('; ')}`)
  if (result.matched.length > 0) lines.push(`matched: ${result.matched.join(', ')}`)
  return lines.join('\n')
}

/** Render one store action for the model. */
function renderAction(action: string, path: string, heuristics: readonly IntentHeuristic[]): string {
  if (action === 'list') {
    const lines = [`intent_heuristic list: ${String(heuristics.length)} entr${heuristics.length === 1 ? 'y' : 'ies'} at ${path}`]
    for (const entry of heuristics) lines.push(`- ${renderEntryLine(entry)}`)
    return lines.join('\n')
  }
  const entry = heuristics[0]
  if (entry === undefined) return `intent_heuristic ${action}: no entry`
  return `intent_heuristic ${action}: ${renderEntryLine(entry)}\npath: ${path}`
}

/** Render one entry as a compact line. */
function renderEntryLine(entry: IntentHeuristic): string {
  const verdict = entry.verdict === undefined ? 'fallback' : entry.verdict
  return `${entry.id} [${entry.disabled ? 'disabled' : 'enabled'}] ${entry.match.kind} "${entry.match.pattern}" -> ${verdict}`
}
