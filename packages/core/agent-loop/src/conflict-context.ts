/**
 * Deterministic detection of a repeated user correction and the dynamic
 * context text that escalates it.
 *
 * The detector reads committed Session events only. It fires when the trailing
 * user messages contain at least two corrections of the same request and an
 * assistant completion claim follows the first one, then stays silent for
 * {@link CONFLICT_SILENT_TURNS} turns and never repeats for the same correction
 * sequence. The escalation is one optional runtime-context contribution, so it
 * reaches the model inside the ordinary snapshot and leaves when it stops
 * matching.
 * @module @deepseek-ai/dsh-agent-loop/conflict-context
 */

import type { SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session'

/** Registry name of the escalation context contribution. */
export const CONFLICT_ESCALATION_CONTEXT_NAME = 'harness:conflict-escalation'

/** Trailing user messages one detection window covers. */
export const CONFLICT_WINDOW = 4

/** Character 2-gram Jaccard similarity at which a message restates the first request. */
export const CONFLICT_SIMILARITY_THRESHOLD = 0.4

/** Turns kept silent after one trigger. */
export const CONFLICT_SILENT_TURNS = 3

/** Words that mark a message as a correction of the earlier request. */
const CORRECTION_WORDS = ['还是', '仍然', '又', '没改', '不对', '不是', '听不进', '我说了', '几遍', '明明'] as const

/** Assistant claims that the request is already finished. */
const COMPLETION_WORDS = ['已改', '改好', '已处理', '已完成', '修好', 'done', 'fixed', 'already'] as const

/** Appended when the newest user message carries an image part. */
const IMAGE_NOTE = 'An attached image is the user\'s observation of their screen; describe it and reconcile it with your claim before answering.'

/**
 * Compose the escalation text.
 * @param corrections - number of corrections in the detection window.
 * @param hasImage - whether the newest user message carries an image part.
 * @returns the escalation text, with the image note appended when an image is attached.
 */
export function escalationText(corrections: number, hasImage: boolean): string {
  const text = `Repeated correction: the user has rejected the same request ${String(corrections)} times and your last completion claim was not accepted. Do not restate it. State the exact object you verified, name the two objects your evidence could describe, and ask one bounded question so the user picks the object. Do not change files until the object is confirmed.`
  return hasImage ? `${text}\n\n${IMAGE_NOTE}` : text
}

/** One user message in the detection window. */
interface UserObservation {
  /** Committed event seq. */
  readonly seq: SessionSeq
  /** Concatenated text blocks. */
  readonly text: string
  /** Whether the message carries an image part. */
  readonly hasImage: boolean
}

/** One assistant message and its seq. */
interface AssistantObservation {
  /** Committed event seq. */
  readonly seq: SessionSeq
  /** Concatenated text blocks, lowercased for the claim scan. */
  readonly text: string
}

/**
 * Character 2-gram Jaccard similarity of two messages.
 * @param left - first message.
 * @param right - second message.
 * @returns the intersection over union of their 2-gram sets, from 0 to 1.
 */
export function jaccard(left: string, right: string): number {
  const a = bigrams(left)
  const b = bigrams(right)
  if (a.size === 0 || b.size === 0) return a.size === b.size ? 1 : 0
  let intersection = 0
  for (const gram of a) if (b.has(gram)) intersection += 1
  return intersection / (a.size + b.size - intersection)
}

/**
 * Detect and remember conflict escalations for one Session.
 *
 * One instance per Agent owns the trigger bookkeeping. `section()` is
 * idempotent for one committed event list, so assembly and its refresh share
 * the same answer within a step.
 */
export class ConflictEscalation {
  /** Seq of the correction that fired last, if any. */
  private triggeredSeq: SessionSeq | undefined
  /** Turn of the trigger; later turns count against {@link CONFLICT_SILENT_TURNS}. */
  private triggeredTurn = 0

  /**
   * Evaluate the committed events for one assembly.
   * @param events - committed Session events, oldest first.
   * @returns the escalation text, or '' when the reminder does not apply.
   */
  section(events: readonly SessionEvent[]): string {
    const users = userObservations(events)
    const window = users.slice(-CONFLICT_WINDOW)
    // The window needs the original request plus at least two corrections.
    if (window.length < 3) return ''
    const original = window[0]
    const latestUser = window[window.length - 1]
    if (original === undefined || latestUser === undefined) return ''
    const corrections = window.slice(1).filter(item => isCorrection(original.text, item.text))
    const firstCorrection = corrections[0]
    const lastCorrection = corrections[corrections.length - 1]
    if (corrections.length < 2 || firstCorrection === undefined || lastCorrection === undefined) return ''
    // A new, unrelated request ends the conflict; only a trailing correction continues it.
    if (lastCorrection.seq !== latestUser.seq) return ''
    if (!hasCompletionClaim(events, firstCorrection.seq)) return ''
    const turn = latestTurn(events)
    const text = escalationText(corrections.length, latestUser.hasImage)
    if (this.triggeredSeq !== undefined) {
      // Re-evaluating the same committed events inside the trigger step must
      // answer identically; a later turn does not repeat the same correction.
      if (this.triggeredSeq === latestUser.seq) return turn === this.triggeredTurn ? text : ''
      if (turn - this.triggeredTurn <= CONFLICT_SILENT_TURNS) return ''
    }
    this.triggeredSeq = latestUser.seq
    this.triggeredTurn = turn
    return text
  }
}

/** Collect the committed user messages the detection window may read. */
function userObservations(events: readonly SessionEvent[]): UserObservation[] {
  const users: UserObservation[] = []
  for (const event of events) {
    if (event.type !== 'user/message' || event.data.source.kind !== 'user') continue
    const blocks = event.data.content
    users.push({
      seq: event.seq,
      text: blocks.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n'),
      hasImage: blocks.some(block => block.type === 'image'),
    })
  }
  return users
}

/** Collect the committed assistant messages with their seq. */
function assistantObservations(events: readonly SessionEvent[]): AssistantObservation[] {
  const assistants: AssistantObservation[] = []
  for (const event of events) {
    if (event.type !== 'assistant/message') continue
    assistants.push({
      seq: event.seq,
      text: event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n').toLowerCase(),
    })
  }
  return assistants
}

/** Whether one candidate restates the earlier request and reads as a correction. */
function isCorrection(original: string, candidate: string): boolean {
  if (!CORRECTION_WORDS.some(word => candidate.includes(word))) return false
  return jaccard(original, candidate) >= CONFLICT_SIMILARITY_THRESHOLD
}

/** Whether an assistant message after the first correction claims completion. */
function hasCompletionClaim(events: readonly SessionEvent[], since: SessionSeq): boolean {
  return assistantObservations(events)
    .some(message => message.seq > since && COMPLETION_WORDS.some(word => message.text.includes(word.toLowerCase())))
}

/** The turn of the newest `turn/start`, or 0 before the first turn. */
function latestTurn(events: readonly SessionEvent[]): number {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type === 'turn/start') return event.data.turn
  }
  return 0
}

/** Lowercased character 2-gram set with whitespace removed. */
function bigrams(text: string): Set<string> {
  const characters = Array.from(text.toLowerCase().replaceAll(/\s+/gu, ''))
  const grams = new Set<string>()
  const only = characters[0]
  if (characters.length === 1 && only !== undefined) grams.add(only)
  for (let index = 1; index < characters.length; index += 1) {
    const previous = characters[index - 1]
    const current = characters[index]
    if (previous !== undefined && current !== undefined) grams.add(`${previous}${current}`)
  }
  return grams
}
