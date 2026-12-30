/**
 * Roster rows that model the presets the Web app ships, for this package's
 * specs. A shipped preset declares the copy keys its YAML names, so a fixture
 * row carries them; a row that models a user-authored preset carries none.
 */
import type { AgentPresetRow } from '@deepseek-ai/dsh-agent-preset-registry/types'
import type { PresetCopy } from '@deepseek-ai/dsh-agent-preset-registry'
import type { AgentPresetOption } from '../src/client/settings-store.ts'

/** Copy keys each shipped preset declares in `packages/bundle/web-app/presets`. */
export const SHIPPED_COPY = {
  standard: { name: 'presetStandardName', description: 'presetStandardDescription' },
  chat: { name: 'presetChatName', description: 'presetChatDescription' },
  ptc: { name: 'presetAgentName', description: 'presetAgentDescription' },
  minimal: { name: 'presetMinimalName', description: 'presetMinimalDescription' },
  cordis: { name: 'presetCordisName', description: 'presetCordisDescription' },
  reviewer: { name: 'presetReviewerName', description: 'presetReviewerDescription' },
  commander: { name: 'presetCommanderName', description: 'presetCommanderDescription' },
  actor: { name: 'presetActorName', description: 'presetActorDescription' },
  'subagent-slim': { name: 'presetSubagentSlimName', description: 'presetSubagentSlimDescription' },
  allround: { name: 'presetAllroundName', description: 'presetAllroundDescription' },
} as const satisfies Record<string, PresetCopy>

/** A shipped preset id whose declaration publishes copy keys. */
export type ShippedPresetId = keyof typeof SHIPPED_COPY

/**
 * Whether an id names a shipped preset.
 * @param id - preset id from a roster fixture.
 * @returns true for the ten shipped ids.
 */
export function isShippedPreset(id: string): id is ShippedPresetId {
  return id in SHIPPED_COPY
}

/**
 * One roster row for a shipped preset.
 * @param id - shipped preset id.
 * @param fields - the row fields this fixture states; `copy` comes from the declaration.
 * @returns the roster row with the preset's declared copy.
 */
export function shippedRow(id: ShippedPresetId, fields: Partial<Omit<AgentPresetRow, 'id' | 'copy'>> = {}): AgentPresetRow {
  return { id, copy: SHIPPED_COPY[id], isDefault: false, ...fields }
}

/**
 * The chip, menu, and label option a shipped preset publishes.
 * @param id - shipped preset id.
 * @returns the display option carrying the preset's declared copy.
 */
export function shippedOption(id: ShippedPresetId): AgentPresetOption {
  return { id, copy: SHIPPED_COPY[id] }
}
