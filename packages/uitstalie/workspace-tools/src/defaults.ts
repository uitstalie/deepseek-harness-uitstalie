/**
 * Design defaults of delivery and stop governance. Every value is overridable
 * through the plugin `Config`; these constants are the single defaults the
 * schema and the direct-callable tool builder share.
 * @module @deepseek-ai/dsh-workspace-tools/defaults
 */

/** Simultaneous running Sessions one workspace may have before `run`/`append` refuse with `WORKSPACE_PILEUP`. */
export const DEFAULT_MAX_RUNNING_SESSIONS = 5

/** Pending queued message count per target Session before new queue messages merge into a digest. */
export const DEFAULT_QUEUE_LIMIT = 4

/** Age after which a queued message for an idle Session degrades to a non-waking inbox record, in milliseconds. */
export const DEFAULT_QUEUE_MESSAGE_TTL_MS = 600_000

/** Turn count after which a queued message for an idle Session degrades to a non-waking inbox record. */
export const DEFAULT_QUEUE_TURN_TTL = 2

/** Window during which work bound by a stopped turn may be killed or adopted, in milliseconds. */
export const DEFAULT_BOUND_WORK_WINDOW_MS = 90_000

/** Grace period between SIGTERM and SIGKILL when `stop --scope all` terminates escaped processes, in milliseconds. */
export const DEFAULT_STOP_KILL_GRACE_MS = 1_000

/** Runtime overrides the composite tools read; omitted fields take the design defaults. */
export interface WorkspaceToolOptions {
  /** The separate taskmanager owns task and messaging tools; keep only project-record compatibility here. */
  readonly taskmanagerMounted?: boolean
  /** Disable when workspace-file supplies read_inputs. */
  readonly provideReadInputs?: boolean
  /** Simultaneous running Sessions one workspace may have. */
  readonly maxRunningSessions?: number
  /** Pending queued message limit per target Session. */
  readonly queueLimit?: number
  /** Queued-message age bound in milliseconds. */
  readonly queueMessageTtlMs?: number
  /** Queued-message turn count bound. */
  readonly queueTurnTtl?: number
  /** Bound-work window after a stopped turn, in milliseconds. */
  readonly boundWorkWindowMs?: number
  /** SIGTERM grace for escaped process termination, in milliseconds. */
  readonly stopKillGraceMs?: number
}
