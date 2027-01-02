/**
 * `workspace_message`: send or retry a message to one Session, read the
 * delivery receipts a workspace holds, and inspect one message's delivery
 * status.
 *
 * Delivery is an explicit tool call: `send` validates the target, the artifact
 * citations, and the caller's scope, then hands the text to the host Session
 * controller. A controller that throws or declines is recorded as a durable
 * `failed` message with its reason and attempt count instead of losing the
 * message. `retry` re-sends one failed message under its original identity, so
 * the controller's request dedupe prevents a second admission. `status` returns
 * one message with its delivery state, failure reason, attempts, and artifact
 * citations; `read` returns one message by id, or a bounded page filtered by
 * target Session, with delivery receipts and artifact citations.
 * @module @deepseek-ai/dsh-workspace-tools/messages
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ObjectValueSchemaSpec, ParameterPropertySpec, ToolDefinition } from '@deepseek-ai/dsh-tools'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { AgentRole } from '@deepseek-ai/dsh-agent'
import type { Workspace } from '@deepseek-ai/dsh-workspace'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import { WorkspaceMessageError, WorkspaceRecordError } from './errors.ts'
import { DELIVERY_ERROR_MAX_CHARS, messageDeliveryController, requestDelivery, sessionArchiveState } from './delivery.ts'
import type { DeliveryOutcome } from './delivery.ts'
import { CURSOR_PARAM, LIMIT_PARAM, pageOf } from './paging.ts'
import type {
  ArtifactCitation,
  MessageChannel,
  MessageDeliveryStatus,
  MessageKind,
  MessagePriority,
  MessageRecord,
  TaskRecord,
  UrgentReason,
} from './records.ts'
import { MESSAGE_DELIVERY_STATUSES, URGENT_REASONS } from './records.ts'
import { artifactVersion, listMessages, listTasks, messagesDirectory, readArtifact, readMessage, readTask, writeMessage } from './store.ts'
import { resolveWorkspace, workspaceDirectory, workspaceOwningSession } from './scope.ts'
import type { WorkspaceScope } from './scope.ts'
import { hasInboundDelivery, noteDispatch, workspaceOfSession } from './dispatch.ts'
import { oneLine, requireCallerSession } from './tooling.ts'
import { recordDecisionFrom, recordFailedDispatch } from './ledger.ts'
import {
  DEFAULT_QUEUE_LIMIT,
  DEFAULT_QUEUE_MESSAGE_TTL_MS,
  DEFAULT_QUEUE_TURN_TTL,
} from './defaults.ts'
import type { WorkspaceToolOptions } from './defaults.ts'
import {
  ACK_THREAD_LIMIT,
  ackCountInThread,
  isAckOnly,
  MESSAGE_TEXT_MAX_CHARS,
  queueMessageExpired,
  renderDigest,
  requiresReplyExplicitly,
} from './message-governance.ts'
export { MESSAGE_TEXT_MAX_CHARS } from './message-governance.ts'

/** Longest accepted message body, in characters. */
/** One message as a read result returns it. */
export interface MessageView {
  /** Stable message id. */
  readonly messageId: string
  /** Session the message addresses. */
  readonly targetSessionId: string
  /** Session that sent the message. */
  readonly sourceSessionId: string
  /** Role the sender held when it sent. */
  readonly sourceRole?: AgentRole
  /** Message body. */
  readonly text: string
  /** Whether this is a message or a follow-up. */
  readonly kind: 'message' | 'followup'
  /** Effective priority. */
  readonly priority: 'normal' | 'urgent'
  /** Delivery lane, when the record carries one. */
  readonly channel?: MessageChannel
  /** Which of the three cases made the message urgent; absent for a normal message. */
  readonly urgentReason?: UrgentReason
  /** Current delivery state. */
  readonly status: MessageDeliveryStatus
  /** ISO-8601 creation instant. */
  readonly createdAt: string
  /** ISO-8601 instant the message reached its target. */
  readonly deliveredAt?: string
  /** Readable reason the last delivery attempt failed; absent while no attempt failed. */
  readonly error?: string
  /** Delivery attempts made; absent on records written before this field existed. */
  readonly attempts?: number
  /** Message this one answers. */
  readonly replyTo?: string
  /** Task this message reports on. */
  readonly taskId?: string
  /** Delivery observations in report order. */
  readonly receipts: { readonly at: string; readonly status: MessageDeliveryStatus }[]
  /** Artifact citations attached at send time. */
  readonly references: { readonly artifactId: string; readonly version: number; readonly sha256: string }[]
  /** Per-target delivery sequence number. */
  readonly deliverySeq?: number
  /** Requested delivery mode. */
  readonly mode?: 'queue' | 'steer'
  /** Effective mode the host used. */
  readonly used?: 'queue' | 'interrupt'
  /** True when steer fell back to queue on an idle target. */
  readonly fallback?: boolean
  /** True when the message was recorded without waking the target. */
  readonly suppressed?: boolean
  /** Why the message was suppressed. */
  readonly suppressedReason?: string
  /** True when the message degraded to a non-waking inbox record. */
  readonly downgraded?: boolean
  /** Digest message original records were merged into. */
  readonly mergedInto?: string
  /** Original ids one digest carries. */
  readonly mergedMessageIds?: string[]
  /** Spill file holding the complete original body. */
  readonly spillPath?: string
}

/** Result of one `send` or `retry` call. */
export interface SentMessage {
  /** Stable message id. */
  readonly messageId: string
  /** Session the message addresses. */
  readonly targetSessionId: string
  /** Final, progress, or control delivery lane. */
  readonly channel?: MessageChannel
  /** Effective delivery state. */
  readonly status: MessageDeliveryStatus
  /** ISO-8601 instant the message reached its target. */
  readonly deliveredAt?: string
  /** Readable reason a `failed` send or retry could not be delivered; absent otherwise. */
  readonly error?: string
  /** Delivery attempts made; absent on records written before this field existed. */
  readonly attempts?: number
  /** Citations captured at send time. */
  readonly references: ArtifactCitation[]
  /** Per-target delivery sequence number. */
  readonly deliverySeq?: number
  /** Effective mode the host used. */
  readonly used?: 'queue' | 'interrupt'
  /** True when steer fell back to queue on an idle target. */
  readonly fallback?: boolean
  /** True when the message was recorded without waking the target. */
  readonly suppressed?: boolean
  /** Why the message was suppressed. */
  readonly suppressedReason?: string
  /** True when the message degraded to a non-waking inbox record. */
  readonly downgraded?: boolean
  /** Original ids a digest carries. */
  readonly mergedMessageIds?: string[]
  /** Spill file holding a complete original body. */
  readonly spillPath?: string
}

/** One `workspace_message` result value. */
export interface WorkspaceMessageValue {
  /** Workspace the result belongs to. */
  readonly workspace: string
  /** Messages read, newest first. */
  readonly messages?: MessageView[]
  /** Result of one send or retry. */
  readonly sent?: SentMessage
  /** One message inspected by `status`. */
  readonly message?: MessageView
  /** Cursor of the next page. */
  readonly nextCursor?: string
}

/** One artifact citation carried by a message or a send result. */
const messageReferencesSchema = {
  type: 'array',
  required: true,
  items: {
    type: 'object',
    additionalProperties: false,
    properties: {
      artifactId: { type: 'string', required: true },
      version: { type: 'integer', required: true },
      sha256: { type: 'string', required: true },
    },
  },
} as const satisfies ParameterPropertySpec

/** One stored message record, shared by paged items and the single-message result. */
const messageRecordSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    messageId: { type: 'string', required: true },
    targetSessionId: { type: 'string', required: true },
    sourceSessionId: { type: 'string', required: true },
    sourceRole: { type: 'string', enum: ['subagent', 'agent', 'super'] },
    text: { type: 'string', required: true },
    kind: { type: 'string', required: true, enum: ['message', 'followup'] },
    priority: { type: 'string', required: true, enum: ['normal', 'urgent'] },
    channel: { type: 'string', enum: ['final', 'progress', 'control'] },
    urgentReason: { type: 'string', enum: [...URGENT_REASONS] },
    status: { type: 'string', required: true, enum: [...MESSAGE_DELIVERY_STATUSES] },
    createdAt: { type: 'string', required: true },
    deliveredAt: { type: 'string' },
    error: { type: 'string' },
    attempts: { type: 'integer' },
    replyTo: { type: 'string' },
    taskId: { type: 'string' },
    deliverySeq: { type: 'integer' },
    mode: { type: 'string', enum: ['queue', 'steer'] },
    used: { type: 'string', enum: ['queue', 'interrupt'] },
    fallback: { type: 'boolean' },
    suppressed: { type: 'boolean' },
    suppressedReason: { type: 'string' },
    downgraded: { type: 'boolean' },
    mergedInto: { type: 'string' },
    mergedMessageIds: { type: 'array', items: { type: 'string' } },
    spillPath: { type: 'string' },
    receipts: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          at: { type: 'string', required: true },
          status: { type: 'string', required: true, enum: [...MESSAGE_DELIVERY_STATUSES] },
        },
      },
    },
    references: messageReferencesSchema,
  },
} as const satisfies ObjectValueSchemaSpec

/**
 * Serialize queue mutations of one target Session: sends, edits, retractions,
 * and the turn-end flusher share this serializer so a record read for delivery
 * cannot be edited or withdrawn between the read and the delivery.
 */
export class MessageQueueCoordinator {
  private readonly tails = new Map<string, Promise<void>>()

  /**
   * Run one task after every earlier task for the same key settles.
   * @param key - workspace and target Session identity.
   * @param task - queue mutation to run exclusively for that target.
   * @returns the task's result.
   */
  async run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const tail = previous.then(() => gate)
    this.tails.set(key, tail)
    await previous
    try {
      return await task()
    } finally {
      release()
      if (this.tails.get(key) === tail) this.tails.delete(key)
    }
  }
}

/**
 * Serializer key for one workspace target Session.
 * @param workspaceId - workspace owning the message records.
 * @param targetSessionId - Session whose queue is mutated.
 * @returns the key shared by the tool and the flusher.
 */
function queueKey(workspaceId: Workspace['id'] | string, targetSessionId: string): string {
  return `${String(workspaceId)}\u0000${targetSessionId}`
}

/**
 * Build `workspace_message`.
 * @param ctx - context carrying the store, registry, and Session controller.
 * @param options - queue limits and TTL bounds; omitted fields take design defaults.
 * @param queue - per-target queue mutation serializer shared with the turn-end flusher.
 * @returns the tool definition.
 */
export function workspaceMessageTool(
  ctx: Context,
  options: WorkspaceToolOptions = {},
  queue: MessageQueueCoordinator = new MessageQueueCoordinator(),
): ToolDefinition {
  const queueLimit = options.queueLimit ?? DEFAULT_QUEUE_LIMIT
  const queueTtlMs = options.queueMessageTtlMs ?? DEFAULT_QUEUE_MESSAGE_TTL_MS
  const queueTurnTtl = options.queueTurnTtl ?? DEFAULT_QUEUE_TURN_TTL
  return defineTool({
    name: 'workspace_message',
    description:
      'Send a message or follow-up to one Session, retry a failed delivery, edit or retract your own pending '
      + 'next-turn queued message, inspect one message\'s delivery status, or read messages a workspace delivered '
      + 'and their receipts. '
      + '`send` requires `targetSessionId` and `text` (at most 600 characters; a conclusion, the evidence, and '
      + 'the next step are suggested); '
      + '`requestId` is optional — omit it to send a new message, supply it so a retry returns the first result. '
      + '`channel` is optional: `final` never merges or expires, `progress` is coalesced within the configured target queue limit, and `control` is an urgent steer. '
      + 'A normal message is admitted at the target\'s next turn boundary, so the recipient sees it after its '
      + 'current turn ends. After sending a request or a question, end your turn: the reply is queued for your next '
      + 'turn and opens it; do not sleep or poll for it. '
      + 'Three routes for a busy target: `workspace_sessions_abort` cancels the target\'s running turn and then '
      + 'delivers new text; `mode: "steer"` cancels the target\'s current step and delivers the text at the next '
      + 'step; `mode: "queue"` (the default) adds the text for the target\'s next turn boundary without changing '
      + 'the current step. '
      + '`edit` rewrites the body of your own still-pending next-turn queued message, keeping its messageId, queue '
      + 'position, and sender header; it requires `messageId` and non-empty `text` (at most 600 characters). '
      + '`retract` withdraws your own still-pending next-turn queued message: it removes the pending item from the '
      + 'target\'s next-turn inbox or workspace queue and marks the ledger record `retracted` while keeping the '
      + 'record for audit. Only the original sender Session may edit or retract, and a cross-workspace edit or '
      + 'retract follows the same authorization rules as `send`. A message that has already started or been '
      + 'consumed, was steered into the next step, was a steer fallback to the queue, was merged into a digest, '
      + 'expired, or was already retracted is refused without changing state. '
      + 'Same-workspace sends are allowed, and `targetSessionId` alone is enough to reply across workspaces. '
      + 'A cross-workspace send is allowed when a task binds it (the caller is the task\'s `targetSessionId`, the '
      + 'target is the task\'s `dispatcherSessionId`, and the task lives in the caller\'s workspace), when the caller '
      + 'is the super agent, or as a reply: every cross-workspace delivery is recorded, so a Session that received '
      + 'one may answer its sender without a task. `retry` applies the same rules. A delivery the host rejects is '
      + 'recorded as `failed` with its reason and attempt count instead of being lost. `status` returns one message '
      + 'by `messageId` (or the newest message for `targetSessionId`) with its delivery state, failure reason, '
      + 'attempts, receipts, and references. `retry` re-delivers one `failed` message under its original identity; '
      + 'retrying a message that is not failed returns its current state without delivering again. '
      + '`priority: "urgent"` is limited '
      + 'to an urgentReason: a wrong conclusion being acted on, a stop order for a dangerous operation, or a user '
      + 'instruction change. Attach files with `references` (artifact ids), never pasted content. '
      + 'A delivered message starts with a `[workspace_message]` header naming the sender\'s role, Session, workspace, '
      + 'and task, so the receiver replies to that Session with `workspace_message_send`; a dispatched Session never '
      + 'asks the user directly. To declare that no reply is required, begin the body with a line '
      + '`reply-required: no`. '
      + '`read` returns one message by id or a page filtered by target session. '
      + '`mode: "steer"` interrupts a running target: its current step is cancelled and the text is delivered next, '
      + 'reported as `used: "interrupt"`; on an idle target it falls back to `mode: "queue"` with `fallback: true`. '
      + 'Steered messages and steer fallbacks cannot be edited or retracted. '
      + 'Queued messages are held per target up to the configured limit and merged into one '
      + '`[workspace_message digest]` beyond it (originals go to spill); a queued message that ages past its TTL '
      + 'while the target is idle degrades to a non-waking inbox record. A third acknowledgement-only message in '
      + 'one replyTo thread is recorded without waking the target unless the body declares `reply-required: yes`. '
      + 'The caller\'s workspace is the default scope.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['send', 'read', 'status', 'retry', 'edit', 'retract'],
        description:
          '`send` delivers one message; `read` returns messages and receipts; `status` returns one message\'s '
          + 'delivery status, failure reason, attempts, and references; `retry` re-delivers one failed message; '
          + '`edit` rewrites one of your own still-pending next-turn queued messages; `retract` withdraws one and '
          + 'marks its ledger record retracted.',
      },
      workspace: {
        type: 'string',
        description: 'Registered workspace id to address; defaults to the caller\'s workspace, or to the target Session\'s workspace for a reply.',
      },
      targetSessionId: {
        type: 'string',
        description:
          'Target session for `send`; required there. For `read`, filters the page to one receiver; for `status`, '
          + 'names the newest message addressed to that session when `messageId` is omitted.',
      },
      messageId: {
        type: 'string',
        description:
          'Message to read, inspect with `status`, re-deliver with `retry`, rewrite with `edit`, or withdraw with '
          + '`retract`; required by `retry`, `edit`, and `retract`.',
      },
      text: {
        type: 'string',
        description: 'Message body for `send` or replacement body for `edit`; non-empty, at most 600 characters. '
          + 'A conclusion, the evidence, and the next step are suggested.',
      },
      kind: {
        type: 'string',
        enum: ['message', 'followup'],
        description: '`message` (default) or `followup` for a later check on the same work.',
      },
      channel: {
        type: 'string',
        enum: ['final', 'progress', 'control'],
        description: '`final` never expires or coalesces; `progress` is coalesced and bounded; `control` requires urgent priority. Defaults to `progress`.',
      },
      priority: {
        type: 'string',
        enum: ['normal', 'urgent'],
        description: '`normal` (default) queues for the target\'s next turn boundary; `urgent` steers the target\'s running step.',
      },
      mode: {
        type: 'string',
        enum: ['queue', 'steer'],
        description: '`queue` (default) admits at the target\'s next turn boundary; `steer` cancels the target\'s '
          + 'current step and delivers the text next when it is running, and falls back to queue with `fallback: true` '
          + 'when it is idle.',
      },
      urgentReason: {
        type: 'string',
        enum: [...URGENT_REASONS],
        description: 'Required for `priority: "urgent"`: wrong-conclusion, stop-order, or instruction-change.',
      },
      replyTo: {
        type: 'string',
        description: 'Message this one answers.',
      },
      references: {
        type: 'array',
        description: 'Artifact citations to push with the message; each names artifactId, version, and sha256.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            artifactId: { type: 'string', required: true },
            version: { type: 'integer' },
            sha256: { type: 'string' },
          },
        },
      },
      taskId: {
        type: 'string',
        description: 'Task this message reports on or follows up.',
      },
      requestId: {
        type: 'string',
        description: 'Idempotency key for `send`; optional. Omit to send a new message each call, supply it so a retry returns the first result.',
      },
      cursor: {
        ...CURSOR_PARAM,
      },
      limit: {
        ...LIMIT_PARAM,
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          workspace: { type: 'string', required: true },
          messages: {
            type: 'array',
            items: messageRecordSchema,
          },
          message: {
            type: 'object',
            additionalProperties: false,
            properties: {
              ...messageRecordSchema.properties,
            },
          },
          sent: {
            type: 'object',
            additionalProperties: false,
            properties: {
              messageId: { type: 'string', required: true },
              targetSessionId: { type: 'string', required: true },
              status: { type: 'string', required: true, enum: [...MESSAGE_DELIVERY_STATUSES] },
              channel: { type: 'string', enum: ['final', 'progress', 'control'] },
              deliveredAt: { type: 'string' },
              error: { type: 'string' },
              attempts: { type: 'integer' },
              references: messageReferencesSchema,
              deliverySeq: { type: 'integer' },
              used: { type: 'string', enum: ['queue', 'interrupt'] },
              fallback: { type: 'boolean' },
              suppressed: { type: 'boolean' },
              suppressedReason: { type: 'string' },
              downgraded: { type: 'boolean' },
              mergedMessageIds: { type: 'array', items: { type: 'string' } },
              spillPath: { type: 'string' },
            },
          },
          nextCursor: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderMessages(value) }],
    },
    async execute(args, exec) {
      const session = requireCallerSession(exec.agent?.session, 'workspace_message')
      const role = exec.agent?.role ?? 'agent'
      if (args.action === 'send' || args.action === 'retry') {
        const callerScope = await resolveWorkspace(ctx, session, `message.${args.action}`)
        if (args.action === 'retry') {
          const scope = args.workspace === undefined || args.workspace.trim() === ''
            ? callerScope
            : await resolveWorkspace(ctx, session, 'message.retry', args.workspace)
          let retriedTarget: string | undefined
          if (scope.crossWorkspace) {
            const messageId = args.messageId?.trim() ?? ''
            if (messageId !== '') {
              const stored = await readMessage(ctx, scope.workspace.id, messageId, exec.signal)
              if (stored !== undefined) {
                await crossWorkspaceAuthority(
                  ctx,
                  callerScope.workspace,
                  session,
                  stored.message.targetSessionId,
                  stored.message.taskId,
                  role,
                  'retry',
                  exec.signal,
                )
                retriedTarget = stored.message.targetSessionId
              }
            }
          }
          const sent = await retryMessage(ctx, scope.workspace, session, args.messageId, exec.signal)
          if (scope.crossWorkspace && retriedTarget !== undefined) {
            await noteDispatch(ctx, scope.workspace, {
              sourceSessionId: String(session.id),
              targetSessionId: retriedTarget,
              action: 'retry',
              sourceRole: role,
            }, exec.signal)
          }
          return { workspace: String(scope.workspace.id), sent }
        }
        const targetSessionId = args.targetSessionId?.trim() ?? ''
        const scope = targetSessionId === ''
          ? callerScope
          : await sendTargetScope(ctx, session, callerScope, targetSessionId, args.workspace)
        let binding: TaskRecord | undefined
        if (scope.crossWorkspace) {
          binding = await crossWorkspaceAuthority(
            ctx,
            callerScope.workspace,
            session,
            targetSessionId,
            args.taskId,
            role,
            'send',
            exec.signal,
          )
        }
        const sent = await queue.run(queueKey(scope.workspace.id, targetSessionId), () =>
          sendMessage(ctx, scope.workspace, session, args, binding, role, exec.signal, {
            queueLimit, queueTtlMs, queueTurnTtl,
          }))
        if (scope.crossWorkspace) {
          await noteDispatch(ctx, scope.workspace, {
            sourceSessionId: String(session.id),
            targetSessionId,
            action: 'send',
            sourceRole: role,
          }, exec.signal)
        }
        return { workspace: String(scope.workspace.id), sent }
      }
      if (args.action === 'edit' || args.action === 'retract') {
        return await mutatePendingMessage(ctx, session, role, {
          action: args.action,
          ...args.workspace === undefined ? {} : { workspace: args.workspace },
          ...args.messageId === undefined ? {} : { messageId: args.messageId },
          ...args.text === undefined ? {} : { text: args.text },
        }, exec.signal, queue, { queueTtlMs, queueTurnTtl })
      }
      const scope = await resolveWorkspace(ctx, session, 'message.read', args.workspace)
      if (args.action === 'status') {
        return {
          workspace: String(scope.workspace.id),
          message: await statusMessage(ctx, scope.workspace, args.messageId, args.targetSessionId, exec.signal),
        }
      }
      if (args.messageId !== undefined) {
        return {
          workspace: String(scope.workspace.id),
          messages: [await readOneMessage(ctx, scope.workspace, args.messageId, exec.signal)],
        }
      }
      const page = await listWorkspaceMessages(ctx, scope.workspace, args, exec.signal)
      return {
        workspace: String(scope.workspace.id),
        messages: page.items,
        ...page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor },
      }
    },
  })
}

/** The send arguments after the tool schema validated their presence. */
interface SendRequest {
  readonly targetSessionId?: string
  readonly text?: string
  readonly kind?: MessageKind
  readonly channel?: MessageChannel
  readonly priority?: MessagePriority
  readonly urgentReason?: UrgentReason
  readonly mode?: 'queue' | 'steer'
  readonly replyTo?: string
  readonly references?: readonly { readonly artifactId: string; readonly version?: number; readonly sha256?: string }[]
  readonly taskId?: string
  readonly requestId?: string
}

/**
 * Resolve the workspace one send addresses.
 *
 * A named workspace is used as before. Without one, the target Session's own
 * registration is used, so a reply needs only the Session id its delivery
 * header named; a target in the caller's workspace stays in that scope.
 * @param ctx - context carrying the workspace registry.
 * @param session - sending Session.
 * @param callerScope - the caller's own workspace scope.
 * @param targetSessionId - Session the send addresses.
 * @param requested - workspace id the caller named, when it named one.
 * @returns the workspace scope the delivery addresses.
 */
async function sendTargetScope(
  ctx: Context,
  session: Session,
  callerScope: WorkspaceScope,
  targetSessionId: string,
  requested: string | undefined,
): Promise<WorkspaceScope> {
  const requestedId = requested?.trim()
  if (requestedId !== undefined && requestedId.length > 0) {
    return await resolveWorkspace(ctx, session, 'message.send', requestedId)
  }
  const owner = workspaceOfSession(ctx, targetSessionId)
  if (owner === undefined || String(owner.id) === String(callerScope.workspace.id)) return callerScope
  ctx.logger.info(
    'workspace-tools: cross-workspace message.send from session %s into workspace %s',
    String(session.id),
    String(owner.id),
  )
  return { workspace: owner, crossWorkspace: true }
}

/**
 * Find the task that binds one cross-workspace caller to its target.
 *
 * A task-bound return keeps working exactly as before: the task lives in the
 * caller's workspace, its `targetSessionId` is the caller, and its
 * `dispatcherSessionId` is the target Session. With `taskId` the caller names
 * the task; without it the one task that binds this caller and target is used.
 * @param ctx - context carrying the store.
 * @param callerWorkspace - workspace that accounts for the caller.
 * @param callerSessionId - session doing the send or retry.
 * @param targetSessionId - target Session of the send or retry.
 * @param taskId - caller-named or message-recorded task, when one was supplied.
 * @param signal - cancellation for the store reads.
 * @returns the binding task, or undefined when none binds this pair.
 */
async function boundTask(
  ctx: Context,
  callerWorkspace: Workspace,
  callerSessionId: string,
  targetSessionId: string,
  taskId: string | undefined,
  signal: AbortSignal | undefined,
): Promise<TaskRecord | undefined> {
  if (taskId === undefined) {
    return (await listTasks(ctx, callerWorkspace.id, signal)).find(candidate =>
      candidate.targetSessionId === callerSessionId
        && candidate.dispatcherSessionId === targetSessionId)
  }
  const task = (await readTask(ctx, callerWorkspace.id, taskId, signal))?.task
  if (task === undefined) return undefined
  return task.targetSessionId === callerSessionId && task.dispatcherSessionId === targetSessionId
    ? task
    : undefined
}

/**
 * The refusal for a cross-workspace send with neither a task nor a recorded delivery.
 * @param callerSessionId - session doing the send or retry.
 * @param targetSessionId - target Session of the send or retry.
 * @param action - `send` or `retry`.
 * @param taskId - the task the caller named, when it named one.
 * @returns the refusal to throw.
 */
function crossWorkspaceRefusal(
  callerSessionId: string,
  targetSessionId: string,
  action: 'send' | 'retry' | 'edit' | 'retract',
  taskId: string | undefined,
): WorkspaceMessageError {
  return new WorkspaceMessageError(
    taskId === undefined
      ? `a cross-workspace ${action} from session ${callerSessionId} to session ${targetSessionId} requires a task `
        + 'in the caller\'s workspace whose targetSessionId is the caller and whose dispatcherSessionId is the target, '
        + 'or a recorded delivery from the target Session to the caller'
      : `task ${JSON.stringify(taskId)} does not bind session ${callerSessionId} to session ${targetSessionId}: `
        + 'the task must live in the caller\'s workspace, with targetSessionId the caller and '
        + 'dispatcherSessionId the target',
    'WORKSPACE_MESSAGE_FORBIDDEN',
  )
}

/**
 * Authorize one cross-workspace send or retry and return its binding task.
 *
 * A task binding wins and is recorded on the message; otherwise the super agent
 * may open a cross-workspace delivery, and any Session may reply to one that a
 * target Session already delivered to it. The recorded-delivery right is
 * durable, so a Session reload does not close the reply path.
 * @param ctx - context carrying the store and registry.
 * @param callerWorkspace - workspace that accounts for the caller.
 * @param session - session doing the send or retry.
 * @param targetSessionId - target Session.
 * @param taskId - task the caller named, when it named one.
 * @param role - the caller's role.
 * @param action - `send` or `retry`.
 * @param signal - cancellation for the store reads.
 * @returns the binding task, when one authorized this delivery.
 * @throws WorkspaceMessageError `WORKSPACE_MESSAGE_FORBIDDEN` when nothing authorizes the delivery.
 */
async function crossWorkspaceAuthority(
  ctx: Context,
  callerWorkspace: Workspace,
  session: Session,
  targetSessionId: string,
  taskId: string | undefined,
  role: AgentRole,
  action: 'send' | 'retry' | 'edit' | 'retract',
  signal: AbortSignal | undefined,
): Promise<TaskRecord | undefined> {
  const callerSessionId = String(session.id)
  const binding = await boundTask(ctx, callerWorkspace, callerSessionId, targetSessionId, taskId, signal)
  if (taskId !== undefined && binding === undefined) {
    throw crossWorkspaceRefusal(callerSessionId, targetSessionId, action, taskId)
  }
  if (binding !== undefined) return binding
  if (role === 'super') return undefined
  if (await hasInboundDelivery(ctx, callerWorkspace, callerSessionId, targetSessionId, signal)) return undefined
  throw crossWorkspaceRefusal(callerSessionId, targetSessionId, action, undefined)
}

/** The pending-message slice of a live target Agent's inbox. */
interface LiveInboxLike {
  /** Prompts waiting for the target's next turn, in queue order. */
  readonly nextTurn: readonly UserMessage[]
  /**
   * Replace one pending message in place.
   * @param messageId - identity of the pending inbox item.
   * @param replacement - new message carrying the same identity.
   * @returns whether the message was still pending.
   */
  replace(messageId: UserMessage['id'], replacement: UserMessage): boolean
  /**
   * Remove one pending message.
   * @param messageId - identity of the pending inbox item.
   * @returns whether the message was still pending.
   */
  remove(messageId: UserMessage['id']): boolean
}

/** One `edit` or `retract` request after schema validation. */
interface PendingMessageRequest {
  /** Mutation to apply. */
  readonly action: 'edit' | 'retract'
  /** Workspace id named by the caller, when one was named. */
  readonly workspace?: string
  /** Message to mutate. */
  readonly messageId?: string
  /** Replacement body for `edit`. */
  readonly text?: string
}

/** Queue TTL bounds used to reject an expired pending message. */
interface PendingMessageGovernance {
  /** Age bound in milliseconds. */
  readonly queueTtlMs: number
  /** Turn-count bound. */
  readonly queueTurnTtl: number
}

/**
 * Reject every message state that is not a retractable/editable next-turn queue message.
 * @param record - the durable message record.
 * @throws WorkspaceMessageError naming the state that refuses the mutation.
 */
function assertPendingMessageMutable(record: MessageRecord): void {
  const id = record.messageId
  if (record.status === 'retracted') {
    throw new WorkspaceMessageError(`message ${id} was already retracted`, 'WORKSPACE_MESSAGE_INVALID')
  }
  if (record.mergedInto !== undefined || record.mergedMessageIds !== undefined) {
    throw new WorkspaceMessageError(
      `message ${id} was merged into a queue digest and can no longer be edited or retracted`,
      'WORKSPACE_MESSAGE_INVALID',
    )
  }
  if (record.downgraded === true) {
    throw new WorkspaceMessageError(
      `message ${id} expired and degraded to a non-waking inbox record; it can no longer be edited or retracted`,
      'WORKSPACE_MESSAGE_INVALID',
    )
  }
  if (record.fallback === true) {
    throw new WorkspaceMessageError(
      `message ${id} was a steer fallback to the queue and cannot be edited or retracted`,
      'WORKSPACE_MESSAGE_INVALID',
    )
  }
  if (record.mode === 'steer' || record.used === 'interrupt') {
    throw new WorkspaceMessageError(
      `message ${id} was steered into the next step and cannot be edited or retracted`,
      'WORKSPACE_MESSAGE_INVALID',
    )
  }
  if (record.mode !== 'queue') {
    throw new WorkspaceMessageError(
      `message ${id} is not a next-turn queued message and cannot be edited or retracted`,
      'WORKSPACE_MESSAGE_INVALID',
    )
  }
}

/**
 * Find one workspace message's pending item in the live target Session's next-turn inbox.
 * @param ctx - context carrying the optional Agent registry.
 * @param record - the durable message record.
 * @returns the owning inbox and item, or undefined when no matching item is pending.
 */
function locatePendingInboxItem(
  ctx: Context,
  record: MessageRecord,
): { readonly inbox: LiveInboxLike; readonly item: UserMessage } | undefined {
  const live = (ctx.get('agents') as AgentsGovernanceLike | undefined)?.get(SessionId(record.targetSessionId))
  const inbox = live?.inbox
  if (inbox === undefined) return undefined
  const rpcId = `workspace-message-${record.messageId}`
  const item = inbox.nextTurn.find((candidate) => {
    const pendingRpcId: unknown = Reflect.get(candidate.source, 'rpcId')
    return pendingRpcId === rpcId
  })
  return item === undefined ? undefined : { inbox, item }
}

/**
 * Whether a workspace-held queued message has aged past its delivery TTL.
 * @param ctx - context carrying session-query for the target's latest turn.
 * @param record - the pending message record.
 * @param governance - configured age and turn bounds.
 * @returns true when the flusher would degrade the message instead of delivering it.
 */
async function pendingWorkspaceMessageExpired(
  ctx: Context,
  record: MessageRecord,
  governance: PendingMessageGovernance,
): Promise<boolean> {
  let turnDelta: number | undefined
  if (record.enqueuedTurn !== undefined) {
    const currentTurn = await targetTurnOf(ctx, record.targetSessionId)
    if (currentTurn !== undefined) turnDelta = currentTurn - record.enqueuedTurn
  }
  return queueMessageExpired({
    createdAt: record.createdAt,
    now: Date.now(),
    turnDelta,
    ttlMs: governance.queueTtlMs,
    turnTtl: governance.queueTurnTtl,
  })
}

/**
 * Resolve the workspace owning one message and the caller's own workspace.
 * @param ctx - context carrying the workspace registry.
 * @param session - calling Session.
 * @param request - resolved action and selectors.
 * @param messageId - trimmed message identity.
 * @param signal - cancellation for the store reads.
 * @returns the message scope, the caller workspace, and the stored record.
 * @throws WorkspaceRecordError when no registered workspace holds the message.
 */
async function resolvePendingMessageScope(
  ctx: Context,
  session: Session,
  request: PendingMessageRequest,
  messageId: string,
  signal: AbortSignal | undefined,
): Promise<{
  readonly scope: WorkspaceScope
  readonly callerWorkspace: Workspace
  readonly stored: NonNullable<Awaited<ReturnType<typeof readMessage>>>
}> {
  const requestedId = request.workspace?.trim()
  if (requestedId !== undefined && requestedId.length > 0) {
    const scope = await resolveWorkspace(ctx, session, `message.${request.action}`, requestedId)
    const stored = await readMessage(ctx, scope.workspace.id, messageId, signal)
    if (stored === undefined) {
      throw new WorkspaceRecordError(
        `workspace ${String(scope.workspace.id)} holds no message ${JSON.stringify(messageId)}`,
        'WORKSPACE_RECORD_NOT_FOUND',
      )
    }
    const callerWorkspace = scope.crossWorkspace
      ? (await resolveWorkspace(ctx, session, `message.${request.action}`)).workspace
      : scope.workspace
    return { scope, callerWorkspace, stored }
  }
  const callerScope = await resolveWorkspace(ctx, session, `message.${request.action}`)
  const local = await readMessage(ctx, callerScope.workspace.id, messageId, signal)
  if (local !== undefined) {
    return { scope: callerScope, callerWorkspace: callerScope.workspace, stored: local }
  }
  for (const candidate of workspaceDirectory(ctx).list()) {
    if (String(candidate.id) === String(callerScope.workspace.id)) continue
    const stored = await readMessage(ctx, candidate.id, messageId, signal)
    if (stored !== undefined) {
      return {
        scope: { workspace: candidate, crossWorkspace: true },
        callerWorkspace: callerScope.workspace,
        stored,
      }
    }
  }
  throw new WorkspaceRecordError(
    `workspace ${String(callerScope.workspace.id)} holds no message ${JSON.stringify(messageId)}`,
    'WORKSPACE_RECORD_NOT_FOUND',
  )
}

/**
 * Rewrite or retract one still-pending next-turn queued message owned by the caller.
 * @param ctx - context carrying the store, registry, and live Agents.
 * @param session - calling Session, which must be the original sender.
 * @param role - caller's role for cross-workspace authorization.
 * @param request - validated action, workspace selector, message id, and edit body.
 * @param signal - cancellation for the store reads.
 * @param queue - per-target serializer shared with the flusher.
 * @param governance - queue TTL bounds.
 * @returns the workspace and mutated message view.
 */
async function mutatePendingMessage(
  ctx: Context,
  session: Session,
  role: AgentRole,
  request: PendingMessageRequest,
  signal: AbortSignal | undefined,
  queue: MessageQueueCoordinator,
  governance: PendingMessageGovernance,
): Promise<WorkspaceMessageValue> {
  const action = request.action
  const messageId = request.messageId?.trim() ?? ''
  if (messageId === '') {
    throw new WorkspaceMessageError(
      `workspace_message with action "${action}" requires messageId`,
      'WORKSPACE_MESSAGE_INVALID',
    )
  }
  let newText: string | undefined
  if (action === 'edit') {
    const text = request.text ?? ''
    if (text.trim().length === 0) {
      throw new WorkspaceMessageError(
        'workspace_message with action "edit" requires non-empty text',
        'WORKSPACE_MESSAGE_INVALID',
      )
    }
    if (text.length > MESSAGE_TEXT_MAX_CHARS) {
      throw new WorkspaceMessageError(
        `a message body is at most ${String(MESSAGE_TEXT_MAX_CHARS)} characters; this one is ${String(text.length)}`,
        'WORKSPACE_MESSAGE_INVALID',
      )
    }
    newText = text
  }
  const { scope, callerWorkspace, stored } = await resolvePendingMessageScope(ctx, session, request, messageId, signal)
  if (stored.message.sourceSessionId !== String(session.id)) {
    throw new WorkspaceMessageError(
      `only the original sender session ${stored.message.sourceSessionId} may ${action} message ${messageId}`,
      'WORKSPACE_MESSAGE_FORBIDDEN',
    )
  }
  if (scope.crossWorkspace) {
    await crossWorkspaceAuthority(
      ctx,
      callerWorkspace,
      session,
      stored.message.targetSessionId,
      stored.message.taskId,
      role,
      action,
      signal,
    )
  }
  const view = await queue.run(queueKey(scope.workspace.id, stored.message.targetSessionId), async () => {
    const fresh = await readMessage(ctx, scope.workspace.id, messageId, signal)
    if (fresh === undefined) {
      throw new WorkspaceRecordError(
        `workspace ${String(scope.workspace.id)} holds no message ${JSON.stringify(messageId)}`,
        'WORKSPACE_RECORD_NOT_FOUND',
      )
    }
    const record = fresh.message
    if (record.sourceSessionId !== String(session.id)) {
      throw new WorkspaceMessageError(
        `only the original sender session ${record.sourceSessionId} may ${action} message ${messageId}`,
        'WORKSPACE_MESSAGE_FORBIDDEN',
      )
    }
    assertPendingMessageMutable(record)
    const now = new Date().toISOString()
    if (record.queuePending === true && record.status === 'queued') {
      if (await pendingWorkspaceMessageExpired(ctx, record, governance)) {
        throw new WorkspaceMessageError(
          `message ${messageId} expired in the target's next-turn queue and can no longer be edited or retracted`,
          'WORKSPACE_MESSAGE_INVALID',
        )
      }
      const updated: MessageRecord = action === 'edit'
        ? {
          ...record,
          text: newText ?? record.text,
          receipts: [...record.receipts, { at: now, status: record.status }],
        }
        : {
          ...record,
          status: 'retracted',
          queuePending: false,
          receipts: [...record.receipts, { at: now, status: 'retracted' }],
        }
      await writeMessage(ctx, scope.workspace.id, updated, {
        session,
        ...fresh.version === undefined ? {} : { expected: fresh.version },
      })
      return messageView(updated)
    }
    if (record.status !== 'delivered') {
      throw new WorkspaceMessageError(
        `message ${messageId} is not pending for the target's next turn (status ${record.status})`,
        'WORKSPACE_MESSAGE_INVALID',
      )
    }
    const located = locatePendingInboxItem(ctx, record)
    if (located === undefined) {
      throw new WorkspaceMessageError(
        `message ${messageId} is not pending in the target Session's next-turn inbox; it may have already started, `
        + 'been consumed, or never reached the next-turn queue',
        'WORKSPACE_MESSAGE_INVALID',
      )
    }
    if (action === 'edit') {
      const header = located.item.content[0]
      if (header === undefined || header.type !== 'text') {
        throw new WorkspaceMessageError(
          `message ${messageId} has no sender header block to preserve`,
          'WORKSPACE_MESSAGE_INVALID',
        )
      }
      const replacement: UserMessage = {
        ...located.item,
        content: [header, { type: 'text', text: newText ?? record.text }],
      }
      if (!located.inbox.replace(located.item.id, replacement)) {
        throw new WorkspaceMessageError(
          `message ${messageId} was claimed from the target Session's next-turn inbox before it could be edited`,
          'WORKSPACE_MESSAGE_INVALID',
        )
      }
      const updated: MessageRecord = {
        ...record,
        text: newText ?? record.text,
        receipts: [...record.receipts, { at: now, status: record.status }],
      }
      await writeMessage(ctx, scope.workspace.id, updated, {
        session,
        ...fresh.version === undefined ? {} : { expected: fresh.version },
      })
      return messageView(updated)
    }
    if (!located.inbox.remove(located.item.id)) {
      throw new WorkspaceMessageError(
        `message ${messageId} was claimed from the target Session's next-turn inbox before it could be retracted`,
        'WORKSPACE_MESSAGE_INVALID',
      )
    }
    const retracted: MessageRecord = {
      ...record,
      status: 'retracted',
      queuePending: false,
      receipts: [...record.receipts, { at: now, status: 'retracted' }],
    }
    await writeMessage(ctx, scope.workspace.id, retracted, {
      session,
      ...fresh.version === undefined ? {} : { expected: fresh.version },
    })
    return messageView(retracted)
  })
  return { workspace: String(scope.workspace.id), message: view }
}

/** The slice of the raw host Session controller the governance paths read beyond `prompt`. */
interface RawSessionControllerLike {
  /**
   * Cancel one Session's running turn.
   * @param request - target Session.
   * @returns acknowledgement.
   */
  cancel?(request: { readonly sessionId: string }): { readonly accepted: boolean } | Promise<{ readonly accepted: boolean }>
  /**
   * List visible Sessions with their running flag.
   * @param request - reserved list request.
   * @param signal - cancellation.
   * @returns Session rows.
   */
  list?(request?: unknown, signal?: AbortSignal): Promise<{
    readonly items: readonly { readonly sessionId: unknown; readonly running?: boolean }[]
  }>
}

/** The slice of `ctx.agents` the governance paths read. */
interface AgentsGovernanceLike {
  /**
   * Resolve one live Agent.
   * @param id - Session id.
   * @returns the Agent when live.
   */
  get(id: SessionId): {
    readonly status?: string
    /** Live pending inbox, when the Agent exposes one. */
    readonly inbox?: LiveInboxLike
    /** Add input to the inbox without waking the agent. */
    inject(message: unknown): void
  } | undefined
}

/**
 * Whether one target Session is currently running.
 * A live Agent's status is authoritative; without one the host Session list is
 * asked, and an unmeasurable deployment counts as idle so a steer falls back to
 * a queue instead of claiming an interrupt it cannot perform.
 * @param ctx - context carrying the optional Agent registry and controller.
 * @param targetSessionId - Session to measure.
 * @returns true when the target is running.
 */
async function targetRunningState(ctx: Context, targetSessionId: string): Promise<boolean> {
  const controller = ctx.get('sessionController') as RawSessionControllerLike | undefined
  if (controller !== undefined && typeof controller.list === 'function') {
    try {
      const listed = await controller.list({}, undefined)
      const row = listed.items.find(item => String(item.sessionId) === targetSessionId)
      if (row !== undefined) return row.running === true
    } catch (error: unknown) {
      ctx.logger.debug(
        'workspace-tools: could not measure whether %s is running for message steering: %s',
        targetSessionId,
        error instanceof Error ? error.message : String(error),
      )
    }
  }
  const live = (ctx.get('agents') as AgentsGovernanceLike | undefined)?.get(SessionId(targetSessionId))
  if (live !== undefined) return live.status === 'running'
  return false
}

/**
 * Latest turn number one target Session's log recorded.
 * @param ctx - context carrying session-query.
 * @param targetSessionId - Session whose log is read.
 * @returns the turn number, or undefined when it cannot be read.
 */
async function targetTurnOf(ctx: Context, targetSessionId: string): Promise<number | undefined> {
  try {
    using observation = await ctx.sessionQuery.observeSession(SessionId(targetSessionId), { projectionMode: 'none' })
    let turn: number | undefined
    for (const event of await observation.data.readEvents()) {
      if (event.type === 'turn/start') turn = event.data.turn
    }
    return turn
  } catch (error: unknown) {
    ctx.logger.debug(
      'workspace-tools: could not read the target turn of %s: %s',
      targetSessionId,
      error instanceof Error ? error.message : String(error),
    )
    return undefined
  }
}

/**
 * Write one full original message body to a spill file under the workspace messages directory.
 * @param ctx - context carrying the store.
 * @param workspace - workspace owning the message.
 * @param messageId - message identity used as the spill file name.
 * @param text - complete original body.
 * @param session - Session writing the file.
 * @returns the store-relative spill path.
 */
async function writeSpill(
  ctx: Context,
  workspace: Workspace,
  messageId: string,
  text: string,
  session: Session,
): Promise<string> {
  const safe = messageId.replace(/[^A-Za-z0-9._-]/gu, '_')
  const path = `${messagesDirectory(workspace.id)}/spill/${safe}.txt`
  await ctx.dshStore.writeObserved(session, path, `${text}\n`, { scope: 'global' })
  return path
}

/** Governance bounds one send uses. */
interface QueueGovernance {
  /** Pending queue messages per target before merging into a digest. */
  readonly queueLimit: number
  /** Age bound for a queued message delivered to an idle target. */
  readonly queueTtlMs: number
  /** Turn-count bound for a queued message delivered to an idle target. */
  readonly queueTurnTtl: number
}

/**
 * Validate, deliver, and record one message.
 *
 * The record is written only after the delivery attempt settles: a validation
 * failure leaves no half-record, while a host refusal is recorded as `failed`
 * with its reason and attempt count so the caller can inspect and retry it.
 * The controller request identity derives from the message id, so a retry
 * cannot make the recipient receive the body twice.
 * @param ctx - context carrying the store, registry, and controller.
 * @param workspace - workspace the message belongs to.
 * @param session - sending Session.
 * @param request - validated send fields.
 * @param binding - task that authorizes a cross-workspace return, when this send crosses workspaces.
 * @param role - role of the sending Agent, recorded and rendered in the delivery header.
 * @param signal - cancellation for the store and delivery operations.
 * @returns the send result.
 * @throws WorkspaceMessageError when a required field is missing or an urgent case is invalid.
 * @throws WorkspaceRecordError when the target, task, reply, or citation does not exist.
 */
async function sendMessage(
  ctx: Context,
  workspace: Workspace,
  session: Session,
  request: SendRequest,
  binding: TaskRecord | undefined,
  role: AgentRole,
  signal: AbortSignal | undefined,
  governance: QueueGovernance,
): Promise<SentMessage> {
  const targetSessionId = request.targetSessionId?.trim() ?? ''
  if (targetSessionId === '') {
    throw new WorkspaceMessageError('workspace_message with action "send" requires targetSessionId', 'WORKSPACE_MESSAGE_INVALID')
  }
  const text = request.text ?? ''
  if (text.trim().length === 0) {
    throw new WorkspaceMessageError('workspace_message with action "send" requires non-empty text', 'WORKSPACE_MESSAGE_INVALID')
  }
  if (text.length > MESSAGE_TEXT_MAX_CHARS) {
    throw new WorkspaceMessageError(
      `a message body is at most ${String(MESSAGE_TEXT_MAX_CHARS)} characters; this one is ${String(text.length)}`,
      'WORKSPACE_MESSAGE_INVALID',
    )
  }
  const requestId = request.requestId?.trim() || randomUUID()
  const priority = request.priority ?? 'normal'
  if (priority === 'urgent' && request.urgentReason === undefined) {
    throw new WorkspaceMessageError(
      `priority "urgent" requires urgentReason (one of ${URGENT_REASONS.join(', ')})`,
      'WORKSPACE_MESSAGE_INVALID',
    )
  }
  if (priority === 'normal' && request.urgentReason !== undefined) {
    throw new WorkspaceMessageError('urgentReason is only valid with priority "urgent"', 'WORKSPACE_MESSAGE_INVALID')
  }
  const channel = request.channel ?? (priority === 'urgent' ? 'control' : 'progress')
  if ((priority === 'urgent') !== (channel === 'control')) {
    throw new WorkspaceMessageError('channel "control" and priority "urgent" must be used together', 'WORKSPACE_MESSAGE_INVALID')
  }
  if (!workspace.sessionIds.some(id => String(id) === targetSessionId)) {
    throw new WorkspaceMessageError(
      `session ${targetSessionId} is not a session of workspace ${String(workspace.id)}`,
      'WORKSPACE_MESSAGE_TARGET',
    )
  }
  const workspaceMessages = await listMessages(ctx, workspace.id, signal)
  const existing = workspaceMessages
    .find(message => message.requestId === requestId
      && message.sourceSessionId === String(session.id)
      && message.targetSessionId === targetSessionId)
  if (existing !== undefined) return sentOf(existing)
  if (request.replyTo !== undefined && await readMessage(ctx, workspace.id, request.replyTo, signal) === undefined) {
    throw new WorkspaceRecordError(
      `workspace ${String(workspace.id)} holds no message ${JSON.stringify(request.replyTo)} to reply to`,
      'WORKSPACE_RECORD_NOT_FOUND',
    )
  }
  const taskId = request.taskId ?? binding?.taskId
  if (taskId !== undefined) {
    if (binding !== undefined) {
      if (taskId !== binding.taskId) {
        throw new WorkspaceMessageError(
          `task ${JSON.stringify(taskId)} is not the task that binds this cross-workspace return (${binding.taskId})`,
          'WORKSPACE_MESSAGE_FORBIDDEN',
        )
      }
    } else if (await readTask(ctx, workspace.id, taskId, signal) === undefined) {
      throw new WorkspaceRecordError(
        `workspace ${String(workspace.id)} holds no task ${JSON.stringify(taskId)}`,
        'WORKSPACE_RECORD_NOT_FOUND',
      )
    }
  }
  const references = await resolveCitations(ctx, workspace, request.references, signal)
  const createdAt = new Date().toISOString()
  const messageId = `message-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`
  const kind = request.kind ?? 'message'
  const archiveState = sessionArchiveState(ctx, targetSessionId)
  const deliverySeq = workspaceMessages
    .filter(message => message.targetSessionId === targetSessionId)
    .reduce((max, message) => Math.max(max, message.deliverySeq ?? 0), 0) + 1
  const requestMode: 'queue' | 'steer' = request.mode ?? (priority === 'urgent' ? 'steer' : 'queue')
  const legacyUrgent = request.mode === undefined && priority === 'urgent'
  const header = deliveryHeader(workspace, role, String(session.id), taskId, {
    messageId,
    deliverySeq,
    ...request.replyTo === undefined ? {} : { replyTo: request.replyTo },
  })
  let status: MessageDeliveryStatus = 'queued'
  let deliveredAt: string | undefined
  let error: string | undefined
  let used: 'queue' | 'interrupt' | undefined
  let fallback: boolean | undefined
  let queuePending: boolean | undefined
  let enqueuedTurn: number | undefined
  let suppressed: boolean | undefined
  let suppressedReason: string | undefined
  let mergedMessageIds: string[] | undefined
  let spillPath: string | undefined
  const baseRecordFields = {
    messageId,
    workspaceId: String(workspace.id),
    targetSessionId,
    sourceSessionId: String(session.id),
    sourceRole: role,
    kind,
    priority,
    channel,
    ...request.urgentReason === undefined ? {} : { urgentReason: request.urgentReason },
    ...request.replyTo === undefined ? {} : { replyTo: request.replyTo },
    references,
    ...taskId === undefined ? {} : { taskId },
    requestId,
    createdAt,
    deliverySeq,
    mode: requestMode,
  } as const
  // Persist an inbox row before the controller attempt. A crash after admission
  // leaves a retryable row; the stable controller request and workspace message id
  // let the Session controller reconcile it against its own inbox and log.
  await writeMessage(ctx, workspace.id, {
    ...baseRecordFields,
    text,
    status: 'queued',
    attempts: 0,
    queuePending: true,
    receipts: [{ at: createdAt, status: 'queued' }],
  }, { session })
  const failureLedger = async (decision: {
    readonly request: string
    readonly dispatcherSessionId?: string | undefined
    readonly dispatcherTurn?: number | undefined
  }): Promise<void> => {
    try {
      await recordFailedDispatch(ctx, String(workspace.id), {
        request: decision.request,
        targetSessionId,
        ...taskId === undefined ? {} : { taskId },
        ...decision.dispatcherSessionId === undefined ? {} : { dispatcherSessionId: decision.dispatcherSessionId },
        ...decision.dispatcherTurn === undefined ? {} : { dispatcherTurn: decision.dispatcherTurn },
      }, { session, ...signal === undefined ? {} : { signal } })
    } catch (ledgerError: unknown) {
      ctx.logger.warn(
        'workspace-tools: the failed-message decision row for workspace %s was not recorded: %s',
        String(workspace.id),
        ledgerError instanceof Error ? ledgerError.message : String(ledgerError),
      )
    }
  }
  const recordDecision = async () => await recordDecisionFrom(ctx, String(workspace.id), session, {
    request: `workspace_message ${kind} to ${targetSessionId}`,
    targetSessionId,
    ...taskId === undefined ? {} : { taskId },
  }, signal === undefined ? {} : { signal })
  let bodyTextOut = text
  const deliverQueue = async (
    delivery: NonNullable<ReturnType<typeof messageDeliveryController>>,
  ): Promise<void> => {
    const decision = await recordDecision()
    const outcome = await requestDelivery(
      delivery,
      {
        requestId: `workspace-message-${messageId}`,
        sessionId: targetSessionId,
        mode: 'queue',
        content: [{ type: 'text', text: header }, { type: 'text', text }],
      },
      signal ?? new AbortController().signal,
    )
    if (outcome.accepted) {
      status = 'delivered'
      deliveredAt = new Date().toISOString()
      used = 'queue'
    } else {
      status = 'failed'
      error = outcome.error
      await failureLedger(decision)
    }
  }
  if (archiveState === 'archived') {
    status = 'target_archived'
  } else if (archiveState === 'unknown') {
    // Without the registry the archive state cannot be decided; refusing is the
    // only outcome that cannot deliver to an archived Session.
    status = 'failed'
    error = 'the workspace registry is not mounted, so the target Session archive state is unknown; the message was not delivered'
  } else if (
    isAckOnly(text)
    && !requiresReplyExplicitly(text)
    && request.replyTo !== undefined
    && ackCountInThread(workspaceMessages, request.replyTo) >= ACK_THREAD_LIMIT
  ) {
    // Third acknowledgement-only message in one replyTo thread: record it only.
    status = 'queued'
    suppressed = true
    suppressedReason = 'ack-thread-limit'
    used = 'queue'
  } else {
    const delivery = messageDeliveryController(ctx)
    if (delivery === undefined) {
      status = 'queued'
    } else if (legacyUrgent) {
      const decision = await recordDecision()
      const outcome = await admit(ctx, delivery, messageId, targetSessionId, priority, header, text, signal)
      if (outcome.accepted) {
        status = 'delivered'
        deliveredAt = new Date().toISOString()
      } else {
        status = 'failed'
        error = outcome.error
        await failureLedger(decision)
      }
    } else if (requestMode === 'queue') {
      const running = await targetRunningState(ctx, targetSessionId)
      if (!running) {
        await deliverQueue(delivery)
      } else {
        await recordDecision()
        const pending = workspaceMessages
          .filter(message => message.targetSessionId === targetSessionId
            && message.status === 'queued'
            && message.queuePending === true
            && (message.channel ?? 'progress') === 'progress'
            && message.taskId === taskId)
          .sort((left, right) => (left.deliverySeq ?? 0) - (right.deliverySeq ?? 0)
            || left.createdAt.localeCompare(right.createdAt))
        if (channel === 'progress' && pending.length >= governance.queueLimit) {
          const newOriginal: MessageRecord = {
            ...baseRecordFields,
            text,
            status: 'queued',
            receipts: [{ at: createdAt, status: 'queued' }],
          }
          bodyTextOut = renderDigest([...pending, newOriginal], MESSAGE_TEXT_MAX_CHARS)
          mergedMessageIds = pending.map(message => message.messageId)
          for (const message of pending) {
            const originalSpill = await writeSpill(ctx, workspace, message.messageId, message.text, session)
            const merged: MessageRecord = {
              ...message,
              queuePending: false,
              mergedInto: messageId,
              spillPath: originalSpill,
              receipts: [...message.receipts, { at: createdAt, status: 'queued' }],
            }
            await writeMessage(ctx, workspace.id, merged, { session })
          }
          spillPath = await writeSpill(ctx, workspace, messageId, text, session)
        }
        status = 'queued'
        queuePending = true
        used = 'queue'
        enqueuedTurn = await targetTurnOf(ctx, targetSessionId)
      }
    } else {
      // Explicit mode: "steer".
      const running = await targetRunningState(ctx, targetSessionId)
      const admission = signal ?? new AbortController().signal
      if (!running) {
        fallback = true
        await deliverQueue(delivery)
      } else {
        const raw = ctx.get('sessionController') as RawSessionControllerLike | undefined
        let cancelError: unknown
        if (raw !== undefined && typeof raw.cancel === 'function') {
          try {
            await raw.cancel({ sessionId: targetSessionId })
          } catch (caught: unknown) {
            cancelError = caught
          }
        }
        if (cancelError !== undefined) {
          status = 'failed'
          let cancelDetail = 'unknown error'
          if (cancelError instanceof Error) cancelDetail = cancelError.message
          else if (typeof cancelError === 'string' || typeof cancelError === 'number' || typeof cancelError === 'boolean') {
            cancelDetail = String(cancelError)
          }
          error = `the running step of ${targetSessionId} could not be cancelled for steer: `
            + cancelDetail
        } else {
          const decision = await recordDecision()
          const outcome = await requestDelivery(
            delivery,
            {
              requestId: `workspace-message-${messageId}`,
              sessionId: targetSessionId,
              mode: 'steer',
              content: [{ type: 'text', text: header }, { type: 'text', text }],
            },
            admission,
          )
          if (outcome.accepted) {
            status = 'delivered'
            deliveredAt = new Date().toISOString()
            used = 'interrupt'
          } else {
            status = 'failed'
            error = outcome.error
            await failureLedger(decision)
          }
        }
      }
    }
  }
  const message: MessageRecord = {
    ...baseRecordFields,
    text: bodyTextOut,
    status,
    ...deliveredAt === undefined ? {} : { deliveredAt },
    ...error === undefined ? {} : { error },
    ...used === undefined ? {} : { used },
    ...fallback === undefined ? {} : { fallback },
    ...queuePending === undefined ? {} : { queuePending },
    ...enqueuedTurn === undefined ? {} : { enqueuedTurn },
    ...suppressed === undefined ? {} : { suppressed },
    ...suppressedReason === undefined ? {} : { suppressedReason },
    ...mergedMessageIds === undefined ? {} : { mergedMessageIds },
    ...spillPath === undefined ? {} : { spillPath },
    attempts: 1,
    receipts: [{ at: deliveredAt ?? createdAt, status }],
  }
  await writeMessage(ctx, workspace.id, message, { session })
  return sentOf(message)
}
/**
 * Re-deliver one failed message under its original identity.
 *
 * A message that is not `failed` is returned unchanged: it was already admitted
 * once (or is still queued), so retrying it must not enqueue a second copy. A
 * failed message keeps its id, request id, body, priority, citations, and
 * target, so the controller's stable request identity dedupes the retry even
 * when a previous acknowledgement was lost.
 * @param ctx - context carrying the store, registry, and controller.
 * @param workspace - workspace that owns the message.
 * @param session - Session asking for the retry, recorded on the updated record.
 * @param messageId - message to re-deliver.
 * @param signal - cancellation for the store and delivery operations.
 * @returns the message's delivery state after the retry attempt.
 * @throws WorkspaceMessageError when messageId is missing.
 * @throws WorkspaceRecordError when the workspace holds no such message.
 */
async function retryMessage(
  ctx: Context,
  workspace: Workspace,
  session: Session,
  messageId: string | undefined,
  signal: AbortSignal | undefined,
): Promise<SentMessage> {
  const id = messageId?.trim() ?? ''
  if (id === '') {
    throw new WorkspaceMessageError(
      'workspace_message with action "retry" requires messageId of the failed message',
      'WORKSPACE_MESSAGE_INVALID',
    )
  }
  const stored = await readMessage(ctx, workspace.id, id, signal)
  if (stored === undefined) {
    throw new WorkspaceRecordError(
      `workspace ${String(workspace.id)} holds no message ${JSON.stringify(id)}`,
      'WORKSPACE_RECORD_NOT_FOUND',
    )
  }
  const record = stored.message
  if (record.status !== 'failed') return sentOf(record)
  const attempts = (record.attempts ?? 1) + 1
  if (!workspace.sessionIds.some(sessionId => String(sessionId) === record.targetSessionId)) {
    return await persistedRetryFailure(
      ctx, workspace, record, session, stored.version, attempts,
      `session ${record.targetSessionId} is no longer a session of workspace ${String(workspace.id)}`,
    )
  }
  const archiveState = sessionArchiveState(ctx, record.targetSessionId)
  if (archiveState !== 'active') {
    return await persistedRetryFailure(
      ctx, workspace, record, session, stored.version, attempts,
      archiveState === 'archived'
        ? `target session ${record.targetSessionId} is archived`
        : 'the workspace registry is not mounted, so the target Session archive state is unknown; the message was not re-delivered',
    )
  }
  const delivery = messageDeliveryController(ctx)
  if (delivery === undefined) {
    return await persistedRetryFailure(
      ctx, workspace, record, session, stored.version, attempts,
      'the host session controller is not mounted, so the message cannot be re-delivered',
    )
  }
  const outcome = await admit(
    ctx,
    delivery,
    record.messageId,
    record.targetSessionId,
    record.priority,
    deliveryHeader(workspace, record.sourceRole ?? 'agent', record.sourceSessionId, record.taskId),
    record.text,
    signal,
  )
  if (!outcome.accepted) {
    return await persistedRetryFailure(
      ctx, workspace, record, session, stored.version, attempts,
      outcome.error ?? 'the host session controller declined the message',
    )
  }
  const deliveredAt = new Date().toISOString()
  const delivered: MessageRecord = {
    ...record,
    status: 'delivered',
    deliveredAt,
    error: undefined,
    attempts,
    receipts: [...record.receipts, { at: deliveredAt, status: 'delivered' }],
  }
  await writeMessage(ctx, workspace.id, delivered, {
    session,
    ...stored.version === undefined ? {} : { expected: stored.version },
  })
  return sentOf(delivered)
}

/**
 * Persist one retry attempt that could not reach the host controller.
 * @param ctx - context carrying the store.
 * @param workspace - workspace that owns the message.
 * @param record - the failed message being retried.
 * @param session - Session asking for the retry.
 * @param expected - store version read before the retry.
 * @param attempts - attempt count including this one.
 * @param reason - readable failure reason.
 * @returns the updated `failed` send result.
 */
async function persistedRetryFailure(
  ctx: Context,
  workspace: Workspace,
  record: MessageRecord,
  session: Session,
  expected: string | undefined,
  attempts: number,
  reason: string,
): Promise<SentMessage> {
  const at = new Date().toISOString()
  const failed: MessageRecord = {
    ...record,
    status: 'failed',
    error: reason,
    attempts,
    receipts: [...record.receipts, { at, status: 'failed' }],
  }
  await writeMessage(ctx, workspace.id, failed, {
    session,
    ...expected === undefined ? {} : { expected },
  })
  return sentOf(failed)
}

/**
 * Read the delivery status of one message.
 *
 * `messageId` selects one message exactly. Without it, the newest message
 * addressed to `targetSessionId` is inspected, so a caller that only knows the
 * receiver can still see the latest delivery state.
 * @param ctx - context carrying the store.
 * @param workspace - workspace that owns the message.
 * @param messageId - message identity, when the caller named one.
 * @param targetSessionId - receiver whose newest message is inspected otherwise.
 * @param signal - cancellation for the store reads.
 * @returns the message's status view.
 * @throws WorkspaceMessageError when neither selector was given.
 * @throws WorkspaceRecordError when no matching message exists.
 */
async function statusMessage(
  ctx: Context,
  workspace: Workspace,
  messageId: string | undefined,
  targetSessionId: string | undefined,
  signal: AbortSignal | undefined,
): Promise<MessageView> {
  if (messageId !== undefined) return await readOneMessage(ctx, workspace, messageId, signal)
  const target = targetSessionId?.trim() ?? ''
  if (target === '') {
    throw new WorkspaceMessageError(
      'workspace_message with action "status" requires messageId or targetSessionId',
      'WORKSPACE_MESSAGE_INVALID',
    )
  }
  const newest = (await listMessages(ctx, workspace.id, signal))
    .find(message => message.targetSessionId === target)
  if (newest === undefined) {
    throw new WorkspaceRecordError(
      `workspace ${String(workspace.id)} holds no message for session ${JSON.stringify(target)}`,
      'WORKSPACE_RECORD_NOT_FOUND',
    )
  }
  return messageView(newest)
}

/**
 * Hand one message to the host controller.
 *
 * A normal message queues for the target's next turn boundary. An urgent one
 * first tries to steer the running step and falls back to the queue when the
 * target is idle, recording the same request identity either way. A thrown
 * refusal becomes the outcome's readable reason instead of escaping the call.
 * @param ctx - context, for the debug log on an urgent fallback.
 * @param delivery - host Session controller.
 * @param messageId - stable message id the request identity derives from.
 * @param targetSessionId - receiving Session.
 * @param priority - normal or urgent.
 * @param header - sender header naming the sender, its role, and where to reply.
 * @param text - message body.
 * @param signal - cancellation for the admission.
 * @returns whether the controller accepted the message, with the failure reason when it did not.
 */
async function admit(
  ctx: Context,
  delivery: NonNullable<ReturnType<typeof messageDeliveryController>>,
  messageId: string,
  targetSessionId: string,
  priority: MessagePriority,
  header: string,
  text: string,
  signal: AbortSignal | undefined,
): Promise<DeliveryOutcome> {
  const requestId = `workspace-message-${messageId}`
  const content = [{ type: 'text' as const, text: header }, { type: 'text' as const, text }]
  const admission = signal ?? new AbortController().signal
  if (priority === 'normal') {
    return await requestDelivery(delivery, { requestId, sessionId: targetSessionId, mode: 'queue', content }, admission)
  }
  const steered = await requestDelivery(
    delivery,
    { requestId, sessionId: targetSessionId, mode: 'steer', content },
    admission,
  )
  if (steered.accepted) return steered
  ctx.logger.debug(
    'workspace-tools: urgent steer to %s was refused, queueing instead: %s',
    targetSessionId,
    steered.error ?? 'declined',
  )
  return await requestDelivery(delivery, { requestId, sessionId: targetSessionId, mode: 'queue', content }, admission)
}

/**
 * Resolve artifact citations against the workspace's published references.
 * @param ctx - context carrying the store and filesystem.
 * @param workspace - workspace that owns the artifacts.
 * @param requested - citations named by the sender.
 * @param signal - cancellation for the store reads.
 * @returns the citations captured at send time.
 * @throws WorkspaceRecordError when a cited artifact or version does not exist.
 * @throws WorkspaceMessageError when the citation's hash no longer matches.
 */
async function resolveCitations(
  ctx: Context,
  workspace: Workspace,
  requested: readonly { readonly artifactId: string; readonly version?: number; readonly sha256?: string }[] | undefined,
  signal: AbortSignal | undefined,
): Promise<ArtifactCitation[]> {
  const citations: ArtifactCitation[] = []
  for (const citation of requested ?? []) {
    const stored = await readArtifact(ctx, workspace.id, citation.artifactId, signal)
    const reference = stored === undefined ? undefined : artifactVersion(stored.record, citation.version)
    if (reference === undefined) {
      throw new WorkspaceRecordError(
        `workspace ${String(workspace.id)} holds no artifact ${JSON.stringify(citation.artifactId)}`
        + (citation.version === undefined ? '' : ` version ${String(citation.version)}`),
        'WORKSPACE_RECORD_NOT_FOUND',
      )
    }
    if (citation.sha256 !== undefined && citation.sha256 !== reference.sha256) {
      throw new WorkspaceMessageError(
        `artifact ${citation.artifactId} v${String(reference.version)} has sha256 ${reference.sha256}, `
        + `not the cited ${citation.sha256}; publish the current file and cite that version`,
        'WORKSPACE_MESSAGE_INVALID',
      )
    }
    citations.push({ artifactId: reference.artifactId, version: reference.version, sha256: reference.sha256 })
  }
  return citations
}

/**
 * Project one sent record into the send result.
 * @param message - the durable message.
 * @returns the send result.
 */
function sentOf(message: MessageRecord): SentMessage {
  return {
    messageId: message.messageId,
    targetSessionId: message.targetSessionId,
    ...message.channel === undefined ? {} : { channel: message.channel },
    status: message.status,
    ...message.deliveredAt === undefined ? {} : { deliveredAt: message.deliveredAt },
    ...message.error === undefined ? {} : { error: message.error },
    ...message.attempts === undefined ? {} : { attempts: message.attempts },
    references: message.references.map(reference => ({
      artifactId: reference.artifactId,
      version: reference.version,
      sha256: reference.sha256,
    })),
    ...message.deliverySeq === undefined ? {} : { deliverySeq: message.deliverySeq },
    ...message.used === undefined ? {} : { used: message.used },
    ...message.fallback === undefined ? {} : { fallback: message.fallback },
    ...message.suppressed === undefined ? {} : { suppressed: message.suppressed },
    ...message.suppressedReason === undefined ? {} : { suppressedReason: message.suppressedReason },
    ...message.downgraded === undefined ? {} : { downgraded: message.downgraded },
    ...message.mergedMessageIds === undefined ? {} : { mergedMessageIds: message.mergedMessageIds },
    ...message.spillPath === undefined ? {} : { spillPath: message.spillPath },
  }
}

/**
 * Read one message and project it into the tool's view.
 * @param ctx - context carrying the store.
 * @param workspace - workspace that owns the message.
 * @param messageId - message identity.
 * @param signal - cancellation for the store read.
 * @returns the message view.
 * @throws WorkspaceRecordError when the workspace holds no such message.
 */
async function readOneMessage(
  ctx: Context,
  workspace: Workspace,
  messageId: string,
  signal: AbortSignal | undefined,
): Promise<MessageView> {
  const stored = await readMessage(ctx, workspace.id, messageId, signal)
  if (stored === undefined) {
    throw new WorkspaceRecordError(
      `workspace ${String(workspace.id)} holds no message ${JSON.stringify(messageId)}`,
      'WORKSPACE_RECORD_NOT_FOUND',
    )
  }
  return messageView(stored.message)
}

/**
 * List one workspace's messages, filtered and paged.
 * @param ctx - context carrying the store.
 * @param workspace - workspace whose messages are listed.
 * @param request - target-session filter, cursor, and page size.
 * @param signal - cancellation for the store reads.
 * @returns the page of message views.
 */
async function listWorkspaceMessages(
  ctx: Context,
  workspace: Workspace,
  request: { readonly targetSessionId?: string; readonly cursor?: string; readonly limit?: number },
  signal: AbortSignal | undefined,
): Promise<{ readonly items: MessageView[]; readonly nextCursor?: string }> {
  const messages = (await listMessages(ctx, workspace.id, signal))
    .filter(message => request.targetSessionId === undefined || message.targetSessionId === request.targetSessionId)
  const page = pageOf(messages.map(messageView), request.limit, request.cursor)
  return { items: page.items, ...page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor } }
}

/**
 * Project one durable message into the tool's view.
 * @param message - the durable message record.
 * @returns the view with receipt and reference arrays.
 */
function messageView(message: MessageRecord): MessageView {
  return {
    messageId: message.messageId,
    targetSessionId: message.targetSessionId,
    ...message.channel === undefined ? {} : { channel: message.channel },
    sourceSessionId: message.sourceSessionId,
    ...message.sourceRole === undefined ? {} : { sourceRole: message.sourceRole },
    text: message.text,
    kind: message.kind,
    priority: message.priority,
    ...message.urgentReason === undefined ? {} : { urgentReason: message.urgentReason },
    status: message.status,
    createdAt: message.createdAt,
    ...message.deliveredAt === undefined ? {} : { deliveredAt: message.deliveredAt },
    ...message.error === undefined ? {} : { error: message.error },
    ...message.attempts === undefined ? {} : { attempts: message.attempts },
    ...message.replyTo === undefined ? {} : { replyTo: message.replyTo },
    ...message.taskId === undefined ? {} : { taskId: message.taskId },
    ...message.deliverySeq === undefined ? {} : { deliverySeq: message.deliverySeq },
    ...message.mode === undefined ? {} : { mode: message.mode },
    ...message.used === undefined ? {} : { used: message.used },
    ...message.fallback === undefined ? {} : { fallback: message.fallback },
    ...message.suppressed === undefined ? {} : { suppressed: message.suppressed },
    ...message.suppressedReason === undefined ? {} : { suppressedReason: message.suppressedReason },
    ...message.downgraded === undefined ? {} : { downgraded: message.downgraded },
    ...message.mergedInto === undefined ? {} : { mergedInto: message.mergedInto },
    ...message.mergedMessageIds === undefined ? {} : { mergedMessageIds: message.mergedMessageIds },
    ...message.spillPath === undefined ? {} : { spillPath: message.spillPath },
    receipts: message.receipts.map(receipt => ({ at: receipt.at, status: receipt.status })),
    references: message.references.map(reference => ({
      artifactId: reference.artifactId,
      version: reference.version,
      sha256: reference.sha256,
    })),
  }
}

/**
 * Render the sender header a delivered message starts with.
 *
 * The receiving agent must know who sent the request, which workspace it came
 * from, and where to reply without inferring any of it from the body. A
 * cross-workspace return names its task; a taskless request names the sending
 * Session, which is the dispatcher to route a question back to.
 * @param workspace - workspace the message was sent from.
 * @param role - sender's role.
 * @param sourceSessionId - sender Session.
 * @param taskId - task the message reports on, when one is bound.
 * @returns the header line.
 */
function deliveryHeader(
  workspace: Workspace,
  role: AgentRole,
  sourceSessionId: string,
  taskId: string | undefined,
  meta?: {
    readonly messageId: string
    readonly deliverySeq: number
    readonly replyTo?: string
  },
): string {
  return `[workspace_message] from ${role} ${sourceSessionId} in ${workspace.title} (${String(workspace.id)})`
    + '\n'
    + (taskId === undefined ? 'No task bound' : `Task ${taskId}`)
    + (meta === undefined ? '' : ` · seq ${String(meta.deliverySeq)} · message ${meta.messageId}`)
    + ` · reply to ${sourceSessionId} with workspace_message_send`
    + (meta?.replyTo === undefined ? '' : `\nre: ${meta.replyTo}`)
}

/**
 * Render one message value for the model.
 * @param value - the tool result.
 * @returns the model-facing text.
 */
function renderMessages(value: WorkspaceMessageValue): string {
  if (value.sent !== undefined) {
    const sent = value.sent
    const references = sent.references.length === 0
      ? ''
      : ` · refs ${sent.references.map(reference => `${reference.artifactId} v${String(reference.version)}`).join(', ')}`
    return `Sent ${sent.messageId} to ${sent.targetSessionId} · ${sent.status}`
      + (sent.deliveredAt === undefined ? '' : ` at ${sent.deliveredAt}`)
      + (sent.attempts === undefined ? '' : ` · attempt ${String(sent.attempts)}`)
      + (sent.deliverySeq === undefined ? '' : ` · seq ${String(sent.deliverySeq)}`)
      + (sent.used === undefined ? '' : ` · used ${sent.used}`)
      + (sent.fallback === true ? ' · fallback queue' : '')
      + (sent.suppressed === true ? ` · recorded without waking (${sent.suppressedReason ?? 'suppressed'})` : '')
      + (sent.mergedMessageIds === undefined ? '' : ` · digest of ${String(sent.mergedMessageIds.length)}`)
      + (sent.error === undefined ? '' : ` · error: ${oneLine(sent.error, DELIVERY_ERROR_MAX_CHARS)}`)
      + references
  }
  if (value.message !== undefined) return renderOneMessage(value.message)
  const messages = value.messages ?? []
  if (messages.length === 0) return `No messages in workspace ${value.workspace}.`
  const lines = messages.map(message => `- ${renderOneMessage(message)}`)
  if (value.nextCursor !== undefined) lines.push(`(more messages: pass cursor ${value.nextCursor})`)
  return lines.join('\n')
}

/**
 * Render one message's delivery state, failure reason, attempts, receipts, and
 * citations as the multi-line body shared by `read` and `status`.
 * @param message - the message view.
 * @returns the model-facing text.
 */
function renderOneMessage(message: MessageView): string {
  const receipts = message.receipts.length === 0
    ? 'no receipts'
    : message.receipts.map(receipt => `${receipt.at} ${receipt.status}`).join('; ')
  const references = message.references.length === 0
    ? ''
    : ` · refs ${message.references.map(reference => `${reference.artifactId} v${String(reference.version)}`).join(', ')}`
  return `${message.messageId} · ${message.kind} · ${message.status} · to ${message.targetSessionId}`
    + ` · ${message.createdAt}`
    + (message.attempts === undefined ? '' : ` · attempt ${String(message.attempts)}`)
    + (message.deliverySeq === undefined ? '' : ` · seq ${String(message.deliverySeq)}`)
    + (message.used === undefined ? '' : ` · used ${message.used}`)
    + (message.fallback === true ? ' · fallback queue' : '')
    + (message.suppressed === true ? ` · recorded without waking (${message.suppressedReason ?? 'suppressed'})` : '')
    + (message.downgraded === true ? ' · downgraded to inbox record' : '')
    + (message.mergedInto === undefined ? '' : ` · merged into ${message.mergedInto}`)
      + (message.deliveredAt === undefined ? '' : ` · delivered at ${message.deliveredAt}`)
      + (message.channel === undefined ? '' : ` · ${message.channel}`)
    + references
    + (message.error === undefined ? '' : `\n  error: ${oneLine(message.error, DELIVERY_ERROR_MAX_CHARS)}`)
    + `\n  ${oneLine(message.text, MESSAGE_TEXT_MAX_CHARS)}\n  receipts: ${receipts}`
}

/**
 * Mount the queue flusher: when a target Session's turn ends, queued workspace
 * messages held for it are delivered (or degraded to non-waking inbox records
 * when their TTL expired). Listener failures are logged and never break the
 * Session event path.
 * @param ctx - plugin context carrying session events, the store, and the controller.
 * @param options - queue TTL bounds; omitted fields take design defaults.
 * @param queue - per-target queue mutation serializer shared with the tool.
 */
export function mountMessageQueue(
  ctx: Context,
  options: WorkspaceToolOptions = {},
  queue: MessageQueueCoordinator = new MessageQueueCoordinator(),
): void {
  const ttlMs = options.queueMessageTtlMs ?? DEFAULT_QUEUE_MESSAGE_TTL_MS
  const turnTtl = options.queueTurnTtl ?? DEFAULT_QUEUE_TURN_TTL
  ctx.on('session/event', (session: Session, event: SessionEvent): void => {
    if (event.type !== 'turn/end') return
    void flushQueuedMessages(ctx, String(session.id), event.data.turn, ttlMs, turnTtl, queue).catch((error: unknown) => {
      ctx.logger.warn(
        'workspace-tools: flushing queued messages for %s failed: %s',
        String(session.id),
        error instanceof Error ? error.message : String(error),
      )
    })
  })
  ctx.on('agent/created', ({ agent }) => {
    void flushQueuedMessages(ctx, String(agent.id), 0, ttlMs, turnTtl, queue).catch((error: unknown) => {
      ctx.logger.warn(
        'workspace-taskmanager: recovery of queued messages for %s failed: %s',
        String(agent.id),
        error instanceof Error ? error.message : String(error),
      )
    })
  })
}

/**
 * Deliver or degrade every held queue message of one now-idle target Session.
 * @param ctx - context carrying the store, registry, and controller.
 * @param targetSessionId - Session whose turn ended.
 * @param endedTurn - turn number the Session just ended at.
 * @param ttlMs - age bound in milliseconds.
 * @param turnTtl - turn-count bound.
 * @param queue - per-target queue mutation serializer shared with the tool.
 */
async function flushQueuedMessages(
  ctx: Context,
  targetSessionId: string,
  endedTurn: number,
  ttlMs: number,
  turnTtl: number,
  queue: MessageQueueCoordinator,
): Promise<void> {
  const workspace = workspaceOwningSession(ctx, targetSessionId)
  if (workspace === undefined) return
  await queue.run(queueKey(workspace.id, targetSessionId), async () => {
    const messages = await listMessages(ctx, workspace.id)
    const pending = messages
      .filter(message => message.targetSessionId === targetSessionId
      && message.status === 'queued'
      && message.queuePending === true)
      .sort((left, right) => (left.deliverySeq ?? 0) - (right.deliverySeq ?? 0)
      || left.createdAt.localeCompare(right.createdAt))
    if (pending.length === 0) return
    const delivery = messageDeliveryController(ctx)
    const agent = (ctx.get('agents') as AgentsGovernanceLike | undefined)?.get(SessionId(targetSessionId))
    for (const message of pending) {
      const now = new Date().toISOString()
      const turnDelta = message.enqueuedTurn === undefined ? undefined : endedTurn - message.enqueuedTurn
      const expired = (message.channel ?? 'progress') === 'progress' && queueMessageExpired({
        createdAt: message.createdAt,
        now: Date.parse(now),
        turnDelta,
        ttlMs,
        turnTtl,
      })
      const header = deliveryHeader(workspace, message.sourceRole ?? 'agent', message.sourceSessionId, message.taskId, {
        messageId: message.messageId,
        deliverySeq: message.deliverySeq ?? 0,
        ...message.replyTo === undefined ? {} : { replyTo: message.replyTo },
      })
      if (expired) {
        if (agent !== undefined) {
          try {
            agent.inject(createUserMessage({
              content: [{ type: 'text', text: header }, { type: 'text', text: message.text }],
              source: {
                kind: 'workspace-message',
                messageId: message.messageId,
                sourceSessionId: message.sourceSessionId,
                ...message.sourceRole === undefined ? {} : { sourceRole: message.sourceRole },
                ...message.taskId === undefined ? {} : { taskId: message.taskId },
              },
            }))
          } catch (error: unknown) {
            ctx.logger.warn(
              'workspace-tools: downgraded message %s could not enter the inbox of %s: %s',
              message.messageId,
              targetSessionId,
              error instanceof Error ? error.message : String(error),
            )
          }
        }
        const downgraded: MessageRecord = {
          ...message,
          queuePending: false,
          downgraded: true,
          receipts: [...message.receipts, { at: now, status: 'queued' }],
        }
        await writeMessage(ctx, workspace.id, downgraded)
        continue
      }
      if (delivery === undefined) {
        ctx.logger.debug('workspace-tools: queued message %s stays pending: no Session controller', message.messageId)
        continue
      }
      const outcome = await requestDelivery(
        delivery,
        {
          requestId: `workspace-message-${message.messageId}`,
          sessionId: targetSessionId,
          mode: 'queue',
          content: [{ type: 'text', text: header }, { type: 'text', text: message.text }],
        },
        new AbortController().signal,
      )
      if (outcome.accepted) {
        const delivered: MessageRecord = {
          ...message,
          status: 'delivered',
          used: 'queue',
          queuePending: false,
          deliveredAt: now,
          attempts: (message.attempts ?? 0) + 1,
          receipts: [...message.receipts, { at: now, status: 'delivered' }],
        }
        await writeMessage(ctx, workspace.id, delivered)
      } else {
        const failed: MessageRecord = {
          ...message,
          status: 'failed',
          queuePending: false,
          error: outcome.error,
          attempts: (message.attempts ?? 0) + 1,
          receipts: [...message.receipts, { at: now, status: 'failed' }],
        }
        await writeMessage(ctx, workspace.id, failed)
      }
    }
  })
}
