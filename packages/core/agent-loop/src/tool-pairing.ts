/**
 * Request-layer guarantee that every assistant tool call is answered.
 *
 * The durable log pairs calls with results through `tool/result` recovery
 * (`dsh-session/repair`), but four surfaces can still hand the request builder
 * an unanswered call: a message projection or surface replace that removes a
 * result while keeping its call, a compaction summary boundary that keeps one
 * half of a pair, a crash-recovered history whose closer was never committed,
 * and a message another component appended between a call and its own result
 * (a tool handler's notice, an interrupting user message). Providers that
 * validate `tool_calls` pairing (DeepSeek Messages, kimi/OpenAI-compat) reject
 * such a request hard, and the failing turn cannot recover on its own because
 * every later request repeats the same history.
 *
 * Rather than dropping the model's words, each unanswered call is answered in the position its
 * answer would have had: the real result moves there when a later part of the history holds it,
 * and only a call whose result is gone receives a synthetic error tool message. The transcript
 * stays truthful — the model sees every call answered once — and the request becomes valid again.
 * The derived history is NOT rewritten; the next turn still sees the gap and repairs it the same
 * way.
 *
 * The request is the only model-visible input the log does not replay verbatim, so both decisions
 * the pass makes are durable events: `agent/tool-pair-repair` names each call it answered and
 * `agent/tool-pair-drop` names each result it withheld, with the reason. A result the model never
 * saw is therefore named in the log by its call id.
 *
 * @module dsh-agent-loop/tool-pairing
 */

import type { Message, MessageId, ToolCallId, ToolResultMessage } from '@deepseek-ai/dsh-llm'
import { brandString } from '@deepseek-ai/dsh-brand'

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * The request builder placed the answer to assistant tool calls whose results the derived
     * history had lost or left outside their answering window (interruption, surface replace,
     * compaction boundary, an uncommitted crash closer, a notice between call and result) —
     * log-only, no surfaceOp. A synthetic result lives only in that one request, and a relocated
     * result is moved there; the log keeps the truthful order, and this event is the durable
     * record that the request was repaired.
     */
    'agent/tool-pair-repair': {
      turn: number
      step: number
      /** The repaired calls, in transcript order. */
      repaired: readonly { callId: ToolCallId; name: string }[]
    }
    /**
     * The request builder removed tool results that answer no open assistant call from the request —
     * log-only, no surfaceOp. The durable log keeps every result; a strict provider rejects a result
     * whose call is absent from the derived history (`orphan`) and a second result for a call that
     * already has one (`duplicate`), so the request carries neither. `agent/tool-pair-repair` covers
     * the calls the same pass had to answer. A result the model therefore never sees is named here
     * by its call id, which keeps the request reconstructable from the log.
     */
    'agent/tool-pair-drop': {
      turn: number
      step: number
      /** The dropped results, in transcript order. */
      dropped: readonly { callId: ToolCallId; reason: 'orphan' | 'duplicate' }[]
    }
  }
}

/** One pairing fix, for the diagnostic event: a call whose answer the request builder had to place. */
export interface ToolPairRepair {
  /** The assistant message (by array index) carrying the repaired call. */
  readonly messageIndex: number
  /** The call whose answer was synthesized or relocated. */
  readonly callId: ToolCallId
  readonly name: string
}

/**
 * One tool result the pairing pass removed from the request and why. The loop commits each one in
 * `agent/tool-pair-drop`, so a result the model never saw is still named in the durable log.
 */
export interface ToolPairDrop {
  /** Call id carried by the dropped result. */
  readonly callId: ToolCallId
  /** `orphan` when no assistant call remains, `duplicate` when the call already has an answer. */
  readonly reason: 'orphan' | 'duplicate'
}

/** The pairing pass's outcome: the messages to send plus what it had to place or drop. */
export interface ToolPairingResult {
  readonly messages: Message[]
  readonly repairs: readonly ToolPairRepair[]
  readonly dropped: readonly ToolPairDrop[]
}

/** Model-visible wording of one synthesized error result. */
const ORPHAN_TEXT =
  'This tool call was recorded in the conversation history but no result was recorded for it '
  + '(the turn was interrupted, the result was compacted away, or a surface replace removed it). '
  + 'Its outcome is unknown. Decide whether to retry from the tool semantics: retry only if the '
  + 'operation is read-only or idempotent; if it may have side effects, first verify external '
  + 'state or ask the user. Do not retry blindly.'

/** One synthetic error result answering a call that has none. */
const syntheticResult = (callId: ToolCallId): ToolResultMessage => ({
  id: brandString<MessageId>(`pair-repair-${callId}`),
  role: 'tool',
  toolCallId: callId,
  isError: true,
  source: { kind: 'tool', callId },
  content: [{ type: 'text', text: ORPHAN_TEXT }],
})

/**
 * Answer every assistant tool call the request history leaves pending.
 *
 * Walks the derived messages in order, tracking open calls; each message boundary closes the
 * calls its assistant message opened once a following tool message answered them. A call still
 * open when its answer position passes is repaired in that slot: its real result moves there when
 * the history holds it (a notice, a user message or a later assistant message pushed it out of the
 * window), otherwise a synthetic error result stands in. Two answers for one call are as invalid
 * as none — the DeepSeek serializer rejects the duplicate as "tool result has no matching call",
 * and the request cannot recover because every later turn repeats the same history.
 *
 * Two window rules decide where a call's answers may sit, matching what strict providers
 * (kimi/OpenAI-compat) validate: every answer must follow its assistant message, and no second
 * assistant message may begin while a call of the previous one is still open. A surface replace
 * that shadows one result of a multi-call batch breaks the second rule without breaking
 * "answered at all", so both are repaired: the still-open calls receive their answer before the
 * next assistant message, moving a later real result rather than duplicating it.
 *
 * A tool result whose assistant call is no longer in the history is dropped from the request:
 * strict providers reject every result that does not answer a pending call, so an orphan result
 * would break the whole Session. The durable log keeps the original event; only the request is
 * corrected. A duplicate result for an already-answered call is dropped for the same reason.
 *
 * @param messages - the derived request history (not mutated).
 * @returns the repaired history, the repairs it made, and the orphan or duplicate results it dropped.
 */
export const pairToolCalls = (messages: readonly Message[]): ToolPairingResult => {
  const targets: PairingTargets = {
    out: [],
    repairs: [],
    dropped: [],
    knownCalls: new Set<ToolCallId>(),
  }
  walkPairing(messages, 0, targets, new Set<ToolCallId>(), new Set<number>())
  return Object.freeze({
    messages: targets.out,
    repairs: Object.freeze(targets.repairs),
    dropped: Object.freeze(targets.dropped),
  })
}

/** Mutable arrays one walk fills, and the call ids it has to recognize across walks. */
interface PairingTargets {
  readonly out: Message[]
  readonly repairs: ToolPairRepair[]
  readonly dropped: ToolPairDrop[]
  /** Every assistant call id the walk has seen; a result matching none of them is an orphan. */
  readonly knownCalls: Set<ToolCallId>
}

/** What one walk decided, including how much of its output a later message can still revise. */
interface PairingWalk {
  /** First call group answered with a synthetic result, or undefined when none was. */
  readonly revisableFrom: number | undefined
  /** Lengths of the arrays before {@link revisableFrom}: the part no later message can move. */
  readonly prefixOut: number
  readonly prefixRepairs: number
  readonly prefixDropped: number
  /** Calls answered before {@link revisableFrom} opened. */
  readonly settledAnswers: readonly ToolCallId[]
  /** Answer positions the final prefix already moved into a slot, by message index. */
  readonly settledRelocations: readonly number[]
}

/** One open call group and how much of the output predates it. */
interface OpenGroup {
  readonly start: number
  readonly out: number
  readonly repairs: number
  readonly dropped: number
  readonly settled: number
  readonly relocated: number
}

/**
 * Fold messages from `start` into the given arrays, answering every open call.
 *
 * A walk from index 0 over the whole history is the authoritative pairing. A walk that continues a
 * previous one starts at the assistant message that opened the first call group it answered with a
 * synthetic result: every earlier group is final, and that group can still take an answer arriving
 * later.
 * @param messages - the derived request history (not mutated).
 * @param start - first index to fold; everything before it is already in the targets.
 * @param targets - arrays to append to and the assistant call ids already known.
 * @param settled - calls answered before `start`.
 * @param settledRelocations - answer positions before `start` already moved into their slot.
 * @returns how much of the appended output a later message can still revise, and what settlement
 * absorbs once the walk has folded everything before that group.
 */
function walkPairing(
  messages: readonly Message[],
  start: number,
  targets: PairingTargets,
  settled: ReadonlySet<ToolCallId>,
  settledRelocations: ReadonlySet<number>,
): PairingWalk {
  const { out, repairs, dropped, knownCalls } = targets
  for (let index = start; index < messages.length; index += 1) {
    // The loop bound keeps index inside messages.
    // oxlint-disable-next-line typescript/no-non-null-assertion
    const message = messages[index]!
    if (message.role !== 'assistant') continue
    for (const block of message.content) {
      if (block.type === 'tool-call') knownCalls.add(block.id)
    }
  }
  // Calls this walk answered, layered over the settled ones instead of copying that set.
  const answeredHere = new Set<ToolCallId>()
  const answeredOrder: ToolCallId[] = []
  const answer = (callId: ToolCallId): void => {
    answeredHere.add(callId)
    answeredOrder.push(callId)
  }
  // Every real answer the walk may still reach, by call id, in transcript order. A call closed out
  // of its window takes its answer from here instead of receiving a second, synthetic one. Answers
  // before `start` sit in messages no group can reach, so they are not collected.
  const answers = new Map<ToolCallId, number[]>()
  for (let index = start; index < messages.length; index += 1) {
    // oxlint-disable-next-line typescript/no-non-null-assertion
    const message = messages[index]!
    if (message.role !== 'tool') continue
    const positions = answers.get(message.toolCallId)
    if (positions === undefined) answers.set(message.toolCallId, [index])
    else positions.push(index)
  }
  // Answers already emitted early; their original position is skipped when the walk reaches it.
  const relocated = new Set<number>()
  const relocatedOrder: number[] = []
  // Calls the most recent assistant message opened, in order, with their names for diagnostics.
  let open: readonly { id: ToolCallId; name: string }[] = []
  let openIndex = -1
  let group: OpenGroup | undefined
  // The earliest group the pass answered synthetically, and the output that predates it. A later
  // message can still answer one of its calls and take that slot, so everything from here on is
  // provisional; a group whose every call already had its own result cannot change again.
  let revisable: OpenGroup | undefined
  const realAnswer = (callId: ToolCallId): Message | undefined => {
    const positions = answers.get(callId)
    while (positions !== undefined && positions.length > 0) {
      const index = positions.shift() as number
      // Only an answer after its own assistant message can fill that call's slot, and each real
      // answer serves one slot: the duplicate case this pass exists to prevent.
      if (index <= openIndex || relocated.has(index) || settledRelocations.has(index)) continue
      relocated.add(index)
      relocatedOrder.push(index)
      return messages[index]
    }
    return undefined
  }
  const flush = (): void => {
    let synthesized = false
    for (const call of open) {
      const real = realAnswer(call.id)
      if (real === undefined) synthesized = true
      out.push(real ?? syntheticResult(call.id))
      answer(call.id)
      repairs.push({ messageIndex: openIndex, callId: call.id, name: call.name })
    }
    if (synthesized && revisable === undefined) revisable = group
    open = []
    openIndex = -1
    group = undefined
  }
  for (let index = start; index < messages.length; index += 1) {
    // oxlint-disable-next-line typescript/no-non-null-assertion
    const message = messages[index]!
    // An answer this pass already moved into its slot; emitting it here would duplicate it.
    if (relocated.has(index) || settledRelocations.has(index)) continue
    if (message.role === 'assistant') {
      // A new assistant message ends the answering window of the previous one: providers reject a
      // second assistant message while a call is still open, so the open calls are answered now.
      flush()
      const calls = message.content.filter(block => block.type === 'tool-call')
      if (calls.length > 0) {
        group = {
          start: index,
          out: out.length,
          repairs: repairs.length,
          dropped: dropped.length,
          settled: answeredOrder.length,
          relocated: relocatedOrder.length,
        }
        open = calls.map(block => ({ id: (block as { id: ToolCallId }).id, name: (block as { name: string }).name }))
        openIndex = index
      }
      out.push(message)
      continue
    }
    if (message.role === 'tool') {
      if (!knownCalls.has(message.toolCallId)) {
        dropped.push({ callId: message.toolCallId, reason: 'orphan' })
        continue
      }
      const position = open.findIndex(call => call.id === message.toolCallId)
      if (position >= 0) {
        open = open.filter((_, at) => at !== position)
        answer(message.toolCallId)
        out.push(message)
        continue
      }
      dropped.push({
        callId: message.toolCallId,
        reason: answeredHere.has(message.toolCallId) || settled.has(message.toolCallId) ? 'duplicate' : 'orphan',
      })
      continue
    }
    // Any other role (user, system, developer) also ends the answering window.
    flush()
    out.push(message)
  }
  flush()
  return {
    revisableFrom: revisable?.start,
    prefixOut: revisable?.out ?? out.length,
    prefixRepairs: revisable?.repairs ?? repairs.length,
    prefixDropped: revisable?.dropped ?? dropped.length,
    settledAnswers: answeredOrder.slice(0, revisable?.settled ?? answeredOrder.length),
    settledRelocations: relocatedOrder.slice(0, revisable?.relocated ?? relocatedOrder.length),
  }
}

/**
 * Incremental pairing for the successive requests of one Session.
 *
 * The derived history only grows while the surface content generation is unchanged. A call group the
 * pass answered with its own results is final: a later duplicate is dropped without moving it. A
 * group that needed a synthetic answer is not: its call was still unanswered when the group closed,
 * so an answer arriving afterwards is relocated into that slot. Every message before the first such
 * group is therefore final, and each call re-folds from there and reuses the output before it. A new
 * content generation can rewrite earlier messages, so it drops the cache.
 *
 * {@link pairToolCalls} over the same messages is the authoritative result for that history; this
 * class must return exactly its messages, repairs, and drops.
 */
export class ToolPairing {
  /** Content generation the cached prefix was folded under. */
  private generation = -1
  /** First message index the next walk revisits. */
  private stableFrom = 0
  /** Cached output; a caller may freeze it but must not mutate it. */
  private stableOut: Message[] = []
  private stableRepairs: ToolPairRepair[] = []
  private stableDropped: ToolPairDrop[] = []
  /** Assistant call ids seen by every walk so far; ids only ever join this set. */
  private readonly knownCalls = new Set<ToolCallId>()
  /** Calls answered before {@link stableFrom}. */
  private readonly settledAnswers = new Set<ToolCallId>()
  /** Answer positions the final prefix already moved into their slot. */
  private readonly settledRelocations = new Set<number>()

  /**
   * Answer pending calls for one derived history.
   * @param messages - the derived request history (not mutated).
   * @param contentGeneration - the surface content generation `messages` was derived under.
   * @returns the same result {@link pairToolCalls} produces for these messages.
   */
  pair(messages: readonly Message[], contentGeneration: number): ToolPairingResult {
    if (contentGeneration !== this.generation || messages.length < this.stableFrom) {
      this.reset(contentGeneration)
    }
    const targets: PairingTargets = {
      out: this.stableOut.slice(),
      repairs: this.stableRepairs.slice(),
      dropped: this.stableDropped.slice(),
      knownCalls: this.knownCalls,
    }
    const walk = walkPairing(messages, this.stableFrom, targets, this.settledAnswers, this.settledRelocations)
    for (const callId of walk.settledAnswers) this.settledAnswers.add(callId)
    for (const index of walk.settledRelocations) this.settledRelocations.add(index)
    if (walk.revisableFrom === undefined) {
      this.stableFrom = messages.length
      this.stableOut = targets.out
      this.stableRepairs = targets.repairs
      this.stableDropped = targets.dropped
    } else {
      this.stableFrom = walk.revisableFrom
      this.stableOut = targets.out.slice(0, walk.prefixOut)
      this.stableRepairs = targets.repairs.slice(0, walk.prefixRepairs)
      this.stableDropped = targets.dropped.slice(0, walk.prefixDropped)
    }
    return Object.freeze({
      messages: targets.out,
      repairs: Object.freeze(targets.repairs),
      dropped: Object.freeze(targets.dropped),
    })
  }

  /** Forget every cached part because earlier messages may have changed. */
  private reset(contentGeneration: number): void {
    this.generation = contentGeneration
    this.stableFrom = 0
    this.stableOut = []
    this.stableRepairs = []
    this.stableDropped = []
    this.knownCalls.clear()
    this.settledAnswers.clear()
    this.settledRelocations.clear()
  }
}
