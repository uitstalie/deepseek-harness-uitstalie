/** Declarative preset configuration and YAML validation. */
import type { EntryOptions, JsExpr } from '@deepseek-ai/cordis-plugin-loader'
import type { BuiltInPresetCopyKey } from './types.ts'
import type { PRESET_AVAILABILITIES } from './display.ts'

/**
 * Tier role a preset declares. This is the preset-side vocabulary; the Agent
 * `role` field keeps its three-value legacy vocabulary for one release.
 */
export const PRESET_ROLES = ['super', 'actor', 'reviewer', 'subagent-slim'] as const

/** One declared tier role. */
export type PresetRole = (typeof PRESET_ROLES)[number]

/** Dictionary keys one preset declares for its display copy. */
export interface PresetCopy {
  /** Locale dictionary key carrying the preset name. */
  readonly name: BuiltInPresetCopyKey
  /** Locale dictionary key carrying the preset's one-sentence description. */
  readonly description: BuiltInPresetCopyKey
}

/** One inherited row whose config a derived preset replaces, by row id. */
export interface PresetRowOverride {
  /** Id of the inherited row; the row keeps its position and its other fields. */
  readonly id: string
  /** Replacement `config` for that row. */
  readonly config: unknown
}

/** Identity, display fields and child Cordis plugins of one preset. */
export interface PresetDefinition {
  readonly id: string
  readonly name?: string
  readonly description?: string
  /**
   * Dictionary keys this declaration's display copy resolves through. The
   * declaration names its keys, so the registry never maps ids to copy: a
   * preset that omits `copy` is authored by the user or the deployment and
   * keeps its own `name` and `description` untranslated.
   */
  readonly copy?: PresetCopy
  /** Tier role this preset serves; the registry resolves an Agent's role from it. */
  readonly role?: PresetRole
  readonly order?: number
  /**
   * Preset whose child plugin list this preset composes. The base is resolved
   * when this definition is activated, so it must already be declared.
   *
   * A derived preset patches the base in a fixed order: base rows, then
   * `remove`, then `override`, then `add`. `remove` deletes inherited rows by
   * id; it cannot name a row this preset appends, and it cannot name a row this
   * preset also overrides. All three patch forms require `extends`.
   */
  readonly extends?: string
  /** Ids of inherited rows to delete before `override` and `add` run; requires `extends`. */
  readonly remove?: readonly string[]
  /** Config replacements keyed by inherited row id; requires `extends`. */
  readonly override?: readonly PresetRowOverride[]
  /** Rows appended after the base's rows, in declaration order; requires `extends`. */
  readonly add?: readonly (Omit<EntryOptions, 'id' | 'disabled'> & { id?: string; disabled?: EntryOptions['disabled'] | JsExpr })[]
  /** Hidden presets can still run by id. Legacy presets join the picker when enabled in Settings. */
  readonly availability?: typeof PRESET_AVAILABILITIES[number]
  /** Own rows of a preset that declares no base; a derived preset declares `extends` instead. */
  readonly plugins?: readonly (Omit<EntryOptions, 'id' | 'disabled'> & { id?: string; disabled?: EntryOptions['disabled'] | JsExpr })[]
}

/** Validate a parsed Cordis entry list, including nested groups.
 * @param rows Parsed YAML value.
 * @param at Diagnostic prefix.
 * @returns The first invalid row, or undefined.
 */
export function entryListProblem(rows: unknown, at = ''): string | undefined {
  if (!Array.isArray(rows)) {
    return at === ''
      ? 'the composition must be a top-level list of plugin rows'
      : `group ${at} must hold a list of plugin rows`
  }
  for (const [index, row] of rows.entries()) {
    const label = at === '' ? `row ${String(index + 1)}` : `${at} row ${String(index + 1)}`
    if (typeof row !== 'object' || row === null || Array.isArray(row)) {
      return `${label} is not a plugin row (expected a map with a "name")`
    }
    const { name, group, config } = row as { name?: unknown; group?: unknown; config?: unknown }
    if (typeof name !== 'string' || name === '') {
      return `${label} names no plugin (a "name" string is required)`
    }
    if (group === true) {
      const nested = entryListProblem(config, label)
      if (nested !== undefined) return nested
    }
  }
  return undefined
}
