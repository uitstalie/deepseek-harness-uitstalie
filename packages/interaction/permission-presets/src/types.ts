/**
 * Pure types of the permission domain: the ONE home of the `permissions`
 * projection-key declaration plus its payload types, free of this package's
 * host-side value imports (cordis, schemastery). Two namespace projections
 * serve it — the package root re-export for host consumers, `./client` (the
 * browser half-entry's re-export) for client aggregates — with zero content
 * duplication.
 *
 * @module @deepseek-ai/dsh-permission-presets/types
 */

import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Presentation for an available preset or the derived `custom` current value. */
export interface PresetOption {
  /** Stable option value: a configured preset key, live `auto`, or derived `custom`. */
  value: string
  /** The display label. */
  name: string
  /** One user-facing sentence on what the value means; omitted when not configured. */
  description?: string
  /**
   * Present on a preset that a user may select only after acknowledging its
   * risk. A client without a warning to show for it does not offer the preset.
   */
  requiresConfirmation?: true
}

/**
 * Process-level permission catalog. It changes with live contributions and is
 * deliberately separate from Session history.
 */
export interface PermissionCatalog {
  /** Every currently selectable preset, in contribution order. */
  options: PresetOption[]
  /** Currently available presets eligible as defaults for future sessions. */
  defaultOptions: PresetOption[]
  /** Effective default when the Config field is omitted. */
  defaultPreset: string
}

/**
 * Whole `permissions` Session projection: the current preset and the knobs the
 * Session log actually records.
 *
 * A Session whose log lacks a sandbox or approval knob is a repair state: the
 * projection reports `currentValue: 'custom'` and `needsRepair: true`, and
 * omits the missing knob instead of substituting the deployment default. The
 * owner pins every knob when it creates the Agent, so a live Session reaches
 * this state only before that pin or after damage.
 */
export interface PermissionSelection {
  /** The current value: a configured preset key, `auto`, or `custom` for a repair state or an unmatched pair. */
  currentValue: string
  /** The recorded sandbox mode; absent when the log never recorded one. */
  sandboxMode?: string
  /** The recorded approval policy; absent when the log never recorded one. */
  approvalPolicy?: string
  /** Whether a knob is missing, so the permission needs repair before it is usable. */
  needsRepair: boolean
}

/**
 * Request of the `permissionPresets.set` Remote: switch one live Session to
 * another preset. The call's `session` resource is the Session named here, so
 * the Gateway decides access before any preset is resolved or written.
 */
export interface PermissionPresetSetRequest {
  /** Live Session whose knobs the switch writes. */
  readonly sessionId: SessionId
  /** Preset name to switch to; an unknown name refuses the call without writing. */
  readonly preset: string
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * The selectable process catalog changed. Payload-free by design:
     * consumers subscribe first, then re-read the complete catalog.
     * @mode emit
     */
    'permission-presets/catalog-changed'(): void
  }
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /**
     * The session's current permission, folded from the three whole-value
     * knob events (`permission/preset`, `sandbox/mode`, `approval/policy`)
     * over the composition defaults. Selectable options come from the
     * process-level catalog Remote. Key absence means no permission service
     * is composed — clients hide the control.
     */
    permissions: PermissionSelection
  }
}
