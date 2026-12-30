/** Web-localized copy for the shipped presets, and the metadata an authored preset keeps untranslated. */

import { describe, expect, it } from 'vitest'
import { de, en, es, fr, ja, presetDisplayText, pt, ru, zh } from '../src/client/locales.ts'
import { SHIPPED_COPY, type ShippedPresetId } from './roster-rows.client.ts'

const translate = (bundle: typeof en) => (key: keyof typeof en): string => bundle[key]

const SHIPPED_IDS: readonly (ShippedPresetId | 'chat')[] = [
  'standard', 'chat', 'ptc', 'minimal', 'cordis', 'reviewer', 'commander', 'actor', 'subagent-slim', 'allround',
]

/** Copy keys of a shipped preset; the fixture table predates upstream's chat preset. */
const copyOf = (id: ShippedPresetId | 'chat') => id === 'chat'
  ? { name: 'presetChatName' as const, description: 'presetChatDescription' as const }
  : id === 'ptc'
    ? { name: 'presetAgentName' as const, description: 'presetAgentDescription' as const }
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

  it.each([
    { language: 'English', name: 'Agent Mode', bundle: en, opening: 'Write code', permission: 'apps you authorize' },
    { language: 'Chinese', name: '智能体模式', bundle: zh, opening: '编写代码', permission: '你授权的应用' },
    { language: 'Japanese', name: 'エージェントモード', bundle: ja, opening: 'コードの作成', permission: '許可' },
    { language: 'Spanish', name: 'Modo agente', bundle: es, opening: 'Escriba código', permission: 'aplicaciones que autorice' },
    { language: 'French', name: 'Mode agent', bundle: fr, opening: 'Écrivez du code', permission: 'applications que vous autorisez' },
    { language: 'German', name: 'Agentenmodus', bundle: de, opening: 'Schreiben Sie Code', permission: 'freigegeben' },
    { language: 'Russian', name: 'Режим агента', bundle: ru, opening: 'Пишите код', permission: 'к которым вы разрешите доступ' },
    { language: 'Portuguese', name: 'Modo agente', bundle: pt, opening: 'Escreva código', permission: 'aplicativos que você autorizar' },
  ])('shows the Agent Mode name and app permission guidance in $language', ({ name, bundle, opening, permission }) => {
    const display = presetDisplayText({ id: 'ptc', copy: { name: 'presetAgentName', description: 'presetAgentDescription' } }, translate(bundle))
    expect(display.name).toBe(name)
    expect(display.description?.startsWith(opening)).toBe(true)
    expect(bundle.guideAgentIntro.startsWith(opening)).toBe(true)
    expect(display.description).toContain(permission)
    expect(bundle.guideAgentExplanation).toContain(permission)
  })

  it.each([
    [en, 'Standard mode'], [zh, '标准模式'], [ja, '標準モード'], [es, 'Modo estándar'],
    [fr, 'Mode standard'], [de, 'Standardmodus'], [ru, 'Стандартный режим'], [pt, 'Modo padrão'],
  ] as const)('identifies the former name $1 on the Legacy switch', (bundle, formerName) => {
    expect(bundle.legacyEnabled).toContain(formerName)
    expect(bundle.presetStandardName).not.toContain(formerName)
  })

  it('includes a complete expected result in every Japanese Agent Mode example', () => {
    const examples = ja.guideAgentUsage.split(/^### /m).slice(1)
    expect(examples).toHaveLength(3)
    for (const example of examples) expect(example.trim()).toMatch(/期待される出力: .+。$/)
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
