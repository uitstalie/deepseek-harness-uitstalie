/** Client-safe payloads and event declarations owned by the agent-preset domain. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PresetCopy, PresetRole } from './definition.ts'

/** Dictionary keys carrying one shipped preset's display copy. */
export type BuiltInPresetCopyKey =
  | 'presetStandardName' | 'presetStandardDescription'
  | 'presetChatName' | 'presetChatDescription'
  | 'presetAgentName' | 'presetAgentDescription'
  | 'presetMinimalName' | 'presetMinimalDescription'
  | 'presetCordisName' | 'presetCordisDescription'
  | 'presetReviewerName' | 'presetReviewerDescription'
  | 'presetCommanderName' | 'presetCommanderDescription'
  | 'presetActorName' | 'presetActorDescription'
  | 'presetSubagentSlimName' | 'presetSubagentSlimDescription'
  | 'presetAllroundName' | 'presetAllroundDescription'

/** Preset roster fields needed to resolve display copy. */
export interface PresetDisplaySource {
  /** Stable preset id. */
  readonly id: string
  /** Unlocalized name published by the preset. */
  readonly name?: string
  /** Unlocalized description published by the preset. */
  readonly description?: string
  /** Dictionary keys the declaration names; a preset without them keeps its own metadata. */
  readonly copy?: PresetCopy
}

/** Display copy resolved for the active locale. */
export interface PresetDisplayText {
  /** Localized name the declared keys resolve to, or the preset's own name. */
  readonly name: string
  /** Localized description the declared keys resolve to, or the preset's own description. */
  readonly description?: string
}

/**
 * One declared preset as a client reads it.
 */
export interface AgentPresetRow {
  /** Stable identifier; also the label's fallback. */
  readonly id: string
  /** Tier role the declaration names, when it declares one. */
  readonly role?: PresetRole
  /** Whether a session naming no preset composes this one. */
  readonly isDefault: boolean
  /** Display name the preset published. */
  readonly name?: string
  /** One sentence on what this preset is for. */
  readonly description?: string
  /** Dictionary keys the declaration names for its display copy; absent for a preset that owns its metadata. */
  readonly copy?: PresetCopy
  /** Why this preset cannot compose a session; absent when it can. */
  readonly broken?: string
}

/** The roster one deployment currently supplies. */
export interface AgentPresetRoster {
  /** Selectable declarations, including activation failures for Settings diagnostics. */
  readonly presets: readonly AgentPresetRow[]
  /** Current switch value, omitted when no legacy declaration is installed. */
  readonly legacyEnabled?: boolean
  /** Recorded ids governed by the switch, including historical selections. */
  readonly legacyIds?: readonly string[]
  /** Effective display metadata keyed by recorded ids absent from the picker. */
  readonly unavailable?: Readonly<Record<string, PresetDisplaySource>>
}

/** One preset's declared composition, rendered for reading. */
export interface AgentPresetDocument {
  /** The preset the composition belongs to. */
  readonly agentPreset: string
  /** The declared child plugin list as entry-list YAML, `!!js` expressions included. */
  readonly content: string
  /** Display name the preset published. */
  readonly name?: string
  /** One sentence on what this preset is for. */
  readonly description?: string
}

/** Failure classes the registry reports when it refuses a definition. */
export type AgentPresetRejectionCode =
  | 'agent-preset/invalid'
  | 'agent-preset/extends-missing'
  | 'agent-preset/extends-cycle'
  | 'agent-preset/row-failed'
  | 'agent-preset/service-leaked'

/** One structured reason the registry refused a definition's composition. */
export interface AgentPresetRejection {
  /** Declaration the registry refused. */
  readonly agentPreset: string
  /** Failure class, stable across message wording. */
  readonly code: AgentPresetRejectionCode
  /** What failed: `composition`, a child row identity, or a leaked service name. */
  readonly source: string
  /** Human-readable failure detail, including a row's own cause chain. */
  readonly reason: string
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The request omitted a preset and the deployment has no default. */
    'agent-preset/no-default': { readonly available: readonly string[] }
    /** No declaration supplies the resolved preset id. */
    'agent-preset/not-found': { readonly agentPreset: string; readonly available: readonly string[] }
    /** The id is unusable, already taken, or its composition cannot be installed. */
    'agent-preset/invalid': { readonly agentPreset: string; readonly reason: string }
    /** The requested preset names a base no declaration supplies. */
    'agent-preset/extends-missing': { readonly agentPreset: string; readonly base: string; readonly available: readonly string[] }
    /** The inheritance chain returns to a preset it already names. */
    'agent-preset/extends-cycle': { readonly agentPreset: string; readonly cycle: readonly string[] }
    /** A turn has started under the session's recorded preset, or one is running, so its composition is fixed. */
    'agent-preset/locked': { readonly sessionId: SessionId; readonly agentPreset: string }
  }
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /** Preset the Session's log records, or null when it records none. */
    agentPreset: string | null
    /** Whether the Session's preset can still change: no turn has started under the recorded one. */
    agentPresetSelectable: boolean
  }
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * One session committed a different agent preset to its durable log.
     * Consumers invalidate only state derived from that session's composition.
     * @mode emit
     * @param sessionId - the session whose composition changed.
     * @param agentPreset - the preset recorded by the committed selection.
     */
    'agent-preset/selected'(sessionId: SessionId, agentPreset: string): void

    /**
     * The registry refused one definition's composition or activation, so the
     * roster reports it as broken. Subscribers alert on `code`, report
     * `source`, and re-read {@link AgentPresetRegistry.list} for the current row.
     * @mode emit
     * @param rejection - the refused declaration, failure class, and failing source.
     */
    'agent-preset/rejected'(rejection: AgentPresetRejection): void
  }
}
