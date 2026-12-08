/**
 * The single definition point for branch features.
 *
 * Every behavior this branch adds to upstream code is named here once, with
 * its two layers: the build-time (`built`) value, which decides whether the
 * code ships at all, and the runtime default, which the `feature` service
 * exposes through each plugin entry's settings-editable config.
 *
 * @module @deepseek-ai/dsh-feature
 */

/** Runtime feature names; one name covers one branch addition. */
export const FEATURE_NAMES = [
  'softToolPolicy',
  'writableRoots',
  'sandboxSoftPolicy',
  'bashGuards',
  'agentInstructions',
  'workspaceSlots',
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
    summary: 'The soft tool policy check in file tools and shell calls.',
  }),
  writableRoots: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.writableRoots',
    summary: 'The branch write-root set for filesystem operations.',
  }),
  sandboxSoftPolicy: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.sandboxSoftPolicy',
    summary: 'The soft policy profiles over model tool calls.',
  }),
  bashGuards: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.bashGuards',
    summary: 'The shell command guards and background-job rules.',
  }),
  agentInstructions: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.agentInstructions',
    summary: 'The registered agent-context sources appended to the native baseline.',
  }),
  workspaceSlots: Object.freeze({
    built: true,
    runtimeDefault: true,
    settingsKey: 'feature.workspaceSlots',
    summary: 'The per-workspace sidebar slots.',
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
