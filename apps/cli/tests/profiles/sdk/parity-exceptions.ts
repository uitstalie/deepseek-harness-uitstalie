/**
 * Recorded differences between the SDK and Desktop standard model context. An entry with `debt` is an inconsistency
 * to fix; fixing it makes the entry stale, so the fix removes it. The entries also apply to the Team-on comparison.
 */
import type { ParityException } from './parity.ts'

const modelSelection = 'Desktop enables subagent model selection and discovery; SDK delegation inherits the caller model by default.'
const webSurface = 'Desktop tells the model about the Web GUI that serves it; the SDK has no graphical surface.'
const harnessSource = 'Desktop composes harness-dev-context to name the Harness checkout that serves its GUI; SDK embedders do not run the GUI.'
const primaryRuntime = 'Desktop always ships the primary runtime and selects it for the desktop profile; the SDK uses it only when the caller provides DSH_PRIMARY_RUNTIME or downloads it, and otherwise points the Office skills at the user Python.'
const presetRegistry = 'Desktop mounts each Session agent from an agent preset selected through the registry; the SDK composes its agent rows directly, so its base row stays disabled.'
const searchWarmup = 'The Web Host starts building the session search index in the background at startup; SDK processes start it at their first search, so short runs do no indexing work.'
const sdkTransport = 'The SDK serves JSON-RPC over stdio instead of a Web server; the rows contribute no model context.'

const workspaceSurface = 'Desktop composes the workspace dispatch tools and their directory and routing sections; the SDK protocol has no workspace surface.'
const memoryPersonality = 'Desktop exposes the deployment memory and personality stores through model tools and prompt sections; an SDK embedder supplies neither.'
const intentContract = 'Desktop composes the agent-loop intent contract (intent_check, intent_heuristic) for stated requests; the SDK composes its agent rows directly.'
const sessionQueryTools = 'Desktop exposes the session-query tools so an agent can read and trace prior Sessions; the SDK connection carries one Session.'
const writingLint = 'Desktop installs the writing-lint default bundle; SDK profiles do not install it by default.'

/** Desktop model tools with no SDK counterpart. */
function desktopTools(reason: string, names: readonly string[]): ParityException[] {
  return names.map(key => ({ kind: 'tool', key, side: 'desktop', reason }))
}

/** Desktop prompt sections with no SDK counterpart. */
function desktopSections(reason: string, names: readonly string[]): ParityException[] {
  return names.map(key => ({ kind: 'section', key, side: 'desktop', reason }))
}

const workspaceTools = [
  'workspace_artifacts', 'workspace_context', 'workspace_judgment',
  'workspace_message', 'workspace_message_edit', 'workspace_message_read', 'workspace_message_retract',
  'workspace_message_retry', 'workspace_message_send', 'workspace_message_status',
  'workspace_sessions', 'workspace_sessions_abort', 'workspace_sessions_append', 'workspace_sessions_archive',
  'workspace_sessions_compact', 'workspace_sessions_delete', 'workspace_sessions_fork', 'workspace_sessions_get',
  'workspace_sessions_job_adopt', 'workspace_sessions_job_kill',
  'workspace_sessions_list', 'workspace_sessions_list_workspaces', 'workspace_sessions_prompt', 'workspace_sessions_run',
  'workspace_sessions_start', 'workspace_sessions_stop',
  'workspace_tasks', 'workspace_tasks_create', 'workspace_tasks_get', 'workspace_tasks_list',
  'workspace_tasks_receipt', 'workspace_tasks_update',
] as const

const personalizationTools = [
  'memory_forget', 'memory_search', 'memory_write',
  'personality_analyze', 'personality_apply',
] as const

const sessionQueryToolNames = [
  'session_event_read', 'session_event_search', 'session_event_trace', 'session_search', 'session_trace',
] as const

const computerUse = 'Desktop enables native Computer Use by default on macOS and Windows. SDK profiles connect to it separately through cua-mcp.'
const nativeDesktop = process.platform === 'darwin' || process.platform === 'win32'
const computerUseTool: readonly ParityException[] = nativeDesktop
  ? [{ kind: 'tool', key: 'cua_run_code', side: 'desktop', reason: computerUse }]
  : []
const computerUseGuidance: readonly ParityException[] = nativeDesktop ? [
  { kind: 'section', key: 'computer-use:dsh-cua', side: 'desktop', reason: computerUse },
  { kind: 'skill', key: 'computer-use', side: 'desktop', reason: computerUse },
] : []
const computerUseBinding: readonly ParityException[] = nativeDesktop
  ? [{ kind: 'section', key: 'tools:sdk/cua', side: 'desktop', reason: computerUse }]
  : []

/** Every accepted difference; an entry that no longer matches an observed difference fails the comparison. */
export const parityExceptions: readonly ParityException[] = [
  ...computerUseTool,
  ...computerUseGuidance,
  { kind: 'tool', key: 'list_subagent_models', side: 'desktop', reason: modelSelection },
  { kind: 'schema', key: 'subagent:/parameters/properties/provider', reason: modelSelection },
  { kind: 'schema', key: 'subagent:/parameters/properties/model', reason: modelSelection },
  { kind: 'schema', key: 'subagent:/parameters/properties/reasoning_effort', reason: modelSelection },
  { kind: 'config', key: 'tool-subagent:/config/modelSelection', reason: modelSelection },
  { kind: 'config', key: 'tool-subagent:/config/modelDiscovery', reason: modelSelection },
  { kind: 'section', key: 'app:web-surface', side: 'desktop', reason: webSurface },
  { kind: 'section', key: 'runtime-context/app:web-surface', side: 'desktop', reason: webSurface },
  { kind: 'section', key: 'harness:source', side: 'desktop', reason: harnessSource },
  { kind: 'section', key: 'runtime-context/harness:source', side: 'desktop', reason: harnessSource },
  { kind: 'config', key: 'tool-cua', side: 'desktop',
    reason: 'Desktop opts its standard preset into native Computer use when enabled. The SDK profile has no preset.' },
  { kind: 'config', key: 'tool-plugin-manager:/disabled',
    reason: 'Desktop gates the tool on a profile-backed Host; the SDK always boots a profile, so both expose plugin_manager.' },
  { kind: 'config', key: 'tool-plugin-market', side: 'desktop',
    reason: 'The Desktop preset declares the plugin market tools switched off; the SDK profile omits the row, so neither side exposes the tools.' },
  { kind: 'config', key: 'workspace-dependencies:/disabled', reason: primaryRuntime },
  { kind: 'config', key: 'workspace-dependencies:/config/source', reason: primaryRuntime },
  { kind: 'config', key: 'workspace-dependencies:/config/root', reason: primaryRuntime },
  { kind: 'config', key: 'skill-office:/config/pythonEnvironment', reason: primaryRuntime },
  { kind: 'config', key: 'hmr:/disabled',
    reason: 'The SDK disables HMR so one stdio connection never observes its server or agent dependencies replaced; plugin_manager changes report restart-required instead of applied.' },
  { kind: 'config', key: 'session-title-llm:/disabled',
    reason: 'The SDK has no title surface and skips the separate title request; the request is outside the agent context.' },
  { kind: 'config', key: 'sdk-app-startup', side: 'sdk', reason: sdkTransport },
  { kind: 'config', key: 'sdk-jsonrpc-server', side: 'sdk', reason: sdkTransport },
  { kind: 'config', key: 'agent-preset-registry:/disabled', reason: presetRegistry },
  { kind: 'config', key: 'agent-preset-registry:/config', reason: presetRegistry },
  { kind: 'config', key: 'session-search-sqlite:/config/warmup', reason: searchWarmup },
  { kind: 'config', key: 'connection:/config', reason: 'Desktop passes the trusted hosts of its Web server to the client connection; the SDK has no browser transport.' },
  { kind: 'config', key: 'action-cards:/config',
    reason: 'The Desktop 全能档 switches the recommendation cards off (packages/bundle/web-app/cordis.patch.uitstalie.yml); the SDK keeps the upstream defaults.' },
  { kind: 'skill', key: 'official-plugins', side: 'sdk',
    reason: 'The Desktop 全能档 disables the recommendation cards, so their skills leave its catalog; the SDK keeps the upstream defaults.' },
  { kind: 'skill', key: 'personalized-pages', side: 'sdk',
    reason: 'The Desktop 全能档 disables the recommendation cards, so their skills leave its catalog; the SDK keeps the upstream defaults.' },
  { kind: 'config', key: 'intent-contract', side: 'desktop',
    reason: intentContract },
  { kind: 'section', key: 'deployment:persona-prefix',
    reason: 'Desktop names its deployment persona; an SDK embedder supplies no persona prefix.' },
  { kind: 'config', key: 'persona:/config/prefix',
    reason: 'Desktop names its deployment persona; an SDK embedder supplies no persona prefix.' },
  ...desktopTools(workspaceSurface, workspaceTools),
  ...desktopSections(workspaceSurface, ['workspace-directory', 'workspace-routing']),
  ...desktopTools(memoryPersonality, personalizationTools),
  ...desktopSections(memoryPersonality, ['memory', 'personality', 'personality:output-style', 'personality:writing-rules']),
  ...desktopTools(intentContract, ['intent_check', 'intent_heuristic']),
  { kind: 'section', key: 'harness:intent-contract', side: 'desktop', reason: intentContract },
  ...desktopTools(sessionQueryTools, sessionQueryToolNames),
  { kind: 'section', key: 'tool:session-query', side: 'desktop', reason: sessionQueryTools },
  { kind: 'tool', key: 'count_tokens', side: 'desktop',
    reason: 'Desktop counts DeepSeek V4 tokens for a budget the SDK exposes no surface for.' },
  { kind: 'tool', key: 'writing_lint', side: 'desktop', reason: writingLint },
  { kind: 'tool', key: 'manage_rules', side: 'desktop',
    reason: 'Desktop exposes the workspace .dsh rules; the SDK has no workspace root to carry them.' },
  { kind: 'tool', key: 'manage_skills', side: 'desktop',
    reason: 'Desktop exposes the workspace .dsh skills; the SDK has no workspace root to carry them.' },
  { kind: 'tool', key: 'workspace_index', side: 'desktop',
    reason: 'Desktop exposes the workspace index and structure snapshot; the SDK has no workspace root to carry them.' },
  { kind: 'tool', key: 'workspace_records', side: 'desktop',
    reason: 'Desktop exposes workspace project records; the SDK has no workspace root to carry them.' },
  { kind: 'tool', key: 'ask_user_question_plus', side: 'desktop',
    reason: 'Desktop renders the plus question form in its GUI; the SDK answers through its protocol only.' },
  { kind: 'section', key: 'harness:working-discipline', side: 'desktop',
    reason: 'Desktop states the deployment working discipline for its own sessions; an SDK embedder supplies its own instructions.' },
]

const graphicalContext: readonly ParityException[] = [
  { kind: 'section', key: 'app:web-surface', side: 'desktop', reason: webSurface },
  { kind: 'section', key: 'runtime-context/app:web-surface', side: 'desktop', reason: webSurface },
  { kind: 'section', key: 'harness:source', side: 'desktop', reason: harnessSource },
  { kind: 'section', key: 'runtime-context/harness:source', side: 'desktop', reason: harnessSource },
]

const localPresetTools: readonly ParityException[] = [
  ...desktopTools(workspaceSurface, workspaceTools),
  ...desktopTools(memoryPersonality, personalizationTools),
  ...desktopTools(sessionQueryTools, sessionQueryToolNames),
  { kind: 'tool', key: 'writing_lint', side: 'desktop', reason: writingLint },
  { kind: 'tool', key: 'count_tokens', side: 'desktop',
    reason: 'Desktop counts DeepSeek V4 tokens for a budget the SDK exposes no surface for.' },
  { kind: 'tool', key: 'manage_rules', side: 'desktop',
    reason: 'Desktop exposes the workspace .dsh rules; the SDK has no workspace root to carry them.' },
  { kind: 'tool', key: 'manage_skills', side: 'desktop',
    reason: 'Desktop exposes the workspace .dsh skills; the SDK has no workspace root to carry them.' },
  { kind: 'tool', key: 'workspace_index', side: 'desktop',
    reason: 'Desktop exposes the workspace index and structure snapshot; the SDK has no workspace root to carry them.' },
  { kind: 'tool', key: 'workspace_records', side: 'desktop',
    reason: 'Desktop exposes workspace project records; the SDK has no workspace root to carry them.' },
  { kind: 'tool', key: 'ask_user_question_plus', side: 'desktop',
    reason: 'Desktop renders the plus question form in its GUI; the SDK answers through its protocol only.' },
]

function presetTools(keys: readonly string[]): ParityException[] {
  const wanted = new Set(keys)
  return localPresetTools.filter(exception => wanted.has(exception.key))
}

const localPresetSections: readonly ParityException[] = [
  ...desktopSections(workspaceSurface, ['workspace-directory', 'workspace-routing']),
  ...desktopSections(memoryPersonality, ['memory', 'personality', 'personality:output-style', 'personality:writing-rules']),
  { kind: 'section', key: 'tool:session-query', side: 'desktop', reason: sessionQueryTools },
  { kind: 'section', key: 'harness:working-discipline', side: 'desktop',
    reason: 'Desktop states the deployment working discipline for its own sessions; an SDK embedder supplies its own instructions.' },
]

const presetSkills: readonly ParityException[] = [
  { kind: 'skill', key: 'official-plugins', side: 'sdk',
    reason: 'The Desktop 全能档 disables the recommendation cards, so their skills leave its catalog; the SDK keeps the upstream defaults.' },
  { kind: 'skill', key: 'personalized-pages', side: 'sdk',
    reason: 'The Desktop 全能档 disables the recommendation cards, so their skills leave its catalog; the SDK keeps the upstream defaults.' },
]

/**
 * Every accepted difference between an Agent of the `sdk-preset` profile and the Desktop Agent of the same agent
 * preset, by preset id. Both sides mount the same child rows, so only Host rows of one side can differ. A preset
 * whose persona is the complete system prompt renders no Host section. A preset the Web bundle declares needs an
 * entry here.
 */
export const presetParityExceptions: Readonly<Record<string, readonly ParityException[]>> = {
  standard: [...graphicalContext, ...computerUseTool, ...computerUseGuidance, ...localPresetSections, ...localPresetTools, ...presetSkills],
  chat: [
    ...desktopTools(workspaceSurface, ['workspace_message_edit', 'workspace_message_retract', 'workspace_message_send']),
    ...desktopTools(writingLint, ['writing_lint']),
  ],
  ptc: [
    ...graphicalContext, ...computerUseBinding, ...computerUseGuidance, ...localPresetSections, ...presetSkills,
    { kind: 'section', key: 'tools:sdk', reason: 'Desktop includes its branch-local Host tools in the programmatic tool catalog; the SDK catalog carries only the upstream composition.' },
  ],
  minimal: [
    ...graphicalContext.filter(exception => !exception.key.startsWith('runtime-context/')),
    ...localPresetSections, ...presetTools(['workspace_message_edit', 'workspace_message_retract', 'workspace_message_send', 'writing_lint']),
  ],
  cordis: [...graphicalContext, ...computerUseTool, ...computerUseGuidance, ...localPresetSections, ...localPresetTools],
  reviewer: [...graphicalContext, ...localPresetSections, ...presetTools(['session_event_read', 'workspace_message_edit', 'workspace_message_retract', 'workspace_message_send', 'writing_lint'])],
  commander: [
    ...graphicalContext, ...localPresetSections,
    ...presetTools(['session_event_read', 'workspace_context', 'workspace_index', 'workspace_judgment', 'workspace_message_edit', 'workspace_message_retract', 'workspace_message_send', 'workspace_message_status', 'workspace_sessions_list_workspaces', 'workspace_sessions_list', 'workspace_sessions_get', 'workspace_sessions_run', 'workspace_sessions_prompt', 'workspace_sessions_abort', 'workspace_sessions_compact', 'workspace_tasks_create', 'workspace_tasks_get', 'workspace_tasks_update', 'workspace_records', 'writing_lint']),
  ],
  allround: [...graphicalContext, ...computerUseTool, ...computerUseGuidance, ...localPresetSections, ...localPresetTools],
  actor: [...graphicalContext, ...localPresetSections, ...presetTools(['session_event_read', 'workspace_context', 'workspace_judgment', 'workspace_message_edit', 'workspace_message_retract', 'workspace_message_send', 'writing_lint'])],
  'subagent-slim': [...graphicalContext, ...localPresetSections, ...presetTools(['workspace_message_edit', 'workspace_message_retract', 'workspace_message_send', 'writing_lint'])],
}

const browserTransport = 'Desktop serves a browser client over its Web server; the row carries that transport, the client module roster, or the client runtime. The SDK serves JSON-RPC over stdio.'
const browserApi = 'The row serves the browser client: a Remote API, a GUI action, or a Session projection the GUI renders. The SDK protocol exposes none of them.'
const desktopOnly = 'Product telemetry and analytics of the desktop application; the row is switched off outside the desktop profile.'

/** Desktop Host rows that `sdk-preset` lacks, with the reason each has no counterpart. */
function desktopOnlyRows(reason: string, ids: readonly string[]): ParityException[] {
  return ids.map(key => ({ kind: 'config', key, side: 'desktop', reason }))
}

/**
 * Every accepted difference between the Host rows of the `sdk-preset` profile and the Desktop composition; the agent
 * preset child rows must be equal and take no exception. Desktop rows of browser UI plugins are not compared.
 */
export const presetConfigParityExceptions: readonly ParityException[] = [
  { kind: 'config', key: 'sdk-app-startup', side: 'sdk', reason: sdkTransport },
  { kind: 'config', key: 'sdk-jsonrpc-server', side: 'sdk', reason: sdkTransport },
  { kind: 'config', key: 'personality-name', side: 'sdk',
    reason: 'The SDK preset bundle registers the {{name}} prompt variable from its own startup entry; Desktop gets that variable from the optional personality capability.' },
  ...desktopOnlyRows(browserTransport, [
    'web-startup', 'webserver', 'authentication-token', 'api-remotes', 'cordis-client-runner', 'client-hmr', 'modules',
    'script-realm', 'script-realm-iframe', 'locale', 'shortcuts', 'resources', 'input-trigger', 'client-commands', 'remote-connection',
  ]),
  ...desktopOnlyRows(browserApi, [
    'session-controller', 'job-controller', 'terminal-controller', 'workspace-files', 'settings-controller',
    'workspace-controller', 'directory-picker', 'plugin-inventory', 'open-in-app', 'shared-texture', 'session-log-download',
    'message-feedback', 'message-quotes', 'session-stats', 'session-turn-outline', 'workspace-changes', 'deepseek-chat-import',
    'deepseek-account-notifications',
  ]),
  { kind: 'config', key: 'device-hub', side: 'desktop',
    reason: 'Device Hub tracks browser logins and presence for the Web client. The SDK has no browser login.' },
  ...desktopOnlyRows(desktopOnly, ['desktop-product-telemetry', 'product-analytics']),
  { kind: 'config', key: 'web-runtime', side: 'desktop', reason: webSurface },
  { kind: 'config', key: 'action-cards:/config',
    reason: 'The Desktop 全能档 switches the recommendation cards off (packages/bundle/web-app/cordis.patch.uitstalie.yml); the SDK keeps the upstream defaults.' },
  { kind: 'config', key: 'agent-instructions:/disabled',
    reason: 'The SDK disables the native agent-instructions row; Desktop runs it and decorates it with agent-instructions-plus.' },
  ...desktopOnlyRows(
    'The Desktop 全能档 composes branch-local Host rows that the SDK preset bundle keeps out of its upstream composition.',
    [
      'agent-instructions-plus', 'dafeiyu', 'home-backup', 'store-atom', 'system-environment',
      'llm-plus', 'models-dev', 'token-calculator', 'tool-writing-lint', 'persona-card',
    ],
  ),
  ...desktopOnlyRows(memoryPersonality, ['memory', 'personality']),
  ...desktopOnlyRows(workspaceSurface, ['workspace-tools']),
  ...desktopOnlyRows('Desktop exposes the workspace .dsh domain tools; the SDK has no workspace root to carry them.', ['tool-dsh-store']),
  ...desktopOnlyRows(sessionQueryTools, ['optional-session-query-sqlite', 'optional-tool-session-query']),
  { kind: 'config', key: 'harness-dev-context', side: 'desktop', reason: harnessSource },
  { kind: 'config', key: 'session-reference', side: 'desktop',
    reason: 'A Session reference enters a prompt through the Web composer; the SDK protocol carries text and image blocks only.' },
  { kind: 'config', key: 'mcp-account', side: 'desktop',
    reason: 'Starting an MCP OAuth authorization needs the Web server; the SDK connects OAuth servers only with a saved grant.' },
  { kind: 'config', key: 'session-title-llm:/disabled',
    reason: 'The SDK has no title surface and skips the separate title request, which would add a model call to each Session; the request is outside the agent context.' },
  { kind: 'config', key: 'connection:/config', reason: 'Desktop passes the trusted hosts of its Web server to the client connection; the SDK has no browser transport.' },
  { kind: 'config', key: 'workspace-dependencies:/disabled', reason: primaryRuntime },
  { kind: 'config', key: 'workspace-dependencies:/config/source', reason: primaryRuntime },
  { kind: 'config', key: 'workspace-dependencies:/config/root', reason: primaryRuntime },
  { kind: 'config', key: 'skill-office:/config/pythonEnvironment', reason: primaryRuntime },
  ...desktopOnlyRows(computerUse, ['ui-cua', 'cua-runtime']),
  { kind: 'config', key: 'session-search-sqlite:/config/warmup', reason: searchWarmup },
]
