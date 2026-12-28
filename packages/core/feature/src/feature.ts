/**
 * The single definition point for branch features.
 *
 * Every runtime-gated behavior this branch adds to upstream code is named
 * here once, with its two layers: the build-time (`built`) value, which
 * decides whether the code ships at all, and the runtime default, which the
 * `feature` service exposes through each plugin entry's settings-editable
 * config.
 *
 * @module @deepseek-ai/dsh-feature
 */

/** Runtime feature names; one name covers one branch addition. */
export const FEATURE_NAMES = [
  'softToolPolicy',
  'agentInstructions',
  'toolPairRepair',
  'compactionUnload',
  'compactionWholeTurnUnload',
  'signalDiscipline',
  'workspaceRole',
  'subagentPresetDefault',
  'headlessPolicy',
  'alwaysVisibleTools',
  'workspaceDecisionSeam',
  'workspaceDispatchRelations',
  'workspaceStorageMirror',
  'providerDeveloperInstructions',
  'systemReminderFence',
] as const

/** One defined feature name. */
export type FeatureName = (typeof FEATURE_NAMES)[number]

/** The two layers and the settings key of one feature. */
export interface FeatureDefinition {
  /**
   * Build-time layer: `false` means this build contains no code for the
   * feature, so no runtime value can enable it.
   */
  readonly built: boolean
  /**
   * Runtime layer default, applied when the composed `feature` entry omits the
   * switch. {@link FeatureService.Config} reads it, so this field is the one
   * place a default changes.
   */
  readonly runtimeDefault: boolean
  /** The settings key that carries the runtime layer. */
  readonly settingsKey: string
  /** What the feature adds when enabled. */
  readonly summary: string
  /**
   * Other features that must also be active while this one is active.
   * `FeatureService` rejects an enabled feature whose required feature is
   * disabled at load, naming the related settings keys and the fix.
   */
  readonly requires?: readonly FeatureName[]
}

/**
 * The defined features.
 *
 * `built` is `true` in this branch's build and `false` in an upstream build;
 * `runtimeDefault` is `true` because the uitstalie distribution ships every
 * branch addition enabled. An upstream composition keeps its behavior by not
 * composing the `feature` entry at all, which reads as disabled.
 */
export const FEATURES: Readonly<Record<FeatureName, FeatureDefinition>> = Object.freeze({
  softToolPolicy: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.softToolPolicy',
    summary: 'The soft tool policy check in file tools.',
  }),
  agentInstructions: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.agentInstructions',
    summary: 'The registered agent-context sources appended to the native baseline.',
  }),
  toolPairRepair: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.toolPairRepair',
    summary: 'The request-local tool-pair repair before provider calls in the agent loop.',
  }),
  compactionUnload: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.compactionUnload',
    summary: 'The closed-turn tool-result unloading pass in basic compaction.',
  }),
  compactionWholeTurnUnload: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.compactionWholeTurnUnload',
    summary: 'The whole-turn unloading tier of basic compaction, which also requires compactionUnload and workspaceDecisionSeam.',
    requires: Object.freeze(['compactionUnload', 'workspaceDecisionSeam'] as const),
  }),
  signalDiscipline: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.signalDiscipline',
    summary: 'The harness-owned hard-boundary and signal-discipline prompt sections.',
  }),
  workspaceRole: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.workspaceRole',
    summary: 'The durable Workspace role driving Agent role, the commander default preset, and the client Workspace projection.',
  }),
  subagentPresetDefault: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.subagentPresetDefault',
    summary: 'The subagent-slim default for an unconfigured independent spawn child in the delegated-agent tool.',
  }),
  headlessPolicy: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.headlessPolicy',
    summary: 'The headless --policy flag and config field selecting tool-policy profiles.',
  }),
  alwaysVisibleTools: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.alwaysVisibleTools',
    summary: 'Whether each preset tool-face appends the ALWAYS_VISIBLE baseline to its allow list.',
  }),
  workspaceDecisionSeam: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.workspaceDecisionSeam',
    summary: 'The workspace decision-ledger seam consulted by delegated Agents and closed-turn unloading.',
  }),
  workspaceDispatchRelations: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.workspaceDispatchRelations',
    summary: 'The dispatch-relation authorization for cross-workspace Session reads.',
  }),
  workspaceStorageMirror: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.workspaceStorageMirror',
    summary: 'The per-domain storage mirror seam for the workspace storage dual write.',
  }),
  providerDeveloperInstructions: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.providerDeveloperInstructions',
    summary: 'Keeping non-tool developer instructions on routes without tool updates.',
  }),
  systemReminderFence: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.systemReminderFence',
    summary: 'Neutralizing system-reminder delimiters in contributed runtime-context text.',
  }),
})

/**
 * Resolve one feature's effective value from its two layers.
 *
 * @param name - The feature name.
 * @param runtime - The runtime-layer value.
 * @returns `true` only when the build contains the feature and the runtime layer enables it.
 */
export function resolveEnabled(name: FeatureName, runtime: boolean): boolean {
  return resolveLayer(FEATURES[name], runtime)
}

/**
 * Apply the layer rule to one definition: the build-time layer wins, and the
 * runtime layer only decides among built features.
 *
 * @param definition - The feature definition.
 * @param runtime - The runtime-layer value.
 * @returns Whether the feature is active.
 */
export function resolveLayer(definition: FeatureDefinition, runtime: boolean): boolean {
  return definition.built && runtime
}
