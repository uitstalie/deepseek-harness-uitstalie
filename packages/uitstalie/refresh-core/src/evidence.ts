/**
 * Session-evidence verification for refresh candidates.
 *
 * Only host-recorded events read through the optional `sessionQuery` service are
 * consulted. Real human evidence requires a direct host-recorded user message
 * whose source kind is `user`; text headers and injected user-role messages do
 * not qualify. Tool observations require a successful non-error `tool/result`
 * from a tool owned by the target's domain.
 * @module @deepseek-ai/dsh-refresh-core/evidence
 */

import type { Context } from '@deepseek-ai/cordis'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { MessageSource } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-session-query'
import { RefreshError, errorCodeOf, errorMessageOf } from './errors.ts'
import type {
  RefreshCategory,
  RefreshEvidenceRef,
  RefreshTargetDetail,
  ResolvedEvidence,
} from './types.ts'

/** Tools owned by the workspace toolset, allowed as term observations. */
export const TERM_DOMAIN_TOOLS: ReadonlySet<string> = new Set([
  'workspace_context',
  'workspace_artifacts',
  'workspace_records',
  'workspace_judgment',
  'workspace_message',
  'workspace_sessions',
  'workspace_tasks',
  'workspace_intents',
])

/** Tools owned by the memory provider, allowed as global-memory observations. */
export const GLOBAL_DOMAIN_TOOLS: ReadonlySet<string> = new Set([
  'memory_write',
  'memory_search',
  'memory_forget',
])

/** One normalized view of a message-bearing event. */
interface EventMessageView {
  readonly role: string
  readonly sourceKind: string
  readonly source: MessageSource
  readonly text: string
  readonly isError: boolean
  readonly toolCallId?: string
}

/** Normalize one event into its message view, or undefined for non-message events. */
function messageViewOf(event: SessionEvent): EventMessageView | undefined {
  if (event.type === 'user/message') {
    const message = event.data
    return {
      role: message.role,
      sourceKind: message.source.kind,
      source: message.source,
      text: textOf(message.content),
      isError: false,
    }
  }
  if (event.type === 'tool/result') {
    const message = event.data.message
    return {
      role: message.role,
      sourceKind: message.source.kind,
      source: message.source,
      text: textOf(message.content),
      isError: message.isError === true || event.data.error !== undefined,
      toolCallId: String(message.toolCallId),
    }
  }
  if (event.type === 'assistant/message') {
    const message = event.data.message
    return {
      role: message.role,
      sourceKind: message.source.kind,
      source: message.source,
      text: textOf(message.content),
      isError: false,
    }
  }
  return undefined
}

/** Join the text blocks of one message content array. */
function textOf(content: readonly { readonly type: string; readonly text?: string }[]): string {
  return content
    .flatMap(block => (block.type === 'text' && typeof block.text === 'string') ? [block.text] : [])
    .join('\n')
}

/**
 * Whether a real-user excerpt explicitly points at this target. This is a
 * mechanical identity check; semantic sufficiency stays the caller's judgment.
 * @param target - candidate target.
 * @param excerpt - verified verbatim excerpt.
 * @returns true when the excerpt names the target or quotes its distinctive text.
 */
export function pointsAtTarget(target: RefreshTargetDetail, excerpt: string): boolean {
  const identifiers = [
    target.ref,
    target.path,
    target.path === undefined ? undefined : `.dsh/${target.path}`,
    target.key,
    target.topic,
    target.summary,
  ].filter((value): value is string => typeof value === 'string' && value.length > 0)
  if (identifiers.some(identifier => excerpt.includes(identifier))) return true
  const trimmed = target.text.trim()
  if (trimmed.length >= 8 && excerpt.includes(trimmed)) return true
  const firstLine = trimmed.split(/\r?\n/u).find(line => line.trim().length >= 8)
  return firstLine !== undefined && excerpt.includes(firstLine.trim())
}

/** Whether a user/message source is the genuine local human input. */
function isRealUserSource(view: EventMessageView): boolean {
  if (view.source.kind !== 'user') return false
  // Historical workspace deliveries carried source.kind='user' with this rpcId prefix.
  if ('rpcId' in view.source && typeof view.source.rpcId === 'string' && view.source.rpcId.startsWith('workspace-message-')) return false
  return true
}

/**
 * Resolve and validate one evidence reference against a target, category, and current time.
 * @param ctx - context that may carry `sessionQuery`.
 * @param ref - caller-cited event reference.
 * @param target - target bound at propose time.
 * @param category - caller-declared category.
 * @param signal - cancellation for the session read.
 * @returns the resolved evidence record.
 * @throws RefreshError with an explicit code when the event is missing, unreadable, forged, injected, too early, or not allowed.
 */
export async function resolveEvidence(
  ctx: Context,
  ref: RefreshEvidenceRef,
  target: RefreshTargetDetail,
  category: RefreshCategory,
  signal?: AbortSignal,
): Promise<ResolvedEvidence> {
  if (typeof ref.sessionId !== 'string' || ref.sessionId.length === 0) {
    throw new RefreshError('evidence.sessionId must be a non-empty string', 'REFRESH_EVIDENCE_INVALID')
  }
  if (!Number.isSafeInteger(ref.seq) || ref.seq < 0) {
    throw new RefreshError('evidence.seq must be a non-negative integer', 'REFRESH_EVIDENCE_INVALID')
  }
  if (typeof ref.excerpt !== 'string' || ref.excerpt.length === 0) {
    throw new RefreshError('evidence.excerpt must be a non-empty verbatim string', 'REFRESH_EVIDENCE_INVALID')
  }
  const query = ctx.get('sessionQuery')
  if (query === undefined) {
    throw new RefreshError(
      'sessionQuery is not mounted; refresh cannot verify evidence against host session records',
      'REFRESH_SESSION_QUERY_UNAVAILABLE',
    )
  }
  let window: Awaited<ReturnType<typeof query.readEvent>>
  try {
    window = await query.readEvent({ sessionId: SessionId(ref.sessionId), seq: SessionSeq(ref.seq), before: 50, after: 0 }, signal)
  } catch (error: unknown) {
    const code = errorCodeOf(error)
    if (code === 'SESSION_QUERY_SESSION_NOT_FOUND' || code === 'SESSION_QUERY_EVENT_NOT_FOUND') {
      throw new RefreshError(`evidence event ${ref.sessionId}#${String(ref.seq)} does not exist`, 'REFRESH_EVIDENCE_NOT_FOUND')
    }
    throw new RefreshError(
      `sessionQuery failed reading evidence ${ref.sessionId}#${String(ref.seq)} (${code ?? 'no code'}): ${errorMessageOf(error)}`,
      'REFRESH_EVIDENCE_READ_FAILED',
    )
  }
  const event = window.target
  if (String(window.session.id) !== ref.sessionId || event.seq !== ref.seq) {
    throw new RefreshError('evidence read returned a different session or sequence', 'REFRESH_EVIDENCE_INVALID')
  }
  if (event.type === 'assistant/message') {
    throw new RefreshError('assistant messages and model summaries are not independent evidence', 'REFRESH_EVIDENCE_INVALID')
  }
  const view = messageViewOf(event)
  if (view === undefined) {
    throw new RefreshError(`event ${ref.sessionId}#${String(ref.seq)} is ${event.type}, not a user message or tool result`, 'REFRESH_EVIDENCE_INVALID')
  }
  const eventTime = new Date(event.time).toISOString()
  if (ref.time !== undefined && ref.time !== eventTime) {
    throw new RefreshError(`evidence time ${ref.time} does not match host record ${eventTime}`, 'REFRESH_EVIDENCE_INVALID')
  }
  if (ref.role !== undefined && ref.role !== view.role) {
    throw new RefreshError(`evidence role ${ref.role} does not match host record ${view.role}`, 'REFRESH_EVIDENCE_INVALID')
  }
  if (ref.sourceKind !== undefined && ref.sourceKind !== view.sourceKind) {
    throw new RefreshError(`evidence source ${ref.sourceKind} does not match host record ${view.sourceKind}`, 'REFRESH_EVIDENCE_INVALID')
  }
  if (!view.text.includes(ref.excerpt)) {
    throw new RefreshError('evidence excerpt is not a verbatim substring of the recorded event content', 'REFRESH_EVIDENCE_INVALID')
  }
  if (target.effectiveAt === null) {
    throw new RefreshError('target has no verifiable effective time; later evidence cannot be established', 'REFRESH_EVIDENCE_INVALID')
  }
  const effectiveMs = Date.parse(target.effectiveAt)
  if (Number.isNaN(effectiveMs)) {
    throw new RefreshError('target effective time is not a valid ISO-8601 instant', 'REFRESH_EVIDENCE_INVALID')
  }
  if (!(event.time > effectiveMs)) {
    throw new RefreshError(
      `evidence event time ${eventTime} is not strictly later than the target effective time ${target.effectiveAt}`,
      'REFRESH_EVIDENCE_INVALID',
    )
  }

  if (event.type === 'user/message') {
    if (!isRealUserSource(view)) {
      throw new RefreshError(
        `user-role message source kind ${JSON.stringify(view.sourceKind)} is injected or forwarded, not a real user decision`,
        'REFRESH_EVIDENCE_INVALID',
      )
    }
    if (!pointsAtTarget(target, ref.excerpt)) {
      throw new RefreshError('real user evidence does not explicitly point at this target', 'REFRESH_EVIDENCE_INVALID')
    }
    return {
      sessionId: ref.sessionId,
      seq: ref.seq,
      time: eventTime,
      role: view.role,
      sourceKind: view.sourceKind,
      excerpt: ref.excerpt,
      kind: 'user-decision',
    }
  }

  // Tool result evidence: successful, non-error, owned by the target domain, and
  // only for terms or global entries declared as observable facts.
  const protectedByKind = target.protectedTarget || target.kind === 'rule' || target.kind === 'skill'
  const protectedByCategory = category !== 'fact' || target.topic === 'global-convention'
  if (protectedByKind || protectedByCategory) {
    throw new RefreshError(
      'tool observations cannot retire rules, skills, conventions, or preferences; a later real user decision is required',
      'REFRESH_EVIDENCE_INVALID',
    )
  }
  if (event.type !== 'tool/result' || view.isError) {
    throw new RefreshError('tool observation must be a successful non-error tool/result', 'REFRESH_EVIDENCE_INVALID')
  }
  const callId = view.toolCallId
  const call = window.events.find(candidate => candidate.type === 'tool/call' && String(candidate.data.callId) === callId)
  if (call === undefined) {
    throw new RefreshError(
      `cannot verify the owning tool of tool/result ${ref.sessionId}#${String(ref.seq)}: matching tool/call was not found before it`,
      'REFRESH_EVIDENCE_INVALID',
    )
  }
  if (call.type !== 'tool/call') {
    throw new RefreshError('tool/call lookup returned a non-call event', 'REFRESH_EVIDENCE_INVALID')
  }
  const toolName = call.data.name
  const allowed = target.kind === 'term' ? TERM_DOMAIN_TOOLS : GLOBAL_DOMAIN_TOOLS
  if (!allowed.has(toolName)) {
    throw new RefreshError(
      `tool ${JSON.stringify(toolName)} does not belong to the ${target.kind === 'term' ? 'workspace-tools (term)' : 'memory (global)'} domain`,
      'REFRESH_EVIDENCE_INVALID',
    )
  }
  return {
    sessionId: ref.sessionId,
    seq: ref.seq,
    time: eventTime,
    role: view.role,
    sourceKind: view.sourceKind,
    excerpt: ref.excerpt,
    kind: 'tool-observation',
    toolName,
  }
}
