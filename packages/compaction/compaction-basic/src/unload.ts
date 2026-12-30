/**
 * Model-free unloading of old tool results. Closed-turn probe results are
 * replaced on the surface by a pointer to their original log segment, priced
 * through the shared `compaction/prune` shadow-price protocol.
 * @module @deepseek-ai/dsh-compaction-basic/unload
 */

import { z } from 'zod'
import { createUserMessage, freezeMessage } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, Message } from '@deepseek-ai/dsh-llm'
import { SessionSeq } from '@deepseek-ai/dsh-session'
import type { Session, SessionEvent, ToolResultMessage } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import type { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import type { ResolvedUnloadConfig } from './types.ts'

/** Stable prefix of a tool-result pointer; a second pass recognizes unloaded nodes by it. */
export const UNLOAD_POINTER_PREFIX = '[unloaded tool result:'

/** Stable prefix of a whole-turn pointer. */
export const UNLOAD_TURN_PREFIX = '[unloaded turn:'

/** Message source carried by a whole-turn unload pointer. */
const UNLOAD_TURN_SOURCE = Object.freeze({ kind: 'unload-turn' } as const)

/** Longest excerpt of the original first line a pointer keeps, in Unicode code points. */
export const UNLOAD_SUMMARY_CHARS = 160

/** Tool-call identity recovered from the log for pointer ranges. */
export interface IndexedToolCall {
  readonly seq: number
  readonly name: string
}

/** One logged tool call: call id, its log seq, and the tool name. */
export type ToolCallEntry = readonly [callId: string, seq: number, name: string]

/** Internal or leaf node of the persistent chunk tree over logged tool calls. */
export interface ToolCallNode {
  readonly entries: readonly ToolCallEntry[]
  readonly children: readonly ToolCallNode[]
}

/**
 * Tool calls in log order, folded from the log so restored sessions index identically.
 * The persistent chunk tree keeps each append independent of the indexed history size.
 */
export interface ToolCallIndex {
  readonly root: ToolCallNode | null
  readonly height: number
  readonly size: number
}

/** Leaf capacity; one append copies at most this many entries plus its root path. */
const TOOL_CALL_LEAF_CAPACITY = 32

const toolCallEntrySchema = z.tuple([
  z.string(),
  z.number().int().nonnegative(),
  z.string(),
])

const toolCallNodeSchema: z.ZodType<ToolCallNode> = z.lazy(() => z.object({
  entries: z.array(toolCallEntrySchema),
  children: z.array(toolCallNodeSchema),
}).strict())

function toolCallPath(height: number, entry: ToolCallEntry): ToolCallNode {
  if (height === 0) return { entries: [entry], children: [] }
  return { entries: [], children: [toolCallPath(height - 1, entry)] }
}

function insertToolCall(
  node: ToolCallNode,
  height: number,
  leafIndex: number,
  entry: ToolCallEntry,
): ToolCallNode {
  if (height === 0) return { entries: [...node.entries, entry], children: [] }
  const childIndex = Math.floor(leafIndex / 2 ** (height - 1)) & 1
  const children = node.children.slice()
  const child = children[childIndex]
  children[childIndex] = child === undefined
    ? toolCallPath(height - 1, entry)
    : insertToolCall(child, height - 1, leafIndex, entry)
  return { entries: [], children }
}

function appendToolCall(state: ToolCallIndex, entry: ToolCallEntry): ToolCallIndex {
  if (state.root === null) return { root: { entries: [entry], children: [] }, height: 0, size: 1 }
  const leafIndex = Math.floor(state.size / TOOL_CALL_LEAF_CAPACITY)
  if (state.size % TOOL_CALL_LEAF_CAPACITY !== 0 || leafIndex < 2 ** state.height) {
    return {
      root: insertToolCall(state.root, state.height, leafIndex, entry),
      height: state.height,
      size: state.size + 1,
    }
  }
  return {
    root: { entries: [], children: [state.root, toolCallPath(state.height, entry)] },
    height: state.height + 1,
    size: state.size + 1,
  }
}

/**
 * Build the call-id lookup from one folded index. Entries stay in log order, so
 * the first occurrence of a call id keeps the lookup entry.
 * @param index - call-id index folded from the log.
 * @returns call-id lookup over the indexed calls.
 */
export function toolCallLookup(index: ToolCallIndex): ReadonlyMap<string, IndexedToolCall> {
  const calls = new Map<string, IndexedToolCall>()
  if (index.root === null) return calls
  const stack: ToolCallNode[] = [index.root]
  while (stack.length > 0) {
    const node = stack.pop()
    if (node === undefined) break
    for (const [callId, seq, name] of node.entries) {
      if (!calls.has(callId)) calls.set(callId, { seq, name })
    }
    for (let childIndex = node.children.length - 1; childIndex >= 0; childIndex -= 1) {
      const child = node.children[childIndex]
      if (child !== undefined) stack.push(child)
    }
  }
  return calls
}

/**
 * Fold every `tool/call` into a call-id index. The pointer needs the call's
 * own log seq as the range start, and the policy needs the tool name to decide
 * whether a result is a probe; both survive persistence without re-reading the
 * log at unload time. The fold appends in log order; lookups keep the first
 * entry per call id.
 */
export const toolCallIndexProjectionDefinition = {
  key: 'compactionToolCalls',
  stateVersion: 2,
  stateSchema: z.object({
    root: toolCallNodeSchema.nullable(),
    height: z.number().int().nonnegative(),
    size: z.number().int().nonnegative(),
  }).strict(),
  init: (): ToolCallIndex => ({ root: null, height: 0, size: 0 }),
  apply: (state, event) => {
    if (event.type !== 'tool/call') return state
    return appendToolCall(state, [String(event.data.callId), event.seq, event.data.name])
  },
} satisfies ProjectionDefinition<'compactionToolCalls', ToolCallIndex>

/** One turn boundary folded from the log. */
export interface TurnStart {
  /** Turn number the boundary opens. */
  readonly turn: number
  /** Seq of the `turn/start` event, as the projection state carries it. */
  readonly seq: number
}

/** Turn starts in log order; folded so a restored Session indexes identically. */
export interface TurnStartIndex {
  /** Boundaries in log order; the array is replaced, never mutated in place. */
  starts: TurnStart[]
}

/**
 * Fold every `turn/start` into the boundary list the turn unload reads.
 *
 * Surface nodes do not all carry a turn — a user message does not — so the turn
 * one node belongs to is decided by the last boundary at or before its seq.
 */
export const turnStartIndexProjectionDefinition = {
  key: 'compactionTurnStarts',
  stateVersion: 1,
  stateSchema: z.object({
    starts: z.array(z.object({ turn: z.number().int().nonnegative(), seq: z.number().int().nonnegative() }).strict()),
  }).strict(),
  init: (): TurnStartIndex => ({ starts: [] }),
  apply: (state, event) => {
    if (event.type !== 'turn/start') return state
    return { starts: [...state.starts, { turn: event.data.turn, seq: event.seq }] }
  },
} satisfies ProjectionDefinition<'compactionTurnStarts', TurnStartIndex>

/** One selected turn and the facts its pointer records. */
export interface UnloadTurnSelection {
  readonly turn: number
  readonly start: SessionSeq
  readonly end: SessionSeq
  readonly seqs: readonly SessionSeq[]
  readonly nodes: number
  readonly tokens: number
  readonly bytes: number
  readonly summary: string
}

/** Outcome of one whole-turn unload pass. */
export interface UnloadTurnBatchResult {
  /** Turn numbers replaced, in surface order. */
  readonly turns: readonly number[]
  /** Heuristic tokens removed from the surface by this batch. */
  readonly tokensFreed: number
  /** Every replaced range's shadowed seqs, in surface order. */
  readonly shadowedSeqs: readonly SessionSeq[]
}

/**
 * Turn number one surface seq belongs to.
 * @param index - turn boundaries folded from the log.
 * @param seq - surface node seq.
 * @returns the last turn opened at or before the seq, or undefined before the first turn.
 */
function turnOfSeq(index: TurnStartIndex, seq: SessionSeq): number | undefined {
  let found: number | undefined
  for (const start of index.starts) {
    if (start.seq > seq) break
    found = start.turn
  }
  return found
}

/** One selected tool-result node and the facts its pointer records. */
export interface UnloadSelection {
  readonly seq: SessionSeq
  readonly callSeq: SessionSeq
  readonly toolName: string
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

/** Tool-result wrapper lines that carry framing, not content. */
const WRAPPER_TAGS = new Set(['path', 'type', 'content', 'error', 'stdout', 'stderr', 'result', 'output'])

/**
 * True when a trimmed line contains only tool-wrapper tags and no content.
 * Both a single tag line and the read tool's one-line `<path>…</path>` pair
 * qualify; a real line with other text does not.
 */
function isWrapperLine(line: string): boolean {
  const opening = /^<([a-z][a-z0-9-]*)(?:\s[^>]*)?>/u.exec(line)
  if (opening !== null) return WRAPPER_TAGS.has(opening[1] ?? '')
  return /^<\/[a-z][a-z0-9-]*>$/u.test(line)
}

/**
 * First real content line of the original content, clipped to
 * {@link UNLOAD_SUMMARY_CHARS}, so the pointer carries enough evidence for the
 * model to recognize what it used to hold instead of treating it as unknown.
 * Tool wrappers (`<path>`, `<type>`, `<content>`, …) are skipped; an empty body
 * falls back to the tool name and byte count.
 * @param toolName - tool that produced the result.
 * @param content - the replaced content blocks.
 * @param bytes - UTF-8 byte length of the replaced content.
 * @returns the excerpt, or the tool/byte fallback.
 */
export function unloadSummary(
  toolName: string,
  content: readonly ContentBlock[],
  bytes: number,
): string {
  const excerpt = firstRealLine(textBlocks(content))
  return excerpt ?? `${toolName} result (${bytes} bytes)`
}

/**
 * Render the pointer that replaces an unloaded result: the tool name, an
 * excerpt of the original first line, the session and `callSeq-resultSeq`
 * range that locate the original bytes, and that content's UTF-8 byte length.
 * @param sessionId - owning session id.
 * @param toolName - name of the tool that produced the result.
 * @param content - the replaced content blocks, summarized into one line.
 * @param callSeq - seq of the `tool/call` that produced the result.
 * @param resultSeq - seq of the replaced `tool/result`.
 * @param bytes - UTF-8 byte length of the replaced content.
 * @returns one-line pointer text.
 */
export function unloadPointer(
  sessionId: string,
  toolName: string,
  content: readonly ContentBlock[],
  callSeq: SessionSeq,
  resultSeq: SessionSeq,
  bytes: number,
): string {
  return `${UNLOAD_POINTER_PREFIX} ${toolName} "${unloadSummary(toolName, content, bytes)}" `
    + `session=${sessionId} seq=${callSeq}-${resultSeq}; original length=${bytes} bytes]`
}

/** The text blocks' text, in surface order. */
function* textBlocks(content: readonly ContentBlock[]): Generator<string> {
  for (const block of content) {
    if (block.type === 'text') yield block.text
  }
}

/** First real line across the given texts, in order; wrapper-only text yields nothing. */
function firstRealLine(texts: Iterable<string>): string | undefined {
  for (const text of texts) {
    for (const raw of text.split('\n')) {
      const line = raw.trim()
      if (line.length === 0 || isWrapperLine(line)) continue
      return line.length > UNLOAD_SUMMARY_CHARS ? `${line.slice(0, UNLOAD_SUMMARY_CHARS)}…` : line
    }
  }
  return undefined
}

/** True when the content is already an unload pointer. */
function isUnloadPointer(content: readonly ContentBlock[]): boolean {
  return content.length === 1
    && content[0]?.type === 'text'
    && content[0].text.startsWith(UNLOAD_POINTER_PREFIX)
}

/**
 * First real line of a turn's own content, for the pointer's excerpt.
 * @param messages - messages of the turn, in surface order.
 * @param bytes - UTF-8 byte length of the whole turn.
 * @returns the excerpt, or a shape-only fallback when the turn holds no text.
 */
function turnSummary(messages: readonly Message[], bytes: number): string {
  for (const message of messages) {
    const excerpt = firstRealLine(textBlocks(message.content))
    if (excerpt !== undefined) return excerpt
  }
  return `no text (${bytes} bytes)`
}

/**
 * True when a turn node is a message that carries no unload pointer and no failure.
 * @param message - derived message of one surface node.
 * @returns whether the node may be folded into a turn pointer.
 */
function isReplaceableTurnNode(message: Message): boolean {
  if ('isError' in message && message.isError) return false
  if (message.source.kind === 'unload-turn') return false
  if (isUnloadPointer(message.content)) return false
  return true
}

/**
 * Render the pointer that replaces one whole turn: its turn number, size, the
 * excerpt a reader needs to recognize it, and the session and seq range that
 * locate the original bytes in the log.
 * @param sessionId - owning session id.
 * @param selection - the selected turn.
 * @returns one-line pointer text.
 */
export function unloadTurnPointer(sessionId: string, selection: UnloadTurnSelection): string {
  return `${UNLOAD_TURN_PREFIX} turn ${String(selection.turn)}, ${String(selection.nodes)} node(s), `
    + `~${String(selection.tokens)} tokens "${selection.summary}" `
    + `session=${sessionId} seq=${selection.start}-${selection.end}; original length=${selection.bytes} bytes]`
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
 * @param decisions - per-turn decision records the prune must keep, when the caller tracks them.
 * @returns the batch and the count of candidates deferred by the budget.
 */
export function selectUnloadBatch(
  session: Session,
  index: ToolCallIndex,
  policy: ResolvedUnloadConfig,
  meter: TokenMeter,
  currentTurn: number,
  decisions?: DecisionTurnInput,
): { readonly turns: readonly UnloadTurnSelection[]; readonly selections: readonly UnloadSelection[]; readonly remaining: number } {
  const turnCandidates = selectTurnCandidates(session, meter, currentTurn, decisions)
  const inTurn = new Set<number>()
  for (const candidate of turnCandidates) for (const seq of candidate.seqs) inTurn.add(seq)

  const candidates: UnloadSelection[] = []
  let calls: ReadonlyMap<string, IndexedToolCall> | undefined
  for (const seq of session.surface.nodes) {
    // oxlint-disable-next-line typescript/no-deprecated -- Surface read; migration tracked by the deprecation note.
    const event = session.eventAt(seq)
    if (event?.type !== 'tool/result') continue
    if (event.data.turn >= currentTurn) continue
    // A whole-turn replacement already covers this node on the same pass.
    if (inTurn.has(seq)) continue
    const message = session.deriveEventMessage(event) as ToolResultMessage
    if (message.isError === true || isUnloadPointer(message.content)) continue
    if (calls === undefined) calls = toolCallLookup(index)
    const call = calls.get(String(message.toolCallId))
    if (call === undefined || !policy.probeTools.has(call.name)) continue
    candidates.push({
      seq,
      callSeq: SessionSeq(call.seq),
      toolName: call.name,
      tokens: meter.estimateMessage(message),
      bytes: new TextEncoder().encode(JSON.stringify(message.content)).length,
      message,
      event,
    })
  }

  // Both kinds share one threshold and one budget: the pass either pays for
  // itself or writes nothing, whichever kind the tokens came from.
  let pending = 0
  for (const candidate of turnCandidates) pending += candidate.tokens
  for (const candidate of candidates) pending += candidate.tokens
  if (pending < policy.minPendingTokens) return { turns: [], selections: [], remaining: 0 }

  const turns: UnloadTurnSelection[] = []
  const selections: UnloadSelection[] = []
  let remaining = 0
  let budget = 0
  const admits = (tokens: number, chosen: number): boolean =>
    chosen === 0 || budget + tokens <= policy.maxBatchTokens
  // Turns go first: replacing one costs a prune row, so a turn that fits is
  // always worth its slot before an equally priced single result.
  for (const candidate of turnCandidates) {
    if (!admits(candidate.tokens, turns.length + selections.length)) {
      remaining += 1
      continue
    }
    budget += candidate.tokens
    turns.push(candidate)
  }
  for (const candidate of candidates) {
    if (!admits(candidate.tokens, turns.length + selections.length)) {
      remaining += 1
      continue
    }
    budget += candidate.tokens
    selections.push(candidate)
  }
  return { turns, selections, remaining }
}

/** The decision answer a pass needs: turn boundaries plus the turns that decided something. */
export interface DecisionTurnInput {
  /** Turn boundaries folded from the log. */
  readonly starts: TurnStartIndex
  /** Turns of this Session that recorded a decision; none of them is unloaded. */
  readonly decided: ReadonlySet<number>
}

/**
 * Select the closed turns that recorded no decision and hold work worth unloading.
 *
 * A turn is a candidate only when every one of its nodes is a plain message: a
 * failure or an existing pointer disqualifies it, so a failed turn keeps its
 * evidence and an already-unloaded turn is not replaced twice. Turns before the
 * first `turn/start` have no boundary and are never candidates, and a turn with
 * a single node carries no work to unload — its one node is the request itself.
 * @param session - session whose surface is inspected.
 * @param meter - token meter pricing each node.
 * @param currentTurn - turn in progress; turns from this one on stay.
 * @param decisions - boundaries and deciding turns; absent disables whole-turn unloading because the decision answer is unknown.
 * @returns eligible turns in surface order.
 */
function selectTurnCandidates(
  session: Session,
  meter: TokenMeter,
  currentTurn: number,
  decisions: DecisionTurnInput | undefined,
): readonly UnloadTurnSelection[] {
  if (decisions === undefined) return []
  const surface = session.surface.nodes
  const byTurn = new Map<number, { position: number; seq: SessionSeq; message: Message }[]>()
  for (const [position, seq] of surface.entries()) {
    // oxlint-disable-next-line typescript/no-deprecated -- Surface read; migration tracked by the deprecation note.
    const event = session.eventAt(seq)
    if (event === undefined) continue
    const turn = turnOfSeq(decisions.starts, seq)
    if (turn === undefined || turn >= currentTurn || decisions.decided.has(turn)) continue
    const message = session.deriveEventMessage(event)
    if (message === null) continue
    const bucket = byTurn.get(turn)
    if (bucket === undefined) byTurn.set(turn, [{ position, seq, message }])
    else bucket.push({ position, seq, message })
  }
  const selections: UnloadTurnSelection[] = []
  for (const [turn, nodes] of [...byTurn.entries()].sort((left, right) => firstPosition(left[1]) - firstPosition(right[1]))) {
    if (nodes.length < 2) continue
    // The replacement cites a surface POSITION span, so a turn is eligible only
    // when its nodes occupy one contiguous run. A node of another turn sitting
    // between them — a compaction checkpoint, an earlier unload pointer — makes
    // the span cover foreign content, and the turn is left alone.
    const first = nodes[0]
    const last = nodes[nodes.length - 1]
    if (first === undefined || last === undefined) continue
    if (last.position - first.position + 1 !== nodes.length) continue
    if (!nodes.every(node => isReplaceableTurnNode(node.message))) continue
    let tokens = 0
    let bytes = 0
    for (const node of nodes) {
      tokens += meter.estimateMessage(node.message)
      bytes += new TextEncoder().encode(JSON.stringify(node.message.content)).length
    }
    selections.push({
      turn,
      start: first.seq,
      end: last.seq,
      seqs: nodes.map(node => node.seq),
      nodes: nodes.length,
      tokens,
      bytes,
      summary: turnSummary(nodes.map(node => node.message), bytes),
    })
  }
  return selections
}

/**
 * First surface position of one turn's bucket, for ordering buckets by position.
 * @param nodes - the turn's nodes.
 * @returns the first position, or 0 for an empty bucket.
 */
function firstPosition(nodes: readonly { readonly position: number }[]): number {
  return nodes[0]?.position ?? 0
}

/**
 * Apply one whole-turn batch: each turn is shadow-priced by a `compaction/prune`
 * event and replaced by one user message carrying the pointer.
 *
 * The replaced nodes are cited as the replacement's source events and stay in
 * the log untouched, so a reader recovers the original turn by seq. Replacing
 * costs one prune row per turn, which is why the batch fills turns before
 * single results.
 * @param session - session whose surface is rewritten.
 * @param selections - turns from {@link selectUnloadBatch}.
 * @returns replaced turns and aggregate tokens freed.
 * @throws when the session rejects a replacement; earlier replacements stay durable.
 */
export function applyTurnUnloadBatch(
  session: Session,
  selections: readonly UnloadTurnSelection[],
): UnloadTurnBatchResult {
  const turns: number[] = []
  const shadowedSeqs: SessionSeq[] = []
  let tokensFreed = 0
  for (const selection of selections) {
    const prune = session.append('compaction/prune', {
      shadowedRange: { start: selection.start, end: selection.end },
      shadowedSeqs: [...selection.seqs],
      shadowedTokenCount: selection.tokens,
    })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: unloadTurnPointer(String(session.id), selection) }],
      source: UNLOAD_TURN_SOURCE,
    }), {
      surfaceOp: { op: 'replace', startSeq: selection.start, endSeq: selection.end },
      sourceEventSeqs: [prune.seq, ...selection.seqs],
    })
    turns.push(selection.turn)
    shadowedSeqs.push(...selection.seqs)
    tokensFreed += selection.tokens
  }
  return { turns, tokensFreed, shadowedSeqs }
}

/**
 * Apply one selected batch: each node is shadow-priced by a `compaction/prune`/**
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
        text: unloadPointer(
          String(session.id),
          selection.toolName,
          selection.message.content,
          selection.callSeq,
          selection.seq,
          selection.bytes,
        ),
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
