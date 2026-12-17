/**
 * workspace-tools: the workspace information toolset provider.
 *
 * The provider registers one capability with the dafeiyu organizer, which wires
 * its tools onto every agent, and provides the `ctx.workspaceTasks` service so
 * a trusted in-process caller records the same task, validated against its
 * intent card when the task references one, instead of a
 * second list. `ctx.workspaceDecisions` records a dispatch another package makes
 * itself, and `ctx.workspaceDispatchRelations` answers whether one Session
 * dispatched into another. It owns no records of its
 * own beyond the task, message, intent, and artifact state under
 * `$DSH_HOME/workspaces/`; sessions come from the session store, workspaces
 * from the workspace registry, and artifact content from the workspace
 * directory.
 * @module @deepseek-ai/dsh-workspace-tools
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { CapabilityContribution, CapabilityRuntime } from '@deepseek-ai/dsh-dafeiyu'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-store-atom'
import type {} from '@deepseek-ai/dsh-workspace'
import { createWorkspaceTasksService } from './service.ts'
// uitstalie-deepseek-flash, 2026/12/05, P30, dual-write mirror mount
import {
  DECISION_POLICY_SERVICE,
  DEFAULT_DECISION_POINTER_TTL_DAYS,
  DEFAULT_RESIDENT_CLOSED_DECISIONS,
} from './decision-policy.ts'
import type { DecisionPolicy } from './decision-policy.ts'
import { mountWorkspaceStorageMirror } from './workspace-storage-mirror.ts'
import { provideDispatchRelations } from './dispatch-relations.ts'
import { provideWorkspaceDecisions } from './decision-service.ts'
import { resolveWorkspaceStorageMode } from './workspace-storage-dual.ts'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import {
  LEASE_IDLE_MS,
  LEASE_MAX_MS,
  LEASE_QUEUE_TIMEOUT_MS,
  defaultLeaseHome,
  mountWorkspaceLease,
} from './lease.ts'
import {
  WORKSPACE_DIRECTORY_SECTION_NAME,
  WORKSPACE_DIRECTORY_SECTION_ORDER,
  WORKSPACE_ROUTING_SECTION_NAME,
  WORKSPACE_ROUTING_SECTION_ORDER,
  workspaceDirectoryText,
  workspaceRoutingText,
} from './prompt.ts'
import { workspaceTools } from './tools.ts'
import { mountReplyGate } from './reply-gate.ts'
import { mountMessageQueue } from './messages.ts'
import {
  DEFAULT_BOUND_WORK_WINDOW_MS,
  DEFAULT_MAX_RUNNING_SESSIONS,
  DEFAULT_QUEUE_LIMIT,
  DEFAULT_QUEUE_MESSAGE_TTL_MS,
  DEFAULT_QUEUE_TURN_TTL,
  DEFAULT_STOP_KILL_GRACE_MS,
} from './defaults.ts'
import type { WorkspaceToolOptions } from './defaults.ts'
import {
  DEFAULT_NOTICE_MAX_PER_TASK,
  DEFAULT_NOTICE_TTL_MS,
  mountCompletionNotices,
} from './completion.ts'
import type { CompletionNoticeMode } from './completion.ts'

export const name = 'workspace-tools'

/** Services the toolset reads: the organizer, workspace state, sessions, files, and registry. */
export const inject = ['tools', 'dafeiyu', 'dshStore', 'sessionQuery', 'workspaceRegistry', 'fs']

/** Stable capability id this provider registers with the organizer. */
export const WORKSPACE_TOOLSET_CAPABILITY_ID = 'workspace-tools'

/** Contract version the provider implements: contribution plus capability-list metadata. */
export const WORKSPACE_TOOLSET_CONTRACT_VERSION = 2

/** Display name in the organizer's capability list. */
export const WORKSPACE_TOOLSET_LABEL = 'Workspace information'

/** One-sentence capability-list description. */
export const WORKSPACE_TOOLSET_DESCRIPTION = 'Sessions, dispatch tasks, intent cards, messages, artifact references, and question routing for the workspace'

/** Plugin configuration; every field is optional and the schema supplies the default. */
export interface Config {
  /** Workspace write lease: `enforce` refuses a conflicting write, `observe` only audits it. */
  mode?: 'enforce' | 'observe'
  /** Idle window after which an unrenewed lease may be reclaimed, in milliseconds. */
  idleMs?: number
  /** Hard cap on one lease's life, in milliseconds. */
  maxMs?: number
  /**
   * How long one write call waits in the FIFO queue before it fails, in
   * milliseconds; `0` refuses a taken lease instead of queueing for it.
   */
  queueTimeoutMs?: number
  /** Deliver a task-bound completion notice to a dispatcher when its executor turn ends. */
  completionNotice?: CompletionNoticeMode
  /** Most notices one task may receive inside `noticeTtlMs`. */
  noticeMaxPerTask?: number
  /** Window for the per-task notice cap and duplicate guard, in milliseconds. */
  noticeTtlMs?: number
  /** Enforce that a turn started by a workspace_message must send a reply; default true. */
  replyGate?: boolean
  /** Closed decisions kept resident by a ledger read; open ones are always resident. */
  decisionResidentClosedRows?: number
  /** Days after which a closed decision is answered without its reasoning pointer. */
  decisionPointerTtlDays?: number
  /** Simultaneous running Sessions per workspace before `run`/`append` return `WORKSPACE_PILEUP` (default 4). */
  maxRunningSessions?: number
  /** Pending queued messages per target Session before new ones merge into a digest (default 4). */
  queueLimit?: number
  /** Age after which a queued message for an idle Session degrades to a non-waking record (default 10 minutes). */
  queueMessageTtlMs?: number
  /** Turn count after which a queued message for an idle Session degrades to a non-waking record (default 2). */
  queueTurnTtl?: number
  /** Window during which work bound by a stopped turn may be killed or adopted (default 90 seconds). */
  boundWorkWindowMs?: number
  /** SIGTERM grace before SIGKILL for escaped process termination (default 1 second). */
  stopKillGraceMs?: number
}

/** Validated lease schema; the minimums keep a typo from turning the idle window into no lease at all. */
export const Config: z<Config> = z.object({
  mode: z.union([z.const('enforce'), z.const('observe')]).default('enforce'),
  idleMs: z.number().step(1).min(60_000).default(LEASE_IDLE_MS),
  maxMs: z.number().step(1).min(60_000).default(LEASE_MAX_MS),
  queueTimeoutMs: z.number().step(1).min(0).default(LEASE_QUEUE_TIMEOUT_MS),
  completionNotice: z.union([z.const('off'), z.const('task-bound')]).default('off'),
  noticeMaxPerTask: z.number().step(1).min(1).default(DEFAULT_NOTICE_MAX_PER_TASK),
  noticeTtlMs: z.number().step(1).min(1).default(DEFAULT_NOTICE_TTL_MS),
  replyGate: z.boolean().default(true),
  decisionResidentClosedRows: z.number().step(1).min(0).default(DEFAULT_RESIDENT_CLOSED_DECISIONS),
  decisionPointerTtlDays: z.number().step(1).min(0).default(DEFAULT_DECISION_POINTER_TTL_DAYS),
  maxRunningSessions: z.number().step(1).min(1).default(DEFAULT_MAX_RUNNING_SESSIONS),
  queueLimit: z.number().step(1).min(1).default(DEFAULT_QUEUE_LIMIT),
  queueMessageTtlMs: z.number().step(1).min(0).default(DEFAULT_QUEUE_MESSAGE_TTL_MS),
  queueTurnTtl: z.number().step(1).min(0).default(DEFAULT_QUEUE_TURN_TTL),
  boundWorkWindowMs: z.number().step(1).min(0).default(DEFAULT_BOUND_WORK_WINDOW_MS),
  stopKillGraceMs: z.number().step(1).min(0).default(DEFAULT_STOP_KILL_GRACE_MS),
})

/**
 * Register the workspace toolset with the organizer.
 *
 * The organizer owns per-agent wiring, so the contribution only declares what
 * it provides. Tools capture this plugin's context, whose `inject` declaration
 * admits the services they read.
 * @param ctx - plugin context carrying the organizer and the read services.
 * @param config - write-lease mode and windows, and the completion-notice switch and limits.
 */
export function apply(ctx: Context, config: Config = {}): void {
  ctx.provide('workspaceTasks', createWorkspaceTasksService(ctx))
  // uitstalie-deepseek-flash, 2026/12/06, P32, 把派发关系发布成服务，供会话回读授权判定
  provideDispatchRelations(ctx)
  // uitstalie-deepseek-flash, 2026/12/08, P35, 决策账写入面：供 subagent 等自派发方写行
  provideWorkspaceDecisions(ctx)
  // uitstalie-deepseek-flash, 2026/12/05, P30, mirror the workspace registry into the unified layout
  mountWorkspaceStorageMirror(ctx, {
    home: resolveDshHome(),
    mode: resolveWorkspaceStorageMode(process.env),
  })
  mountWorkspaceLease(ctx, {
    home: defaultLeaseHome(),
    mode: config.mode ?? 'enforce',
    idleMs: config.idleMs ?? LEASE_IDLE_MS,
    maxMs: config.maxMs ?? LEASE_MAX_MS,
    queueTimeoutMs: config.queueTimeoutMs ?? LEASE_QUEUE_TIMEOUT_MS,
  })
  mountCompletionNotices(ctx, {
    mode: config.completionNotice ?? 'off',
    maxPerTask: config.noticeMaxPerTask ?? DEFAULT_NOTICE_MAX_PER_TASK,
    ttlMs: config.noticeTtlMs ?? DEFAULT_NOTICE_TTL_MS,
  })
  mountReplyGate(ctx, { mode: (config.replyGate ?? true) ? 'enforce' : 'off' })
  const toolOptions: WorkspaceToolOptions = {
    maxRunningSessions: config.maxRunningSessions ?? DEFAULT_MAX_RUNNING_SESSIONS,
    queueLimit: config.queueLimit ?? DEFAULT_QUEUE_LIMIT,
    queueMessageTtlMs: config.queueMessageTtlMs ?? DEFAULT_QUEUE_MESSAGE_TTL_MS,
    queueTurnTtl: config.queueTurnTtl ?? DEFAULT_QUEUE_TURN_TTL,
    boundWorkWindowMs: config.boundWorkWindowMs ?? DEFAULT_BOUND_WORK_WINDOW_MS,
    stopKillGraceMs: config.stopKillGraceMs ?? DEFAULT_STOP_KILL_GRACE_MS,
  }
  mountMessageQueue(ctx, toolOptions)
  ctx.provide(DECISION_POLICY_SERVICE, {
    residentClosedRows: config.decisionResidentClosedRows ?? DEFAULT_RESIDENT_CLOSED_DECISIONS,
    pointerTtlDays: config.decisionPointerTtlDays ?? DEFAULT_DECISION_POINTER_TTL_DAYS,
  } satisfies DecisionPolicy)
  const registration = ctx.dafeiyu.register({
    id: WORKSPACE_TOOLSET_CAPABILITY_ID,
    contractVersion: WORKSPACE_TOOLSET_CONTRACT_VERSION,
    label: WORKSPACE_TOOLSET_LABEL,
    description: WORKSPACE_TOOLSET_DESCRIPTION,
    config: {},
    create: (_runtime: CapabilityRuntime): CapabilityContribution => {
      // Host-plane tools: presets must be able to restrict them, and a restricted
      // Agent scope cannot hide a tool its own scope registered. The disposers
      // keep the capability gate: disabling it removes the tools again.
      const disposeTools = workspaceTools(ctx, toolOptions).map(tool => ctx.tools.register(tool))
      return {
        scope: 'all',
        dispose: () => { for (const dispose of disposeTools) dispose() },
        promptSections: () => [{
          name: WORKSPACE_DIRECTORY_SECTION_NAME,
          order: WORKSPACE_DIRECTORY_SECTION_ORDER,
          text: () => workspaceDirectoryText(ctx),
        }, {
          name: WORKSPACE_ROUTING_SECTION_NAME,
          order: WORKSPACE_ROUTING_SECTION_ORDER,
          text: () => workspaceRoutingText(),
        }],
      }
    },
  })
  ctx.effect(() => registration, 'workspace-tools.register()')
}
