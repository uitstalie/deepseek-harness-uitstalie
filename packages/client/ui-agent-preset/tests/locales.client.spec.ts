/** Web-localized copy for the shipped presets, and the metadata an authored preset keeps untranslated. */

import { describe, expect, it } from 'vitest'
import { en, ja, presetDisplayText, zh } from '../src/client/locales.ts'
import { SHIPPED_COPY, type ShippedPresetId } from './roster-rows.client.ts'

const translate = (bundle: typeof en) => (key: keyof typeof en): string => bundle[key]

const SHIPPED_IDS: readonly (ShippedPresetId | 'chat')[] = [
  'standard', 'chat', 'ptc', 'minimal', 'cordis', 'reviewer', 'commander', 'actor', 'subagent-slim', 'allround',
]

/** Copy keys of a shipped preset; the fixture table predates upstream's chat preset. */
const copyOf = (id: ShippedPresetId | 'chat') => id === 'chat'
  ? { name: 'presetChatName' as const, description: 'presetChatDescription' as const }
  : SHIPPED_COPY[id]

describe('preset display copy', () => {
  it.each(SHIPPED_IDS)('localizes the shipped %s preset in English, Chinese, and Japanese', (id) => {
    const copy = copyOf(id)
    const preset = { id, copy }

    expect(presetDisplayText(preset, translate(en)))
      .toEqual({ name: en[copy.name], description: en[copy.description] })
    expect(presetDisplayText(preset, translate(zh)))
      .toEqual({ name: zh[copy.name], description: zh[copy.description] })
    expect(presetDisplayText(preset, translate(ja)))
      .toEqual({ name: ja[copy.name], description: ja[copy.description] })
  })

  it('keeps authored metadata untranslated even when it reuses a shipped id', () => {
    const fileCopy = { name: '我的标准', description: '团队自己的 preset。' }

    expect(presetDisplayText({ id: 'standard', ...fileCopy }, translate(en)))
      .toEqual(fileCopy)
    expect(presetDisplayText({ id: 'deployment-extra', ...fileCopy }, translate(en)))
      .toEqual(fileCopy)
    expect(presetDisplayText({ id: 'bare' }, translate(en)))
      .toEqual({ name: 'bare' })
  })

  it('displays a declaration that names its keys through the dictionaries, not its own metadata', () => {
    const preset = { id: 'standard', name: 'Team standard', description: '我们的标准模式。', copy: SHIPPED_COPY.standard }

    expect(presetDisplayText(preset, translate(en)))
      .toEqual({ name: en.presetStandardName, description: en.presetStandardDescription })
  })
})
