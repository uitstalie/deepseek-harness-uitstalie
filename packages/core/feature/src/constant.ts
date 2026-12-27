/**
 * Branch constants shared by native packages.
 *
 * Every value here is a branch-added constant that native packages consume, so
 * the native packages and the branch plugins read the same definition. This
 * module is pure TypeScript: it imports no Node or Cordis runtime module, so
 * build-time and client consumers can read it without mounting a service.
 *
 * @module @deepseek-ai/dsh-feature/constant
 */

/** Prompt-section orders the branch adds to the native section order table. */
export const BRANCH_SECTION_ORDERS = Object.freeze({
  /** Harness-owned safety boundary, placed before every behavioral section. */
  HARD_BOUNDARY: 10,
  /** Harness-owned signal discipline, placed after the deployment persona. */
  SIGNAL_DISCIPLINE: 50,
  /** Ask-before-acting intent contract guidance. */
  INTENT_CONTRACT: 350,
  /** Personality output-style prompt sections. */
  PERSONALITY_OUTPUT_STYLE: 690,
  /** Personality writing-rules prompt sections. */
  PERSONALITY_WRITING_RULES: 695,
} as const)

/** Section name of the harness-owned safety boundary. */
export const HARD_BOUNDARY_SECTION = 'harness:hard-boundary'

/** Section name of the harness-owned signal discipline. */
export const SIGNAL_DISCIPLINE_SECTION = 'harness:signal-discipline'

/** Default subject the branch's agent preset templates interpolate as `{{name}}`. */
export const DEFAULT_AGENT_NAME = '大肥鱼'

/**
 * Tools every preset keeps visible regardless of its allow list.
 *
 * `writing_lint` is a general-purpose read-only check whose usefulness does
 * not depend on the preset's role. `workspace_message_send`,
 * `workspace_message_edit`, and `workspace_message_retract` are the reply and
 * pending-next-turn queue channels a dispatched preset needs to report back
 * and to withdraw or rewrite its own still-pending queued message; they stay
 * visible because they are harness communication capabilities, not file
 * permissions. Listing them here instead of in each preset's `allow` keeps a
 * new preset from silently losing them.
 */
export const ALWAYS_VISIBLE: readonly string[] = [
  'writing_lint', 'workspace_message_send', 'workspace_message_edit', 'workspace_message_retract',
]

/**
 * Optional bundles whose rows own the only way a deployment registers a tool.
 *
 * Diagnostic only: a missing allowed name from this table reports the bundle a
 * person can enable. Visibility, permission, and dispatch never read it.
 */
export const OPTIONAL_TOOL_BUNDLES: readonly { readonly bundle: string; readonly tools: readonly string[] }[] = [
  {
    bundle: '@deepseek-ai/dsh-experimental-session-search',
    tools: ['session_search', 'session_event_search', 'session_trace', 'session_event_trace', 'session_event_read'],
  },
]

/**
 * Separate child preset a spawn starts when the deployment selects none. A
 * provider that inherits the parent conversation keeps inheriting instead, and
 * a deployment that configures no preset selection keeps inheriting too.
 */
export const DEFAULT_AGENT_PRESET = 'subagent-slim'

/** Preset a super Workspace uses for a new Session when the request names none. */
export const DEFAULT_SUPER_AGENT_PRESET = 'commander'

/** Default heuristic token budget for one unload batch. */
export const DEFAULT_UNLOAD_MAX_BATCH_TOKENS = 20_000

/** Default minimum pending tokens before any unload runs. */
export const DEFAULT_UNLOAD_MIN_PENDING_TOKENS = 10_000

/** Probe tools whose old results may be replaced by a pointer. */
export const DEFAULT_PROBE_TOOLS = ['read', 'grep', 'glob', 'bash', 'pwsh'] as const

/**
 * Tool completions that count as a dispatch boundary. The composite workspace
 * tools and their fine-grained projections both count, so a preset that
 * allows only the projections keeps the same boundary behavior.
 */
export const DEFAULT_DISPATCH_TOOLS = [
  'workspace_sessions', 'workspace_tasks', 'workspace_message', 'subagent',
  'workspace_sessions_list_workspaces', 'workspace_sessions_list', 'workspace_sessions_get',
  'workspace_sessions_run', 'workspace_sessions_start', 'workspace_sessions_append',
  'workspace_sessions_prompt', 'workspace_sessions_stop', 'workspace_sessions_abort',
  'workspace_sessions_fork', 'workspace_sessions_archive', 'workspace_sessions_compact',
  'workspace_sessions_delete', 'workspace_sessions_job_kill', 'workspace_sessions_job_adopt',
  'workspace_tasks_list', 'workspace_tasks_get', 'workspace_tasks_create', 'workspace_tasks_update',
  'workspace_tasks_receipt',
  'workspace_message_send', 'workspace_message_read', 'workspace_message_status', 'workspace_message_retry',
] as const

/** Workspace role whose Agents hold super-agent authority. */
export const WORKSPACE_ROLE_SUPER = 'super'

/** Workspace role of an ordinary Agent workspace. */
export const WORKSPACE_ROLE_AGENT = 'agent'

/** Durable Workspace roles, ordered from least to most privileged. */
export const WORKSPACE_ROLES = [WORKSPACE_ROLE_AGENT, WORKSPACE_ROLE_SUPER] as const

/** Agent role of a delegated child Agent. */
export const AGENT_ROLE_SUBAGENT = 'subagent'

/** Agent roles, ordered from least to most privileged for tool and prompt gating. */
export const AGENT_ROLES = [AGENT_ROLE_SUBAGENT, WORKSPACE_ROLE_AGENT, WORKSPACE_ROLE_SUPER] as const

/** Cordis service name the dispatch decision ledger is provided under. */
export const WORKSPACE_DECISIONS_SERVICE = 'workspaceDecisions'

/** Cordis service name the dispatch-relation lookup is provided under. */
export const WORKSPACE_DISPATCH_RELATIONS_SERVICE = 'workspaceDispatchRelations'

/** Cordis service name the branch feature switch service is provided under. */
export const FEATURE_SERVICE = 'feature'

/** Cordis service name the baseline agent-instruction API is provided under. */
export const AGENT_INSTRUCTIONS_API_SERVICE = 'agentInstructionsApi'

/** Cordis service name the branch `.dsh` store is provided under. */
export const DSH_STORE_SERVICE = 'dshStore'

/** Cordis service name the branch system environment is provided under. */
export const SYSTEM_ENVIRONMENT_SERVICE = 'systemEnvironment'
