import type { Volatile } from '@deepseek-ai/cordis'
import type { PresetCopy, PresetRole } from './definition.ts'
/** Public preset roster and selection configuration. */
/** One declared preset and its current activation failure, if any. */
export interface AgentPreset {
  readonly id: string
  readonly name?: string
  readonly description?: string
  /** Dictionary keys the declaration names for its display copy; absent for a preset that owns its metadata. */
  readonly copy?: PresetCopy
  /** Tier role the declaration names, when it declares one. */
  readonly role?: PresetRole
  readonly order?: number
  readonly broken?: string
}

/** Registry selection policy. */
export interface Config {
  /** Deployment default when the caller omits a preset. Without one, such a caller fails. */
  default?: string
  /** User-selected default; edited through Settings. */
  selectedDefault: Volatile<string | undefined>
  /** Include legacy presets in the new-session choices. */
  legacyEnabled: Volatile<boolean>
}
