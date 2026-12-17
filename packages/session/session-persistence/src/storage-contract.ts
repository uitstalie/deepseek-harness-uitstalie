/**
 * Backend-shared storage validation: the version gate, forward-compatible event
 * admission, append-batch materialization, and contiguity — one place so
 * every backend refuses the same inputs identically.
 * @module @deepseek-ai/dsh-session-persistence/storage-contract
 */

import {
  adoptSessionEvent,
  KNOWN_SESSION_EVENT_TYPES,
  SESSION_FORMAT_VERSION,
} from '@deepseek-ai/dsh-session'
import { snapshotJsonValue } from '@deepseek-ai/dsh-util-values'
import type { SessionEvent, SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import {
  SessionFormatUnsupportedError,
  SessionPersistenceCorruptionError,
  sessionFormatVersionRefusal,
  type SessionLocation,
} from './errors.ts'
import type { SessionSkippedEvents } from './handle.ts'

/** Build a format refusal that points at the raw artifact when the backend has one. */
function unsupported(reason: string, location: SessionLocation | undefined): SessionFormatUnsupportedError {
  return new SessionFormatUnsupportedError(
    location === undefined ? reason : `${reason} (raw log: ${location.path})`,
    location,
  )
}

/**
 * Refuse stored metadata that is not bound to the requested session id.
 * @param id - the requested session id.
 * @param meta - the stored header.
 */
export function assertStoredId(id: SessionId, meta: SessionHeader): void {
  if (meta.id !== id) {
    throw new Error(`stored session identity mismatch: requested "${id}", header contains "${meta.id}"`)
  }
}

/**
 * Refuse a header that has not been restored to the current logical format.
 * @param meta - the stored header.
 * @param location - the backend's artifact location for the refusal, when one exists.
 */
export function assertVersion(
  meta: { readonly id: SessionId; readonly version: number },
  location?: SessionLocation,
): void {
  if (meta.version !== SESSION_FORMAT_VERSION) {
    throw unsupported(sessionFormatVersionRefusal(meta.id, meta.version), location)
  }
}

/**
 * Refuse the stored events this harness cannot interpret: a retired event
 * type, an event type this build does not know unless its writer marked it
 * `ignorable: true`, and the one retired shape hiding under a known type. A
 * backend that decodes events before serving them calls this on the events a
 * caller is about to receive, so a log its writer meant for a later harness is
 * refused where it is read rather than where it is opened.
 * @param meta - the stored header the events belong to.
 * @param events - the events a caller is about to receive.
 * @param location - the backend's artifact location for refusals, when one exists.
 * @throws {SessionFormatUnsupportedError} for an event this build cannot interpret.
 */
export function assertSupportedStoredEvents(
  meta: SessionHeader,
  events: readonly SessionEvent[],
  location?: SessionLocation,
): void {
  for (const event of events) {
    const eventType: string = event.type
    if (eventType === 'request/header-delta') {
      throw unsupported(
        `session "${meta.id}" contains retired event type "request/header-delta" (seq ${event.seq}); use a harness that supports its historical migration`,
        location,
      )
    }
    if (!KNOWN_SESSION_EVENT_TYPES.has(event.type) && event.ignorable !== true) {
      throw unsupported(
        `session "${meta.id}" contains event type "${event.type}" (seq ${event.seq}) unknown to this harness and not marked ignorable; use the writing harness or a reader that supports this event type`,
        location,
      )
    }
    // The one retired shape hiding under a known type: the removed delta codec's
    // full-header "fallback" reason. Everything else retired was a whole type.
    if (event.type === 'request/header') {
      const data: unknown = event.data
      if (typeof data === 'object' && data !== null
        && (data as Record<string, unknown>)['reason'] === 'fallback') {
        throw unsupported(
          `session "${meta.id}" contains a request/header event (seq ${event.seq}) with the unsupported legacy reason "fallback"; refusing to interpret the log — it was written by a retired pre-release harness`,
          location,
        )
      }
    }
  }
}

/**
 * Count the events this build does not know, as the read-result summary of one
 * stored log. Their writer marked them ignorable, so they remain in the log but
 * do not participate in reconstruction.
 * @param events - decoded events in log order.
 * @returns the skipped count and sorted distinct types, or undefined when none.
 */
export function skippedUnknownEvents(events: readonly SessionEvent[]): SessionSkippedEvents | undefined {
  let count = 0
  const types = new Set<string>()
  for (const event of events) {
    if (KNOWN_SESSION_EVENT_TYPES.has(event.type)) continue
    count += 1
    types.add(event.type)
  }
  return count === 0 ? undefined : { count, types: [...types].sort() }
}

/**
 * Adopt one exclusively owned stored event array in place: validate and freeze
 * each record. This performs no vocabulary judgement and no migration, so a
 * caller that defers type refusal still holds the adopted events.
 * @param meta - the stored header the events belong to.
 * @param events - exclusively owned decoded events; adopted in place.
 * @returns the same array, validated and frozen.
 * @throws {SessionPersistenceCorruptionError} for records that fail validation.
 */
export function adoptStoredEvents(meta: SessionHeader, events: SessionEvent[]): SessionEvent[] {
  try {
    for (const [index, event] of events.entries()) {
      // An event type this build does not know and its writer did not mark
      // ignorable cannot be adopted at all; it stays as decoded and is refused
      // where it would be served, which is what lets a backend adopt the rest
      // of a log before that refusal happens.
      if (!KNOWN_SESSION_EVENT_TYPES.has(event.type) && event.ignorable !== true) continue
      events[index] = adoptSessionEvent(event)
    }
  } catch (error: unknown) {
    if (error instanceof SessionFormatUnsupportedError) throw error
    throw new SessionPersistenceCorruptionError(
      `stored session "${meta.id}" failed validation: ${String(error)}`,
      { cause: error },
    )
  }
  return events
}

/** Error code every backend reports for a fork whose inherited count differs from the prefix it shares with its parent. */
export const SESSION_FORK_INHERITED_COUNT_MISMATCH = 'SESSION_FORK_INHERITED_COUNT_MISMATCH'

/**
 * Check a fork source against the prefix it shares: a seeded child inherits
 * exactly the parent's first `endSeq` events, and the child's own events
 * continue from that seq. The backend raises the returned mismatch as a
 * `HarnessError` with code {@link SESSION_FORK_INHERITED_COUNT_MISMATCH}
 * before it reads the parent.
 * @param id - the child Session the creation names.
 * @param header - the child header.
 * @param inheritedEventCount - the inherited prefix length passed to `create`, when one was.
 * @param source - the fork source passed to `create`.
 * @returns the message of an inherited-count mismatch, or undefined when the source is consistent.
 * @throws {Error} when the continuation is not contiguous from `endSeq`, as {@link assertContiguous} reports it.
 */
export function checkForkSource(
  id: SessionId,
  header: SessionHeader,
  inheritedEventCount: number | undefined,
  source: { readonly endSeq: number; readonly continuation: readonly SessionEvent[] },
): string | undefined {
  if (header.isSeeded && inheritedEventCount !== source.endSeq) {
    return `session "${id}": fork inherits ${String(inheritedEventCount)} events but shares ${String(source.endSeq)} with its parent`
  }
  assertContiguous(id, source.continuation, source.endSeq)
  return undefined
}

/**
 * Validate one exclusively owned stored event array in place, for a backend
 * that serves and validates in one step: see {@link assertSupportedStoredEvents}
 * and {@link adoptStoredEvents}.
 * @param meta - the stored header the events belong to.
 * @param events - exclusively owned decoded events; validated in place.
 * @param location - the backend's artifact location for refusals, when one exists.
 * @returns the same array, validated and frozen.
 * @throws {SessionFormatUnsupportedError} for unknown event types.
 * @throws {SessionPersistenceCorruptionError} for records that fail validation.
 */
export function validateStoredEvents(
  meta: SessionHeader,
  events: SessionEvent[],
  location?: SessionLocation,
): SessionEvent[] {
  assertSupportedStoredEvents(meta, events, location)
  return adoptStoredEvents(meta, events)
}

/**
 * Validate and deep-snapshot a header passed to `create` in one traversal.
 * @param header - the caller's header.
 * @returns the detached lossless-JSON header.
 * @throws {TypeError} for non-JSON metadata or an invalid `createdAt`.
 */
export function materializeCreateHeader(header: SessionHeader): SessionHeader {
  const snapshot = snapshotJsonValue(header)
  if (snapshot === undefined) {
    throw new TypeError('session metadata must be losslessly JSON-serializable')
  }
  if (!Number.isSafeInteger(snapshot.createdAt) || snapshot.createdAt < 0) {
    throw new TypeError('session metadata createdAt must be a non-negative safe integer')
  }
  return snapshot
}

/**
 * Validate and deep-snapshot one append batch in a single traversal, so the
 * checked value is exactly the value persisted (a check followed by a copy
 * could reread accessors into a different record).
 * @param events - the caller's batch.
 * @returns the detached lossless-JSON batch.
 * @throws {TypeError} when any event data is not losslessly JSON-serializable.
 */
export function materializeAppendBatch(events: readonly SessionEvent[]): readonly SessionEvent[] {
  const batch = snapshotJsonValue(events)
  if (batch === undefined) {
    throw new TypeError('session event batch is not losslessly JSON-serializable because it contains non-JSON-serializable data')
  }
  return batch
}

/**
 * Refuse a batch that does not contiguously continue the stored log.
 * @param id - the session the batch belongs to.
 * @param events - the batch, in seq order.
 * @param cursor - the stored next-seq.
 */
export function assertContiguous(id: SessionId, events: readonly SessionEvent[], cursor: number): void {
  for (const [index, event] of events.entries()) {
    if (event.seq !== cursor + index) {
      throw new Error(`append seq mismatch for "${id}": expected ${cursor + index} at index ${index}, got ${event.seq}`)
    }
  }
}
