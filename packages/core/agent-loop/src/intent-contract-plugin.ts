/**
 * Preset-mounted intent contract: admission compile, side-effect gate, and the
 * dynamic reminder contribution.
 *
 * A deployment opts in by mounting this row in the presets that carry the
 * contract; the agent loop itself ships no default. The row registers on the
 * preset scope, whose listeners cover every agent composed from that preset
 * (an ancestor scope observes descendant activity) and no other agent.
 * @module @deepseek-ai/dsh-agent-loop/intent-contract
 */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import z from '@deepseek-ai/schemastery'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'
import {
  INTENT_CONTRACT_CONTEXT_NAME,
  SIDE_EFFECT_TOOL_NAMES,
  compileDraft,
  confirmFromAnswer,
  confirmFromCorrection,
  currentIntentSpec,
  intentReminderText,
  isIntentCorrection,
  requiresIntentCompile,
  userText,
  validateIntentQuestion,
  type IntentSpec,
} from './intent-contract.ts'

/** Plugin name used by Loader diagnostics. */
export const name = 'intent-contract'

/** The preset scope must expose the tool registry and prompt assembly. */
export const inject = ['tools', 'systemPrompt']

/** Loader configuration: mounting the row enables the contract. */
export interface Config {
  /** Mounted rows must state the contract explicitly; omitted means enabled. */
  intentContract?: boolean
}

/** Loader schema; the explicit `true` keeps every preset declaration readable. */
export const Config = z.object({
  intentContract: z.boolean().default(true),
})

/** Read the first answer from a successful `ask_user_question` result value. */
function readAnswer(value: unknown): { selected: readonly string[]; custom?: string } | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const answers: unknown = (value as { answers?: unknown }).answers
  if (!Array.isArray(answers) || answers.length === 0) return undefined
  const answer: unknown = answers[0]
  if (typeof answer !== 'object' || answer === null) return undefined
  const record = answer as { selected?: unknown; custom?: unknown }
  const selected = Array.isArray(record.selected)
    ? record.selected.filter((item): item is string => typeof item === 'string')
    : []
  const custom = typeof record.custom === 'string' ? record.custom : undefined
  return custom === undefined ? { selected } : { selected, custom }
}

/** Compile or settle the contract for the messages entering one step. */
function admit(agent: Agent, messages: readonly UserMessage[], turn: number): void {
  if (agent.role === 'subagent') return
  for (const message of messages) {
    if (message.source.kind !== 'user') continue
    const text = userText(message)
    if (text.trim() === '') continue
    const spec = currentIntentSpec(agent.session)
    if (spec === undefined || spec.status === 'confirmed' || spec.status === 'halted') {
      if (requiresIntentCompile(text)) agent.session.append('intent/spec', compileDraft(text, turn))
      continue
    }
    // An open intent takes the next short message as its answer or narrowing.
    if (isIntentCorrection(text)) agent.session.append('intent/spec', confirmFromCorrection(spec, text))
    else if (requiresIntentCompile(text)) agent.session.append('intent/spec', compileDraft(text, turn))
  }
}

/** Append one spec snapshot. */
function append(agent: Agent, spec: IntentSpec): void {
  agent.session.append('intent/spec', spec)
}

/**
 * Mount the contract on one preset scope.
 * @param ctx - preset scope that owns the listeners and the reminder.
 * @param config - explicit switch; `false` disables the mounted row.
 */
export function apply(ctx: Context, config: Config): void {
  if (config.intentContract === false) return
  ctx.systemPrompt.context({
    name: INTENT_CONTRACT_CONTEXT_NAME,
    order: ctx.systemPrompt.getContextOrder('INTENT_CONTRACT'),
    required: false,
    text: ({ session }) => session === undefined ? '' : intentReminderText(currentIntentSpec(session)),
  })
  ctx.on('tools/pre-execute', async (exec, next) => {
    const agent = exec.agent
    if (agent === undefined) return next()
    const spec = currentIntentSpec(agent.session)
    if (spec === undefined || spec.status === 'confirmed') return next()
    if (exec.name === 'ask_user_question') {
      const question = validateIntentQuestion(exec.arguments)
      if (question === undefined) {
        return {
          kind: 'deny',
          reason: 'Intent question refused: ask exactly one question with two concrete options '
            + '(the recommended default first) and no multi-select, then stop.',
        }
      }
      append(agent, {
        ...spec,
        status: 'questioning',
        question: { text: question.text, options: question.options, recommended: 0 },
      })
      return next()
    }
    if (SIDE_EFFECT_TOOL_NAMES.has(exec.name)) {
      return {
        kind: 'deny',
        reason: `Intent not confirmed: the user has not answered what "${spec.goal}" should produce. `
          + 'Ask one bounded question (two options, recommended default first) before writing, publishing, or dispatching.',
      }
    }
    return next()
  })
  ctx.on('tools/result', (exec, result) => {
    const agent = exec.agent
    if (agent === undefined || exec.name !== 'ask_user_question') return
    const spec = currentIntentSpec(agent.session)
    if (spec === undefined || spec.status !== 'questioning') return
    if (result.isError) {
      append(agent, { ...spec, status: 'draft' })
      return
    }
    const answer = readAnswer(result.value)
    if (answer === undefined) return
    append(agent, confirmFromAnswer(spec, answer))
  })
  ctx.on('agent/pre-step', async ({ agent, messages, turn }, next) => {
    admit(agent, messages, turn)
    return next()
  })
}
