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
import { FEATURE_SERVICE } from './constant.ts'
import { FEATURES, FEATURE_NAMES, resolveEnabled, type FeatureName } from './feature.ts'

/** Runtime-layer values of every feature; the schema supplies the defaults. */
export interface Config {
  /** The soft tool policy check. Defaults to `true`. */
  softToolPolicy?: boolean
  /** The registered agent-context sources. Defaults to `true`. */
  agentInstructions?: boolean
  /** The request-local tool-pair repair before provider calls. Defaults to `true`. */
  toolPairRepair?: boolean
  /** The closed-turn tool-result unloading pass in basic compaction. Defaults to `true`. */
  compactionUnload?: boolean
  /** The harness-owned hard-boundary and signal-discipline prompt sections. Defaults to `true`. */
  signalDiscipline?: boolean
  /** The durable Workspace role driving Agent role, presets, and the client projection. Defaults to `true`. */
  workspaceRole?: boolean
  /** The subagent-slim default and empty-allowlist selection in the delegated-agent tool. Defaults to `true`. */
  subagentPresetDefault?: boolean
  /** The headless `--policy` flag and config field. Defaults to `true`. */
  headlessPolicy?: boolean
  /** The always-visible tool baseline every preset face adds. Defaults to `true`. */
  alwaysVisibleTools?: boolean
  /** The workspace decision-ledger seam consulted by delegated Agents and closed-turn unloading. Defaults to `true`. */
  workspaceDecisionSeam?: boolean
  /** The dispatch-relation authorization for cross-workspace Session reads. Defaults to `true`. */
  workspaceDispatchRelations?: boolean
  /** The per-domain storage mirror seam for the workspace storage dual write. Defaults to `true`. */
  workspaceStorageMirror?: boolean
  /** The background session-search index build and the index build status report. Defaults to `true`. */
  sessionIndexStatus?: boolean
  /** Keeping non-tool developer instructions on routes without tool updates. Defaults to `true`. */
  providerDeveloperInstructions?: boolean
  /** The session-search optional bundle selected by default in shipped profile templates. Defaults to `true`. */
  sessionSearchDefaultBundle?: boolean
  /** Neutralizing system-reminder delimiters in contributed runtime-context text. Defaults to `true`. */
  systemReminderFence?: boolean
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
    agentInstructions: z.boolean().default(FEATURES.agentInstructions.runtimeDefault),
    toolPairRepair: z.boolean().default(FEATURES.toolPairRepair.runtimeDefault),
    compactionUnload: z.boolean().default(FEATURES.compactionUnload.runtimeDefault),
    signalDiscipline: z.boolean().default(FEATURES.signalDiscipline.runtimeDefault),
    workspaceRole: z.boolean().default(FEATURES.workspaceRole.runtimeDefault),
    subagentPresetDefault: z.boolean().default(FEATURES.subagentPresetDefault.runtimeDefault),
    headlessPolicy: z.boolean().default(FEATURES.headlessPolicy.runtimeDefault),
    alwaysVisibleTools: z.boolean().default(FEATURES.alwaysVisibleTools.runtimeDefault),
    workspaceDecisionSeam: z.boolean().default(FEATURES.workspaceDecisionSeam.runtimeDefault),
    workspaceDispatchRelations: z.boolean().default(FEATURES.workspaceDispatchRelations.runtimeDefault),
    workspaceStorageMirror: z.boolean().default(FEATURES.workspaceStorageMirror.runtimeDefault),
    sessionIndexStatus: z.boolean().default(FEATURES.sessionIndexStatus.runtimeDefault),
    providerDeveloperInstructions: z.boolean().default(FEATURES.providerDeveloperInstructions.runtimeDefault),
    sessionSearchDefaultBundle: z.boolean().default(FEATURES.sessionSearchDefaultBundle.runtimeDefault),
    systemReminderFence: z.boolean().default(FEATURES.systemReminderFence.runtimeDefault),
  })

  private readonly values: Readonly<Record<FeatureName, boolean>>
  private readonly handles: Readonly<Record<FeatureName, FeatureHandle>>

  constructor(ctx: Context, config: Config) {
    super(ctx, FEATURE_SERVICE)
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
  /** The registered agent-context sources. */
  get agentInstructions(): FeatureHandle { return this.handles.agentInstructions }
  /** The request-local tool-pair repair before provider calls. */
  get toolPairRepair(): FeatureHandle { return this.handles.toolPairRepair }
  /** The closed-turn tool-result unloading pass in basic compaction. */
  get compactionUnload(): FeatureHandle { return this.handles.compactionUnload }
  /** The harness-owned hard-boundary and signal-discipline prompt sections. */
  get signalDiscipline(): FeatureHandle { return this.handles.signalDiscipline }
  /** The durable Workspace role driving Agent role, presets, and the client projection. */
  get workspaceRole(): FeatureHandle { return this.handles.workspaceRole }
  /** The subagent-slim default and empty-allowlist selection in the delegated-agent tool. */
  get subagentPresetDefault(): FeatureHandle { return this.handles.subagentPresetDefault }
  /** The headless `--policy` flag and config field. */
  get headlessPolicy(): FeatureHandle { return this.handles.headlessPolicy }
  /** The always-visible tool baseline every preset face adds. */
  get alwaysVisibleTools(): FeatureHandle { return this.handles.alwaysVisibleTools }
  /** The workspace decision-ledger seam consulted by delegated Agents and closed-turn unloading. */
  get workspaceDecisionSeam(): FeatureHandle { return this.handles.workspaceDecisionSeam }
  /** The dispatch-relation authorization for cross-workspace Session reads. */
  get workspaceDispatchRelations(): FeatureHandle { return this.handles.workspaceDispatchRelations }
  /** The per-domain storage mirror seam for the workspace storage dual write. */
  get workspaceStorageMirror(): FeatureHandle { return this.handles.workspaceStorageMirror }
  /** The background session-search index build and the index build status report. */
  get sessionIndexStatus(): FeatureHandle { return this.handles.sessionIndexStatus }
  /** Keeping non-tool developer instructions on routes without tool updates. */
  get providerDeveloperInstructions(): FeatureHandle { return this.handles.providerDeveloperInstructions }
  /** The session-search optional bundle selected by default in shipped profile templates. */
  get sessionSearchDefaultBundle(): FeatureHandle { return this.handles.sessionSearchDefaultBundle }
  /** Neutralizing system-reminder delimiters in contributed runtime-context text. */
  get systemReminderFence(): FeatureHandle { return this.handles.systemReminderFence }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    feature: FeatureService
  }
}

export default FeatureService
