/**
 * The `feature` service: the runtime layer of the branch feature switches.
 *
 * The service's config is the runtime layer. Each plugin entry carries its own
 * settings section, so editing the feature entry in settings replays that
 * entry with the new values; consumers resolve the service when they gate, so
 * a replay reaches them without a consumer restart.
 *
 * The build-time layer lives in {@link FEATURES}: a feature that is not built
 * stays disabled no matter what the runtime layer says.
 *
 * @module @deepseek-ai/dsh-feature
 */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { FEATURES, FEATURE_NAMES, resolveEnabled, type FeatureName } from './feature.ts'

/** Runtime-layer values of every feature; the schema supplies the defaults. */
export interface Config {
  /** The soft tool policy check. Defaults to `true`. */
  softToolPolicy?: boolean
  /** The branch write-root set. Defaults to `true`. */
  writableRoots?: boolean
  /** The soft policy profiles. Defaults to `true`. */
  sandboxSoftPolicy?: boolean
  /** The shell command guards. Defaults to `true`. */
  bashGuards?: boolean
  /** The registered agent-context sources. Defaults to `true`. */
  agentInstructions?: boolean
  /** The per-workspace sidebar slots. Defaults to `true`. */
  workspaceSlots?: boolean
}

/** One feature's read API. */
export interface FeatureHandle {
  /**
   * Whether the feature is active in this process.
   *
   * @returns `true` only when the build contains the feature and the runtime layer enables it.
   */
  isEnabled(): boolean
  /**
   * The inverse of {@link FeatureHandle.isEnabled}.
   *
   * @returns `true` when the feature is inactive.
   */
  isDisabled(): boolean
}

/** Named, settings-editable feature switches; see {@link FeatureService}. */
export class FeatureService extends Service {
  /**
   * Each schema default is the feature definition's `runtimeDefault`, so a
   * switch default changes in one place. A composed entry that sets a switch
   * explicitly still overrides it, and a host that omits the `feature` entry
   * entirely reads every switch as disabled.
   */
  static Config = z.object({
    softToolPolicy: z.boolean().default(FEATURES.softToolPolicy.runtimeDefault),
    writableRoots: z.boolean().default(FEATURES.writableRoots.runtimeDefault),
    sandboxSoftPolicy: z.boolean().default(FEATURES.sandboxSoftPolicy.runtimeDefault),
    bashGuards: z.boolean().default(FEATURES.bashGuards.runtimeDefault),
    agentInstructions: z.boolean().default(FEATURES.agentInstructions.runtimeDefault),
    workspaceSlots: z.boolean().default(FEATURES.workspaceSlots.runtimeDefault),
  })

  private readonly values: Readonly<Record<FeatureName, boolean>>
  private readonly handles: Readonly<Record<FeatureName, FeatureHandle>>

  constructor(ctx: Context, config: Config) {
    super(ctx, 'feature')
    this.values = Object.freeze(Object.fromEntries(
      FEATURE_NAMES.map(name => [name, config[name] ?? FEATURES[name].runtimeDefault]),
    ) as Record<FeatureName, boolean>)
    this.handles = Object.freeze(Object.fromEntries(
      FEATURE_NAMES.map(name => [name, Object.freeze({
        isEnabled: () => resolveEnabled(name, this.values[name]),
        isDisabled: () => !resolveEnabled(name, this.values[name]),
      })]),
    ) as Record<FeatureName, FeatureHandle>)
  }

  /**
   * Whether one named feature is active.
   *
   * @param name - The feature name.
   * @returns `true` only when the build contains the feature and the runtime layer enables it.
   */
  isEnabled(name: FeatureName): boolean {
    return this.handles[name].isEnabled()
  }

  /**
   * The inverse of {@link FeatureService.isEnabled}.
   *
   * @param name - The feature name.
   * @returns `true` when the feature is inactive.
   */
  isDisabled(name: FeatureName): boolean {
    return this.handles[name].isDisabled()
  }

  /** The soft tool policy check. */
  get softToolPolicy(): FeatureHandle { return this.handles.softToolPolicy }
  /** The branch write-root set. */
  get writableRoots(): FeatureHandle { return this.handles.writableRoots }
  /** The soft policy profiles. */
  get sandboxSoftPolicy(): FeatureHandle { return this.handles.sandboxSoftPolicy }
  /** The shell command guards. */
  get bashGuards(): FeatureHandle { return this.handles.bashGuards }
  /** The registered agent-context sources. */
  get agentInstructions(): FeatureHandle { return this.handles.agentInstructions }
  /** The per-workspace sidebar slots. */
  get workspaceSlots(): FeatureHandle { return this.handles.workspaceSlots }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    feature: FeatureService
  }
}

/**
 * Gate read for code that runs outside the consumer's own apply: the call
 * site resolves the service each time, so a settings replay of the feature
 * entry takes effect without restarting the caller. A missing service means
 * the feature entry is not composed, which reads as disabled.
 *
 * @param ctx - The calling plugin's context.
 * @param name - The feature name.
 * @returns Whether the feature is active.
 */
export function featureEnabled(ctx: Context, name: FeatureName): boolean {
  return ctx.get('feature')?.isEnabled(name) ?? false
}

export default FeatureService
