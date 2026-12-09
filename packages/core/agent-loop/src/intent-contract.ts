/**
 * Intent contract: compile an ambiguous user request into a draft IntentSpec at
 * admission, keep side-effect tools unavailable until a human answer confirms
 * it, and record every spec state as an append-only `intent/spec` Session event.
 *
 * The compile step is deliberately rule-based and cheap: only a short bare
 * topic ("打包知识库与mcp脚本") is compiled, because that shape names a topic
 * rather than a deliverable. The model then asks one bounded question through
 * the existing `ask_user_question` tool; this module validates the question
 * shape at the tool boundary, so an invalid "half question" is refused instead
 * of being treated as an answer.
 *
 * The contract is also replayed from the Session log, never from memory: a
 * resumed Session reads its latest `intent/spec` event, so the gate and the
 * reminder agree with what was committed.
 * @module @deepseek-ai/dsh-agent-loop/intent-contract
 */
import type { Session, SessionEvent, UserMessage } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'

/** Registry name of the dynamic intent reminder contribution. */
export const INTENT_CONTRACT_CONTEXT_NAME = 'harness:intent-contract'

/** Longest request still treated as a bare topic rather than an explicit command. */
export const SHORT_REQUEST_LIMIT = 24

/** One human-only dimension the spec is still missing. */
export type IntentStatus = 'draft' | 'questioning' | 'confirmed' | 'halted'

/** Deliverable kind the draft infers from the request wording. */
export type IntentDeliverableKind = 'code' | 'doc' | 'answer' | 'action' | 'package'

/** One bounded question: exactly two options, one positional default. */
export interface IntentQuestion {
  /** Question text shown to the user. */
  readonly text: string
  /** The two concrete options, in display order. */
  readonly options: readonly [string, string]
  /** Index of the recommended default; always the first option. */
  readonly recommended: 0 | 1
}

/** What the request must produce. */
export interface IntentDeliverable {
  /** Kind inferred from the request wording. */
  readonly kind: IntentDeliverableKind
  /** Target paths named by the request; empty until the answer names them. */
  readonly target: readonly string[]
  /** Format constraint established by the answer. */
  readonly format?: string
}

/** Workspace boundary of the request. */
export interface IntentScope {
  /** Paths the request references read-only. */
  readonly referenced: readonly string[]
  /** What the request explicitly does not cover. */
  readonly nonGoals: readonly string[]
}

/** Compiled state of one admitted request. */
export interface IntentSpec {
  /** One sentence: verb plus object, taken from the user message. */
  readonly goal: string
  /** The requested deliverable. */
  readonly deliverable: IntentDeliverable
  /** Workspace boundary. */
  readonly scope: IntentScope
  /** Constraints, including every human answer or correction. */
  readonly constraints: readonly string[]
  /** Human-only dimensions still unanswered. */
  readonly missing: readonly string[]
  /** Current contract state. */
  readonly status: IntentStatus
  /** The single question while `questioning`. */
  readonly question?: IntentQuestion
  /** Turn whose admitted request produced this snapshot. */
  readonly turn: number
  /** Answer or correction that confirmed the spec. */
  readonly resolution?: string
}

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** Complete post-change IntentSpec snapshot; append-only, latest wins. */
    'intent/spec': IntentSpec
  }
}

/** Tool names that write files, edit, publish artifacts, or dispatch work. */
export const SIDE_EFFECT_TOOL_NAMES: ReadonlySet<string> = new Set([
  'write',
  'edit',
  'apply_patch',
  'workspace_artifacts',
  'workspace_sessions',
  'subagent',
  'subagent_fork',
  'workflow',
])

/** Correction wording that answers a pending intent question instead of starting a request. */
const CORRECTION_HINTS = ['现状', '历史', '就按', '按你', '不要', '别', '都行', '可以', '只'] as const

/** Deliverable nouns that name what to produce without saying where or in what form. */
const DELIVERABLE_NOUN = /README|文档|报告|方案|清单|说明|安装包|软件包|package|doc(?:ument)?|report/iu

/** An output format statement that makes the deliverable specific enough to act on. */
const FORMAT_STATEMENT = /格式|markdown|\bmd\b|\bpdf\b|\bdocx\b|模板|字数|篇幅/iu

/** Text of every text block in one admitted user message. */
export function userText(message: UserMessage): string {
  return message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

/**
 * Whether one admitted request is a bare topic that must be compiled.
 *
 * A message naming a file, directory, line, or explicit target describes a
 * concrete object, so it is treated as a command. The rule is intentionally
 * narrow: a false negative merely skips the gate, while every compiled request
 * pays one question before a write.
 * @param text - admitted user message text.
 * @returns whether admission must compile a draft IntentSpec.
 */
export function requiresIntentCompile(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed === '') return false
  if (trimmed.includes('\n')) return false
  // A path or an extension names the object itself.
  if (/[\\/]/u.test(trimmed)) return false
  if (/\.(?:[a-z0-9]{1,6})\b/iu.test(trimmed)) return false
  // An explicit file, line, or symbol target is a command, not a topic.
  if (/第\s*\d+\s*行|文件|函数|变量|目录|files?\b|lines?\b/iu.test(trimmed)) return false
  // A question asks for an answer; a greeting or acknowledgement carries no topic.
  if (/[?？]\s*$/u.test(trimmed)) return false
  if (/^(?:hi|hello|hey|你好|您好|在吗|谢谢|多谢|好的|收到|ok|okay|嗯|啊)\s*[!！。.]*$/iu.test(trimmed)) return false
  if (trimmed.length <= SHORT_REQUEST_LIMIT) return true
  // A long request that names a deliverable but neither a target nor a format
  // is still a topic: the missing dimensions are the ones only the user owns.
  return DELIVERABLE_NOUN.test(trimmed) && !FORMAT_STATEMENT.test(trimmed)
}

/**
 * Whether a pending request is being corrected rather than restated.
 * @param text - admitted user message text.
 * @returns whether the message answers or narrows the pending intent.
 */
export function isIntentCorrection(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed === '' || trimmed.length > SHORT_REQUEST_LIMIT) return false
  return CORRECTION_HINTS.some(hint => trimmed.includes(hint))
}

/** Infer the deliverable kind from the request wording. */
function inferDeliverableKind(text: string): IntentDeliverableKind {
  if (/打包|package|发布|安装包/iu.test(text)) return 'package'
  if (/README|文档|说明|doc/iu.test(text)) return 'doc'
  if (/修|改|实现|加|删|重构|fix|implement/iu.test(text)) return 'code'
  if (/查|回答|解释|为什么|how|why/iu.test(text)) return 'answer'
  return 'action'
}

/**
 * Compile one admitted topic into a draft spec with its open dimensions.
 * @param text - admitted user message text.
 * @param turn - turn that admitted the message.
 * @returns the draft snapshot to append.
 */
export function compileDraft(text: string, turn: number): IntentSpec {
  const goal = text.trim()
  return {
    goal,
    deliverable: { kind: inferDeliverableKind(goal), target: [] },
    scope: { referenced: [], nonGoals: [] },
    constraints: [],
    missing: ['deliverable target', 'output format'],
    status: 'draft',
    turn,
  }
}

/**
 * Latest committed spec of one Session.
 * @param events - committed Session events, oldest first.
 * @returns the newest `intent/spec` snapshot, or undefined before the first.
 */
export function intentSpecOf(events: readonly SessionEvent[]): IntentSpec | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type === 'intent/spec') return event.data
  }
  return undefined
}

/** Latest committed spec of a live Session. */
export function currentIntentSpec(session: Session): IntentSpec | undefined {
  // oxlint-disable-next-line typescript/no-deprecated -- Existing Session history read; migration deferred.
  return intentSpecOf(session.snapshotEvents())
}

/**
 * The reminder injected into runtime context while the contract is open.
 * @param spec - latest committed spec, or undefined when nothing was compiled.
 * @returns the reminder text, or '' when no reminder applies.
 */
export function intentReminderText(spec: IntentSpec | undefined): string {
  if (spec === undefined || spec.status === 'confirmed') return ''
  if (spec.status === 'halted') {
    return 'Intent halted: the request rests on a contradiction or on a premise the workspace denies. Do not write, edit, publish, or dispatch; explain the contradiction and stop.'
  }
  const open = spec.missing.length === 0 ? '' : ` Open dimensions: ${spec.missing.join('; ')}.`
  return `Intent not confirmed (${spec.status}): "${spec.goal}". Do not write, edit, publish, or dispatch until the user answers. Ask exactly one question through ask_user_question with two concrete options, the recommended default first.${open}`
}

/** The validated shape one `ask_user_question` call must have for an open intent. */
export interface ValidatedIntentQuestion {
  /** Question text. */
  readonly text: string
  /** The two option labels in display order. */
  readonly options: readonly [string, string]
}

/**
 * Read and validate one `ask_user_question` argument object against the
 * intent question contract: exactly one question, two concrete options, no
 * multi-select. The first option is the recommended default by position.
 * @param args - the tool call's parsed arguments.
 * @returns the validated question, or undefined when the call is malformed.
 */
export function validateIntentQuestion(args: unknown): ValidatedIntentQuestion | undefined {
  if (typeof args !== 'object' || args === null) return undefined
  const questions: unknown = (args as { questions?: unknown }).questions
  if (!Array.isArray(questions) || questions.length !== 1) return undefined
  const question: unknown = questions[0]
  if (typeof question !== 'object' || question === null) return undefined
  const record = question as { question?: unknown; options?: unknown; multi_select?: unknown }
  if (typeof record.question !== 'string' || record.question.trim() === '') return undefined
  if (record.multi_select === true) return undefined
  const options: unknown = record.options
  if (!Array.isArray(options) || options.length !== 2) return undefined
  const labels: string[] = []
  for (const option of options) {
    if (typeof option !== 'object' || option === null) return undefined
    const label: unknown = (option as { label?: unknown }).label
    if (typeof label !== 'string' || label.trim() === '') return undefined
    labels.push(label.trim())
  }
  const [first, second] = labels
  if (first === undefined || second === undefined || first === second) return undefined
  return { text: record.question.trim(), options: [first, second] }
}

/** One answer block of the `ask_user_question` result value. */
export interface IntentAnswer {
  /** Selected option labels. */
  readonly selected: readonly string[]
  /** Free-text answer that overrides the labels. */
  readonly custom?: string
}

/**
 * Confirm a questioning spec from the user's answer.
 * @param spec - the questioning snapshot.
 * @param answer - the user's answer value.
 * @returns the confirmed snapshot to append.
 */
export function confirmFromAnswer(spec: IntentSpec, answer: IntentAnswer): IntentSpec {
  const question = spec.question
  const fallback = question?.options[question.recommended] ?? spec.goal
  const label = answer.custom ?? answer.selected[0] ?? fallback
  return {
    ...spec,
    status: 'confirmed',
    missing: [],
    constraints: [...spec.constraints, label],
    deliverable: { ...spec.deliverable, format: label },
    resolution: label,
  }
}

/**
 * Confirm a pending spec from a short correction message ("就写现状").
 * @param spec - the pending snapshot.
 * @param text - the correcting message text.
 * @returns the confirmed snapshot to append.
 */
export function confirmFromCorrection(spec: IntentSpec, text: string): IntentSpec {
  const constraint = text.trim()
  return {
    ...spec,
    status: 'confirmed',
    missing: [],
    constraints: [...spec.constraints, constraint],
    deliverable: { ...spec.deliverable, format: constraint },
    resolution: constraint,
  }
}
