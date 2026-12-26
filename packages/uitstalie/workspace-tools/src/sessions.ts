/**
 * `workspace_sessions`: which sessions a workspace has, what each is doing, and
 * the lifecycle of a real Session in a registered workspace.
 *
 * Status, current activity, and recent progress are folded from the session's
 * own log, so the answer is the durable record rather than a remembered copy.
 * The tool returns bounded one-line summaries; raw turns stay behind
 * `session_event_read`. Lifecycle actions (`start`, `append`, `prompt`, `stop`,
 * `abort`, `fork`, `archive`, `compact`, `delete`) drive the host's Session
 * controller and workspace registry by duck-typed lookup, and are open to agents
 * in the caller's workspace; a cross-workspace action is reserved for the super
 * agent, and `list` and `get` stay available to every agent.
 * @module @deepseek-ai/dsh-workspace-tools/sessions
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { workspaceMainDirectory } from './workspace-root.ts'
import type { Agent, AgentRole } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { DecisionJudgment, DecisionRecord } from './records.ts'
import { recordDispatchDecision, recordFailedDispatch } from './ledger.ts'
import type { DispatchDecisionInput } from './ledger.ts'
import { isStateStale, readCaseVersion, writeCaseState } from './state.ts'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { Workspace } from '@deepseek-ai/dsh-workspace'
import type { Page } from './paging.ts'
import { pageOf } from './paging.ts'
import { WorkspaceRecordError, WorkspaceSessionError } from './errors.ts'
import type { WorkspaceSessionCode } from './errors.ts'
import { resolveWorkspace, workspaceDirectory } from './scope.ts'
import { decisionLogPath, listArtifacts, listMessages, listTasks, readTask, writeTask } from './store.ts'
import type { SessionRosterEntry, TaskRecord } from './records.ts'
import { actorOf, noteRosterArchive, noteRosterFork, noteRosterStart, reconcileRoster } from './roster.ts'
import { noteDispatch } from './dispatch.ts'
import { currentTurnOf, oneLine, requireCallerSession } from './tooling.ts'
import {
  DEFAULT_BOUND_WORK_WINDOW_MS,
  DEFAULT_MAX_RUNNING_SESSIONS,
  DEFAULT_STOP_KILL_GRACE_MS,
} from './defaults.ts'
import type { WorkspaceToolOptions } from './defaults.ts'
import { BoundWorkRegistry, SESSION_STOP_SCOPES } from './stop-scope.ts'
import type { SessionStopScope, StopWorkItem } from './stop-scope.ts'
import { scanTokenProcesses, terminateTokenProcesses } from './process-scan.ts'
import {
  WORKSPACE_WRITE_RESERVED,
  renderHolder,
} from './reservation.ts'
import type { DispatchAccess } from './reservation.ts'

/** One derived status of a workspace session. */
export type WorkspaceSessionStatus = 'running' | 'idle' | 'blocked' | 'done'

/** Every accepted session status. */
export const WORKSPACE_SESSION_STATUSES: readonly WorkspaceSessionStatus[] = ['running', 'idle', 'blocked', 'done']

/** Actions that only read a workspace. */
export const WORKSPACE_SESSION_READ_ACTIONS = ['list', 'list_workspaces', 'get'] as const

/** Actions that create or change a real Session; a cross-workspace write requires the super agent. */
export const WORKSPACE_SESSION_LIFECYCLE_ACTIONS = [
  'run', 'start', 'append', 'prompt', 'stop', 'abort', 'fork', 'archive', 'compact', 'delete', 'job_kill', 'job_adopt',
] as const

/** Every accepted `workspace_sessions` action. */
export const WORKSPACE_SESSION_ACTIONS = [
  ...WORKSPACE_SESSION_READ_ACTIONS,
  ...WORKSPACE_SESSION_LIFECYCLE_ACTIONS,
] as const

/** One accepted action. */
export type WorkspaceSessionAction = (typeof WORKSPACE_SESSION_ACTIONS)[number]

/**
 * Context occupancy, as a percentage of the routed window, at or above which a
 * reused target Session is compacted before delivery when it is idle.
 *
 * The workspace routing prompt states the same threshold, so an agent can
 * expect the tool to compact an idle target before reusing it; a running
 * target is refused so the caller can stop it first.
 */
export const WORKSPACE_DISPATCH_CONTEXT_GATE_PERCENT = 30

/**
 * Turn count above which a target Session is not reused.
 *
 * Reusing a long Session carries stale context and expensive history; the tool
 * refuses the reuse and points at a fresh Session whose handover names the old
 * Session and what to check there.
 */
export const WORKSPACE_SESSION_REUSE_TURN_LIMIT = 30

/** How a caller asked a message to be delivered. */
export type SessionDeliveryMode = 'queue' | 'interrupt'

/** Structured handover for a new-Session dispatch. */
export interface SessionHandover {
  /** Old Session the new one replaces; supplied together with `whatToCheck`. */
  readonly oldSessionId?: string
  /** What the new Session must check in the old Session; supplied with `oldSessionId`. */
  readonly whatToCheck?: string
  /** What is already finished. */
  readonly completed: string
  /** Where things stand: branch, HEAD, and uncommitted work. */
  readonly state: string
  /** Files or directories the next Session must read first. */
  readonly keyPaths: readonly string[]
  /** The first thing the next Session should do. */
  readonly nextStep: string
}

/** The workspace a dispatch requested, the workspace it resolved to, and whether the caller defaulted. */
export interface DispatchScope {
  /** Workspace id the caller named; absent when the call defaulted to its own workspace. */
  readonly requested?: string
  /** Workspace id the call resolved to. */
  readonly resolved: string
  /** Whether the call used the caller's workspace because the caller named no workspace id. */
  readonly defaulted: boolean
}

/** Reason recorded by the latest `turn/end` event. */
type TurnEndReason = Extract<SessionEvent, { type: 'turn/end' }>['data']['reason']

/** One recent progress line. */
export interface ProgressEntry {
  /** ISO-8601 instant of the line's event. */
  readonly at: string
  /** Bounded one-line summary. */
  readonly summary: string
}

/** Current facts about one workspace session. */
export interface SessionFacts {
  /** Effective status. */
  readonly status: WorkspaceSessionStatus
  /** Latest turn number the log recorded; zero when the log has no turn. */
  readonly currentTurn: number
  /** Bounded description of the last observed activity. */
  readonly currentActivity?: string
  /** ISO-8601 instant of the latest progress line. */
  readonly lastProgressAt?: string
  /** Latest assistant progress line. */
  readonly latestProgress?: string
  /** Recent assistant progress lines, oldest first. */
  readonly recentProgress: ProgressEntry[]
  /** ISO-8601 instant of the latest recorded event. */
  readonly updatedAt?: string
  /** Role of the live Agent, when the session is live. */
  readonly role?: AgentRole
}

/** Session summary as the list action returns it. */
export interface SessionSummary {
  /** Session identity. */
  readonly sessionId: string
  /** Workspace that accounts for the session. */
  readonly workspaceId?: string
  /** Title of that workspace. */
  readonly workspaceTitle?: string
  /** Role of the live Agent, or the workspace's durable role when not live. */
  readonly role?: string
  /** Latest log-backed title, when the session has one. */
  readonly title?: string
  /** Effective status. */
  readonly status: WorkspaceSessionStatus
  /** Latest turn number. */
  readonly currentTurn: number
  /** Bounded description of the last observed activity. */
  readonly currentActivity?: string
  /** ISO-8601 instant of the latest progress line. */
  readonly lastProgressAt?: string
  /** Latest assistant progress line. */
  readonly latestProgress?: string
  /** ISO-8601 instant of the latest recorded event. */
  readonly updatedAt?: string
  /** Task the session is executing, when one targets it. */
  readonly taskId?: string
  /** Identity that created the session: `user` or `agent:<sessionId>`. */
  readonly createdBy?: string
  /** ISO-8601 creation instant. */
  readonly createdAt?: string
  /** Session this one was forked from. */
  readonly forkedFrom?: string
  /** Identity that archived the session: `user` or `agent:<sessionId>`. */
  readonly archivedBy?: string
  /** ISO-8601 archive instant. */
  readonly archivedAt?: string
  /** Whether the registry counts the session as archived. */
  readonly archived?: boolean
  /** Context pressure of the live Agent, when the host can measure it. */
  readonly contextUsage?: SessionContextUsage
}

/** One Session a dispatch created. */
export interface StartedSession {
  /** New Session identity. */
  readonly sessionId: string
  /** Workspace the Session belongs to. */
  readonly workspace: string
  /** Directory the Session works in. */
  readonly cwd: string
  /** Durable purpose title the caller asked for. */
  readonly title: string
  /** Whether the host recorded the title (a host without a rename API cannot). */
  readonly titleRecorded: boolean
  /** Whether the first task was admitted. */
  readonly admitted: boolean
}

/** One admitted instruction and how the host delivered it. */
export interface SessionDelivery {
  /** Receiving Session. */
  readonly sessionId: string
  /** What the caller asked for. */
  readonly requested: SessionDeliveryMode
  /** What the host actually used (`interrupt` only steers a running turn). */
  readonly used: SessionDeliveryMode
  /** Whether the host admitted the text. */
  readonly accepted: boolean
  /** Whether the Session was running at admission. */
  readonly wasRunning: boolean
  /** True when `interrupt` was requested on an idle Session and queued instead. */
  readonly fallback?: boolean
  /**
   * True when the host could not measure the target's context, so the
   * pre-delivery gate could not apply. The delivery itself was unaffected.
   */
  readonly unmeasured?: boolean
}

/** Result of `stop`. */
export interface StoppedSession {
  /** Session whose turn was stopped. */
  readonly sessionId: string
  /** Cancellation scope the caller asked for. */
  readonly scope: SessionStopScope
  /** Whether a cancel was sent. */
  readonly accepted: boolean
  /** Whether the Session's own turn was running at the call. */
  readonly wasRunning: boolean
  /** True when the Session owned no running work and was left alone. */
  readonly alreadyIdle?: boolean
  /** Which host channel carried the cancel. */
  readonly cancelledVia?: 'controller' | 'agent'
  /** Work preserved after the turn stop, registered as owned by the stopped turn. */
  readonly boundWork: readonly StopWorkItem[]
  /** Work this stop cancelled (turn-owned jobs and subagents). */
  readonly reaped: readonly StopWorkItem[]
  /** Token-scanned processes that escaped the managed range, with their disposition. */
  readonly escaped: readonly StopWorkItem[]
}

/** Result of `job_kill` or `job_adopt` on one bound work item. */
export interface BoundJobControl {
  /** Session the bound work belongs to. */
  readonly sessionId: string
  /** Job id the caller named. */
  readonly jobId: string
  /** Action that ran. */
  readonly action: 'job_kill' | 'job_adopt'
  /** Disposition of the named item. */
  readonly outcome: 'killed' | 'adopted'
  /** The bound item as the registry held it. */
  readonly item: StopWorkItem
}

/** Result of `abort`. */
export interface AbortedSession {
  /** Session whose turn was aborted and continued. */
  readonly sessionId: string
  /** Whether the cancel was accepted. */
  readonly accepted: boolean
  /** Whether the follow-up text was admitted. */
  readonly resumed: boolean
}

/** Result of `fork`. */
export interface ForkedSession {
  /** New Session identity. */
  readonly sessionId: string
  /** Source Session. */
  readonly forkedFrom: string
  /** Exact event boundary the branch started from, when one was given. */
  readonly atSeq?: number
}

/** Result of `archive`. */
export interface ArchivedSession {
  /** Session hidden from the workspace groupings. */
  readonly sessionId: string
  /** Always true on success. */
  readonly archived: boolean
}

/** One Session's context pressure as a percentage of its window. */
export interface SessionContextUsage {
  /** Occupancy the next request would carry, in tokens. */
  readonly tokens?: number
  /** Routed context window in tokens. */
  readonly window?: number
  /** Rounded occupancy percentage. */
  readonly percent?: number
}

/** Result of `compact`. */
export interface CompactedSession {
  /** Compressed Session. */
  readonly sessionId: string
  /** Usage before compaction, when the host can measure it. */
  readonly before?: SessionContextUsage
  /** Usage after compaction, when the host can measure it. */
  readonly after?: SessionContextUsage
  /** Whether the engine actually compacted anything. */
  readonly compacted: boolean
  /** Tokens the compaction shadowed. */
  readonly shadowedTokens?: number
}

/** Result of `delete`. */
export interface DeletedSession {
  /** Session whose stored log was deleted. */
  readonly sessionId: string
  /** Always true on success. */
  readonly deleted: boolean
}

/** One `workspace_sessions` result value. */
/** One registered workspace as `list_workspaces` returns it. */
export interface WorkspaceIndexEntry {
  /** Registry identity. */
  readonly id: string
  /** Display title. */
  readonly title: string
  /** Workspace role resolved from the durable record. */
  readonly role: 'agent' | 'super'
  /** Number of sessions the registry accounts to this workspace. */
  readonly sessions: number
}

export interface WorkspaceSessionsValue {
  /** Workspace the result belongs to; absent for `list_workspaces`. */
  readonly workspace?: string
  /** Registry index returned by `list_workspaces`. */
  readonly workspaces?: readonly WorkspaceIndexEntry[]
  /** Paged session summaries. */
  readonly items?: SessionSummary[]
  /** Detailed view returned by `get`. */
  readonly session?: SessionSummary & {
    readonly recentProgress: ProgressEntry[]
    readonly pendingInbox: number
    readonly artifactCount: number
  }
  /** Cursor of the next page. */
  readonly nextCursor?: string
  /** Session created by `start`. */
  readonly started?: StartedSession
  /** Instruction delivered by `append`, `prompt`, or `abort`. */
  readonly delivery?: SessionDelivery
  /** Result of `stop`. */
  readonly stopped?: StoppedSession
  /** Result of `job_kill` or `job_adopt`. */
  readonly jobControl?: BoundJobControl
  /** Result of `abort`. */
  readonly aborted?: AbortedSession
  /** Result of `fork`. */
  readonly forked?: ForkedSession
  /** Result of `archive`. */
  readonly archived?: ArchivedSession
  /** Result of `compact`. */
  readonly compacted?: CompactedSession
  /** Result of `delete`. */
  readonly deleted?: DeletedSession
  /** Decision row the dispatch appended to the workspace ledger. */
  readonly decision?: { readonly id: string; readonly judgment: DecisionJudgment }
  /** Whether the dispatch found the task's state card newer than the task record. */
  readonly stale?: boolean
  /** Requested, resolved, and defaulted workspace scope for `run` and `start`. */
  readonly scope?: DispatchScope
}

/** One Session row as the host Session controller reports it. */
interface SessionSummaryLike {
  readonly sessionId: unknown
  readonly running: boolean
  readonly cwd?: string
  readonly parentSessionId?: unknown
  readonly origin?: string
  readonly blank?: boolean
  /** Last activity in epoch milliseconds; `append` prefers the most recent Session. */
  readonly updatedAt?: number
}

/**
 * The slice of the host Session controller this tool uses.
 *
 * Duck-typed on purpose: a deployment without one still lists and reads
 * Sessions and refuses a lifecycle action with a readable reason. `cancel`,
 * `selectModel`, `rename`, `resolveAgent`, `fork`, and `delete` are optional
 * because the host may not expose every verb.
 */
interface SessionControllerLike {
  /**
   * Create one Session; `workspaceId` is what makes it appear under that
   * workspace.
   * @param request - target workspace and optional preset.
   * @returns the new Session identity.
   */
  create(request: {
    readonly workspaceId?: string
    readonly cwd?: string
    readonly agentPreset?: string
  }): Promise<{ readonly sessionId: unknown }>
  /**
   * Admit one text prompt.
   * @param request - request identity, target Session, delivery mode, and text.
   * @param signal - cancellation for the admission.
   * @returns the host's acknowledgement.
   */
  prompt(request: {
    readonly requestId: string
    readonly sessionId: string
    readonly mode: 'queue' | 'steer'
    readonly content: readonly { readonly type: 'text'; readonly text: string }[]
  }, signal: AbortSignal): Promise<{ readonly accepted: boolean }>
  /**
   * List every visible Session, cold included.
   * @param request - reserved list request.
   * @param signal - cancellation for the read.
   * @returns the Session rows.
   */
  list(
    request?: unknown,
    signal?: AbortSignal,
  ): Promise<{ readonly items: readonly SessionSummaryLike[] }>
  /**
   * Abort one Session's active turn without dropping its pending inbox.
   * @param request - target Session.
   * @returns the host acknowledgement.
   */
  cancel?(request: { readonly sessionId: string }): { readonly accepted: boolean } | Promise<{ readonly accepted: boolean }>
  /**
   * Record a model selection for the Session's next turn.
   * @param request - target Session and requested route.
   * @returns the route the host installed.
   */
  selectModel?(request: {
    readonly sessionId: string
    readonly provider: string
    readonly model: string
    readonly reasoningEffort?: string
  }): Promise<{ readonly selected: { readonly provider: string; readonly model: string; readonly reasoningEffort?: string } }>
  /**
   * Record the Session's durable display title.
   * @param request - target Session and title.
   * @returns the accepted title.
   */
  rename?(request: { readonly sessionId: string; readonly title: string }): Promise<{ readonly title: string }>
  /**
   * Resolve (resuming when cold) the Agent behind one Session.
   * @param sessionId - target Session.
   * @returns the live Agent, or the host's failure.
   */
  resolveAgent?(sessionId: string): Promise<{ readonly agent?: unknown; readonly error?: unknown }>
  /**
   * Branch one Session from a completed-turn prefix.
   * @param request - source Session and optional exact inclusive boundary.
   * @returns the new Session identity.
   */
  fork?(request: { readonly sessionId: string; readonly atSeq?: number }): Promise<{ readonly sessionId: unknown }>
  /**
   * Permanently delete one stored Session. Optional: a host that exposes only
   * archive refuses `delete` rather than pretending.
   * @param sessionId - target Session.
   */
  delete?(sessionId: string): Promise<void>
}

/** The optional model route one lifecycle action requested. */
interface SessionModelChoice {
  /** LLM provider id. */
  readonly provider: string
  /** Model id. */
  readonly model: string
  /** Adapter-owned reasoning effort, when requested. */
  readonly reasoningEffort?: string
}

/** The lifecycle arguments after the tool schema validated their shape. */
interface LifecycleArguments {
  /** Startup task for `start`. */
  readonly task?: string
  /** Durable purpose title for `start`. */
  readonly title?: string
  /** Follow-up text for `append`, `prompt`, or `abort`. */
  readonly text?: string
  /** Target Session for `run`, `append`, `get`, `prompt`, and the rest; `run`/`append` use the latest when omitted. */
  readonly sessionId?: string
  /** Exact Session id the caller repeated for `delete`. */
  readonly confirm?: string
  /** Requested delivery mode for `append` and `prompt`. */
  readonly delivery?: SessionDeliveryMode
  /** Exact fork boundary for `fork`. */
  readonly atSeq?: number
  /** Force `run` to start a new Session instead of reusing one. */
  readonly new_session?: boolean
  /** Optional LLM provider id. */
  readonly provider?: string
  /** Optional model id. */
  readonly model?: string
  /** Optional reasoning effort. */
  readonly reasoning_effort?: string
  /** Workspace task this dispatch fulfills. */
  readonly taskId?: string
  /** Preset the new Session runs; `run` and `start` only. */
  readonly agentPreset?: string
  /** Structured handover for a new Session; `run` and `start` only. */
  readonly handover?: SessionHandover
  /** Cancellation scope for `stop`: `turn` (default), `work`, or `all`. */
  readonly scope?: SessionStopScope
  /** Bound job id for `job_kill` and `job_adopt`. */
  readonly jobId?: string
  /** Explicit read/write declaration required by `run`, `start`, `append`, and `prompt`. */
  readonly access?: DispatchAccess
}

/** The slice of the host token meter lifecycle results read. */
interface TokenMeterLike {
  /**
   * Measure one Session's context pressure.
   * @param session - live Session.
   * @returns the newest provider sample, the projected next-request occupancy, and the routed window.
   */
  contextPressure(session: unknown): {
    readonly pressureTokens?: number
    readonly projectedTokens?: number
    readonly contextWindow?: number
  }
}

/** The permission-preset registry seam a dispatched Session inherits its preset from. */
interface PermissionPresetsLike {
  /**
   * Read the preset the Session currently runs under.
   * @param session - Session whose preset is read.
   * @returns the preset name.
   */
  current(session: Session): string
}

/** The sandbox-policy seam that resolves the dispatcher's effective sandbox mode. */
interface SandboxPolicyLike {
  /**
   * Resolve the policy one call runs under.
   * @param request - Session whose effective policy is resolved.
   * @returns the effective policy, including its mode.
   */
  resolve(request: { readonly session: Session }): { readonly mode?: string } | undefined
}

/** The Session-store append seam delegation events are written through. */
interface DelegationSessionLike {
  /**
   * Append one Session event.
   * @param type - event type.
   * @param data - event payload.
   */
  append(type: string, data: Readonly<Record<string, unknown>>): unknown
}

/** The Session-store lookup a delegation seed resolves its new Session through. */
interface SessionStoreLike {
  /**
   * Resolve one live Session.
   * @param id - Session identity.
   * @returns the Session, when the store holds it.
   */
  get(id: SessionId): DelegationSessionLike | undefined
}

/** A sandbox mode a dispatched Session may inherit. */
type DelegatedSandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access'

/** The dispatcher permission state seeded onto a dispatched Session's log. */
interface DelegatedPermissionPolicy {
  /** Dispatcher preset, when it runs in Auto or Full access. */
  readonly preset: 'auto' | 'danger-full-access' | undefined
  /** Dispatcher's effective sandbox mode. */
  readonly mode: DelegatedSandboxMode | undefined
  /** `'never'` whenever the approval capability is composed. */
  readonly approval: 'never' | undefined
}

/** The slice of the host manual-compaction seam this tool drives. */
interface CompactionLike {
  /**
   * Compact one Agent's Session history.
   * @param agent - live Agent to compact.
   * @param signal - cancellation for the compaction.
   * @returns what the compaction shadowed, or null when there was nothing to do.
   */
  compactNow(agent: unknown, signal: AbortSignal): Promise<{ readonly shadowedTokenCount?: number } | null>
}

/** The preset registry's bridge into one Agent's isolated preset services. */
interface AgentPresetsLike {
  /**
   * Read one service from an Agent's own preset isolate.
   * @param agent - the Agent whose preset owns the service.
   * @param name - service name inside the preset.
   * @returns the service, when the preset mounts it.
   */
  serviceFor?(agent: { readonly ctx: unknown }, name: 'compaction'): unknown
}

/** The outcome of one manual compaction attempt. */
interface CompactionOutcome {
  /** Usage before compaction, when measurable. */
  readonly before?: SessionContextUsage
  /** Usage after compaction, when measurable. */
  readonly after?: SessionContextUsage
  /** Whether the engine compacted anything. */
  readonly compacted: boolean
  /** Tokens the compaction shadowed. */
  readonly shadowedTokens?: number
}

/** Output schema shared by the `list` rows and the `get` session view. */
const sessionSummarySchema = {
  sessionId: { type: 'string', required: true },
  workspaceId: { type: 'string' },
  workspaceTitle: { type: 'string' },
  role: { type: 'string' },
  title: { type: 'string' },
  status: { type: 'string', required: true, enum: [...WORKSPACE_SESSION_STATUSES] },
  currentTurn: { type: 'integer', required: true },
  currentActivity: { type: 'string' },
  lastProgressAt: { type: 'string' },
  latestProgress: { type: 'string' },
  updatedAt: { type: 'string' },
  taskId: { type: 'string' },
  createdBy: { type: 'string' },
  createdAt: { type: 'string' },
  forkedFrom: { type: 'string' },
  archivedBy: { type: 'string' },
  archivedAt: { type: 'string' },
  archived: { type: 'boolean' },
  contextUsage: {
    type: 'object',
    additionalProperties: false,
    properties: {
      tokens: { type: 'integer' },
      window: { type: 'integer' },
      percent: { type: 'integer' },
    },
  },
} as const

/** Options of one `workspace_sessions` tool instance. */
export interface WorkspaceSessionsOptions extends WorkspaceToolOptions {
  /** Bound-work registry shared with the lifecycle tool; created per tool when omitted. */
  readonly boundWork?: BoundWorkRegistry
}

/** Output schema of one stop disposition item. */
const stopWorkItemSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    kind: { type: 'string', required: true, enum: ['job', 'subagent', 'process'] },
    id: { type: 'string', required: true },
    label: { type: 'string' },
    pid: { type: 'integer' },
    state: { type: 'string', required: true },
  },
} as const

/**
 * Build `workspace_sessions`.
 * @param ctx - context carrying session-query, the store, and the registries.
 * @param options - governance windows and the bound-work registry shared with sibling tools.
 * @returns the tool definition.
 */
export function workspaceSessionsTool(ctx: Context, options: WorkspaceSessionsOptions = {}): ToolDefinition {
  const boundWork = options.boundWork ?? new BoundWorkRegistry(ctx, {
    windowMs: options.boundWorkWindowMs ?? DEFAULT_BOUND_WORK_WINDOW_MS,
  })
  if (options.boundWork === undefined) {
    ctx.effect(() => () => { boundWork.dispose() }, 'workspace-tools: bound work')
  }
  const maxRunningSessions = options.maxRunningSessions ?? DEFAULT_MAX_RUNNING_SESSIONS
  const stopKillGraceMs = options.stopKillGraceMs ?? DEFAULT_STOP_KILL_GRACE_MS
  return defineTool({
    lease: 'write',
    name: 'workspace_sessions',
    description:
      'List the sessions of a workspace and report what each is doing, read one session, or manage the '
      + 'lifecycle of a real Session in a registered workspace. `list` and `get` are open to every agent and '
      + 'return the caller\'s workspace by default; a cross-workspace read needs the registered workspace id. '
      + 'The lifecycle actions are open to an agent in the Session\'s workspace, and a cross-workspace action '
      + 'requires the super agent. `run` is the one-call dispatch: it starts a new Session by default, and an '
      + 'explicit `sessionId` reuses that Session instead (`new_session: true` states the same new-Session '
      + 'default). `agentPreset` names the preset the new Session runs; a reused Session keeps its recorded preset. '
      + '`run` and `start` accept a structured `handover` object (`oldSessionId`, `whatToCheck`, `completed`, '
      + '`state`, `keyPaths`, `nextStep`) that generates the first task of a new Session; both report '
      + '`scope: { requested, resolved, defaulted }`, and a dispatch that names a `taskId` must cover the task\'s '
      + 'acceptance points. `run`, `start`, `append`, and `prompt` require an explicit `access`: `"write"` '
      + 'acquires the workspace-root dispatch write reservation before delivery and fails with '
      + '`WORKSPACE_WRITE_RESERVED` plus the holder facts when another Session holds it (nothing is sent or '
      + 'changed), while `"read"` takes no reservation and binds the dispatched work read-only so its write-class '
      + 'tools fail with `WORKSPACE_DISPATCH_READ_ONLY`. There is no default for `access`; omitting it is a call '
      + 'error. `task` and `title` '
      + 'are optional for that new Session, and the title is derived from the task when omitted. A Session started '
      + 'here inherits the dispatcher\'s permission policy as delegation events on its own log: the Auto or Full-access '
      + 'preset, the effective sandbox mode, and the `never` approval policy (a dispatched Session asks the person '
      + 'nothing directly; the dispatcher relays questions). `run` and `start` also append one decision row to the '
      + 'workspace ledger; `taskId` links that row to a task and refreshes its state card, and a dispatch that finds '
      + 'the task\'s state version behind the card reports `stale`. '
      + '`start` forces a new Session with a first '
      + '`task` and an optional `title`; `append` continues `sessionId`, or the latest '
      + 'Session when omitted; `prompt` sends text to an explicit sessionId; `stop` '
      + 'cancels with `scope`: `turn` (default) cancels only the running turn and leaves owned jobs/subagents as '
      + '`boundWork` (kill with `job_kill` or keep with `job_adopt` inside the bound-work window), `work` cancels '
      + 'the turn and the subagents/jobs its Session owns, and `all` also terminates token-scanned processes that '
      + 'escaped the managed range; every scope reports what it left alive; `abort` cancels the turn and then sends '
      + '`text`; `fork` branches '
      + 'a Session at an optional `atSeq`; `archive` hides it; `compact` compresses its history; `delete` erases '
      + 'a stored Session only when the host exposes a real delete API — otherwise it refuses, because an archive '
      + 'is not a deletion. `delivery` is queue (default) or interrupt for `run`, `append`, and `prompt`; trust '
      + '`get` before addressing a Session. A normal delivery is admitted at the target\'s next turn boundary, '
      + 'and `get` reports a snapshot rather than waiting. A delivery into a Session at or above '
      + `${String(WORKSPACE_DISPATCH_CONTEXT_GATE_PERCENT)}% context occupancy is compacted first when idle and `
      + 'then reused; when the target is running the delivery is refused before admission '
      + '(`WORKSPACE_SESSION_CONTEXT_GATE`) with a remedy to stop it first and retry. A reused Session with more '
      + `than ${String(WORKSPACE_SESSION_REUSE_TURN_LIMIT)} turns is refused before admission `
      + '(`WORKSPACE_SESSION_TURN_LIMIT`); its remedy starts a new Session with `new_session: true` and a handover '
      + 'that names the old sessionId and what to check there. A compact that reports `compacted: false` or is '
      + 'rejected with `code=summary` (`WORKSPACE_SESSION_COMPACT_NO_REDUCTION`) cannot shrink the target, so the '
      + 'remedy is a new Session with `new_session: true` and a handover naming the old sessionId and what to '
      + 'check; a target the host cannot measure is delivered and marked `unmeasured`. After '
      + 'dispatching, end your turn: a reply is queued for your next turn and opens it; do not sleep or poll for it.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: [...WORKSPACE_SESSION_ACTIONS],
        description: '`list`/`get` read a workspace; `list_workspaces` reads the registry index and takes no workspace. `run`, `start`, `append`, `prompt`, `stop`, `abort`, `fork`, '
          + '`archive`, `compact`, and `delete` change a real Session; a cross-workspace action requires the '
          + 'super agent.',
      },
      access: {
        type: 'string',
        enum: ['read', 'write'],
        description: 'Required by `run`, `start`, `append`, and `prompt`; no default. `write` acquires the '
          + 'workspace-root dispatch write reservation before delivery and refuses with `WORKSPACE_WRITE_RESERVED` '
          + 'when another Session holds it; `read` takes no reservation and binds the work read-only '
          + '(`WORKSPACE_DISPATCH_READ_ONLY` for write-class tools).',
      },
      workspace: {
        type: 'string',
        description: 'Registered workspace id to read or change; defaults to the caller\'s workspace. A '
          + 'lifecycle target Session must belong to this workspace, and a cross-workspace call must name it.',
      },
      sessionId: {
        type: 'string',
        description: 'Target Session for `run`, `append`, `get`, `prompt`, `stop`, `abort`, `fork`, `archive`, '
          + '`compact`, and `delete`. `run` reuses the Session it names and starts a new one when it is omitted; '
          + '`append` continues this Session, or the most recently updated one when it is omitted; `prompt` and the '
          + 'rest require it.',
      },
      task: {
        type: 'string',
        description: '`start`/`run`: the self-contained first task for a new Session; `run` uses `text` when omitted.',
      },
      title: {
        type: 'string',
        description: '`start`/`run`: the new Session\'s durable purpose title; optional, derived from the task when omitted.',
      },
      text: {
        type: 'string',
        description: '`run`/`append`/`prompt`: the instruction to deliver. `abort`: the instruction to run after '
          + 'the running turn is cancelled.',
      },
      delivery: {
        type: 'string',
        enum: ['queue', 'interrupt'],
        description: '`run`/`append`/`prompt`: queue (default) admits at the target\'s next turn boundary; '
          + 'interrupt steers the target\'s running step and queues instead when the Session is idle.',
      },
      atSeq: {
        type: 'integer',
        description: '`fork`: branch from this exact event seq; defaults to the latest completed turn.',
      },
      confirm: {
        type: 'string',
        description: '`delete`: required; repeat the target Session id exactly. Deletion is irreversible.',
      },
      new_session: {
        type: 'boolean',
        description: '`run`: true starts a new Session, which `run` already does when `sessionId` is omitted; omit '
          + '`sessionId` with it. It states the new-Session default explicitly.',
      },
      agentPreset: {
        type: 'string',
        description: '`run`/`start`: the preset the new Session runs (for example `reviewer`, `actor`, or '
          + '`subagent-slim`); omit for the deployment default. A reused Session keeps its recorded preset, so '
          + 'this is accepted only when the dispatch starts a new Session.',
      },
      taskId: {
        type: 'string',
        description: '`run`/`start`: the workspace task this dispatch fulfills. Its decision id and the refreshed '
          + 'state-card version are recorded on that task, and the dispatch reports a `stale` marker when the task '
          + 'record lagged the state card. The dispatch text must cover every acceptance point of that task.',
      },
      handover: {
        type: 'object',
        additionalProperties: false,
        description: '`run`/`start` for a new Session: structured handover whose fields generate the first task. '
          + '`oldSessionId` and `whatToCheck` are supplied together when the new Session replaces a refused old '
          + 'Session. Rejected when `run` reuses an explicit `sessionId`.',
        properties: {
          oldSessionId: {
            type: 'string',
            description: 'Old Session this handover replaces; supplied with `whatToCheck`.',
          },
          whatToCheck: {
            type: 'string',
            description: 'What the new Session must check in the old Session; supplied with `oldSessionId`.',
          },
          completed: { type: 'string', required: true, description: 'What is already finished.' },
          state: { type: 'string', required: true, description: 'Branch, HEAD, and uncommitted work.' },
          keyPaths: {
            type: 'array',
            required: true,
            items: { type: 'string' },
            description: 'Files or directories the next Session must read first.',
          },
          nextStep: { type: 'string', required: true, description: 'The first thing the next Session should do.' },
        },
      },
      scope: {
        type: 'string',
        enum: [...SESSION_STOP_SCOPES],
        description: '`stop`: `turn` (default) cancels only the running turn; `work` also cancels owned subagents '
          + 'and background jobs; `all` also terminates token-scanned processes left outside the managed range.',
      },
      jobId: {
        type: 'string',
        description: '`job_kill`/`job_adopt`: the bound job id `stop --scope turn` listed in `boundWork`.',
      },
      provider: {
        type: 'string',
        description: '`start`/`append`/`prompt`: optional LLM provider id; requires `model`.',
      },
      model: {
        type: 'string',
        description: '`start`/`append`/`prompt`: optional model id; requires `provider`.',
      },
      reasoning_effort: {
        type: 'string',
        description: '`start`/`append`/`prompt`: optional adapter-owned reasoning effort; requires '
          + '`provider` and `model`.',
      },
      status: {
        type: 'string',
        enum: [...WORKSPACE_SESSION_STATUSES],
        description: 'Only list sessions in this status.',
      },
      cursor: {
        type: 'string',
        description: 'Cursor a previous page returned; omit for the first page.',
      },
      limit: {
        type: 'integer',
        description: 'Page size, 1 to 100; defaults to 20.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          workspace: { type: 'string' },
          scope: {
            type: 'object',
            additionalProperties: false,
            properties: {
              requested: { type: 'string' },
              resolved: { type: 'string', required: true },
              defaulted: { type: 'boolean', required: true },
            },
          },
          workspaces: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string', required: true },
                title: { type: 'string', required: true },
                role: { type: 'string', required: true, enum: ['agent', 'super'] },
                sessions: { type: 'integer', required: true },
              },
            },
          },
          items: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: sessionSummarySchema,
            },
          },
          session: {
            type: 'object',
            additionalProperties: false,
            properties: {
              ...sessionSummarySchema,
              recentProgress: {
                type: 'array',
                required: true,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    at: { type: 'string', required: true },
                    summary: { type: 'string', required: true },
                  },
                },
              },
              pendingInbox: { type: 'integer', required: true },
              artifactCount: { type: 'integer', required: true },
            },
          },
          nextCursor: { type: 'string' },
          decision: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string', required: true },
              judgment: { type: 'string', required: true, enum: ['approved', 'rejected', 'noted'] },
            },
          },
          stale: { type: 'boolean' },
          started: {
            type: 'object',
            additionalProperties: false,
            properties: {
              sessionId: { type: 'string', required: true },
              workspace: { type: 'string', required: true },
              cwd: { type: 'string', required: true },
              title: { type: 'string', required: true },
              titleRecorded: { type: 'boolean', required: true },
              admitted: { type: 'boolean', required: true },
            },
          },
          delivery: {
            type: 'object',
            additionalProperties: false,
            properties: {
              sessionId: { type: 'string', required: true },
              requested: { type: 'string', required: true, enum: ['queue', 'interrupt'] },
              used: { type: 'string', required: true, enum: ['queue', 'interrupt'] },
              accepted: { type: 'boolean', required: true },
              wasRunning: { type: 'boolean', required: true },
              fallback: { type: 'boolean' },
              unmeasured: { type: 'boolean' },
            },
          },
          stopped: {
            type: 'object',
            additionalProperties: false,
            properties: {
              sessionId: { type: 'string', required: true },
              scope: { type: 'string', required: true, enum: [...SESSION_STOP_SCOPES] },
              accepted: { type: 'boolean', required: true },
              wasRunning: { type: 'boolean', required: true },
              alreadyIdle: { type: 'boolean' },
              cancelledVia: { type: 'string', enum: ['controller', 'agent'] },
              boundWork: { type: 'array', required: true, items: stopWorkItemSchema },
              reaped: { type: 'array', required: true, items: stopWorkItemSchema },
              escaped: { type: 'array', required: true, items: stopWorkItemSchema },
            },
          },
          jobControl: {
            type: 'object',
            additionalProperties: false,
            properties: {
              sessionId: { type: 'string', required: true },
              jobId: { type: 'string', required: true },
              action: { type: 'string', required: true, enum: ['job_kill', 'job_adopt'] },
              outcome: { type: 'string', required: true, enum: ['killed', 'adopted'] },
              item: { ...stopWorkItemSchema, required: true },
            },
          },
          aborted: {
            type: 'object',
            additionalProperties: false,
            properties: {
              sessionId: { type: 'string', required: true },
              accepted: { type: 'boolean', required: true },
              resumed: { type: 'boolean', required: true },
            },
          },
          forked: {
            type: 'object',
            additionalProperties: false,
            properties: {
              sessionId: { type: 'string', required: true },
              forkedFrom: { type: 'string', required: true },
              atSeq: { type: 'integer' },
            },
          },
          archived: {
            type: 'object',
            additionalProperties: false,
            properties: {
              sessionId: { type: 'string', required: true },
              archived: { type: 'boolean', required: true },
            },
          },
          compacted: {
            type: 'object',
            additionalProperties: false,
            properties: {
              sessionId: { type: 'string', required: true },
              compacted: { type: 'boolean', required: true },
              shadowedTokens: { type: 'integer' },
              before: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  tokens: { type: 'integer' },
                  window: { type: 'integer' },
                  percent: { type: 'integer' },
                },
              },
              after: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  tokens: { type: 'integer' },
                  window: { type: 'integer' },
                  percent: { type: 'integer' },
                },
              },
            },
          },
          deleted: {
            type: 'object',
            additionalProperties: false,
            properties: {
              sessionId: { type: 'string', required: true },
              deleted: { type: 'boolean', required: true },
            },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderSessions(value) }],
    },
    async execute(args, exec) {
      const session = requireCallerSession(exec.agent?.session, 'workspace_sessions')
      const action = args.action
      if ((action === 'list' || action === 'get' || action === 'list_workspaces') && args.access !== undefined) {
        throw new ToolArgsError(['access is accepted only by run, start, append, and prompt'])
      }
      if (action === 'list_workspaces') {
        if (args.workspace !== undefined && args.workspace.trim() !== '') {
          throw new ToolArgsError(['workspace_sessions with action "list_workspaces" takes no workspace; it reads the registry index'])
        }
        const workspaces = [...workspaceDirectory(ctx).list()]
          .sort((left, right) => {
            const leftId = String(left.id)
            const rightId = String(right.id)
            if (leftId === rightId) return 0
            return leftId < rightId ? -1 : 1
          })
          .map(workspace => ({
            id: String(workspace.id),
            title: workspace.title,
            role: workspace.role,
            sessions: workspace.sessionIds.length,
          }))
        return { workspaces }
      }
      if (action === 'get') {
        if (args.sessionId === undefined || args.sessionId.trim() === '') {
          throw new ToolArgsError(['workspace_sessions with action "get" requires sessionId'])
        }
        const scope = await resolveWorkspace(ctx, session, 'sessions.get', args.workspace)
        return {
          workspace: String(scope.workspace.id),
          session: await describeSession(ctx, scope.workspace, args.sessionId, exec.signal),
        }
      }
      if (action === 'list') {
        const scope = await resolveWorkspace(ctx, session, 'sessions.list', args.workspace)
        const page = await listWorkspaceSessions(ctx, scope.workspace, args, exec.signal)
        return {
          workspace: String(scope.workspace.id),
          items: page.items,
          ...page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor },
        }
      }

      validateLifecycleArguments(action, args)
      const scope = await resolveWorkspace(ctx, session, `sessions.${action}`, args.workspace)
      requireLifecycleRole(exec.agent, action, scope.crossWorkspace)
      const workspace = scope.workspace
      const controller = requireSessionController(ctx)
      const signal = exec.signal
      const requestedDelivery: SessionDeliveryMode = args.delivery === 'interrupt' ? 'interrupt' : 'queue'
      const dispatchScope = scopeReportOf(args.workspace, workspace)

      if (action === 'start') {
        const model = modelChoiceOf(args)
        const task = args.task?.trim() ?? ''
        const text = composeNewSessionText(task, args.handover)
        const access = requiredAccess(args, action)
        const titleSeed = task || args.handover?.nextStep || text
        const reservation = await acquireDispatchReservation(
          ctx, workspace, action, args, undefined, args.title?.trim() || oneLine(titleSeed, 120),
        )
        try {
          await validateDispatchTask(ctx, workspace, args.taskId, text, signal)
          return await startDispatchedSession(
            ctx, controller, workspace, session, text, 'start', args, model, exec.agent, signal,
            titleSeed, dispatchScope, { access, reservation },
          )
        } catch (error: unknown) {
          await releaseDispatchReservation(ctx, reservation, '', 'dispatch failed')
          throw error
        }
      }

      if (action === 'run') {
        const text = (args.text?.trim() ?? '') || (args.task?.trim() ?? '')
        const model = modelChoiceOf(args)
        const access = requiredAccess(args, action)
        const explicit = args.sessionId?.trim() ?? ''
        // `run` starts a Session by default; only an explicit selector reuses an
        // existing one, and `new_session: true` merely states that default.
        const target = explicit === ''
          ? undefined
          : await appendTargetOf(controller, workspace, explicit, signal)
        if (target === undefined) {
          const firstTask = composeNewSessionText(text, args.handover)
          const titleSeed = text || args.handover?.nextStep || firstTask
          const reservation = await acquireDispatchReservation(
            ctx, workspace, action, args, undefined, args.title?.trim() || oneLine(titleSeed, 120),
          )
          try {
            await validateDispatchTask(ctx, workspace, args.taskId, firstTask, signal)
            await assertWorkspaceCapacity(ctx, controller, workspace, undefined, false, action, maxRunningSessions, signal)
            return await startDispatchedSession(
              ctx, controller, workspace, session, firstTask, 'run', args, model, exec.agent, signal,
              titleSeed, dispatchScope, { access, reservation },
            )
          } catch (error: unknown) {
            await releaseDispatchReservation(ctx, reservation, '', 'dispatch failed')
            throw error
          }
        }
        const sessionId = String(target.sessionId)
        const reservation = await acquireDispatchReservation(
          ctx, workspace, action, args, sessionId, args.title?.trim() || oneLine(text, 120),
        )
        try {
          await validateDispatchTask(ctx, workspace, args.taskId, text, signal)
          await assertWorkspaceCapacity(ctx, controller, workspace, sessionId, target.running, action, maxRunningSessions, signal)
          const reuse = await prepareSessionReuse(ctx, controller, sessionId, target.running, action, signal)
          await applySessionModel(controller, sessionId, model)
          const delivery = decideDelivery(requestedDelivery, target.running)
          const seqFrom = await lastSeqOf(ctx, sessionId)
          const attempt = await dispatchWithDecision(ctx, controller, workspace, session, {
            request: text,
            targetSessionId: sessionId,
            text,
            action,
            mode: delivery.used,
            ...args.taskId === undefined ? {} : { taskId: args.taskId },
            ...seqFrom === undefined ? {} : { seqFrom },
            role: exec.agent?.role ?? 'agent',
            signal,
          })
          if (attempt.admitted) {
            await bindDispatchAccess(ctx, workspace, {
              sessionId,
              taskId: args.taskId,
              access,
              reservation,
              wasRunning: target.running,
              deliveryMode: delivery.used,
            })
            await noteSessionDispatch(ctx, workspace, session, sessionId, exec.agent?.role, action)
          } else {
            await releaseDispatchReservation(ctx, reservation, sessionId, 'dispatch not admitted')
          }
          const dispatchLink = {
            decision: attempt.decision,
            targetSessionId: sessionId,
            ...args.taskId === undefined ? {} : { taskId: args.taskId },
          }
          const recorded = attempt.admitted
            ? await linkDispatchDecision(ctx, workspace, session, dispatchLink, signal)
            : {}
          return {
            workspace: String(workspace.id),
            scope: dispatchScope,
            delivery: deliveryOf(sessionId, requestedDelivery, delivery, target.running, attempt.admitted, reuse.measured),
            decision: { id: attempt.decision.id, judgment: attempt.decision.judgment },
            ...recorded,
          }
        } catch (error: unknown) {
          await releaseDispatchReservation(ctx, reservation, sessionId, 'dispatch failed')
          throw error
        }
      }

      if (action === 'append') {
        const text = requiredText(args.text, 'text', action)
        const access = requiredAccess(args, action)
        const target = await appendTargetOf(controller, workspace, args.sessionId, signal)
        const sessionId = String(target.sessionId)
        const reservation = await acquireDispatchReservation(
          ctx, workspace, action, args, sessionId, args.title?.trim() || oneLine(text, 120),
        )
        try {
          await assertWorkspaceCapacity(
            ctx, controller, workspace, sessionId, target.running, action, maxRunningSessions, signal,
          )
          return await deliverToSession(
            ctx, controller, workspace, session, sessionId, target.running,
            requestedDelivery, text, action, modelChoiceOf(args), exec.agent, signal,
            { access, reservation },
          )
        } catch (error: unknown) {
          await releaseDispatchReservation(ctx, reservation, sessionId, 'dispatch failed')
          throw error
        }
      }

      if (action === 'prompt') {
        const text = requiredText(args.text, 'text', action)
        const access = requiredAccess(args, action)
        const sessionId = requiredText(args.sessionId, 'sessionId', action).trim()
        const target = await listedSessionOf(controller, workspace, sessionId, signal)
        const reservation = await acquireDispatchReservation(
          ctx, workspace, action, args, sessionId, args.title?.trim() || oneLine(text, 120),
        )
        try {
          return await deliverToSession(
            ctx, controller, workspace, session, sessionId, target.running,
            requestedDelivery, text, action, modelChoiceOf(args), exec.agent, signal,
            { access, reservation },
          )
        } catch (error: unknown) {
          await releaseDispatchReservation(ctx, reservation, sessionId, 'dispatch failed')
          throw error
        }
      }

      if (action === 'stop') {
        const sessionId = requiredText(args.sessionId, 'sessionId', action).trim()
        const stopScope: SessionStopScope = args.scope ?? 'turn'
        const target = await listedSessionOf(controller, workspace, sessionId, signal)
        const activity = await sessionActivityOf(ctx, sessionId)
        const turnRunning = target.running || activity.some(item => item.kind === 'turn')
        const work = listStopWork(ctx, sessionId, activity)
        const previouslyBound = boundWork.list(sessionId)
        const preserved = dedupeWork([...work, ...previouslyBound])
        if (stopScope === 'turn') {
          if (!turnRunning && preserved.length === 0) {
            await releaseSessionReservation(ctx, String(workspace.id), sessionId, 'session stopped')
            return {
              workspace: String(workspace.id),
              stopped: {
                sessionId,
                scope: stopScope,
                accepted: false,
                wasRunning: target.running,
                alreadyIdle: true,
                boundWork: [],
                reaped: [],
                escaped: [],
              },
            }
          }
          const cancelledVia = turnRunning ? await cancelTurnOnly(ctx, controller, sessionId) : undefined
          const registered = boundWork.register(sessionId, preserved)
          await releaseSessionReservation(ctx, String(workspace.id), sessionId, 'session stopped')
          return {
            workspace: String(workspace.id),
            stopped: {
              sessionId,
              scope: stopScope,
              accepted: turnRunning || registered.length > 0,
              wasRunning: target.running,
              ...cancelledVia === undefined ? {} : { cancelledVia },
              boundWork: registered,
              reaped: [],
              escaped: [],
            },
          }
        }
        const hadOwnedWork = turnRunning || work.length > 0 || previouslyBound.length > 0
        if (stopScope === 'work' && !hadOwnedWork) {
          const escaped = await retainedEscaped(ctx, sessionId)
          await releaseSessionReservation(ctx, String(workspace.id), sessionId, 'session stopped')
          return {
            workspace: String(workspace.id),
            stopped: {
              sessionId,
              scope: stopScope,
              accepted: false,
              wasRunning: target.running,
              alreadyIdle: true,
              boundWork: [],
              reaped: [],
              escaped,
            },
          }
        }
        const reaped: StopWorkItem[] = preserved.map(item => ({ ...item, state: 'cancelled' }))
        if (hadOwnedWork) await cancelSession(controller, sessionId, 'stop')
        for (const item of previouslyBound) boundWork.remove(sessionId, item.kind, item.id)
        let escaped: StopWorkItem[]
        if (stopScope === 'work') {
          escaped = await retainedEscaped(ctx, sessionId)
        } else {
          escaped = await terminateEscaped(ctx, sessionId, stopKillGraceMs)
        }
        await releaseSessionReservation(ctx, String(workspace.id), sessionId, 'session stopped')
        return {
          workspace: String(workspace.id),
          stopped: {
            sessionId,
            scope: stopScope,
            accepted: hadOwnedWork || escaped.some(item => item.state !== 'survived'),
            wasRunning: target.running,
            ...hadOwnedWork ? { cancelledVia: 'controller' as const } : {},
            boundWork: [],
            reaped,
            escaped,
          },
        }
      }

      if (action === 'abort') {
        const text = requiredText(args.text, 'text', action)
        const sessionId = requiredText(args.sessionId, 'sessionId', action).trim()
        const target = await listedSessionOf(controller, workspace, sessionId, signal)
        if (!target.running) {
          throw new WorkspaceSessionError(
            `Session ${sessionId} is idle, so there is nothing to abort; use append or prompt to continue it`,
            'WORKSPACE_SESSION_INVALID',
          )
        }
        const reuse = await prepareSessionReuse(ctx, controller, sessionId, true, action, signal)
        await cancelSession(controller, sessionId, 'abort')
        const delivery = decideDelivery('queue', false)
        const admitted = await admit(controller, sessionId, delivery.used, text, action, deliveryHeader(workspace, exec.agent?.role ?? 'agent', String(session.id)), signal)
        if (admitted) await noteSessionDispatch(ctx, workspace, session, sessionId, exec.agent?.role, action)
        await releaseSessionReservation(ctx, String(workspace.id), sessionId, 'session aborted')
        return {
          workspace: String(workspace.id),
          aborted: { sessionId, accepted: true, resumed: admitted },
          delivery: deliveryOf(sessionId, 'queue', delivery, false, admitted, reuse.measured),
        }
      }

      if (action === 'fork') {
        const sessionId = requiredText(args.sessionId, 'sessionId', action).trim()
        requireWorkspaceMember(workspace, sessionId)
        if (typeof controller.fork !== 'function') {
          throw new WorkspaceSessionError('this deployment cannot branch a Session', 'WORKSPACE_SESSION_UNAVAILABLE')
        }
        let forked: { readonly sessionId: unknown }
        try {
          forked = await controller.fork({
            sessionId,
            ...(args.atSeq === undefined ? {} : { atSeq: args.atSeq }),
          })
        } catch (error: unknown) {
          throw new WorkspaceSessionError(`Session ${sessionId} could not be branched: ${messageOf(error)}`, 'WORKSPACE_SESSION_INVALID')
        }
        const forkedId = String(forked.sessionId)
        await noteRosterFork(ctx, workspace, forkedId, sessionId, actorOf(String(session.id)), new Date().toISOString())
        return {
          workspace: String(workspace.id),
          forked: {
            sessionId: forkedId,
            forkedFrom: sessionId,
            ...(args.atSeq === undefined ? {} : { atSeq: args.atSeq }),
          },
        }
      }

      if (action === 'archive') {
        const sessionId = requiredText(args.sessionId, 'sessionId', action).trim()
        requireWorkspaceMember(workspace, sessionId)
        const directory = workspaceDirectory(ctx)
        if (typeof directory.archiveSession !== 'function') {
          throw new WorkspaceSessionError('this deployment has no Session archive API', 'WORKSPACE_SESSION_UNAVAILABLE')
        }
        try {
          await directory.archiveSession(SessionId(sessionId), { stopActivity: true })
        } catch (error: unknown) {
          throw new WorkspaceSessionError(`Session ${sessionId} could not be archived: ${messageOf(error)}`, 'WORKSPACE_SESSION_INVALID')
        }
        await noteRosterArchive(ctx, workspace, sessionId, actorOf(String(session.id)))
        await releaseSessionReservation(ctx, String(workspace.id), sessionId, 'session archived', true)
        return { workspace: String(workspace.id), archived: { sessionId, archived: true } }
      }

      if (action === 'compact') {
        const sessionId = requiredText(args.sessionId, 'sessionId', action).trim()
        requireWorkspaceMember(workspace, sessionId)
        const outcome = await compactWorkspaceSession(ctx, controller, sessionId, signal)
        return {
          workspace: String(workspace.id),
          compacted: { sessionId, ...outcome },
        }
      }

      if (action === 'job_kill' || action === 'job_adopt') {
        const sessionId = requiredText(args.sessionId, 'sessionId', action).trim()
        const jobId = requiredText(args.jobId, 'jobId', action).trim()
        requireWorkspaceMember(workspace, sessionId)
        const bound = boundWork.list(sessionId).find(item => item.kind === 'job' && item.id === jobId)
        if (bound === undefined) {
          throw new WorkspaceSessionError(
            `job ${jobId} is not bound to a stopped turn of session ${sessionId}; bound work exists only for the `
            + 'bound-work window after workspace_sessions stop with scope "turn"',
            'WORKSPACE_SESSION_INVALID',
          )
        }
        if (action === 'job_kill') {
          const requested = boundWork.killItem(sessionId, bound, 'killed by workspace_sessions job_kill')
          boundWork.remove(sessionId, 'job', jobId)
          if (!requested) {
            throw new WorkspaceSessionError(
              `bound job ${jobId} of session ${sessionId} could not be killed: the job registry is unavailable or refused`,
              'WORKSPACE_SESSION_UNAVAILABLE',
            )
          }
          return {
            workspace: String(workspace.id),
            jobControl: {
              sessionId, jobId, action, outcome: 'killed' as const,
              item: { ...bound, state: 'killed' },
            },
          }
        }
        boundWork.adopt(sessionId, 'job', jobId)
        return {
          workspace: String(workspace.id),
          jobControl: { sessionId, jobId, action, outcome: 'adopted' as const, item: bound },
        }
      }

      const sessionId = requiredText(args.sessionId, 'sessionId', action).trim()
      const confirm = requiredText(args.confirm, 'confirm', action).trim()
      if (confirm !== sessionId) {
        throw new ToolArgsError([
          `workspace_sessions with action "delete" requires confirm to repeat the Session id exactly; got ${confirm}`,
        ])
      }
      if (String(session.id) === sessionId) {
        throw new WorkspaceSessionError('cannot delete the Session that is calling this tool', 'WORKSPACE_SESSION_INVALID')
      }
      requireWorkspaceMember(workspace, sessionId)
      if (typeof controller.delete !== 'function') {
        throw new WorkspaceSessionError(
          'this host exposes no Session delete API: a Session log can be hidden with archive, but the durable '
          + 'log survives and this tool will not fake a deletion',
          'WORKSPACE_SESSION_UNAVAILABLE',
        )
      }
      try {
        await controller.delete(sessionId)
      } catch (error: unknown) {
        throw new WorkspaceSessionError(`Session ${sessionId} could not be deleted: ${messageOf(error)}`, 'WORKSPACE_SESSION_INVALID')
      }
      await releaseSessionReservation(ctx, String(workspace.id), sessionId, 'session deleted', true)
      return { workspace: String(workspace.id), deleted: { sessionId, deleted: true } }
    },
  })
}

/**
 * Refuse a lifecycle write only when it crosses workspaces without the super agent.
 * A caller in the Session's workspace may write it; a cross-workspace write still
 * requires the super agent.
 * @param agent - the calling agent, when one is attached.
 * @param action - lifecycle action being attempted.
 * @param crossWorkspace - whether the call named another workspace.
 * @throws WorkspaceSessionError `WORKSPACE_SESSION_FORBIDDEN` for a cross-workspace caller that is not the super agent.
 */
function requireLifecycleRole(agent: Agent | undefined, action: WorkspaceSessionAction, crossWorkspace: boolean): void {
  if (!crossWorkspace) return
  if (agent?.role === 'super') return
  throw new WorkspaceSessionError(
    `workspace_sessions.${action} from another workspace requires the super agent; an agent may list, read, `
    + 'and write Sessions in its own workspace',
    'WORKSPACE_SESSION_FORBIDDEN',
  )
}

/**
 * Read the host Session controller when the deployment mounts one.
 * @param ctx - context that may carry `sessionController`.
 * @returns the controller when its create, prompt, and list verbs are present.
 */
function sessionControllerOf(ctx: Context): SessionControllerLike | undefined {
  const service = ctx.get('sessionController') as Partial<SessionControllerLike> | undefined
  if (service === undefined
    || typeof service.create !== 'function'
    || typeof service.prompt !== 'function'
    || typeof service.list !== 'function') {
    return undefined
  }
  return service as SessionControllerLike
}

/**
 * Require the host Session controller for a lifecycle action.
 * @param ctx - context that may carry `sessionController`.
 * @returns the controller.
 * @throws WorkspaceSessionError `WORKSPACE_SESSION_UNAVAILABLE` when no controller is mounted.
 */
function requireSessionController(ctx: Context): SessionControllerLike {
  const controller = sessionControllerOf(ctx)
  if (controller === undefined) {
    throw new WorkspaceSessionError(
      'this deployment has no Session controller, so a workspace Session cannot be changed',
      'WORKSPACE_SESSION_UNAVAILABLE',
    )
  }
  return controller
}

/**
 * Validate the action-specific and cross-field argument rules before any write.
 * @param action - lifecycle action being attempted.
 * @param args - the validated tool arguments.
 * @throws ToolArgsError naming every violation at once.
 */
function validateLifecycleArguments(action: WorkspaceSessionAction, args: LifecycleArguments): void {
  const violations: string[] = []
  const require = (field: string, value: string | undefined): void => {
    if (value === undefined || value.trim() === '') {
      violations.push(`workspace_sessions with action "${action}" requires ${field}`)
    }
  }
  const dispatchAction = action === 'run' || action === 'start' || action === 'append' || action === 'prompt'
  if (dispatchAction) {
    if (args.access === undefined) {
      violations.push(`workspace_sessions with action "${action}" requires access: "read" or "write" (explicit, no default)`)
    }
  } else if (args.access !== undefined) {
    violations.push('access is accepted only by run, start, append, and prompt')
  }
  switch (action) {
    case 'start':
      if (args.handover === undefined) require('task', args.task)
      break
    case 'run':
      // `run` starts when the workspace has no Session, so either `text` or `task` can carry the instruction.
      if (args.handover === undefined
        && (args.text === undefined || args.text.trim() === '')
        && (args.task === undefined || args.task.trim() === '')) {
        violations.push('workspace_sessions with action "run" requires text (or task for a new Session)')
      }
      break
    case 'append':
      // The selector is checked after the candidate list is read, so the refusal can name
      // every Session instead of only repeating that the field is missing.
      require('text', args.text)
      break
    case 'prompt':
    case 'abort':
      require('sessionId', args.sessionId)
      require('text', args.text)
      break
    case 'stop':
    case 'fork':
    case 'archive':
    case 'compact':
      require('sessionId', args.sessionId)
      break
    case 'delete':
      require('sessionId', args.sessionId)
      require('confirm', args.confirm)
      break
    case 'job_kill':
    case 'job_adopt':
      require('sessionId', args.sessionId)
      require('jobId', args.jobId)
      break
    default:
      break
  }
  if (args.delivery !== undefined && action !== 'append' && action !== 'prompt' && action !== 'run') {
    violations.push('delivery is accepted only by append, prompt, and run')
  }
  if (args.atSeq !== undefined && action !== 'fork') {
    violations.push('atSeq is accepted only by fork')
  }
  if (args.new_session !== undefined && action !== 'run') {
    violations.push('new_session is accepted only by run')
  }
  if (args.agentPreset !== undefined && action !== 'run' && action !== 'start') {
    violations.push('agentPreset is accepted only by run and start')
  }
  if (action === 'run' && args.agentPreset !== undefined && (args.sessionId?.trim() ?? '') !== '') {
    violations.push('run reuses the named Session and keeps its preset; omit sessionId to start a new Session '
      + 'under agentPreset')
  }
  if (args.taskId !== undefined && action !== 'run' && action !== 'start') {
    violations.push('taskId is accepted only by run and start')
  }
  if (args.handover !== undefined) {
    if (action !== 'run' && action !== 'start') {
      violations.push('handover is accepted only by run and start')
    } else if (action === 'run' && (args.sessionId?.trim() ?? '') !== '') {
      violations.push('run reuses the named Session; handover applies only to a new Session (omit sessionId)')
    } else {
      const handover = args.handover
      if (handover.completed.trim() === '') violations.push('handover.completed must state what is already finished')
      if (handover.state.trim() === '') violations.push('handover.state must state branch, HEAD, and uncommitted work')
      if (handover.nextStep.trim() === '') violations.push('handover.nextStep must state the first next step')
      if (handover.keyPaths.length === 0 || handover.keyPaths.some(path => path.trim() === '')) {
        violations.push('handover.keyPaths must name at least one non-blank path')
      }
      const hasOldSession = (handover.oldSessionId?.trim() ?? '') !== ''
      const hasWhatToCheck = (handover.whatToCheck?.trim() ?? '') !== ''
      if (hasOldSession !== hasWhatToCheck) {
        violations.push('handover oldSessionId and whatToCheck are supplied together')
      }
    }
  }
  if (args.scope !== undefined && action !== 'stop') {
    violations.push('scope is accepted only by stop')
  }
  if (args.jobId !== undefined && action !== 'job_kill' && action !== 'job_adopt') {
    violations.push('jobId is accepted only by job_kill and job_adopt')
  }
  if (action === 'run' && args.new_session === true && (args.sessionId?.trim() ?? '') !== '') {
    violations.push('run with new_session: true starts a fresh Session; omit sessionId')
  }
  if (args.provider !== undefined || args.model !== undefined || args.reasoning_effort !== undefined) {
    if (action !== 'start' && action !== 'append' && action !== 'prompt' && action !== 'run') {
      violations.push('provider, model, and reasoning_effort are accepted only by run, start, append, and prompt')
    }
  }
  if (violations.length > 0) throw new ToolArgsError(violations)
}

/**
 * Read one required non-blank argument.
 * @param value - the model-supplied value, when present.
 * @param field - argument name used in the refusal.
 * @param action - action being validated.
 * @returns the original text.
 * @throws ToolArgsError when the value is missing or blank.
 */
function requiredText(value: string | undefined, field: string, action: string): string {
  if (value === undefined || value.trim() === '') {
    throw new ToolArgsError([`workspace_sessions with action "${action}" requires ${field}`])
  }
  return value
}

/**
 * Read the explicit access declaration a dispatch action requires.
 * @param args - validated lifecycle arguments.
 * @param action - dispatch action being executed.
 * @returns the declared access.
 */
function requiredAccess(args: LifecycleArguments, action: WorkspaceSessionAction): DispatchAccess {
  if (args.access === undefined) {
    throw new ToolArgsError([
      `workspace_sessions with action "${action}" requires access: "read" or "write" (explicit, no default)`,
    ])
  }
  return args.access
}

/** One write reservation acquired for a dispatch in progress. */
interface AcquiredReservation {
  /** Registered workspace id that keys the reservation. */
  readonly workspaceId: string
  /** Canonical workspace root. */
  readonly root: string
  /** Fencing generation the binding must carry. */
  readonly generation: number
}

/**
 * Acquire the workspace-root write reservation before a write dispatch.
 * @param ctx - context carrying the reservation guard.
 * @param workspace - workspace the dispatch addresses.
 * @param action - dispatch action.
 * @param args - dispatch arguments supplying taskId and access.
 * @param sessionId - target Session, when known.
 * @param title - bounded dispatch title.
 * @returns the acquired reservation, or undefined for a read dispatch.
 * @throws WorkspaceSessionError `WORKSPACE_WRITE_RESERVED` with the holder facts on conflict.
 */
async function acquireDispatchReservation(
  ctx: Context,
  workspace: Workspace,
  action: WorkspaceSessionAction,
  args: LifecycleArguments,
  sessionId: string | undefined,
  title: string,
): Promise<AcquiredReservation | undefined> {
  if (args.access !== 'write') return undefined
  const guard = ctx.get('workspaceWriteReservations')
  if (guard === undefined) {
    throw new WorkspaceSessionError(
      'the write reservation guard is unavailable, so a write dispatch cannot be admitted',
      'WORKSPACE_SESSION_UNAVAILABLE',
    )
  }
  const outcome = await guard.acquire({
    workspaceId: String(workspace.id),
    root: workspaceMainDirectory(ctx, workspace),
    ...sessionId === undefined || sessionId === '' ? {} : { sessionId },
    ...title === '' ? {} : { title },
    ...args.taskId === undefined ? {} : { taskId: args.taskId },
    action,
  })
  if (!outcome.acquired) {
    throw new WorkspaceSessionError(
      [
        WORKSPACE_WRITE_RESERVED,
        `workspace: ${String(workspace.id)}`,
        `action: ${action}`,
        renderHolder(outcome.holder),
        'Nothing was delivered and no Session or task state changed. Do not start another writer: report the holder and wait for its report or completion notice, stop it, or ask the user.',
      ].join('\n'),
      WORKSPACE_WRITE_RESERVED,
    )
  }
  return { workspaceId: String(workspace.id), root: workspaceMainDirectory(ctx, workspace), generation: outcome.generation }
}

/**
 * Release a reservation acquired for a dispatch that failed or was not admitted.
 * @param ctx - context carrying the reservation guard and logger.
 * @param reservation - acquired reservation, when one exists.
 * @param sessionId - target Session, or empty when a new Session was never created.
 * @param reason - audit label.
 */
async function releaseDispatchReservation(
  ctx: Context,
  reservation: AcquiredReservation | undefined,
  sessionId: string,
  reason: string,
): Promise<void> {
  if (reservation === undefined) return
  const guard = ctx.get('workspaceWriteReservations')
  if (guard === undefined) return
  try {
    await guard.releaseForSession(reservation.workspaceId, sessionId, reason, { removeBinding: true })
  } catch (error: unknown) {
    ctx.logger.warn(
      'workspace-tools: releasing the dispatch reservation for %s failed: %s',
      sessionId,
      error instanceof Error ? error.message : String(error),
    )
  }
}

/**
 * Record the access binding of delivered dispatch work.
 * @param ctx - context carrying the reservation guard.
 * @param workspace - workspace the dispatch addressed.
 * @param request - target Session, task, access, reservation, and delivery facts.
 */
async function bindDispatchAccess(
  ctx: Context,
  workspace: Workspace,
  request: {
    readonly sessionId: string
    readonly taskId?: string | undefined
    readonly access: DispatchAccess
    readonly reservation?: AcquiredReservation | undefined
    readonly wasRunning: boolean
    readonly deliveryMode: 'queue' | 'interrupt'
  },
): Promise<void> {
  const guard = ctx.get('workspaceWriteReservations')
  if (guard === undefined) return
  await guard.bindAccess({
    workspaceId: String(workspace.id),
    root: workspaceMainDirectory(ctx, workspace),
    sessionId: request.sessionId,
    ...request.taskId === undefined ? {} : { taskId: request.taskId },
    access: request.access,
    ...request.access === 'write' && request.reservation !== undefined
      ? { generation: request.reservation.generation }
      : {},
    wasRunning: request.wasRunning,
    deliveryMode: request.deliveryMode,
  })
}

/**
 * Release a target Session's reservation after a lifecycle action.
 * @param ctx - context carrying the reservation guard and logger.
 * @param workspaceId - workspace root key.
 * @param sessionId - target Session.
 * @param reason - audit label.
 * @param removeBinding - whether the lifecycle action removed the Session from service.
 */
async function releaseSessionReservation(
  ctx: Context,
  workspaceId: string,
  sessionId: string,
  reason: string,
  removeBinding = false,
): Promise<void> {
  const guard = ctx.get('workspaceWriteReservations')
  if (guard === undefined) return
  try {
    await guard.releaseForSession(workspaceId, sessionId, reason, { removeBinding })
  } catch (error: unknown) {
    ctx.logger.warn(
      'workspace-tools: releasing the write reservation for %s failed: %s',
      sessionId,
      error instanceof Error ? error.message : String(error),
    )
  }
}

/**
 * Parse the optional model route.
 * @param args - the validated tool arguments.
 * @returns the route, or undefined when the caller named none.
 * @throws ToolArgsError when the three fields do not form one route.
 */
function modelChoiceOf(args: LifecycleArguments): SessionModelChoice | undefined {
  const provider = args.provider?.trim()
  const model = args.model?.trim()
  const reasoningEffort = args.reasoning_effort?.trim()
  if (provider === undefined && model === undefined && reasoningEffort === undefined) return undefined
  const violations: string[] = []
  if (provider === undefined || provider === '') violations.push('provider is required when model or reasoning_effort is supplied')
  if (model === undefined || model === '') violations.push('model is required when provider or reasoning_effort is supplied')
  if (reasoningEffort !== undefined && reasoningEffort === '') violations.push('reasoning_effort must be non-empty when supplied')
  if (reasoningEffort !== undefined && (provider === undefined || model === undefined)) {
    violations.push('reasoning_effort requires provider and model')
  }
  if (violations.length > 0) throw new ToolArgsError([...new Set(violations)])
  return {
    provider: provider as string,
    model: model as string,
    ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
  }
}

/**
 * Report the workspace a dispatch requested, the workspace it resolved to, and
 * whether the caller named none and defaulted to its own workspace.
 * @param requested - workspace id the caller named, when any.
 * @param workspace - resolved workspace.
 * @returns the scope report for a `run` or `start` result.
 */
function scopeReportOf(requested: string | undefined, workspace: Workspace): DispatchScope {
  const requestedId = requested?.trim()
  const named = requestedId !== undefined && requestedId !== ''
  return {
    ...named ? { requested: requestedId } : {},
    resolved: String(workspace.id),
    defaulted: !named,
  }
}

/**
 * Compose the first task of a new Session from its structured handover and any
 * free-form instruction text.
 * @param task - free-form instruction text, possibly blank for `start` with handover.
 * @param handover - structured handover, when the caller supplied one.
 * @returns the text the new Session receives first; `task` itself without a handover.
 */
function composeNewSessionText(task: string, handover: SessionHandover | undefined): string {
  const instruction = task.trim()
  if (handover === undefined) return instruction
  const lines = [
    'Handover:',
    `- Completed: ${handover.completed.trim()}`,
    `- State: ${handover.state.trim()}`,
    `- Key paths: ${handover.keyPaths.map(path => path.trim()).join(', ')}`,
    `- Next step: ${handover.nextStep.trim()}`,
  ]
  const oldSessionId = handover.oldSessionId?.trim() ?? ''
  if (oldSessionId !== '') {
    lines.push(`- Old Session: ${oldSessionId}`)
    lines.push(`- What to check there: ${handover.whatToCheck?.trim() ?? ''}`)
  }
  const block = lines.join('\n')
  return instruction === '' ? block : `${block}\n\nTask: ${instruction}`
}

/**
 * Normalize text for acceptance-point coverage comparison: Unicode composed,
 * case-folded, and whitespace-collapsed.
 * @param value - text to normalize.
 * @returns the normalized comparison form.
 */
function normalizedCoverageText(value: string): string {
  return value.normalize('NFC').toLowerCase().replace(/\s+/gu, ' ').trim()
}

/**
 * Validate a dispatch that names a workspace task: every acceptance point must
 * appear in the dispatched text.
 * @param ctx - context carrying the store.
 * @param workspace - workspace that owns the task.
 * @param taskId - task the dispatch names, when any.
 * @param text - instruction the new or reused Session receives.
 * @param signal - cancellation for the task read.
 * @throws WorkspaceSessionError when an acceptance point is uncovered.
 */
async function validateDispatchTask(
  ctx: Context,
  workspace: Workspace,
  taskId: string | undefined,
  text: string,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (taskId === undefined) return
  const stored = await readTask(ctx, workspace.id, taskId, signal)
  if (stored === undefined) return
  const task = stored.task
  const normalized = normalizedCoverageText(text)
  const uncovered = task.acceptance.filter(point =>
    normalizedCoverageText(point) !== '' && !normalized.includes(normalizedCoverageText(point)))
  if (uncovered.length > 0) {
    throw new WorkspaceSessionError(
      `the dispatch for task ${taskId} does not cover its acceptance point${uncovered.length > 1 ? 's' : ''}: `
      + `${uncovered.map(point => JSON.stringify(oneLine(point, 160))).join(', ')}. Include every acceptance `
      + 'point in the dispatched text, or record a revised task before dispatching.',
      'WORKSPACE_SESSION_INVALID',
    )
  }
}

/**
 * Apply a requested model route to a Session before its next turn.
 * @param controller - host Session controller.
 * @param sessionId - Session whose next turn is addressed.
 * @param choice - route the caller requested, when one was given.
 * @throws WorkspaceSessionError when the host has no selection API or rejects the route.
 */
async function applySessionModel(
  controller: SessionControllerLike,
  sessionId: string,
  choice: SessionModelChoice | undefined,
): Promise<void> {
  if (choice === undefined) return
  if (typeof controller.selectModel !== 'function') {
    throw new WorkspaceSessionError(
      `this host exposes no Session model-selection API, so the requested route for ${sessionId} cannot be applied`,
      'WORKSPACE_SESSION_UNAVAILABLE',
    )
  }
  try {
    await controller.selectModel({
      sessionId,
      provider: choice.provider,
      model: choice.model,
      ...(choice.reasoningEffort === undefined ? {} : { reasoningEffort: choice.reasoningEffort }),
    })
  } catch (error: unknown) {
    throw new WorkspaceSessionError(
      `the host rejected the model selection ${choice.provider}/${choice.model} for ${sessionId}: ${messageOf(error)}`,
      'WORKSPACE_SESSION_INVALID',
    )
  }
}

/**
 * Choose the delivery the host can actually honor. Only a running turn can be
 * steered, so an interrupt requested on an idle Session queues instead.
 * @param requested - what the caller asked for.
 * @param wasRunning - whether the Session was running at admission.
 * @returns the mode to use and whether it fell back.
 */
function decideDelivery(
  requested: SessionDeliveryMode,
  wasRunning: boolean,
): Readonly<{ used: SessionDeliveryMode; fallback: boolean }> {
  return {
    used: requested === 'interrupt' && wasRunning ? 'interrupt' : 'queue',
    fallback: requested === 'interrupt' && !wasRunning,
  }
}

/**
 * Project one admission fact into the result.
 * @param sessionId - receiving Session.
 * @param requested - what the caller asked for.
 * @param decision - the mode the host used and its fallback flag.
 * @param wasRunning - whether the Session was running at admission.
 * @param accepted - whether the host admitted the text.
 * @param measured - whether the dispatch gate could measure the target's context.
 * @returns the delivery record.
 */
function deliveryOf(
  sessionId: string,
  requested: SessionDeliveryMode,
  decision: Readonly<{ used: SessionDeliveryMode; fallback: boolean }>,
  wasRunning: boolean,
  accepted: boolean,
  measured: boolean,
): SessionDelivery {
  return {
    sessionId,
    requested,
    used: decision.used,
    accepted,
    wasRunning,
    ...(decision.fallback ? { fallback: true } : {}),
    ...(measured ? {} : { unmeasured: true }),
  }
}

/**
 * Admit one text instruction through the host controller.
 * @param controller - host Session controller.
 * @param sessionId - receiving Session.
 * @param used - delivery mode to use.
 * @param text - instruction text.
 * @param action - lifecycle action, for the refusal message.
 * @param signal - cancellation for the admission.
 * @returns whether the host accepted the text.
 * @throws WorkspaceSessionError when the host refuses the admission.
 */
async function admit(
  controller: SessionControllerLike,
  sessionId: string,
  used: SessionDeliveryMode,
  text: string,
  action: WorkspaceSessionAction,
  header: string,
  signal: AbortSignal,
): Promise<boolean> {
  try {
    const admitted = await controller.prompt({
      requestId: `workspace-session-${action}-${randomUUID()}`,
      sessionId,
      mode: used === 'interrupt' ? 'steer' : 'queue',
      content: [{ type: 'text', text: header }, { type: 'text', text }],
    }, signal)
    return admitted.accepted
  } catch (error: unknown) {
    throw new WorkspaceSessionError(`the instruction could not be admitted to Session ${sessionId}: ${messageOf(error)}`, 'WORKSPACE_SESSION_INVALID')
  }
}

/**
 * Render the sender header a `workspace_sessions` delivery starts with.
 * @param workspace - workspace the delivery was made from.
 * @param role - sender's role.
 * @param sourceSessionId - dispatcher Session.
 * @returns the header line.
 */
function deliveryHeader(workspace: Workspace, role: AgentRole, sourceSessionId: string): string {
  return `[workspace_session] from ${role} ${sourceSessionId} in ${workspace.title} (${String(workspace.id)})\n`
    + `reply to ${sourceSessionId} with workspace_message_send`
}

/**
 * Record one admitted delivery's cross-workspace relation, so the receiving
 * Session can reply through the header without a pre-created task. A
 * same-workspace delivery records nothing because it is always replyable.
 * @param ctx - context carrying the store and registry.
 * @param targetWorkspace - workspace that received the delivery.
 * @param caller - Session that dispatched.
 * @param targetSessionId - Session the delivery reached.
 * @param role - sender's role, when known.
 * @param action - lifecycle action that delivered.
 */
/**
 * Create a new Session in the workspace, dispatch its first turn through the
 * decision ledger, and assemble the result with the started Session summary.
 * @param ctx - context carrying the store, ledger, and roster.
 * @param controller - host Session controller.
 * @param workspace - workspace the Session belongs to.
 * @param caller - dispatching Session.
 * @param text - instruction the new Session receives.
 * @param action - `start` or `run`, recorded with the dispatch decision.
 * @param args - lifecycle arguments supplying title, agent preset, and task id.
 * @param model - model route the caller requested, when any.
 * @param agent - calling agent, whose role the dispatch records.
 * @param signal - cancellation for the ledger write, delivery, and link.
 * @param dispatch - declared access and the write reservation acquired before creation.
 * @returns the workspace result with `started` and the recorded decision.
 */
async function startDispatchedSession(
  ctx: Context,
  controller: SessionControllerLike,
  workspace: Workspace,
  caller: Session,
  text: string,
  action: 'run' | 'start',
  args: { readonly title?: string; readonly agentPreset?: string; readonly taskId?: string },
  model: SessionModelChoice | undefined,
  agent: Agent | undefined,
  signal: AbortSignal,
  titleSeed: string,
  scope: DispatchScope,
  dispatch: { readonly access: DispatchAccess; readonly reservation?: AcquiredReservation | undefined },
) {
  let sessionId = ''
  try {
    const created = await createWorkspaceSession(ctx, controller, workspace, caller, {
      task: text,
      titleSeed,
      ...args.title === undefined ? {} : { title: args.title },
      ...model === undefined ? {} : { model },
      ...args.agentPreset === undefined ? {} : { agentPreset: args.agentPreset },
      signal,
    })
    sessionId = created.sessionId
    if (dispatch.reservation !== undefined) {
      const guard = ctx.get('workspaceWriteReservations')
      if (guard !== undefined) {
        await guard.bindSession({
          workspaceId: dispatch.reservation.workspaceId,
          generation: dispatch.reservation.generation,
          sessionId,
          sessionTitle: created.title,
        })
      }
    }
    const attempt = await dispatchWithDecision(ctx, controller, workspace, caller, {
      request: text,
      targetSessionId: sessionId,
      text,
      action,
      mode: 'queue',
      ...args.taskId === undefined ? {} : { taskId: args.taskId },
      role: agent?.role ?? 'agent',
      signal,
    })
    if (attempt.admitted) {
      await bindDispatchAccess(ctx, workspace, {
        sessionId,
        taskId: args.taskId,
        access: dispatch.access,
        reservation: dispatch.reservation,
        wasRunning: false,
        deliveryMode: 'queue',
      })
      await noteSessionDispatch(ctx, workspace, caller, sessionId, agent?.role, action)
    } else {
      await releaseDispatchReservation(ctx, dispatch.reservation, sessionId, 'first task not admitted')
    }
    const dispatchLink = {
      decision: attempt.decision,
      targetSessionId: sessionId,
      ...args.taskId === undefined ? {} : { taskId: args.taskId },
    }
    const recorded = attempt.admitted
      ? await linkDispatchDecision(ctx, workspace, caller, dispatchLink, signal)
      : {}
    const started: StartedSession = {
      sessionId,
      workspace: String(workspace.id),
      cwd: workspaceMainDirectory(ctx, workspace),
      title: created.title,
      titleRecorded: created.titleRecorded,
      admitted: attempt.admitted,
    }
    return {
      workspace: String(workspace.id),
      scope,
      started,
      decision: { id: attempt.decision.id, judgment: attempt.decision.judgment },
      ...recorded,
    }
  } catch (error: unknown) {
    await releaseDispatchReservation(ctx, dispatch.reservation, sessionId, 'dispatch failed')
    throw error
  }
}

/**
 * Apply the model route and deliver one instruction to an existing Session.
 * @param ctx - context carrying the store, token meter, and roster.
 * @param controller - host Session controller.
 * @param workspace - workspace that owns the target Session.
 * @param caller - dispatching Session.
 * @param sessionId - target Session.
 * @param running - whether the target was running at admission.
 * @param requestedDelivery - delivery mode the caller asked for.
 * @param text - instruction to deliver.
 * @param action - lifecycle action recorded with the dispatch.
 * @param model - model route the caller requested, when any.
 * @param agent - calling agent, whose role the dispatch records.
 * @param signal - cancellation for the admission.
 * @param dispatch - declared access and the write reservation acquired before delivery.
 * @returns the workspace result with `delivery`.
 */
async function deliverToSession(
  ctx: Context,
  controller: SessionControllerLike,
  workspace: Workspace,
  caller: Session,
  sessionId: string,
  running: boolean,
  requestedDelivery: SessionDeliveryMode,
  text: string,
  action: WorkspaceSessionAction,
  model: SessionModelChoice | undefined,
  agent: Agent | undefined,
  signal: AbortSignal,
  dispatch: {
    readonly access: DispatchAccess
    readonly reservation?: AcquiredReservation | undefined
    readonly taskId?: string | undefined
  },
) {
  const reuse = await prepareSessionReuse(ctx, controller, sessionId, running, action, signal)
  await applySessionModel(controller, sessionId, model)
  const delivery = decideDelivery(requestedDelivery, running)
  const admitted = await admit(controller, sessionId, delivery.used, text, action, deliveryHeader(workspace, agent?.role ?? 'agent', String(caller.id)), signal)
  if (admitted) {
    await bindDispatchAccess(ctx, workspace, {
      sessionId,
      taskId: dispatch.taskId,
      access: dispatch.access,
      reservation: dispatch.reservation,
      wasRunning: running,
      deliveryMode: delivery.used,
    })
    await noteSessionDispatch(ctx, workspace, caller, sessionId, agent?.role, action)
  } else {
    await releaseDispatchReservation(ctx, dispatch.reservation, sessionId, 'dispatch not admitted')
  }
  return {
    workspace: String(workspace.id),
    delivery: deliveryOf(sessionId, requestedDelivery, delivery, running, admitted, reuse.measured),
  }
}

async function noteSessionDispatch(
  ctx: Context,
  targetWorkspace: Workspace,
  caller: Session,
  targetSessionId: string,
  role: AgentRole | undefined,
  action: WorkspaceSessionAction,
): Promise<void> {
  await noteDispatch(ctx, targetWorkspace, {
    sourceSessionId: String(caller.id),
    targetSessionId,
    action,
    ...role === undefined ? {} : { sourceRole: role },
  })
}

/** What linking one dispatch to its task wrote to the case card. */
interface DispatchRecord {
  /** Whether the task's state version lagged the current case card. */
  readonly stale?: boolean
}

/**
 * Last event seq one Session log reached.
 * @param ctx - context carrying session-query.
 * @param sessionId - Session whose log is read.
 * @returns the seq, or undefined when the log cannot be observed.
 */
async function lastSeqOf(ctx: Context, sessionId: string): Promise<number | undefined> {
  try {
    using observation = await ctx.sessionQuery.observeSession(SessionId(sessionId), { projectionMode: 'none' })
    return (await observation.data.readEvents()).at(-1)?.seq
  } catch (error: unknown) {
    ctx.logger.debug(
      'workspace-tools: could not observe %s for the decision pointer: %s',
      sessionId,
      error instanceof Error ? error.message : String(error),
    )
    return undefined
  }
}

/**
 * Latest turn the dispatching Session's log recorded.
 *
 * The row records it so a reader can ask "what did this Session decide at this
 * turn" without replaying the log. A log that cannot be observed costs the row
 * this one field and is logged at debug: the dispatch itself does not depend on
 * it, and refusing a dispatch over missing metadata would be the larger harm.
 * @param ctx - context carrying session-query and the logger.
 * @param caller - Session the dispatch comes from.
 * @param signal - cancellation for the observation.
 * @returns the turn number, or undefined when the log records no turn.
 */
async function dispatcherTurnOf(ctx: Context, caller: Session, signal: AbortSignal): Promise<number | undefined> {
  try {
    return await currentTurnOf(ctx, caller, signal)
  } catch (error: unknown) {
    ctx.logger.debug(
      'workspace-tools: could not read the dispatcher turn of %s for the decision row: %s',
      String(caller.id),
      error instanceof Error ? error.message : String(error),
    )
    return undefined
  }
}


/** The ledger fields a dispatch records, shared by its decision and failure rows. */
function dispatchRecordOf(
  caller: Session,
  input: {
    readonly request: string
    readonly targetSessionId: string
    readonly taskId?: string | undefined
    readonly seqFrom?: number | undefined
    readonly dispatcherTurn?: number | undefined
  },
): DispatchDecisionInput {
  return {
    request: input.request,
    targetSessionId: input.targetSessionId,
    dispatcherSessionId: String(caller.id),
    ...input.taskId === undefined ? {} : { taskId: input.taskId },
    ...input.seqFrom === undefined ? {} : { seqFrom: input.seqFrom },
    ...input.dispatcherTurn === undefined ? {} : { dispatcherTurn: input.dispatcherTurn },
  }
}

/**
 * Append the decision row a dispatch is authorized by, before anything is delivered.
 *
 * A dispatch without a recorded decision is not dispatched at all, so the refusal
 * names the ledger path and the store error instead of silently delivering text
 * that no row accounts for.
 * @param ctx - context carrying the store and registry.
 * @param workspace - workspace the dispatch goes into.
 * @param caller - Session that dispatches.
 * @param input - the request, target Session, optional task, and observed seq.
 * @param signal - cancellation for the store write.
 * @returns the appended row.
 * @throws WorkspaceSessionError `WORKSPACE_SESSION_DECISION_UNRECORDED` when the ledger rejects the row.
 */
async function recordDecisionOrFail(
  ctx: Context,
  workspace: Workspace,
  caller: Session,
  input: {
    readonly request: string
    readonly targetSessionId: string
    readonly taskId?: string | undefined
    readonly seqFrom?: number | undefined
    readonly dispatcherTurn?: number | undefined
  },
  signal: AbortSignal | undefined,
): Promise<DecisionRecord> {
  try {
    return await recordDispatchDecision(
      ctx,
      String(workspace.id),
      dispatchRecordOf(caller, input),
      { session: caller, ...signal === undefined ? {} : { signal } },
    )
  } catch (error: unknown) {
    throw new WorkspaceSessionError(
      `the dispatch to ${input.targetSessionId} was refused before delivery: its decision row could not be `
      + `appended to ${decisionLogPath(workspace.id)} (${messageOf(error)}). Nothing was delivered; `
      + 'retry once the store accepts writes, because a dispatch with no recorded decision is not made.',
      'WORKSPACE_SESSION_DECISION_UNRECORDED',
    )
  }
}

/**
 * Append the outcome row of a dispatch whose text was not delivered.
 *
 * The pending row written before the attempt stays as written; the failure is a
 * second append-only line. A failed append is logged, because the delivery
 * failure the caller already sees is the more useful report.
 * @param ctx - context carrying the store.
 * @param workspace - workspace whose ledger is appended.
 * @param caller - Session that dispatched.
 * @param input - the request, target Session, optional task, and observed seq.
 * @param signal - cancellation for the store write.
 */
async function noteDispatchFailure(
  ctx: Context,
  workspace: Workspace,
  caller: Session,
  input: {
    readonly request: string
    readonly targetSessionId: string
    readonly taskId?: string | undefined
    readonly seqFrom?: number | undefined
    readonly dispatcherTurn?: number | undefined
  },
  signal: AbortSignal | undefined,
): Promise<void> {
  try {
    await recordFailedDispatch(
      ctx,
      String(workspace.id),
      dispatchRecordOf(caller, input),
      { session: caller, ...signal === undefined ? {} : { signal } },
    )
  } catch (error: unknown) {
    ctx.logger.warn(
      'workspace-tools: the failed-dispatch row for workspace %s was not recorded: %s',
      String(workspace.id),
      messageOf(error),
    )
  }
}

/**
 * Link one delivered dispatch to its task: append the decision id to the task,
 * refresh its case card, and report whether the task's state version lagged.
 *
 * Best effort by design: the dispatch already happened, so a failure here is
 * logged rather than reported as a refused dispatch.
 * @param ctx - context carrying the store.
 * @param workspace - workspace the dispatch went into.
 * @param caller - Session that dispatched.
 * @param input - the recorded decision, its target Session, and its task.
 * @param signal - cancellation for the store reads and writes.
 * @returns the stale marker.
 */
async function linkDispatchDecision(
  ctx: Context,
  workspace: Workspace,
  caller: Session,
  input: {
    readonly decision: DecisionRecord
    readonly targetSessionId: string
    readonly taskId?: string | undefined
  },
  signal: AbortSignal | undefined,
): Promise<DispatchRecord> {
  try {
    if (input.taskId === undefined) return {}
    const stored = await readTask(ctx, workspace.id, input.taskId, signal)
    if (stored === undefined) return {}
    const current = await readCaseVersion(ctx, String(workspace.id), input.taskId, signal)
    const stale = isStateStale(stored.task.stateVersion, current)
    const decisions = [...new Set([...(stored.task.decisions ?? []), input.decision.id])]
    const version = await writeCaseState(ctx, String(workspace.id), {
      taskId: input.taskId,
      request: stored.task.goal,
      judgment: input.decision.judgment,
      target: input.targetSessionId,
      status: stored.task.status,
      next: stored.task.note ?? 'execute the dispatched task',
      decisions,
      updatedAt: input.decision.at,
    }, { session: caller, ...signal === undefined ? {} : { signal } })
    const next: TaskRecord = {
      ...stored.task,
      decisions,
      stateVersion: version,
      stateStale: stale,
      updatedAt: input.decision.at,
    }
    await writeTask(ctx, workspace.id, next, {
      ...stored.version === undefined ? {} : { expected: stored.version },
      session: caller,
    })
    return stale ? { stale: true } : {}
  } catch (error: unknown) {
    ctx.logger.warn(
      'workspace-tools: linking the decision to the task in workspace %s failed: %s',
      String(workspace.id),
      error instanceof Error ? error.message : String(error),
    )
    return {}
  }
}

/** One dispatch attempt: the row written first and whether the text was admitted. */
interface DispatchAttempt {
  /** Row the ledger appended before the delivery attempt. */
  readonly decision: DecisionRecord
  /** Whether the host admitted the text. */
  readonly admitted: boolean
}

/**
 * Record a dispatch decision, then deliver its text.
 *
 * The row is appended first, so a dispatch whose ledger write fails never
 * delivers anything. A delivery that throws or is not admitted appends an outcome
 * row and leaves the pending row in place.
 * @param ctx - context carrying the store.
 * @param controller - host Session controller.
 * @param workspace - workspace the dispatch goes into.
 * @param caller - Session that dispatches, named in the delivery header.
 * @param input - request text, target Session, delivery mode, role, and cancellation.
 * @returns the recorded row and the admission result.
 * @throws WorkspaceSessionError when the row cannot be written or the host refuses the delivery.
 */
async function dispatchWithDecision(
  ctx: Context,
  controller: SessionControllerLike,
  workspace: Workspace,
  caller: Session,
  input: {
    readonly request: string
    readonly targetSessionId: string
    readonly text: string
    readonly action: 'run' | 'start'
    readonly mode: SessionDeliveryMode
    readonly taskId?: string | undefined
    readonly seqFrom?: number | undefined
    readonly role: AgentRole
    readonly signal: AbortSignal
  },
): Promise<DispatchAttempt> {
  const dispatcherTurn = await dispatcherTurnOf(ctx, caller, input.signal)
  const record = {
    request: input.request,
    targetSessionId: input.targetSessionId,
    ...input.taskId === undefined ? {} : { taskId: input.taskId },
    ...input.seqFrom === undefined ? {} : { seqFrom: input.seqFrom },
    ...dispatcherTurn === undefined ? {} : { dispatcherTurn },
  }
  const decision = await recordDecisionOrFail(ctx, workspace, caller, record, input.signal)
  let admitted: boolean
  try {
    admitted = await admit(
      controller,
      input.targetSessionId,
      input.mode,
      input.text,
      input.action,
      deliveryHeader(workspace, input.role, String(caller.id)),
      input.signal,
    )
  } catch (error: unknown) {
    await noteDispatchFailure(ctx, workspace, caller, record, input.signal)
    throw error
  }
  if (!admitted) await noteDispatchFailure(ctx, workspace, caller, record, input.signal)
  return { decision, admitted }
}

/**
 * Cancel one Session's running turn through the host controller.
 * @param controller - host Session controller.
 * @param sessionId - Session whose turn is cancelled.
 * @param action - lifecycle action, for the refusal message.
 * @throws WorkspaceSessionError when the host exposes no cancel or refuses it.
 */
async function cancelSession(
  controller: SessionControllerLike,
  sessionId: string,
  action: 'stop' | 'abort',
): Promise<void> {
  if (typeof controller.cancel !== 'function') {
    throw new WorkspaceSessionError(
      `this host exposes no Session cancel, so ${action} cannot cut off the running turn`,
      'WORKSPACE_SESSION_UNAVAILABLE',
    )
  }
  try {
    await controller.cancel({ sessionId })
  } catch (error: unknown) {
    throw new WorkspaceSessionError(`the ${action} of Session ${sessionId} was refused: ${messageOf(error)}`, 'WORKSPACE_SESSION_INVALID')
  }
}

/** One activity family as `workspace/session-activity` reports it. */
interface SessionActivityLike {
  /** Family key: `turn`, `subagent`, `job`, or another provider's key. */
  readonly kind: string
  /** Per-item identities when the family carries them. */
  readonly items?: readonly { readonly id: string; readonly label?: string }[]
}

/** The slice of `ctx.jobs` stop lists and kills through. */
interface JobsRegistryStopLike {
  /**
   * List jobs owned by one Session.
   * @param caller - owning Session id.
   * @returns job projections.
   */
  list(caller?: SessionId): readonly {
    readonly id: string
    readonly owner?: SessionId
    readonly kind: string
    readonly label: string
    readonly status: string
  }[]
}

/** The slice of `ctx.agents` the turn-only stop uses. */
interface AgentsRegistryStopLike {
  /**
   * Resolve one live Agent.
   * @param id - Session id.
   * @returns the Agent when live.
   */
  get(id: SessionId): {
    readonly status?: string
    cancel(cause: { readonly kind: 'hook'; readonly reason: string }, options?: { readonly keepInbox?: boolean }): void
  } | undefined
}

/**
 * Ask every composed activity provider what one Session still runs.
 * @param ctx - context whose composed providers answer the activity waterfall.
 * @param sessionId - Session whose activity is asked.
 * @returns the reported activity families.
 */
function sessionActivityOf(ctx: Context, sessionId: string): Promise<readonly SessionActivityLike[]> {
  return ctx.waterfall(
    'workspace/session-activity',
    { sessionId: SessionId(sessionId) },
    () => Promise.resolve([]),
  )
}

/**
 * List jobs and subagents one Session owns that are still running.
 * @param ctx - context carrying the optional job registry.
 * @param sessionId - owning Session.
 * @param activity - activity families already read for the Session.
 * @returns running work items, jobs before subagents.
 */
function listStopWork(
  ctx: Context,
  sessionId: string,
  activity: readonly SessionActivityLike[],
): StopWorkItem[] {
  const items: StopWorkItem[] = []
  const seen = new Set<string>()
  const jobs = ctx.get('jobs') as JobsRegistryStopLike | undefined
  if (jobs !== undefined) {
    for (const job of jobs.list(SessionId(sessionId))) {
      if (job.owner !== undefined && String(job.owner) !== sessionId) continue
      if (job.status !== 'running' && job.status !== 'stopping') continue
      const key = `job:${job.id}`
      if (seen.has(key)) continue
      seen.add(key)
      items.push({ kind: 'job', id: job.id, label: job.label, state: job.status })
    }
  }
  for (const family of activity) {
    if (family.kind !== 'job' && family.kind !== 'subagent') continue
    const entries = family.items ?? []
    if (entries.length === 0) {
      const kind = family.kind === 'job' ? 'job' as const : 'subagent' as const
      const key = `${kind}:${kind}`
      if (!seen.has(key)) {
        seen.add(key)
        items.push({ kind, id: kind, state: 'running' })
      }
      continue
    }
    for (const entry of entries) {
      const kind = family.kind === 'job' ? 'job' as const : 'subagent' as const
      const key = `${kind}:${entry.id}`
      if (seen.has(key)) continue
      seen.add(key)
      items.push({
        kind,
        id: entry.id,
        ...entry.label === undefined ? {} : { label: entry.label },
        state: 'running',
      })
    }
  }
  return items
}

/**
 * Keep one entry per work identity, jobs and subagents separately.
 * @param items - work items in any order.
 * @returns deduplicated work items.
 */
function dedupeWork(items: readonly StopWorkItem[]): StopWorkItem[] {
  const seen = new Set<string>()
  const result: StopWorkItem[] = []
  for (const item of items) {
    const key = `${item.kind}:${item.id}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(item)
  }
  return result
}

/**
 * Cancel only the running turn, leaving owned jobs and subagents alive.
 * A live Agent is cancelled with a hook cause, which the job and subagent
 * cancellation scopes leave alone; without a live Agent the host controller is
 * the only cancel path available.
 * @param ctx - context carrying the optional Agent registry.
 * @param controller - host Session controller.
 * @param sessionId - Session whose turn is cancelled.
 * @returns which channel carried the cancel.
 */
async function cancelTurnOnly(
  ctx: Context,
  controller: SessionControllerLike,
  sessionId: string,
): Promise<'controller' | 'agent'> {
  const agents = ctx.get('agents') as AgentsRegistryStopLike | undefined
  const agent = agents?.get(SessionId(sessionId))
  if (agent !== undefined && agent.status === 'running') {
    agent.cancel({ kind: 'hook', reason: 'workspace_sessions stop (scope: turn)' }, { keepInbox: true })
    return 'agent'
  }
  await cancelSession(controller, sessionId, 'stop')
  return 'controller'
}

/**
 * Token-scanned processes left alive by a `work` stop: they are kept and named.
 * @param ctx - plugin context for the unsupported-platform log.
 * @param sessionId - Session whose token prefix is scanned.
 * @returns escaped process items, or an empty list when the platform cannot scan.
 */
async function retainedEscaped(ctx: Context, sessionId: string): Promise<StopWorkItem[]> {
  const scan = await scanTokenProcesses(`${sessionId}/`, 'prefix')
  if (!scan.supported) {
    ctx.logger.warn(
      'workspace-tools: session process token scan is unavailable for %s: %s',
      sessionId,
      scan.reason ?? 'unsupported platform',
    )
    return []
  }
  return scan.pids.map(pid => ({ kind: 'process', id: String(pid), pid, state: 'retained' }))
}

/**
 * Terminate every token-scanned process of one Session: SIGTERM, then SIGKILL.
 * @param ctx - plugin context for the unsupported-platform log.
 * @param sessionId - Session whose token prefix is scanned.
 * @param graceMs - grace period between signals.
 * @returns escaped process items with their outcome.
 */
async function terminateEscaped(ctx: Context, sessionId: string, graceMs: number): Promise<StopWorkItem[]> {
  const result = await terminateTokenProcesses(`${sessionId}/`, 'prefix', graceMs)
  if (!result.supported) {
    ctx.logger.warn(
      'workspace-tools: session process token scan is unavailable for %s: %s',
      sessionId,
      result.reason ?? 'unsupported platform',
    )
    return []
  }
  return result.processes.map(entry => ({
    kind: 'process',
    id: String(entry.pid),
    ...entry.label === undefined ? {} : { label: entry.label },
    pid: entry.pid,
    state: entry.outcome,
  }))
}

/**
 * Refuse `run`/`append` that would exceed the workspace's simultaneous running-Session limit.
 * The refusal lists the running Sessions and the disposition options instead of
 * admitting work that would silently pile up.
 * @param ctx - context for the refusal message.
 * @param controller - host Session controller.
 * @param workspace - workspace whose running Sessions are counted.
 * @param targetSessionId - Session the action addresses, when reusing one.
 * @param targetRunning - whether that target is already running (no new Session is added).
 * @param action - lifecycle action being attempted.
 * @param maxRunningSessions - configured per-workspace limit.
 * @param signal - cancellation for the list read.
 * @throws WorkspaceSessionError `WORKSPACE_PILEUP` when the limit is reached.
 */
async function assertWorkspaceCapacity(
  ctx: Context,
  controller: SessionControllerLike,
  workspace: Workspace,
  targetSessionId: string | undefined,
  targetRunning: boolean,
  action: string,
  maxRunningSessions: number,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (targetRunning) return
  const listed = await listControllerSessions(controller, signal)
  const members = new Set(workspace.sessionIds.map(id => String(id)))
  const running = listed.items
    .filter(item => members.has(String(item.sessionId)) && item.running && String(item.sessionId) !== targetSessionId)
    .map(item => String(item.sessionId))
  if (running.length < maxRunningSessions) return
  ctx.logger.info(
    'workspace-tools: %s refused in workspace %s with %d running Sessions (limit %d)',
    action,
    String(workspace.id),
    running.length,
    maxRunningSessions,
  )
  throw new WorkspaceSessionError(
    `WORKSPACE_PILEUP: workspace ${String(workspace.id)} already has ${String(running.length)} running `
    + `Session${running.length === 1 ? '' : 's'} (maxRunningSessions=${String(maxRunningSessions)}), so ${action} `
    + 'is refused instead of silently piling up. Options: wait for one of '
    + `${running.join(', ')} to finish and retry; stop one with workspace_sessions action "stop" (scope "turn" `
    + 'keeps its bound work, "work" also cancels owned jobs/subagents, "all" also terminates escaped processes); '
    + 'or send it as a queued workspace_message once a slot is free.',
    'WORKSPACE_PILEUP',
  )
}

/**
 * List the host's visible Sessions with a readable failure.
 * @param controller - host Session controller.
 * @param signal - cancellation for the read.
 * @returns the Session rows.
 * @throws WorkspaceSessionError when the host cannot list Sessions.
 */
async function listControllerSessions(
  controller: SessionControllerLike,
  signal: AbortSignal | undefined,
): Promise<{ readonly items: readonly SessionSummaryLike[] }> {
  try {
    return await controller.list({}, signal)
  } catch (error: unknown) {
    throw new WorkspaceSessionError(`the Session list could not be read: ${messageOf(error)}`, 'WORKSPACE_SESSION_UNAVAILABLE')
  }
}

/**
 * Require one Session id to belong to the resolved workspace.
 * @param workspace - resolved workspace.
 * @param sessionId - target Session.
 * @throws WorkspaceRecordError `WORKSPACE_RECORD_NOT_FOUND` when the workspace does not account for it.
 */
function requireWorkspaceMember(workspace: Workspace, sessionId: string): void {
  if (workspace.sessionIds.some(id => String(id) === sessionId)) return
  throw new WorkspaceRecordError(
    `session ${sessionId} is not a session of workspace ${String(workspace.id)}`,
    'WORKSPACE_RECORD_NOT_FOUND',
  )
}

/**
 * Find one workspace member in the host's visible Session list.
 * @param controller - host Session controller.
 * @param workspace - resolved workspace.
 * @param sessionId - target Session.
 * @param signal - cancellation for the list read.
 * @returns the Session row.
 * @throws WorkspaceRecordError when the workspace does not account for it or the host cannot list it.
 */
async function listedSessionOf(
  controller: SessionControllerLike,
  workspace: Workspace,
  sessionId: string,
  signal: AbortSignal | undefined,
): Promise<SessionSummaryLike> {
  requireWorkspaceMember(workspace, sessionId)
  const listed = await listControllerSessions(controller, signal)
  const item = listed.items.find(candidate => String(candidate.sessionId) === sessionId)
  if (item === undefined) {
    throw new WorkspaceRecordError(
      `workspace ${String(workspace.id)} holds no listed Session ${sessionId}`,
      'WORKSPACE_RECORD_NOT_FOUND',
    )
  }
  return item
}

/**
 * Choose an existing Session: the one `append` continues, or the one an explicit
 * `run` selector reuses. For `append`, an omitted selector or `latest`
 * continues the most recently updated Session; any other value must name one of
 * the workspace's candidate Sessions.
 * @param controller - host Session controller.
 * @param workspace - resolved workspace.
 * @param selector - the caller's `sessionId` argument.
 * @param signal - cancellation for the list read.
 * @returns the chosen Session row.
 * @throws WorkspaceRecordError when the workspace has no Session or no matching one.
 */
async function appendTargetOf(
  controller: SessionControllerLike,
  workspace: Workspace,
  selector: string | undefined,
  signal: AbortSignal | undefined,
): Promise<SessionSummaryLike> {
  const listed = await listControllerSessions(controller, signal)
  const members = new Set(workspace.sessionIds.map(id => String(id)))
  const candidates = listed.items
    .filter(item => members.has(String(item.sessionId)))
    .filter(item => item.parentSessionId === undefined && item.origin !== 'subagent' && item.blank !== true)
    .sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0))
  const first = candidates[0]
  if (first === undefined) {
    throw new WorkspaceRecordError(
      `workspace ${String(workspace.id)} has no Session to continue yet; start one with workspace_sessions start`,
      'WORKSPACE_RECORD_NOT_FOUND',
    )
  }
  const value = selector?.trim()
  if (value === undefined || value === '' || value === 'latest') return first
  const target = candidates.find(item => String(item.sessionId) === value)
  if (target === undefined) {
    throw new WorkspaceRecordError(
      `workspace ${String(workspace.id)} holds no Session ${value}; candidates: `
      + candidates.map(item => String(item.sessionId)).join(', '),
      'WORKSPACE_RECORD_NOT_FOUND',
    )
  }
  return target
}

/**
 * Capture the dispatcher permission state to seed into a Session it dispatches.
 * Read through duck-typed host services: a composition without them keeps
 * dispatching, just without an inherited policy. Call before the first await, so
 * a later switch belongs to the dispatcher's future rather than this dispatch.
 * @param ctx - context carrying the optional policy services.
 * @param caller - Session dispatching the new one.
 * @returns the policy to append to the new Session's log.
 */
function captureDelegatedPermissionPolicy(ctx: Context, caller: Session): DelegatedPermissionPolicy {
  const preset = lookup(ctx, 'permissionPresets')?.current(caller)
  const mode = lookup(ctx, 'sandboxPolicy')?.resolve({ session: caller })?.mode
  return {
    preset: preset === 'auto' || preset === 'danger-full-access' ? preset : undefined,
    mode: mode === 'read-only' || mode === 'workspace-write' || mode === 'danger-full-access' ? mode : undefined,
    approval: lookup(ctx, 'approval') === undefined ? undefined : 'never',
  }
}

/**
 * Append a captured policy to a dispatched Session's log as
 * `source: 'delegation'` events, so its effective policy is reconstructable from
 * its own log. An absent store, or one that no longer holds the Session, is
 * skipped: the dispatch itself already succeeded.
 * @param ctx - context carrying the optional Session store.
 * @param sessionId - Session the policy is seeded into.
 * @param policy - policy captured at delegation.
 */
function appendDelegatedPermissionPolicy(
  ctx: Context,
  sessionId: string,
  policy: DelegatedPermissionPolicy,
): void {
  const target = lookup(ctx, 'sessions')?.get(SessionId(sessionId))
  if (target === undefined || typeof target.append !== 'function') return
  if (policy.mode !== undefined) target.append('sandbox/mode', { mode: policy.mode, source: 'delegation' })
  if (policy.approval !== undefined) target.append('approval/policy', { policy: policy.approval, source: 'delegation' })
  if (policy.preset !== undefined) target.append('permission/preset', { preset: policy.preset })
}

/** One Session created for a dispatch, before its first task is admitted. */
interface CreatedSession {
  /** New Session identity. */
  readonly sessionId: string
  /** Durable purpose title the caller asked for. */
  readonly title: string
  /** Whether the host recorded the title (a host without a rename API cannot). */
  readonly titleRecorded: boolean
}

/**
 * Create one Session in a workspace, with its title and model route set up.
 *
 * The first task is admitted separately, because the decision row that
 * authorizes the dispatch is written between the two steps.
 * @param ctx - context carrying the store.
 * @param controller - host Session controller.
 * @param workspace - workspace the Session belongs to.
 * @param caller - dispatching Session.
 * @param input - instruction the title derives from, optional title, model route, and cancellation.
 * @returns the created Session.
 * @throws WorkspaceSessionError when the host cannot create, name, or route it.
 */
async function createWorkspaceSession(
  ctx: Context,
  controller: SessionControllerLike,
  workspace: Workspace,
  caller: Session,
  input: {
    readonly task: string
    readonly titleSeed?: string
    readonly title?: string
    readonly model?: SessionModelChoice
    readonly agentPreset?: string
    readonly signal: AbortSignal
  },
): Promise<CreatedSession> {
  const title = input.title?.trim() || derivedTitle(input.titleSeed ?? input.task)
  const delegatedPolicy = captureDelegatedPermissionPolicy(ctx, caller)
  let created: { readonly sessionId: unknown }
  try {
    created = await controller.create({
      workspaceId: String(workspace.id),
      ...input.agentPreset === undefined ? {} : { agentPreset: input.agentPreset },
    })
  } catch (error: unknown) {
    throw new WorkspaceSessionError(
      `workspace ${String(workspace.id)} could not create a Session: ${messageOf(error)}`,
      'WORKSPACE_SESSION_INVALID',
    )
  }
  const sessionId = String(created.sessionId)
  appendDelegatedPermissionPolicy(ctx, sessionId, delegatedPolicy)
  await noteRosterStart(ctx, workspace, sessionId, actorOf(String(caller.id)), new Date().toISOString())
  let titleRecorded = false
  if (typeof controller.rename === 'function') {
    try {
      await controller.rename({ sessionId, title })
      titleRecorded = true
    } catch (error: unknown) {
      throw new WorkspaceSessionError(
        `Session ${sessionId} was created but its title could not be recorded: ${messageOf(error)}; no task was sent`,
        'WORKSPACE_SESSION_INVALID',
      )
    }
  }
  await applySessionModel(controller, sessionId, input.model)
  return { sessionId, title, titleRecorded }
}

/**
 * Derive a durable Session title from the first task text.
 * @param task - first task text.
 * @returns a bounded one-line title.
 */
function derivedTitle(task: string): string {
  const line = oneLine(task, 120).trim()
  return line.length === 0 ? 'Workspace session' : line
}

/**
 * Read the host token meter when the deployment mounts one.
 * @param ctx - context, or an Agent's own context, that may carry `tokenMeter`.
 * @returns the meter when it can measure context pressure.
 */
function tokenMeterOf(ctx: unknown): TokenMeterLike | undefined {
  const service = lookup(ctx, 'tokenMeter')
  return service !== undefined && typeof service.contextPressure === 'function'
    ? service as TokenMeterLike
    : undefined
}

/**
 * Read the host manual-compaction seam when the deployment mounts one.
 * @param ctx - context, or an Agent's own context, that may carry `compaction`.
 * @returns the compaction seam when it can compact now.
 */
function compactionOf(ctx: unknown): CompactionLike | undefined {
  const service = lookup(ctx, 'compaction')
  return service !== undefined && typeof service.compactNow === 'function'
    ? service as CompactionLike
    : undefined
}

/**
 * Read the preset registry that owns the isolated compaction engine.
 * @param ctx - plugin context, duck-typed.
 * @returns the bridge when it exposes per-Agent preset services.
 */
function agentPresetsOf(ctx: unknown): AgentPresetsLike | undefined {
  const service = lookup(ctx, 'agentPresets')
  return service !== undefined && typeof service.serviceFor === 'function' ? service : undefined
}

/**
 * Resolve the compaction engine through the target Agent's preset isolate.
 * @param ctx - plugin context.
 * @param agent - Agent being compacted.
 * @returns the engine, when the preset mounts one.
 */
function presetCompactionOf(ctx: unknown, agent: unknown): CompactionLike | undefined {
  const presets = agentPresetsOf(ctx)
  if (presets?.serviceFor === undefined) return undefined
  let candidate: unknown
  try {
    candidate = presets.serviceFor({ ctx: (agent as { ctx?: unknown }).ctx }, 'compaction')
  } catch {
    return undefined
  }
  const engine = candidate as Partial<CompactionLike> | undefined
  return engine !== undefined && typeof engine.compactNow === 'function' ? engine as CompactionLike : undefined
}

/**
 * Read one service off a context, without assuming the context declares it.
 * @param ctx - context or Agent context, duck-typed.
 * @param key - service name.
 * @returns the service, when present.
 */
function lookup(ctx: unknown, key: 'permissionPresets'): PermissionPresetsLike | undefined
function lookup(ctx: unknown, key: 'sandboxPolicy'): SandboxPolicyLike | undefined
function lookup(ctx: unknown, key: 'sessions'): SessionStoreLike | undefined
function lookup(ctx: unknown, key: 'tokenMeter'): Partial<TokenMeterLike> | undefined
function lookup(ctx: unknown, key: 'compaction'): Partial<CompactionLike> | undefined
function lookup(ctx: unknown, key: 'agentPresets'): AgentPresetsLike | undefined
function lookup(ctx: unknown, key: string): unknown
function lookup(ctx: unknown, key: string): unknown {
  const get = (ctx as { get?: (name: string) => unknown } | undefined)?.get
  if (typeof get !== 'function') return undefined
  return get.call(ctx, key)
}

/** One context measurement with every component present. */
interface MeasuredContextUsage {
  /** Occupancy the next request would carry, in tokens. */
  readonly tokens: number
  /** Routed context window in tokens. */
  readonly window: number
  /** Rounded occupancy percentage. */
  readonly percent: number
}

/**
 * Read one Session's context usage from the occupancy the next request would
 * carry, falling back to the last sample.
 *
 * The provider sample alone cannot answer this: compaction reports no usage of
 * its own, so a compacted Session keeps its old sample until the next request.
 * The meter's projected figure adds the surface movement since that sample and
 * is what the client occupancy display divides by the window.
 * @param meter - host token meter, when mounted.
 * @param session - the Session to measure.
 * @returns the usage, or undefined when the host cannot measure it.
 */
function contextUsageOf(meter: TokenMeterLike | undefined, session: unknown): MeasuredContextUsage | undefined {
  if (meter === undefined || session === undefined) return undefined
  const { pressureTokens, projectedTokens, contextWindow } = meter.contextPressure(session)
  const tokens = projectedTokens ?? pressureTokens
  if (tokens === undefined || contextWindow === undefined || contextWindow <= 0) return undefined
  return {
    tokens,
    window: contextWindow,
    percent: Math.min(100, Math.round(tokens / contextWindow * 100)),
  }
}

/**
 * Measure one Session's context usage exactly as the roster reports it: through
 * the live Agent's own meter when there is one, otherwise the given meter.
 *
 * `list` and `get` project `SessionSummary.contextUsage` through this function
 * and the dispatch gate refuses through it too, so a caller never sees one
 * percentage in the roster and a different one in a refusal.
 * @param ctx - context carrying the Agent registry.
 * @param sessionId - Session to measure.
 * @param fallbackMeter - meter to use when the Session is not live, or its Agent context mounts none.
 * @returns the usage, or undefined when the host cannot measure it.
 */
export function sessionContextUsageOf(
  ctx: Context,
  sessionId: string,
  fallbackMeter: TokenMeterLike | undefined,
): MeasuredContextUsage | undefined {
  const live = ctx.get('agents')?.get(SessionId(sessionId))
  return contextUsageOf(
    live === undefined ? fallbackMeter : tokenMeterOf(live.ctx) ?? fallbackMeter,
    live?.session,
  )
}

/**
 * Build the copyable new-Session call that carries a handover naming the old
 * Session and what to check there.
 * @param sessionId - old Session that is not reused.
 * @returns JSON for a new-Session dispatch with the handover text.
 */
function reuseHandoverCall(sessionId: string): string {
  return JSON.stringify({
    action: 'run',
    new_session: true,
    handover: {
      oldSessionId: sessionId,
      whatToCheck: '<what you need from the old Session>',
      completed: '<what is already finished>',
      state: '<branch, HEAD, uncommitted work>',
      keyPaths: ['<path>'],
      nextStep: '<first next step>',
    },
  })
}

/**
 * Refuse reuse of a Session whose turn count exceeds the reuse limit.
 * @param sessionId - target Session.
 * @param turns - turn count read from the Session log.
 * @param action - delivery action that was refused.
 * @returns the refusal; nothing was delivered.
 */
function turnLimitError(sessionId: string, turns: number, action: WorkspaceSessionAction): WorkspaceSessionError {
  const handover = reuseHandoverCall(sessionId)
  const cancelNote = action === 'abort' ? ' The running turn was not cancelled; use stop to cancel it, then ' : ' '
  return new WorkspaceSessionError(
    `the delivery to Session ${sessionId} was refused before admission: sessionId=${sessionId}, `
    + `turns=${String(turns)}, limit=${String(WORKSPACE_SESSION_REUSE_TURN_LIMIT)}. Nothing was delivered.`
    + `${cancelNote}Do not reuse this Session: start a new Session with ${handover} and let it explore the old `
    + 'Session; the handover must state the old sessionId and what to check there.',
    'WORKSPACE_SESSION_TURN_LIMIT',
  )
}

/**
 * Refuse a delivery into a running target whose context is at or above the gate.
 * @param sessionId - target Session.
 * @param usage - measured occupancy of the target.
 * @param action - delivery action that was refused.
 * @returns the refusal; nothing was delivered or cancelled.
 */
function contextGateError(
  sessionId: string,
  usage: MeasuredContextUsage,
  action: WorkspaceSessionAction,
): WorkspaceSessionError {
  const stop = JSON.stringify({ action: 'stop', sessionId })
  const handover = reuseHandoverCall(sessionId)
  const nextStep = action === 'abort'
    ? 'deliver the text with `append` instead of retrying `abort`'
    : 'retry this call'
  return new WorkspaceSessionError(
    `the delivery to Session ${sessionId} was refused before admission: sessionId=${sessionId}, `
    + `percent=${String(usage.percent)}, tokens=${String(usage.tokens)}, window=${String(usage.window)}, `
    + `threshold=${String(WORKSPACE_DISPATCH_CONTEXT_GATE_PERCENT)}. Nothing was delivered or cancelled. `
    + `The target is running: call workspace_sessions with ${stop} first, then ${nextStep}; an idle target is `
    + 'compacted before reuse. If compaction cannot shrink it, start a new Session with '
    + `${handover} and let it explore the old Session; the handover must state the old sessionId and what to `
    + 'check there.',
    'WORKSPACE_SESSION_CONTEXT_GATE',
  )
}

/**
 * Refuse reuse when compaction before reuse fails or cannot shrink the target.
 * @param sessionId - target Session.
 * @param error - compaction failure that stopped the reuse.
 * @returns the refusal with the same code and a new-Session handover remedy.
 */
function reuseCompactionError(sessionId: string, error: WorkspaceSessionError): WorkspaceSessionError {
  const handover = reuseHandoverCall(sessionId)
  const code: WorkspaceSessionCode = error.code === 'WORKSPACE_SESSION_COMPACT_NO_REDUCTION'
    || error.code === 'WORKSPACE_SESSION_UNAVAILABLE'
    ? error.code
    : 'WORKSPACE_SESSION_INVALID'
  return new WorkspaceSessionError(
    `reuse of Session ${sessionId} requires compaction before delivery, but compaction failed `
    + `(code=${error.code}): ${error.message}. Nothing was delivered. If compaction cannot shrink it, do not `
    + `retry it: start a new Session with ${handover} and let it explore the old Session; the handover must `
    + 'state the old sessionId and what to check there.',
    code,
  )
}

/**
 * Count the turns a target Session's log recorded, for the reuse limit.
 * @param ctx - context carrying session-query and the logger.
 * @param sessionId - target Session.
 * @param signal - cancellation for the observation.
 * @returns the number of recorded turns, or undefined when the log cannot be observed.
 */
async function sessionTurnCountOf(
  ctx: Context,
  sessionId: string,
  signal: AbortSignal | undefined,
): Promise<number | undefined> {
  try {
    using observation = await ctx.sessionQuery.observeSession(SessionId(sessionId), {
      projectionMode: 'none',
      ...signal === undefined ? {} : { signal },
    })
    let turns = 0
    for (const event of await observation.data.readEvents()) {
      if (event.type === 'turn/start') turns += 1
    }
    return turns
  } catch (error: unknown) {
    ctx.logger.debug(
      'workspace-tools: could not count turns of %s for reuse: %s',
      sessionId,
      messageOf(error),
    )
    return undefined
  }
}

/**
 * Apply the reuse rules to an existing target Session before delivery.
 *
 * A target with more turns than the reuse limit is never reused. A target at
 * or above the context gate is compacted first when idle and then reused; a
 * running target is refused so the caller can stop it first. Compaction
 * failures never fall through to delivery.
 * @param ctx - context carrying the Agent registry, token meter, and compaction seam.
 * @param controller - host Session controller.
 * @param sessionId - resolved target Session.
 * @param running - whether the target's turn is running at the call.
 * @param action - delivery action that is reusing the Session.
 * @param signal - cancellation for the turn read and compaction.
 * @returns whether the target was measured.
 * @throws WorkspaceSessionError when the turn limit, context gate, or compaction refuses reuse.
 */
async function prepareSessionReuse(
  ctx: Context,
  controller: SessionControllerLike,
  sessionId: string,
  running: boolean,
  action: WorkspaceSessionAction,
  signal: AbortSignal | undefined,
): Promise<{ readonly measured: boolean }> {
  const turns = await sessionTurnCountOf(ctx, sessionId, signal)
  if (turns !== undefined && turns > WORKSPACE_SESSION_REUSE_TURN_LIMIT) {
    throw turnLimitError(sessionId, turns, action)
  }
  const usage = sessionContextUsageOf(ctx, sessionId, tokenMeterOf(ctx))
  if (usage === undefined) return { measured: false }
  if (usage.percent < WORKSPACE_DISPATCH_CONTEXT_GATE_PERCENT) return { measured: true }
  if (running) throw contextGateError(sessionId, usage, action)
  let outcome: CompactionOutcome
  try {
    outcome = await compactWorkspaceSession(ctx, controller, sessionId, signal)
  } catch (error: unknown) {
    if (error instanceof WorkspaceSessionError) throw reuseCompactionError(sessionId, error)
    throw error
  }
  if (!outcome.compacted) {
    throw reuseCompactionError(
      sessionId,
      new WorkspaceSessionError(
        'the Session could not be compacted to a smaller history',
        'WORKSPACE_SESSION_COMPACT_NO_REDUCTION',
      ),
    )
  }
  return { measured: true }
}

/**
 * Read the compaction engine's stable failure class off a rejected request.
 *
 * The host engine rejects with a `ManualCompactionError` carrying a `code`:
 * `summary` means the chosen range produced no smaller summary, while `busy`
 * means the Session was not idle or another compaction holds the lock. The
 * code is what distinguishes "nothing to shrink" from "try again later", so it
 * is preserved in the tool's readable failure instead of being folded into the
 * message alone. A duck-typed host that rejects with an unclassified value is
 * reported as `unclassified` rather than pretending a code.
 * @param error - whatever the host compaction engine threw.
 * @returns the engine's failure class, or `unclassified`.
 */
function compactionCodeOf(error: unknown): string {
  /* v8 ignore next -- a duck-typed host may reject with a primitive, which carries no code. */
  if (typeof error !== 'object' || error === null) return 'unclassified'
  const code = (error as { readonly code?: unknown }).code
  /* v8 ignore next -- a classified ManualCompactionError always carries a string code. */
  return typeof code === 'string' ? code : 'unclassified'
}

/**
 * Compact one Session through the host's manual-compaction seam.
 *
 * The engine refuses (`busy`) while a turn is active, so a running task is
 * never interrupted; that refusal is reported as a readable failure. Every
 * outcome is measured on both sides where the host can measure it.
 * @param ctx - plugin context carrying the compaction seam and token meter.
 * @param controller - host Session controller (for `resolveAgent`).
 * @param sessionId - Session to compact.
 * @param signal - cancellation for the compaction.
 * @returns the before/after usage and what the compaction did.
 * @throws WorkspaceSessionError when the Session, engine, or compaction is unavailable.
 */
async function compactWorkspaceSession(
  ctx: Context,
  controller: SessionControllerLike,
  sessionId: string,
  signal: AbortSignal | undefined,
): Promise<CompactionOutcome> {
  if (typeof controller.resolveAgent !== 'function') {
    throw new WorkspaceSessionError(
      'this host exposes no Agent resolution for a Session, so the Session cannot be compacted',
      'WORKSPACE_SESSION_UNAVAILABLE',
    )
  }
  let agent: unknown
  try {
    const resolved = await controller.resolveAgent(sessionId)
    agent = resolved.agent
    if (agent === undefined) {
      const error = resolved.error
      throw new WorkspaceSessionError(
        `the Session could not be resolved: ${error === undefined ? 'the host returned no Agent' : messageOf(error)}`,
        'WORKSPACE_SESSION_UNAVAILABLE',
      )
    }
  } catch (error: unknown) {
    if (error instanceof WorkspaceSessionError) throw error
    throw new WorkspaceSessionError(`the Session could not be resolved: ${messageOf(error)}`, 'WORKSPACE_SESSION_UNAVAILABLE')
  }
  const agentCtx = (agent as { ctx?: unknown }).ctx
  const compaction = compactionOf(agentCtx) ?? presetCompactionOf(ctx, agent) ?? compactionOf(ctx)
  if (compaction === undefined) {
    throw new WorkspaceSessionError(
      agentPresetsOf(ctx) === undefined
        ? 'this host has no agent-presets bridge, so the Session compaction engine is not reachable'
        : 'this Session preset has no compaction engine mounted',
      'WORKSPACE_SESSION_UNAVAILABLE',
    )
  }
  const meter = tokenMeterOf(agentCtx) ?? tokenMeterOf(ctx)
  const session = (agent as { session?: unknown }).session
  const before = contextUsageOf(meter, session)
  try {
    const result = await compaction.compactNow(agent, signal ?? new AbortController().signal)
    const after = contextUsageOf(meter, session)
    return {
      ...(before === undefined ? {} : { before }),
      ...(after === undefined ? {} : { after }),
      compacted: result !== null,
      shadowedTokens: result?.shadowedTokenCount ?? 0,
    }
  } catch (error: unknown) {
    const engineCode = compactionCodeOf(error)
    throw new WorkspaceSessionError(
      `the Session was not compacted (code=${engineCode}): ${messageOf(error)}`,
      engineCode === 'summary'
        ? 'WORKSPACE_SESSION_COMPACT_NO_REDUCTION'
        : 'WORKSPACE_SESSION_INVALID',
    )
  }
}

/**
 * Read one Error's message, or stringify the value.
 * @param error - thrown value.
 * @returns readable text.
 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * List the sessions a workspace accounts for, filtered and paged.
 * @param ctx - context carrying session-query, the store, and the registries.
 * @param workspace - workspace whose sessions are listed.
 * @param request - status filter, cursor, and page size.
 * @param signal - cancellation for the log and record reads.
 * @returns the page of summaries.
 */
async function listWorkspaceSessions(
  ctx: Context,
  workspace: Workspace,
  request: { readonly status?: WorkspaceSessionStatus; readonly cursor?: string; readonly limit?: number },
  signal: AbortSignal | undefined,
): Promise<Page<SessionSummary>> {
  const ids = workspace.sessionIds
  if (ids.length === 0) return { items: [] }
  const records = await ctx.sessionQuery.filterSessions([{ kind: 'id', values: ids }], signal)
  records.sort((left, right) => right.header.createdAt - left.header.createdAt
    || String(left.header.id).localeCompare(String(right.header.id)))
  const taskOf = activeTaskBySession(await listTasks(ctx, workspace.id, signal))
  const archived = new Set(workspaceDirectory(ctx).archivedSessionIds.map(id => String(id)))
  const known = new Map(records.map(record => [String(record.header.id), new Date(record.header.createdAt).toISOString()]))
  const roster = await reconcileRoster(ctx, workspace, known, archived, signal)
  const meter = tokenMeterOf(ctx)
  const summaries: SessionSummary[] = []
  for (const record of records) {
    const id = String(record.header.id)
    const facts = await readSessionFacts(ctx, id, archived.has(id), signal)
    if (request.status !== undefined && facts.status !== request.status) continue
    const taskId = taskOf.get(id)
    summaries.push({
      sessionId: id,
      workspaceId: String(workspace.id),
      workspaceTitle: workspace.title,
      ...rosterSummaryOf(id, roster.get(id), facts, archived.has(id), workspace.role, meter, ctx),
      ...sessionFactsFields(facts, taskId),
    })
  }
  const page = pageOf(summaries, request.limit, request.cursor)
  const titles = await sessionTitles(ctx, page.items.map(item => item.sessionId), signal)
  return {
    items: page.items.map((item) => {
      const title = titles.get(item.sessionId)
      return title === undefined ? item : { ...item, title }
    }),
    ...page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor },
  }
}

/** The fields a session summary and the detailed view derive from the read facts and its task link. */
function sessionFactsFields(
  facts: SessionFacts,
  taskId: string | undefined,
) {
  return {
    status: facts.status,
    currentTurn: facts.currentTurn,
    ...facts.currentActivity === undefined ? {} : { currentActivity: facts.currentActivity },
    ...facts.lastProgressAt === undefined ? {} : { lastProgressAt: facts.lastProgressAt },
    ...facts.latestProgress === undefined ? {} : { latestProgress: facts.latestProgress },
    ...facts.updatedAt === undefined ? {} : { updatedAt: facts.updatedAt },
    ...taskId === undefined ? {} : { taskId },
  }
}

/**
 * Describe one session in full: summary, recent progress, pending inbox, and artifact count.
 * @param ctx - context carrying session-query and the store.
 * @param workspace - workspace the session must belong to.
 * @param sessionId - target session id.
 * @param signal - cancellation for the log and record reads.
 * @returns the detailed session view.
 * @throws WorkspaceRecordError when the id is not a session of this workspace.
 */
async function describeSession(
  ctx: Context,
  workspace: Workspace,
  sessionId: string,
  signal: AbortSignal | undefined,
): Promise<NonNullable<WorkspaceSessionsValue['session']>> {
  if (!workspace.sessionIds.includes(SessionId(sessionId))) {
    throw new WorkspaceRecordError(
      `session ${sessionId} is not a session of workspace ${String(workspace.id)}`,
      'WORKSPACE_RECORD_NOT_FOUND',
    )
  }
  const archived = workspaceDirectory(ctx).archivedSessionIds.map(id => String(id)).includes(sessionId)
  const facts = await readSessionFacts(ctx, sessionId, archived, signal)
  const created = await ctx.sessionQuery.filterSessions([{ kind: 'id', values: [SessionId(sessionId)] }], signal)
  const known = new Map(created.map(record => [String(record.header.id), new Date(record.header.createdAt).toISOString()]))
  const roster = await reconcileRoster(ctx, workspace, known, new Set(archived ? [sessionId] : []), signal)
  const title = (await sessionTitles(ctx, [sessionId], signal)).get(sessionId)
  const taskId = activeTaskBySession(await listTasks(ctx, workspace.id, signal)).get(sessionId)
  const messages = await listMessages(ctx, workspace.id, signal)
  const pendingInbox = messages.filter(message => message.targetSessionId === sessionId && message.status === 'queued').length
  const artifacts = await listArtifacts(ctx, workspace.id, signal)
  const artifactCount = artifacts.filter(record => record.versions.some(reference => reference.sessionId === sessionId)).length
  return {
    sessionId,
    workspaceId: String(workspace.id),
    workspaceTitle: workspace.title,
    ...rosterSummaryOf(sessionId, roster.get(sessionId), facts, archived, workspace.role, tokenMeterOf(ctx), ctx),
    ...title === undefined ? {} : { title },
    ...sessionFactsFields(facts, taskId),
    recentProgress: facts.recentProgress,
    pendingInbox,
    artifactCount,
  }
}

/**
 * Project the roster and live-Agent facts shared by `list` and `get`.
 * @param sessionId - Session the projection describes.
 * @param entry - roster entry, when one exists.
 * @param facts - folded Session facts.
 * @param archived - whether the registry counts the Session as archived.
 * @param workspaceRole - durable role of the workspace.
 * @param meter - host token meter, when mounted.
 * @param ctx - context carrying the Agent registry.
 * @returns the role, actor, archive, fork, and context-usage fields.
 */
function rosterSummaryOf(
  sessionId: string,
  entry: SessionRosterEntry | undefined,
  facts: SessionFacts,
  archived: boolean,
  workspaceRole: 'agent' | 'super',
  meter: TokenMeterLike | undefined,
  ctx: Context,
): Pick<SessionSummary, 'role' | 'createdBy' | 'createdAt' | 'forkedFrom' | 'archivedBy' | 'archivedAt' | 'archived' | 'contextUsage'> {
  // The gate reads the same figure: one measurement, two callers.
  const contextUsage = sessionContextUsageOf(ctx, sessionId, meter)
  return {
    role: facts.role ?? workspaceRole,
    ...entry?.createdBy === undefined ? {} : { createdBy: entry.createdBy },
    ...entry?.createdAt === undefined ? {} : { createdAt: entry.createdAt },
    ...entry?.forkedFrom === undefined ? {} : { forkedFrom: entry.forkedFrom },
    ...entry?.archivedBy === undefined ? {} : { archivedBy: entry.archivedBy },
    ...entry?.archivedAt === undefined ? {} : { archivedAt: entry.archivedAt },
    archived,
    ...contextUsage === undefined ? {} : { contextUsage },
  }
}

/**
 * Fold status and progress out of one session log.
 * @param ctx - context carrying session-query and the live agent registry.
 * @param sessionId - session whose log is observed.
 * @param archived - whether the registry holds this session in its archive set.
 * @param signal - cancellation for the observation.
 * @returns the folded facts.
 */
export async function readSessionFacts(
  ctx: Context,
  sessionId: string,
  archived: boolean,
  signal: AbortSignal | undefined,
): Promise<SessionFacts> {
  const id = SessionId(sessionId)
  using observation = await ctx.sessionQuery.observeSession(id, {
    projectionMode: 'none',
    ...signal === undefined ? {} : { signal },
  })
  const events = await observation.data.readEvents()
  const folded = foldLog(events)
  const live = ctx.get('agents')?.get(id)
  const latest = events.at(-1)
  return {
    status: archived ? 'done' : statusOf(live?.status, folded.lastEndReason),
    currentTurn: folded.currentTurn,
    ...folded.currentActivity === undefined ? {} : { currentActivity: folded.currentActivity },
    ...folded.lastProgressAt === undefined ? {} : { lastProgressAt: folded.lastProgressAt },
    ...folded.latestProgress === undefined ? {} : { latestProgress: folded.latestProgress },
    ...latest === undefined ? {} : { updatedAt: new Date(latest.time).toISOString() },
    ...live?.role === undefined ? {} : { role: live.role },
    recentProgress: folded.recentProgress,
  }
}

/** Folded activity facts of one event log. */
interface LogFacts {
  /** Latest turn number. */
  readonly currentTurn: number
  /** Last observed activity line. */
  readonly currentActivity?: string
  /** Instant of the latest progress line. */
  readonly lastProgressAt?: string
  /** Latest assistant progress line. */
  readonly latestProgress?: string
  /** Recent assistant progress lines. */
  readonly recentProgress: ProgressEntry[]
  /** Reason of the latest `turn/end`. */
  readonly lastEndReason?: TurnEndReason
}

/**
 * Fold the parts of one log that answer "what is this session doing".
 * @param events - complete event log in seq order.
 * @returns turn, activity, and recent progress lines.
 */
function foldLog(events: readonly SessionEvent[]): LogFacts {
  let currentTurn = 0
  let currentActivity: string | undefined
  let lastEndReason: TurnEndReason | undefined
  const progress: ProgressEntry[] = []
  for (const event of events) {
    switch (event.type) {
      case 'turn/start':
        currentTurn = event.data.turn
        break
      case 'assistant/message': {
        const text = event.data.message.content
          .flatMap(block => block.type === 'text' ? [block.text] : [])
          .join(' ')
          .trim()
        if (text.length === 0) break
        progress.push({ at: new Date(event.time).toISOString(), summary: oneLine(text, 120) })
        currentActivity = `Assistant: ${oneLine(text, 120)}`
        break
      }
      case 'tool/call':
        currentActivity = `Calling ${event.data.name}`
        break
      case 'turn/end':
        lastEndReason = event.data.reason
        currentActivity = reasonLine(event.data.reason)
        break
      default:
        break
    }
  }
  const latest = progress.at(-1)
  return {
    currentTurn,
    ...currentActivity === undefined ? {} : { currentActivity },
    ...latest === undefined ? {} : { lastProgressAt: latest.at },
    ...latest === undefined ? {} : { latestProgress: latest.summary },
    recentProgress: progress.slice(-5),
    ...lastEndReason === undefined ? {} : { lastEndReason },
  }
}

/**
 * Derive the status from the live agent and the last turn outcome.
 * @param liveStatus - status of the live agent, or undefined when the session is not live.
 * @param lastEndReason - reason of the last `turn/end`, when the log has one.
 * @returns the effective status.
 */
function statusOf(
  liveStatus: 'idle' | 'running' | undefined,
  lastEndReason: TurnEndReason | undefined,
): WorkspaceSessionStatus {
  if (liveStatus === 'running') return 'running'
  if (lastEndReason?.kind === 'blocked') return 'blocked'
  return 'idle'
}

/**
 * Render one turn-ending reason as a bounded activity line.
 * @param reason - the durable turn-ending reason.
 * @returns the activity line.
 */
function reasonLine(reason: TurnEndReason): string {
  switch (reason.kind) {
    case 'completed':
      return 'Turn completed'
    case 'blocked':
      return 'Blocked'
    case 'error':
      return `Turn failed: ${oneLine(reason.error.message, 120)}`
    case 'aborted':
      return 'Turn aborted'
    case 'max-tokens':
      return 'Turn reached the output token cap'
    case 'interrupted':
      return 'Turn was interrupted'
    case 'forked':
      return 'Turn was closed by a fork'
    default:
      return 'Turn ended'
  }
}

/**
 * Read the latest log-backed title of each session.
 * @param ctx - context carrying session-query.
 * @param sessionIds - sessions whose titles are read.
 * @param signal - cancellation for the reads.
 * @returns title text by session id, for the sessions that carry one.
 */
export async function sessionTitles(
  ctx: Context,
  sessionIds: readonly string[],
  signal: AbortSignal | undefined,
): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(sessionIds)]
  if (ids.length === 0) return new Map()
  const observations = await ctx.sessionQuery.readTitleSnapshots(ids.map(id => SessionId(id)), signal)
  const titles = new Map<string, string>()
  ids.forEach((id, index) => {
    const observation = observations[index]
    if (observation === undefined || observation.status === 'rejected') return
    const title = observation.value.title?.title
    if (title !== undefined) titles.set(id, title)
  })
  return titles
}

/**
 * Map each session to the task currently targeting it.
 * @param tasks - workspace tasks, most recently updated first.
 * @returns the first active task's id by target session.
 */
function activeTaskBySession(tasks: readonly TaskRecord[]): ReadonlyMap<string, string> {
  const active = new Map<string, string>()
  for (const task of tasks) {
    if (task.targetSessionId === undefined) continue
    if (task.status !== 'pending' && task.status !== 'in_progress' && task.status !== 'waiting_review') continue
    if (!active.has(task.targetSessionId)) active.set(task.targetSessionId, task.taskId)
  }
  return active
}

/**
 * Render one sessions value for the model.
 * @param value - the tool result.
 * @returns the model-facing text.
 */
function renderSessions(value: WorkspaceSessionsValue): string {
  const index = value.workspaces
  if (index !== undefined) {
    if (index.length === 0) return 'No workspaces are registered.'
    return index.map(workspace =>
      `- ${workspace.title} (${workspace.id}) · ${workspace.role} · ${String(workspace.sessions)} session${workspace.sessions === 1 ? '' : 's'}`).join('\n')
  }
  const lifecycle = renderLifecycle(value)
  if (lifecycle !== undefined) return lifecycle
  const details = value.session
  if (details !== undefined) {
    const lines = [
      (details.title === undefined ? details.sessionId : `${details.title} (${details.sessionId})`)
      + ` · ${details.status} · turn ${String(details.currentTurn)}`
      + (details.role === undefined ? '' : ` · ${details.role}`)
      + (details.createdBy === undefined ? '' : ` · by ${details.createdBy}`)
      + (details.archivedBy === undefined ? '' : ` · archived by ${details.archivedBy}`)
      + (details.contextUsage?.percent === undefined ? '' : ` · ctx ${String(details.contextUsage.percent)}%`)
      + (details.taskId === undefined ? '' : ` · task ${details.taskId}`)
      + ` · ${String(details.pendingInbox)} queued · ${String(details.artifactCount)} artifacts`,
      `Current: ${details.currentActivity ?? 'no activity recorded'}${details.lastProgressAt === undefined ? '' : ` (${details.lastProgressAt})`}`,
    ]
    if (details.recentProgress.length > 0) {
      lines.push('Recent progress:')
      for (const entry of details.recentProgress) lines.push(`- ${entry.at} · ${entry.summary}`)
    }
    return lines.join('\n')
  }
  const items = value.items ?? []
  if (items.length === 0) return `No sessions in workspace ${value.workspace}.`
  const lines = items.map(item =>
    `- ${item.title === undefined ? item.sessionId : `${item.title} (${item.sessionId})`}`
    + ` · ${item.status} · turn ${String(item.currentTurn)}`
    + (item.role === undefined ? '' : ` · ${item.role}`)
    + (item.createdBy === undefined ? '' : ` · by ${item.createdBy}`)
    + (item.archivedBy === undefined ? '' : ` · archived by ${item.archivedBy}`)
    + (item.contextUsage?.percent === undefined ? '' : ` · ctx ${String(item.contextUsage.percent)}%`)
    + (item.currentActivity === undefined ? '' : ` · ${item.currentActivity}`)
    + (item.taskId === undefined ? '' : ` · task ${item.taskId}`))
  if (value.nextCursor !== undefined) lines.push(`(more sessions: pass cursor ${value.nextCursor})`)
  return lines.join('\n')
}

/**
 * Render one lifecycle result.
 * @param value - the tool result.
 * @returns the model-facing text, or undefined for a read result.
 */
function renderLifecycle(value: WorkspaceSessionsValue): string | undefined {
  const started = value.started
  if (started !== undefined) {
    return `Started "${started.title}" (${started.sessionId}) in workspace ${started.workspace}`
      + ` · cwd ${started.cwd}`
      + (started.titleRecorded ? '' : ' · title not recorded: the host exposes no rename API')
      + (started.admitted ? ' · first task admitted' : ' · first task not admitted')
      + (value.scope === undefined ? '' : `\n${renderScope(value.scope)}`)
  }
  const aborted = value.aborted
  if (aborted !== undefined) {
    const delivery = value.delivery
    return `Aborted ${aborted.sessionId}`
      + (aborted.resumed ? ' and admitted the follow-up instruction' : '; the follow-up instruction was not admitted')
      + (delivery === undefined ? '' : `\n${renderDelivery(delivery)}`)
  }
  const delivery = value.delivery
  if (delivery !== undefined) {
    return renderDelivery(delivery) + (value.scope === undefined ? '' : `\n${renderScope(value.scope)}`)
  }
  const stopped = value.stopped
  if (stopped !== undefined) {
    const lines: string[] = []
    if (!stopped.accepted) {
      lines.push(`No stop sent to ${stopped.sessionId} (scope ${stopped.scope}): it is already idle.`)
    } else if (stopped.wasRunning) {
      lines.push(`Stopped ${stopped.sessionId} (scope ${stopped.scope}): the running turn was cancelled and no text was admitted.`)
    } else {
      lines.push(`Stopped the work owned by ${stopped.sessionId} (scope ${stopped.scope}); its own turn was already idle and no text was admitted.`)
    }
    const table = (title: string, items: readonly StopWorkItem[]): void => {
      if (items.length === 0) return
      lines.push(`${title}:`)
      for (const item of items) {
        lines.push(`- ${item.kind} ${item.id}${item.label === undefined ? '' : ` — ${oneLine(item.label, 120)}`} · ${item.state}`
          + (item.pid === undefined ? '' : ` · pid ${String(item.pid)}`))
      }
    }
    table('boundWork', stopped.boundWork)
    table('reaped', stopped.reaped)
    table('escaped', stopped.escaped)
    return lines.join('\n')
  }
  const jobControl = value.jobControl
  if (jobControl !== undefined) {
    return `${jobControl.action} ${jobControl.jobId} on ${jobControl.sessionId}: ${jobControl.outcome}`
      + (jobControl.item.label === undefined ? '' : ` (${oneLine(jobControl.item.label, 120)})`)
  }
  const forked = value.forked
  if (forked !== undefined) {
    return `Forked ${forked.forkedFrom} into ${forked.sessionId}`
      + (forked.atSeq === undefined ? ' from the latest completed turn' : ` at event ${String(forked.atSeq)}`)
  }
  const archived = value.archived
  if (archived !== undefined) return `Archived ${archived.sessionId}: it is hidden from the workspace groupings.`
  const compacted = value.compacted
  if (compacted !== undefined) {
    if (!compacted.compacted) return `Nothing to compact in ${compacted.sessionId}.`
    const before = compacted.before?.percent
    const after = compacted.after?.percent
    const usage = before === undefined || after === undefined ? '' : ` · context ${String(before)}% → ${String(after)}%`
    const shadowed = compacted.shadowedTokens === undefined ? '' : ` · ${String(compacted.shadowedTokens)} tokens shadowed`
    return `Compacted ${compacted.sessionId}${usage}${shadowed}`
  }
  const deleted = value.deleted
  if (deleted !== undefined) return `Deleted ${deleted.sessionId}: its stored Session log is gone.`
  return undefined
}

/**
 * Render one delivery result.
 * @param delivery - the admitted instruction record.
 * @returns the model-facing line.
 */
function renderDelivery(delivery: SessionDelivery): string {
  return `Delivered to ${delivery.sessionId}`
    + ` · ${delivery.used}${delivery.requested === delivery.used ? '' : ` (requested ${delivery.requested})`}`
    + (delivery.fallback === true ? ' · the Session was idle, so interrupt queued' : '')
    + (delivery.unmeasured === true ? ' · occupancy unmeasured, so the dispatch gate could not apply' : '')
    + ` · ${delivery.accepted ? 'accepted' : 'not accepted'}`
}

/**
 * Render one dispatch scope report.
 * @param scope - requested, resolved, and defaulted workspace scope.
 * @returns the model-facing scope line.
 */
function renderScope(scope: DispatchScope): string {
  return scope.defaulted
    ? `Scope: ${scope.resolved} (defaulted from the caller's workspace)`
    : `Scope: ${scope.resolved} (requested ${scope.requested ?? scope.resolved})`
}
