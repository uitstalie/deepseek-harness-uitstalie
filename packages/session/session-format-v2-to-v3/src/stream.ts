/**
 * Repair released V2 Assistant streams that predate the required tool-call
 * `block-end`.
 *
 * A durable tool call needs its `block-end`: only that chunk carries the
 * authoritative identity, so an unclosed call cannot be assembled and must not
 * be given a synthesized id. Some released V2 writers packed the deltas and
 * settled the message content without emitting that chunk. The stream is
 * repaired from the settled content, which is the authoritative record of the
 * call itself.
 *
 * @module @deepseek-ai/dsh-session-format-v2-to-v3/stream
 */

import {
  SessionFormatError,
  SessionFormatUnsupportedMigrationError,
  isSessionFormatJsonObject,
  sessionFormatSafeInteger,
} from '@deepseek-ai/dsh-session-format'
import type { SessionFormatJsonObject, SessionFormatJsonValue } from '@deepseek-ai/dsh-session-format'

/** One packed tool-call delta run: the block it accumulates and when it ended. */
interface PackedToolCallRun {
  /** Position of the run's last record in the stream. */
  position: number
  /** Time of the run's last member, from `time0` plus every gap in `dt`. */
  lastTime: number
}

/** Scan a released stream: where each tool-call run ends, and which indexes are closed. */
function readRuns(
  stream: readonly SessionFormatJsonValue[],
  subject: string,
): { runs: ReadonlyMap<number, PackedToolCallRun>; closed: ReadonlySet<number> } {
  const runs = new Map<number, PackedToolCallRun>()
  const closed = new Set<number>()
  for (const [position, entry] of stream.entries()) {
    const at = `${subject}.stream[${position}]`
    if (!isSessionFormatJsonObject(entry)) continue
    if (entry['type'] === 'tool-call-chunks') {
      const index = sessionFormatSafeInteger(entry['index'], `${at}.index`)
      const time0 = sessionFormatSafeInteger(entry['time0'], `${at}.time0`)
      const dt = entry['dt']
      if (!Array.isArray(dt)) throw new SessionFormatError(`${at}.dt must be an array`)
      let lastTime = time0
      for (const [gap, value] of (dt as readonly SessionFormatJsonValue[]).entries()) {
        lastTime += sessionFormatSafeInteger(value, `${at}.dt[${gap}]`)
      }
      runs.set(index, { position, lastTime })
      continue
    }
    if (entry['type'] !== 'chunk' || !isSessionFormatJsonObject(entry['chunk'])) continue
    if (entry['chunk']['type'] !== 'block-end') continue
    closed.add(sessionFormatSafeInteger(entry['chunk']['index'], `${at}.chunk.index`))
  }
  return { runs, closed }
}

/** Find the settled tool-call block one packed run describes. */
function settledToolCall(
  content: readonly SessionFormatJsonValue[],
  id: string,
  subject: string,
): SessionFormatJsonObject {
  const matches = content.filter(block => isSessionFormatJsonObject(block)
    && block['type'] === 'tool-call'
    && block['id'] === id)
  if (matches.length !== 1) {
    throw new SessionFormatUnsupportedMigrationError(
      `${subject} cannot repair an unclosed tool call "${id}" without exactly one settled tool-call content block; found ${matches.length}`,
    )
  }
  return matches[0] as SessionFormatJsonObject
}

/** Read the next recorded stream time, so a repaired chunk stays chronological. */
function followingTime(stream: readonly SessionFormatJsonValue[], position: number, subject: string): number {
  const entry = stream[position + 1]
  if (!isSessionFormatJsonObject(entry)) return Number.MAX_SAFE_INTEGER
  return sessionFormatSafeInteger(entry['time'], `${subject}.stream[${position + 1}].time`)
}

/**
 * Give every unclosed tool call of one released V2 Assistant message the
 * `block-end` the current assembler requires.
 *
 * A repaired chunk follows the last run that accumulates its block, so a
 * multi-run call keeps every delta. An interrupted message keeps its unclosed
 * calls: interruption precedes dispatch, the settled content omits a call that
 * never ran, and the interrupted reader already drops it.
 *
 * @param data - released `assistant/message` payload.
 * @param subject - owning event coordinate for diagnostics.
 * @returns the same payload when every tool call is closed, otherwise a copy
 *   whose stream carries the repaired `block-end` chunks.
 * @throws {SessionFormatError} when a packed run or its coordinates are malformed.
 * @throws {SessionFormatUnsupportedMigrationError} when a call has no settled content block to take its identity from.
 */
export function repairV2AssistantStream(
  data: SessionFormatJsonObject,
  subject: string,
): SessionFormatJsonObject {
  if (data['interrupted'] === true) return data
  const stream = data['stream']
  if (!Array.isArray(stream) || stream.length === 0) return data
  const message = data['message']
  if (!isSessionFormatJsonObject(message) || !Array.isArray(message['content'])) return data
  const records = stream as readonly SessionFormatJsonValue[]
  const { runs, closed } = readRuns(records, subject)
  const unclosed = [...runs.keys()].filter(index => !closed.has(index))
  if (unclosed.length === 0) return data

  const pending = new Set(unclosed)
  const repaired: SessionFormatJsonValue[] = []
  for (const [position, entry] of records.entries()) {
    repaired.push(entry)
    if (!isSessionFormatJsonObject(entry) || entry['type'] !== 'tool-call-chunks') continue
    const index = sessionFormatSafeInteger(entry['index'], `${subject}.stream[${position}].index`)
    const run = runs.get(index)
    if (run === undefined || run.position !== position || !pending.delete(index)) continue
    const id = entry['id']
    if (typeof id !== 'string' || id.length === 0) {
      throw new SessionFormatUnsupportedMigrationError(
        `${subject}.stream[${position}] packs a tool call without an id, so its block-end cannot be repaired`,
      )
    }
    const block = settledToolCall(message['content'] as readonly SessionFormatJsonValue[], id, subject)
    repaired.push({
      type: 'chunk',
      time: Math.min(run.lastTime, followingTime(records, position, subject)),
      chunk: { type: 'block-end', index, block },
    })
  }
  return { ...data, stream: repaired }
}
