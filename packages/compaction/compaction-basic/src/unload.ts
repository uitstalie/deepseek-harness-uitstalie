/**
 * Model-free unloading of old tool results. Closed-turn probe results are
 * replaced on the surface by a pointer to their original log segment, priced
 * through the shared `compaction/prune` shadow-price protocol.
 * @module @deepseek-ai/dsh-compaction-basic/unload
 */

import { z } from 'zod'
import { freezeMessage } from '@deepseek-ai/dsh-llm'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { SessionSeq } from '@deepseek-ai/dsh-session'
import type { Session, SessionEvent, ToolResultMessage } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import type { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import type { ResolvedUnloadConfig } from './types.ts'

/** Stable prefix of a tool-result pointer; a second pass recognizes unloaded nodes by it. */
export const UNLOAD_POINTER_PREFIX = '[unloaded tool result:'

/** Tool-call identity recovered from the log for pointer ranges. */
export interface IndexedToolCall {
  readonly seq: number
  readonly name: string
}

/** Tool calls keyed by call id; folded from the log so restored sessions index identically. */
export interface ToolCallIndex {
  readonly calls: Readonly<Record<string, IndexedToolCall>>
}

/**
 * Fold every `tool/call` into a call-id index. The pointer needs the call's
 * own log seq as the range start, and the policy needs the tool name to decide
 * whether a result is a probe; both survive persistence without re-reading the
 * log at unload time.
 */
export const toolCallIndexProjectionDefinition = {
  key: 'compactionToolCalls',
  stateVersion: 1,
  stateSchema: z.object({
    calls: z.record(z.string(), z.object({ seq: z.number().int().nonnegative(), name: z.string() })),
  }).strict(),
  init: (): ToolCallIndex => ({ calls: {} }),
  apply: (state, event) => {
    if (event.type !== 'tool/call') return state
    const callId = String(event.data.callId)
    if (state.calls[callId] !== undefined) return state
    return { calls: { ...state.calls, [callId]: { seq: event.seq, name: event.data.name } } }
  },
} satisfies ProjectionDefinition<'compactionToolCalls', ToolCallIndex>

/** One selected tool-result node and the facts its pointer records. */
export interface UnloadSelection {
  readonly seq: SessionSeq
  readonly callSeq: SessionSeq
  readonly tokens: number
  readonly bytes: number
  readonly message: ToolResultMessage
  readonly event: SessionEvent<'tool/result'>
}

/** Outcome of one unload pass. */
export interface UnloadBatchResult {
  /** Replaced nodes in surface order. */
  readonly unloaded: readonly {
    readonly seq: SessionSeq
    readonly replacementSeq: SessionSeq
    readonly callSeq: SessionSeq
    readonly bytes: number
  }[]
  /** Heuristic tokens removed from the surface by this batch. */
  readonly tokensFreed: number
  /** Eligible candidates left for the next trigger because the batch budget filled. */
  readonly remaining: number
  /** Every replaced node's shadowed seq, in surface order. */
  readonly shadowedSeqs: readonly SessionSeq[]
}

/**
 * Render the pointer that replaces an unloaded result. It names the session
 * and the `callSeq-resultSeq` range in its log so a reader can reload the
 * original bytes, and it states the original content size in UTF-8 bytes.
 * @param sessionId - owning session id.
 * @param callSeq - seq of the `tool/call` that produced the result.
 * @param resultSeq - seq of the replaced `tool/result`.
 * @param bytes - UTF-8 byte length of the replaced content.
 * @returns one-line pointer text.
 */
export function unloadPointer(
  sessionId: string,
  callSeq: SessionSeq,
  resultSeq: SessionSeq,
  bytes: number,
): string {
  return `${UNLOAD_POINTER_PREFIX} session=${sessionId} seq=${callSeq}-${resultSeq}; original length=${bytes} bytes]`
}

/** True when the content is already an unload pointer. */
function isUnloadPointer(content: readonly ContentBlock[]): boolean {
  return content.length === 1
    && content[0]?.type === 'text'
    && content[0].text.startsWith(UNLOAD_POINTER_PREFIX)
}

/**
 * Select one batch of closed-turn probe results, in surface order, within the
 * configured heuristic token budget. The current turn is never eligible. The
 * whole eligible set must reach `minPendingTokens`; below it the pass selects
 * nothing, so no `compaction/prune` event is written.
 * @param session - session whose surface is inspected.
 * @param index - call-id index from {@link toolCallIndexProjectionDefinition}.
 * @param policy - resolved unloading policy.
 * @param meter - token meter pricing each candidate.
 * @param currentTurn - turn number in progress; results from this turn stay.
 * @returns the batch and the count of candidates deferred by the budget.
 */
export function selectUnloadBatch(
  session: Session,
  index: ToolCallIndex,
  policy: ResolvedUnloadConfig,
  meter: TokenMeter,
  currentTurn: number,
): { readonly selections: readonly UnloadSelection[]; readonly remaining: number } {
  const candidates: UnloadSelection[] = []
  for (const seq of session.surface.nodes) {
    // oxlint-disable-next-line typescript/no-deprecated -- Surface read; migration tracked by the deprecation note.
    const event = session.eventAt(seq)
    if (event?.type !== 'tool/result') continue
    if (event.data.turn >= currentTurn) continue
    const message = session.deriveEventMessage(event) as ToolResultMessage
    if (message.isError === true || isUnloadPointer(message.content)) continue
    const call = index.calls[String(message.toolCallId)]
    if (call === undefined || !policy.probeTools.has(call.name)) continue
    candidates.push({
      seq,
      callSeq: SessionSeq(call.seq),
      tokens: meter.estimateMessage(message),
      bytes: new TextEncoder().encode(JSON.stringify(message.content)).length,
      message,
      event,
    })
  }
  let pending = 0
  for (const candidate of candidates) pending += candidate.tokens
  if (pending < policy.minPendingTokens) return { selections: [], remaining: 0 }

  const selections: UnloadSelection[] = []
  let remaining = 0
  let budget = 0
  let filled = false
  for (const candidate of candidates) {
    if (filled || budget + candidate.tokens > policy.maxBatchTokens) {
      filled = true
      remaining += 1
      continue
    }
    budget += candidate.tokens
    selections.push(candidate)
  }
  return { selections, remaining }
}

/**
 * Apply one selected batch: each node is shadow-priced by a `compaction/prune`
 * event and replaced by a `tool/result` carrying the pointer, citing the
 * shadowed node so replay recovers the replacement input.
 * @param session - session whose surface is rewritten.
 * @param selections - batch from {@link selectUnloadBatch}.
 * @param meter - token meter pricing the shadowed messages.
 * @returns landed replacements and aggregate tokens freed.
 * @throws when the session rejects a replacement; earlier replacements stay durable.
 */
export function applyUnloadBatch(
  session: Session,
  selections: readonly UnloadSelection[],
  meter: TokenMeter,
): UnloadBatchResult {
  const unloaded: { seq: SessionSeq; replacementSeq: SessionSeq; callSeq: SessionSeq; bytes: number }[] = []
  let tokensFreed = 0
  for (const selection of selections) {
    const event = selection.event
    const message = freezeMessage<ToolResultMessage>({
      ...selection.message,
      content: [{
        type: 'text',
        text: unloadPointer(String(session.id), selection.callSeq, selection.seq, selection.bytes),
      }],
    })
    session.append('compaction/prune', {
      shadowedRange: { start: selection.seq, end: selection.seq },
      shadowedSeqs: [selection.seq],
      shadowedTokenCount: meter.estimateMessage(selection.message),
    })
    const replacement = session.append('tool/result', {
      ...event.data,
      message,
    }, {
      surfaceOp: { op: 'replace', startSeq: selection.seq, endSeq: selection.seq },
      sourceEventSeqs: [selection.seq],
    })
    unloaded.push({
      seq: selection.seq,
      replacementSeq: replacement.seq,
      callSeq: selection.callSeq,
      bytes: selection.bytes,
    })
    tokensFreed += selection.tokens
  }
  return {
    unloaded,
    tokensFreed,
    remaining: 0,
    shadowedSeqs: unloaded.map(entry => entry.seq),
  }
}
