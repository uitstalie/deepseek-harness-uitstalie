/**
 * Pure rules of message queue governance: pure-ack detection, thread loop
 * breaking, queue TTL evaluation, and digest rendering. The tool and the reply
 * gate share these predicates so both read a delivery the same way.
 * @module @deepseek-ai/dsh-workspace-tools/message-governance
 */

import type { MessageRecord } from './records.ts'

/** Marker a sender writes to require a reply even for an acknowledgement-shaped message. */
export const REPLY_REQUIRED_YES_MARKER = 'reply-required: yes'

/** Longest accepted message body, in characters. */
export const MESSAGE_TEXT_MAX_CHARS = 600

/** Marker a sender writes to omit the reply requirement. */
export const NO_REPLY_MARKER = 'reply-required: no'

/** Longest body still considered acknowledgement-shaped, in characters. */
export const ACK_MAX_CHARS = 60

/** Maximum acknowledgement-only round trips in one replyTo thread. */
export const ACK_THREAD_LIMIT = 2

/** Prefix of a queue digest body. */
export const DIGEST_MARKER = '[workspace_message digest]'

/**
 * Whether a message body declares that a reply is required even when it looks like an acknowledgement.
 * @param text - message body.
 * @returns true when a `reply-required: yes` line is present.
 */
export function requiresReplyExplicitly(text: string): boolean {
  return text.split(/\r?\n/u).some(line => line.trim().toLowerCase() === REPLY_REQUIRED_YES_MARKER)
}

/**
 * Whether a message body declares that no reply is required.
 * @param text - message body or delivered input text.
 * @returns true when a `reply-required: no` line appears.
 */
export function declaresNoReply(text: string): boolean {
  return text.split(/\r?\n/u).some(line => line.trim().toLowerCase() === NO_REPLY_MARKER)
}

/**
 * Whether a message body is a bare acknowledgement: short, no question, no data
 * (digits, URLs, code spans), and matching an acknowledgement phrase.
 * @param text - message body without the sender header.
 * @returns true when the heuristic calls the body acknowledgement-only.
 */
export function isAckOnly(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed.length === 0 || trimmed.length > ACK_MAX_CHARS) return false
  if (trimmed.includes('?') || trimmed.includes('？')) return false
  if (/\d/u.test(trimmed) || /https?:|`|\[|\]/u.test(trimmed)) return false
  if (requiresReplyExplicitly(trimmed)) return false
  if (trimmed.split(/\r?\n/u).filter(line => line.trim().length > 0).length > 1) return false
  const ack = ['ok', 'okay', 'got it', 'ack', 'acknowledged', 'roger', 'thanks', 'thank you',
    '收到', '明白', '了解', '好的', '好', '谢谢', '行', '嗯', '👍', '✅'].join('|')
  const separator = '[\\s,，。.!！~～、]'
  return new RegExp(`^(?:${ack})(?:${separator}*(?:${ack}))*${separator}*$`, 'iu').test(trimmed)
}

/**
 * Count acknowledgement-only messages already in the replyTo chain rooted at one message.
 * @param messages - every message record of the workspace.
 * @param replyTo - message the new message answers, when it is a reply.
 * @returns the number of acknowledgement-only messages in the chain.
 */
export function ackCountInThread(
  messages: readonly MessageRecord[],
  replyTo: string | undefined,
): number {
  if (replyTo === undefined) return 0
  const byId = new Map(messages.map(message => [message.messageId, message]))
  const visited = new Set<string>()
  let current: string | undefined = replyTo
  let count = 0
  while (current !== undefined && !visited.has(current)) {
    visited.add(current)
    const message = byId.get(current)
    if (message === undefined) break
    if (isAckOnly(message.text)) count += 1
    current = message.replyTo
  }
  return count
}

/**
 * Whether a queued message for an idle target has aged past its wake TTL.
 * @param input - creation time, current time, turn delta since enqueueing, and configured bounds.
 * @returns true when the message degrades to a non-waking inbox record.
 */
export function queueMessageExpired(input: {
  readonly createdAt: string
  readonly now: number
  readonly turnDelta: number | undefined
  readonly ttlMs: number
  readonly turnTtl: number
}): boolean {
  const created = Date.parse(input.createdAt)
  if (Number.isFinite(created) && input.now - created > input.ttlMs) return true
  return input.turnDelta !== undefined && input.turnDelta >= input.turnTtl && input.turnTtl > 0
}

/**
 * Render a queue digest body from merged message records, bounded to one body.
 * @param messages - merged message records in delivery order.
 * @param maxChars - longest digest body kept; longer entries are truncated with an ellipsis.
 * @returns the digest text starting with {@link DIGEST_MARKER}.
 */
export function renderDigest(messages: readonly MessageRecord[], maxChars: number): string {
  const lines = [DIGEST_MARKER]
  let length = DIGEST_MARKER.length
  for (const message of messages) {
    const summary = message.text.replace(/\s+/gu, ' ').trim()
    const line = `- ${message.messageId} (seq ${String(message.deliverySeq ?? 0)}): ${summary}`
    if (length + 1 + line.length > maxChars) {
      lines.push(`- ${message.messageId} (seq ${String(message.deliverySeq ?? 0)}): (full text in spill)`)
      break
    }
    lines.push(line)
    length += 1 + line.length
  }
  return lines.join('\n')
}
