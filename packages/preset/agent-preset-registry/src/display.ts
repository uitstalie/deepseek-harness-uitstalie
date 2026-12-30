/**
 * Display resolution for roster presets, shared by every surface that renders
 * preset names: a preset that declares dictionary keys resolves through the
 * active locale, and one that declares none keeps its own metadata
 * untranslated. A pure fold with no runtime imports, so browser bundles inline
 * it; the declaration is the single home for which preset carries which copy key.
 * @module @deepseek-ai/dsh-agent-preset-registry/display
 */

import type { BuiltInPresetCopyKey, PresetDisplaySource, PresetDisplayText } from './types.ts'

/** Picker restrictions accepted on preset declarations. Omit the field for ordinary choices. */
export const PRESET_AVAILABILITIES = ['legacy', 'hidden'] as const
/**
 * Whether a roster row is a shipped preset whose copy the locale dictionaries carry.
 * A declaration that names its own dictionary keys ships with the build; one
 * that only publishes metadata is authored by the user or the deployment.
 * @param preset - roster row.
 * @returns true when the declaration carries copy keys.
 */
export function isBuiltInPreset(preset: PresetDisplaySource): boolean {
  return preset.copy !== undefined
}

/**
 * Resolve preset display copy without making user-authored metadata translatable.
 * @param preset - roster row whose copy is being rendered.
 * @param t - active locale lookup covering {@link BuiltInPresetCopyKey}.
 * @returns the copy the declared keys resolve to, otherwise the preset's own metadata.
 */
export function presetDisplayText(
  preset: PresetDisplaySource,
  t: (key: BuiltInPresetCopyKey) => string,
): PresetDisplayText {
  if (preset.copy !== undefined) return { name: t(preset.copy.name), description: t(preset.copy.description) }
  return {
    name: preset.name ?? preset.id,
    ...preset.description === undefined ? {} : { description: preset.description },
  }
}
