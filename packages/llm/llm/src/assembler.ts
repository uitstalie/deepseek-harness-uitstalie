/**
 * Incremental chunk-to-message assembler. This is the single canonical assembly
 * algorithm used by the agent loop to build an assistant message from a chunk
 * stream while logging the raw chunks for replay fidelity.
 *
 * @module @deepseek-ai/dsh-llm/assembler
 */

import { assertNever } from '@deepseek-ai/dsh-util-values'
import type { ToolCallId } from './types.ts'
import { createAssistantMessage } from './message.ts'
import type { AssistantMessage, ModelMessageSource } from './message.ts'
import type { ContentBlock, FinishReason, ReplayEnvelope, StreamChunk, TokenUsage } from './types.ts'

interface PartialBlock {
  blockType: string
  text: string
  toolCallId?: ToolCallId
  toolCallName?: string
  toolCallArguments: string
  /** Set by `block-end` — authoritative, and freezes the partial. */
  block?: ContentBlock
}

/**
 * Incrementally assembles raw {@link StreamChunk}s into complete
 * {@link ContentBlock}s and a final assistant {@link Message}.
 *
 * The agent loop feeds it while logging raw chunks for replay fidelity, then
 * reads `blocks()` / `message()` / `usage` / `finish` once the stream ends,
 * or `interruptedBlocks()` when cancellation cut the stream short.
 *
 * Text and reasoning deltas may arrive without block-start/end; a tool call
 * needs its `block-end`, because only that event carries the authoritative id
 * and name. Deltas arriving for an index already closed by `block-end` are
 * ignored (malformed stream) so a misbehaving adapter cannot grow memory or
 * corrupt a completed block.
 */
export class BlockAssembler {
  private partials = new Map<number, PartialBlock>()
  private order: number[] = []
  private _usage: TokenUsage | undefined
  private _finish: FinishReason | undefined
  private _replayState: ReplayEnvelope | undefined

  /**
   * Feed one chunk into the assembly state.
   * @param chunk - the next raw chunk, in stream order.
   */
  push(chunk: StreamChunk): void {
    switch (chunk.type) {
      case 'block-start': {
        if (!this.partials.has(chunk.index)) {
          this.order.push(chunk.index)
          this.partials.set(chunk.index, {
            blockType: chunk.blockType,
            text: '',
            toolCallArguments: '',
          })
        }
        return
      }
      case 'text-delta':
      case 'reasoning-delta': {
        const partial = this.ensure(chunk.index, chunk.type === 'text-delta' ? 'text' : 'reasoning')
        if (partial.block) return // closed by block-end; ignore stragglers
        partial.text += chunk.text
        return
      }
      case 'tool-call-delta': {
        const partial = this.ensure(chunk.index, 'tool-call')
        if (partial.block) return // closed by block-end; ignore stragglers
        partial.toolCallId = chunk.id
        if (chunk.name) partial.toolCallName = chunk.name
        partial.toolCallArguments += chunk.argumentsDelta
        return
      }
      case 'block-end': {
        const partial = this.ensure(chunk.index, chunk.block.type)
        if (chunk.block.type === 'tool-call' && chunk.block.name.length === 0) {
          throw /* plain-error: legacy */ new Error(`cannot assemble tool call at index ${chunk.index}: the stream supplied an empty tool name`)
        }
        // First close wins; ignoring re-close stragglers keeps streamed output
        // and the final assembled block in agreement.
        if (partial.block) return
        partial.block = chunk.block
        return
      }
      case 'usage': {
        this._usage = chunk.usage
        return
      }
      case 'finish': {
        this._finish = chunk.reason
        this._replayState = chunk.replayState
        return
      }
      default: return assertNever(chunk, 'BlockAssembler.push')
    }
  }

  private ensure(index: number, blockType: string): PartialBlock {
    let partial = this.partials.get(index)
    if (!partial) {
      partial = { blockType, text: '', toolCallArguments: '' }
      this.partials.set(index, partial)
      this.order.push(index)
    }
    return partial
  }

  private assemble(partial: PartialBlock, index: number): ContentBlock {
    if (partial.block) return partial.block
    switch (partial.blockType) {
      case 'text': return { type: 'text', text: partial.text }
      case 'reasoning': return { type: 'reasoning', text: partial.text }
      case 'tool-call':
        // A tool call without block-end has no authoritative id or name; emitting
        // a synthesized call would reach the tool executor as a different call.
        throw /* plain-error: legacy */ new Error(`cannot assemble tool call at index ${index}: the stream ended without a block-end`)
      default: throw new Error(`cannot assemble incomplete block of type "${partial.blockType}"`)
    }
  }

  /** Invariant accessor: every index in `order` has a partial. */
  private mustGet(index: number): PartialBlock {
    const partial = this.partials.get(index)
    if (!partial) throw new Error(`BlockAssembler invariant violated: no partial for index ${index}`)
    return partial
  }

  /**
   * The one shared keep/drop decision over all seen blocks: max-token
   * truncation drops tool calls that cannot be executed safely. Emitted blocks
   * and replay metadata both derive from this result, so they cannot disagree.
   * The decision precedes assembly because a dropped tool call may have no
   * `block-end`, and assembling it would throw instead of dropping it.
   * @returns one keep decision per seen index, in stream order.
   */
  private keptBlocks(): boolean[] {
    return this.order.map(index => this.keepWhenTruncated(index))
  }

  /** Assemble the kept blocks, which is where an unclosed tool call refuses the stream. */
  private assembled(): ContentBlock[] {
    const kept = this.keptBlocks()
    return this.order
      .filter((_, position) => kept[position])
      .map(index => this.assemble(this.mustGet(index), index))
  }

  /** Whether one seen block survives max-token truncation, before it is assembled. */
  private keepWhenTruncated(index: number): boolean {
    if (this.finish.kind !== 'max-tokens') return true
    const partial = this.mustGet(index)
    return (partial.block?.type ?? partial.blockType) !== 'tool-call'
  }

  /**
   * Assemble all blocks seen so far, in stream order.
   * @returns one block per seen index, except that max-token truncation drops
   *   tool calls that cannot be executed safely; an open block assembles from
   *   its accumulated deltas (an unknown block type never closed by `block-end` throws).
   */
  blocks(): ContentBlock[] {
    return this.assembled()
  }

  /**
   * Assemble the prefix an interrupted stream can safely finalize: closed and
   * open text/reasoning blocks with non-whitespace content, in stream order.
   * Tool calls are omitted because interruption precedes dispatch; retaining
   * one would require a fabricated result. Open unknown blocks are also omitted.
   * @returns the kept blocks; empty when nothing streamed before the interruption.
   */
  interruptedBlocks(): ContentBlock[] {
    return this.order
      .filter(index => this.keepInterrupted(index))
      .map(index => this.assemble(this.mustGet(index), index))
  }

  /**
   * Replay metadata for an interrupted attempt, pruned in step with
   * {@link interruptedBlocks}. Undefined when the envelope's per-block entries
   * do not align with every block the stream started.
   * @returns the kept envelope, or undefined when its entries cannot be aligned.
   */
  interruptedReplayState(): ReplayEnvelope | undefined {
    const envelope = this._replayState
    if (envelope?.blocks === undefined) return envelope
    if (envelope.blocks.length !== this.order.length) return undefined
    const kept = this.order.map(index => this.keepInterrupted(index))
    return { response: envelope.response, blocks: envelope.blocks.filter((_, position) => kept[position]) }
  }

  /**
   * The shared interrupted-prefix decision: closed and open text/reasoning
   * blocks with non-whitespace content. A tool call drops before assembly —
   * without `block-end` it has no authoritative identity, and interruption
   * precedes dispatch.
   */
  private keepInterrupted(index: number): boolean {
    const partial = this.mustGet(index)
    const type = partial.block?.type ?? partial.blockType
    if (type !== 'text' && type !== 'reasoning') return false
    const block = this.assemble(partial, index)
    return (block.type === 'text' || block.type === 'reasoning') && block.text.trim() !== ''
  }

  /** Usage from the `usage` chunk; undefined until one arrives. */
  get usage(): TokenUsage | undefined {
    return this._usage
  }

  /**
   * Finish reason from the `finish` chunk. A stream that ended without one
   * reports an explicit `STREAM_CLOSED` failure rather than a fabricated stop,
   * so the loop can decide whether to degrade or report the truncation.
   */
  get finish(): FinishReason {
    return this._finish ?? {
      kind: 'error',
      failure: { message: 'model stream ended without a finish chunk', code: 'STREAM_CLOSED' },
    }
  }

  /**
   * Replay metadata from the terminal finish chunk, if any, with per-block
   * entries pruned in step with {@link blocks}. Undefined when the envelope's
   * entries do not align with the emitted blocks. Reading it never assembles
   * block content, so a stream that ended without a `block-end` reports its
   * envelope instead of throwing from this accessor.
   */
  get replayState(): ReplayEnvelope | undefined {
    const envelope = this._replayState
    if (envelope?.blocks === undefined) return envelope
    if (envelope.blocks.length !== this.order.length) return undefined
    const kept = this.keptBlocks()
    return kept.every(Boolean)
      ? envelope
      : { response: envelope.response, blocks: envelope.blocks.filter((_, position) => kept[position]) }
  }

  /**
   * The assembled assistant message.
   * @param source - provider/model attribution (without the `kind` tag) for the assembled message.
   * @returns a frozen assistant-role message over `blocks()` (same open-block assembly rules).
   */
  message(source: Omit<ModelMessageSource, 'kind'>): AssistantMessage {
    return createAssistantMessage({ content: this.blocks(), source })
  }
}
