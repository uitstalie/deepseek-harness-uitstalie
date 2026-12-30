/** Web opening aggregation over one observation and a shared transforming buffer. */

import type { Context } from '@deepseek-ai/cordis'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionObservation } from '@deepseek-ai/dsh-session-query'
import type { HistoryController } from '../history/controller.ts'
import { addressId, pageRecords, paginate, rejectNotFound, validateAddress } from '../history.ts'
import { EventListener, ListenerBuffer } from '../history/listener.ts'
import { history, projections, resolveHistoryRequest, validateObservationAddress } from '../history/controller.ts'
import type { SessionFollowFrame, SessionFollowRequest } from '../types.ts'

/** Recent complete turns promised by a cold opening before older history is requested. */
const COLD_OPENING_MIN_TURNS = 5

/** Combines opening data and consumes transformed listener output from one queue. */
export class WebController {

  /**
   * @param ctx - Host context carrying Session queries and identity projections.
   * @param historyController - passive reading and listener construction.
   * @param promote - background activation requested before an opening snapshot is delivered.
   */
  constructor(
    private readonly ctx: Context,
    private readonly historyController: HistoryController,
    private readonly promote: (observation: SessionObservation) => void,
  ) {}

  /**
   * Open a history snapshot and follow uncovered history and assistant notifications.
   * @param request - Session identity, page budget, assistant output and optional activation (default false).
   * @param signal - cancellation for opening and streaming.
   * @returns an opening snapshot followed by uncovered queued increments.
   */
  async *follow(request: SessionFollowRequest, signal: AbortSignal): AsyncIterable<SessionFollowFrame> {
    const sessionId = addressId(request.address)
    const spec = resolveHistoryRequest(request)
    using queue = new ListenerBuffer<SessionFollowFrame>(this.ctx, signal)
    using listener = new EventListener(this.ctx, sessionId, signal, queue)
    const streams = this.historyController.streamsListener
    using assistantListener = request.assistantStream === true
      ? streams.bind(sessionId, signal, queue)
      : undefined
    const cold = request.address.kind === 'session'
      && request.activate !== true
      && this.ctx.get('sessions')?.get(sessionId) === undefined
      && typeof this.ctx.get('sessionPersistence')?.readTail === 'function'
    let observation: SessionObservation | undefined
    try {
      const tail = cold ? await this.historyController.tail(sessionId, {
        signal,
        minTurns: Math.max(COLD_OPENING_MIN_TURNS, spec.turnWindow?.minTurns ?? COLD_OPENING_MIN_TURNS),
        minMessages: spec.turnWindow?.minMessages ?? 0,
      }) : undefined
      let opening: Extract<SessionFollowFrame, { type: 'snapshot' }>
      if (tail !== undefined && tail.hasMore) {
        if (tail.header.cwd === undefined) rejectNotFound(request.address)
        validateAddress(request.address, tail.header, tail.inheritedEventCount, undefined)
        const page = paginate(tail.events, undefined, spec.maxMessages, tail.cursor, spec.turnWindow)
        opening = {
          type: 'snapshot',
          header: { ...tail.header },
          projections: { asOfSeq: tail.cursor, values: {} },
          projectionsPending: true,
          cursor: tail.cursor,
          records: pageRecords(page.events),
          hasMore: page.hasMore || tail.hasMore,
        }
      } else {
        observation = await this.historyController.usingObservation({ sessionId, projection: true }, signal)
          .catch((error: unknown) => {
            if (remoteErrorOf(error)?.code === 'session/not-found') rejectNotFound(request.address)
            throw error
          })
        validateObservationAddress(request.address, observation)
        opening = {
          type: 'snapshot',
          header: { ...observation.header },
          projections: projections(observation),
          ...history(observation, spec),
        }
        // The stream owns this observation until it closes: an open history keeps its prepared
        // entry pinned for paging, and releasing the stream makes the entry eligible for eviction.
        // Promotion starts before the opening is delivered, so a consumer that stops after the
        // snapshot still gets the activation it asked for; the promoted lease owns its own copy.
        if (request.activate === true && !signal.aborted
          && observation.header.origin !== 'subagent' && observation.source === 'prepared') {
          const promotion = observation.retain()
          try {
            this.promote(promotion)
          } catch (error: unknown) {
            promotion[Symbol.dispose]()
            throw error
          }
        }
      }
      listener.setCursor(opening.cursor)
      if (assistantListener !== undefined) {
        const { baseline: assistantStream, ordinal } = assistantListener.snapshot()
        opening = { ...opening, assistantStream }
        assistantListener.setOrdinalCut(ordinal)
      }
      yield opening
      yield* queue.items()
    } finally {
      observation?.[Symbol.dispose]()
    }
  }
}
