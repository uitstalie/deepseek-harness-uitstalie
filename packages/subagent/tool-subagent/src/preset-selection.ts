/** Deployment-owned preset choices for one delegation tool. */
import { SubagentError } from '@deepseek-ai/dsh-subagent'
import type { SubagentProvider } from '@deepseek-ai/dsh-subagent'

/**
 * Separate child preset a spawn starts when the deployment selects none. A
 * provider that inherits the parent conversation keeps inheriting instead, and
 * a deployment that configures no preset selection keeps inheriting too.
 */
export const DEFAULT_AGENT_PRESET = 'subagent-slim'

/** Optional default and model-selectable preset ids for a spawn tool. */
export interface PresetSelectionConfig {
  /**
   * Default independent preset for a fresh child. Omission selects
   * {@link DEFAULT_AGENT_PRESET} once the deployment configures an allowlist.
   */
  agentPreset?: string
  /**
   * Preset ids the model may choose through `agent_preset`. Omission disables
   * the parameter; an empty list enables the deployment default while offering
   * the model no expert choice.
   */
  allowedAgentPresets?: string[] | undefined
}

/** Untrusted preset selection from model/tool JSON. */
export interface PresetSelectionRequest {
  readonly agent_preset?: unknown
}

/** Validates configured choices and resolves model input against the allowlist. */
export class SubagentPresetSelection {
  /**
   * @param config - deployment choices for this tool instance.
   * @param defaultSelection - whether the empty-allowlist default selection
   *   (`feature.subagentPresetDefault`) is active; omitted keeps the upstream
   *   inheritance/default rules.
   */
  constructor(private readonly config: PresetSelectionConfig, private readonly defaultSelection = false) {
    const { agentPreset, allowedAgentPresets } = config
    if (allowedAgentPresets === undefined) return
    if (new Set(allowedAgentPresets).size !== allowedAgentPresets.length) {
      throw new Error('tool-subagent: allowedAgentPresets contains duplicate preset ids')
    }
    if (!this.defaultSelection && allowedAgentPresets.length === 0) {
      throw /* plain-error: legacy */ new Error('tool-subagent: allowedAgentPresets must name at least one preset')
    }
    if (agentPreset !== undefined
      && (this.defaultSelection ? allowedAgentPresets.length > 0 : true)
      && !allowedAgentPresets.includes(agentPreset)) {
      throw /* plain-error: legacy */ new Error('tool-subagent: agentPreset must be included in a non-empty allowedAgentPresets')
    }
  }

  /** Whether this tool requires the preset service and an independently composing provider. */
  get configured(): boolean {
    return this.config.agentPreset !== undefined || this.config.allowedAgentPresets !== undefined
  }

  /** Preset ids advertised in the model parameter; empty keeps the parameter out of the schema. */
  get choices(): readonly string[] | undefined {
    if (!this.defaultSelection) return this.config.allowedAgentPresets
    return this.config.allowedAgentPresets === undefined || this.config.allowedAgentPresets.length === 0
      ? undefined
      : this.config.allowedAgentPresets
  }

  /** Model-visible selection and default guidance. */
  get description(): string {
    if (!this.defaultSelection) {
      const fallback = this.config.agentPreset === undefined
        ? "Omit to inherit the parent agent's current preset."
        : `Omit to use ${this.config.agentPreset}.`
      return `Agent preset for this child. ${fallback}`
    }
    const fallback = this.config.agentPreset ?? DEFAULT_AGENT_PRESET
    return `Agent preset for this child. Set it when an allowed preset fits the task better than the default; omit to use ${fallback}.`
  }

  /**
   * Model-visible prompt advice for a tool whose schema exposes `agent_preset`.
   * @param toolName - Model-visible delegation tool name.
   * @returns Guidance text, or undefined when no allowlist offers a choice.
   */
  guidance(toolName: string): string | undefined {
    if (!this.defaultSelection || this.choices === undefined) return undefined
    return `When calling \`${toolName}\`, consider whether one of the allowed agent presets fits the task better than the default; if so, set \`agent_preset\` to that preset's id.`
  }

  /**
   * Reject independent selection for providers that inherit conversation history or lack support.
   * @param provider - Currently registered delegation provider.
   */
  assertProvider(provider: SubagentProvider): void {
    if (this.configured && (!provider.capabilities.agentPreset || provider.inheritsParentContext)) {
      throw new Error(`tool-subagent: provider "${provider.name}" does not support independent agent preset selection`)
    }
  }

  /**
   * Validate model input and apply the deployment default.
   * @param request - Model-supplied tool arguments.
   * @param independent - Whether the provider starts a fresh conversation and
   *   supports an independent preset; a provider that inherits the parent
   *   conversation keeps inheriting when no preset is configured.
   * @returns Selected preset id, or omission to inherit the parent.
   * @throws {SubagentError} `PRESET_SELECTION_DISABLED` when this tool exposes no
   *   preset choice, or `PRESET_NOT_ALLOWED` when the id is outside the allowlist.
   */
  resolve(request: PresetSelectionRequest, independent: boolean): string | undefined {
    const id = request.agent_preset
    if (id === undefined) {
      if (this.config.agentPreset !== undefined) return this.config.agentPreset
      if (!this.defaultSelection) return undefined
      return independent && this.config.allowedAgentPresets !== undefined ? DEFAULT_AGENT_PRESET : undefined
    }
    if (this.choices === undefined) {
      throw new SubagentError('agent_preset selection is disabled for this tool instance', 'PRESET_SELECTION_DISABLED')
    }
    if (typeof id !== 'string' || !this.choices.includes(id)) {
      throw new SubagentError(`agent_preset must be one of: ${this.choices.join(', ')}`, 'PRESET_NOT_ALLOWED')
    }
    return id
  }
}
