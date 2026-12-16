/**
 * Preset-mounted intent contract: the read-only `intent_check` classifier,
 * the `intent_heuristic` store editor, and the static prompt section on the
 * work to finish before asking.
 *
 * The row touches no other tool. It registers no `tools/pre-execute`,
 * `tools/result`, or `agent/pre-step` listener, leaves `ask_user_question`
 * unchanged, and gates no side effect. A deployment opts in by mounting this
 * row in the presets that carry the contract; the agent loop itself ships no
 * default. The row registers on the preset scope, so its tools and section
 * reach every agent composed from that preset and no other agent.
 * @module @deepseek-ai/dsh-agent-loop/intent-contract
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'
import { intentCheckTool, intentHeuristicTool } from './intent-tools.ts'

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

/** Prompt section name of the pre-ask guidance. */
export const INTENT_CONTRACT_SECTION_NAME = 'harness:intent-contract'

/**
 * Static guidance: settle the materials before asking, and record the question
 * that was missed. The text names the tools this row registers.
 */
export const INTENT_CONTRACT_SECTION_TEXT = `## Asking before acting

Before you ask the user a question, settle what the materials can settle:
- read the working directory and the workspace structure;
- read the Session history and the output of earlier tool calls;
- read any document or path the user named.

Ask only for a dimension those materials cannot answer. When you are unsure whether a message needs a question, call \`intent_check\` with the user message; it returns \`answer\`, \`clarify\`, or \`act\`, and it is read-only. When the user skips your question, corrects you, or answers a dimension you failed to ask, call \`intent_heuristic\` with action \`add\` to record the situation, the question you should have asked, what not to ask, and the instance that showed the gap.

Apply the harness signal discipline: silence, defaults, and clicks are not confirmation. For a request that names a noun or short phrase, resolve each term to a concrete object from real materials (service, file and line, config key, command, log line) before acting. When a term maps to two or more objects or to none, ask one question listing candidates from real materials, each saying what changes if chosen; spend no more than 60 seconds on a term before asking with the candidates you already have. Once the user picks an object, it is the only one you may change; when the scene contradicts it, stop and ask. For irreversible or production work, require the user's own restatement (the object, a wrong line, or a numeric standard) or independent evidence consistent with the plan, and give each action two to four checkable standards covering the result, scope, rollback, and invariant.`

/**
 * Mount the contract on one preset scope.
 * @param ctx - preset scope that owns the tool registrations and the prompt section.
 * @param config - explicit switch; `false` disables the mounted row.
 */
export function apply(ctx: Context, config: Config): void {
  if (config.intentContract === false) return
  ctx.tools.register(intentCheckTool())
  ctx.tools.register(intentHeuristicTool())
  ctx.systemPrompt.section({
    name: INTENT_CONTRACT_SECTION_NAME,
    order: ctx.systemPrompt.getSectionOrder('INTENT_CONTRACT'),
    text: INTENT_CONTRACT_SECTION_TEXT,
  })
}
