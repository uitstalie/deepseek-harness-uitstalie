// @vitest-environment jsdom
/**
 * The personality bundle page hosts output style, writing rules, and persona card as three tab
 * panels with independent drafts and save controls, keeps drafts across tab switches, and drops
 * every staged draft when the page is left.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSyncExternalStore } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  PersonalityOutputStyleChoices,
  PersonalityOutputStyleView,
  PersonalityWritingRulesView,
} from '@deepseek-ai/dsh-personality/types'
import { PersonalityBundlePage } from '../src/client/PersonalityBundlePage.tsx'
import { OutputStyleController, WritingRulesController } from '../src/client/store.ts'
import { PersonaCardSettingsController } from '../src/client/settings.ts'
import { enOutputStyle, enPersonaCard, enWritingRules } from '../src/client/locales.ts'

const CHOICES: PersonalityOutputStyleChoices = {
  tone: ['direct', 'dry', 'warm', 'neutral'],
  length: ['terse', 'normal', 'detailed'],
  lists: ['never', 'comparisons', 'steps'],
  dispatchVoice: ['terse', 'coaching', 'neutral'],
}

const ok = <T,>(value: T): RemoteResult<T> => ({ ok: true as const, value })

function outputView(slot: 'ordinary' | 'super'): PersonalityOutputStyleView {
  return {
    slot,
    path: `/home/.dsh/personality/${slot === 'ordinary' ? 'OUTPUT_STYLE.yaml' : 'SUPERAGENT_OUTPUT_STYLE.yaml'}`,
    status: 'present',
    config: { tone: 'direct', length: 'terse', leadWithConclusion: true, lists: 'comparisons', dispatchVoice: 'terse' },
    version: 'v1',
    choices: CHOICES,
  }
}

function rulesView(): PersonalityWritingRulesView {
  return {
    path: '/home/.dsh/personality/WRITING_RULES.yaml',
    status: 'ok',
    rules: [{ id: 'no-em-dash', text: 'No em dash.', enabled: true, order: 10 }],
    version: 'r1',
    resident: [{ id: 'no-em-dash', text: 'No em dash.', enabled: true, order: 10 }],
    onDemand: [],
    residentLimit: 20,
    preview: '- No em dash.',
    limits: { maxRules: 100, maxTextChars: 240, maxEnabledTextBytes: 32768 },
  }
}

function setup() {
  const saveOutputStyle = vi.fn<
    (request: unknown, signal?: AbortSignal) => Promise<RemoteResult<PersonalityOutputStyleView>>
  >(async () => ok(outputView('ordinary')))
  const output = new OutputStyleController({
    readOutputStyle: async slot => ok(outputView(slot === 'super' ? 'super' : 'ordinary')),
    saveOutputStyle,
  })
  const applyWritingRules = vi.fn(async () => ok(rulesView()))
  const rules = new WritingRulesController({
    readWritingRules: async () => ok(rulesView()),
    applyWritingRules,
  })
  const mutate = vi.fn(async () => true)
  const form = {
    getSnapshot: () => ({
      status: 'ready' as const,
      value: { active: 'xiaojingyu', maxBytes: 4096 },
      base: undefined, user: undefined, revision: 2, writable: true,
    }),
    subscribe: () => () => {},
    mutate, set: vi.fn(async () => true), unset: vi.fn(async () => true),
  }
  const persona = new PersonaCardSettingsController(form)
  const useOutputStyle = <S,>(selector: (state: ReturnType<typeof output.store.getSnapshot>) => S): S =>
    useSyncExternalStore(onChange => output.store.subscribe(onChange), () => selector(output.store.getSnapshot()))
  const useWritingRules = <S,>(selector: (state: ReturnType<typeof rules.store.getSnapshot>) => S): S =>
    useSyncExternalStore(onChange => rules.store.subscribe(onChange), () => selector(rules.store.getSnapshot()))
  const usePersonaCard = <S,>(selector: (state: ReturnType<typeof persona.store.getSnapshot>) => S): S =>
    useSyncExternalStore(onChange => persona.store.subscribe(onChange), () => selector(persona.store.getSnapshot()))
  const discardOnLeave = (): void => {
    output.discard('ordinary')
    output.discard('super')
    persona.discard()
  }
  const view = render(
    <PersonalityBundlePage
      actions={{
        outputStyle: {
          load: () => output.load(),
          reloadSlot: slot => output.loadSlot(slot),
          edit: (slot, field, value) => { output.edit(slot, field, value) },
          save: slot => output.save(slot),
          discard: (slot) => { output.discard(slot) },
        },
        writingRules: {
          load: () => rules.load(),
          add: rule => rules.add(rule),
          updateRule: (id, fields) => rules.updateRule(id, fields),
          remove: id => rules.remove(id),
          setEnabled: (id, enabled) => rules.setEnabled(id, enabled),
          preview: () => rules.preview(),
        },
        personaCard: {
          edit: (field, value) => { persona.edit(field, value) },
          save: () => persona.save(),
          discard: () => { persona.discard() },
        },
      }}
      activateOutputStyle={() => { void output.load() }}
      activateWritingRules={() => { void rules.load() }}
      discardOnLeave={discardOnLeave}
      useOutputStyle={useOutputStyle}
      useWritingRules={useWritingRules}
      usePersonaCard={usePersonaCard}
      tOutputStyle={key => enOutputStyle[key]}
      tWritingRules={key => enWritingRules[key]}
      tPersonaCard={key => enPersonaCard[key]}
    />,
  )
  return { view, output, rules, persona, saveOutputStyle, applyWritingRules, mutate }
}

afterEach(cleanup)

describe('PersonalityBundlePage', () => {
  it('shows output style by default and switches tabs for writing rules and persona card', async () => {
    setup()
    await waitFor(() => { expect(screen.getByText(enOutputStyle.ordinarySlot)).toBeTruthy() })
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map(tab => tab.textContent)).toEqual([enOutputStyle.nav, enWritingRules.nav, enPersonaCard.nav])
    expect(screen.getByRole('tab', { name: enOutputStyle.nav }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tabpanel').getAttribute('id')).toBe('personality-panel-output-style')

    fireEvent.click(screen.getByRole('tab', { name: enWritingRules.nav }))
    expect(screen.getByRole('tabpanel').getAttribute('id')).toBe('personality-panel-writing-rules')
    await waitFor(() => { expect(screen.getByText(enWritingRules.residentTitle)).toBeTruthy() })

    fireEvent.click(screen.getByRole('tab', { name: enPersonaCard.nav }))
    const panel = screen.getByRole('tabpanel')
    expect(panel.getAttribute('id')).toBe('personality-panel-persona-card')
    expect(within(panel).getByLabelText(enPersonaCard.fieldActive)).toBeTruthy()
  })

  it('keeps independent drafts and save controls per panel and saves only the chosen form', async () => {
    const { output, persona, saveOutputStyle, mutate } = setup()
    await waitFor(() => { expect(screen.getByText(enOutputStyle.ordinarySlot)).toBeTruthy() })
    const toneSelects = screen.getAllByDisplayValue('direct')
    fireEvent.change(toneSelects[0] as HTMLSelectElement, { target: { value: 'warm' } })
    expect(output.store.getSnapshot().slots.ordinary.dirty).toBe(true)

    fireEvent.click(screen.getByRole('tab', { name: enPersonaCard.nav }))
    const panel = screen.getByRole('tabpanel')
    fireEvent.change(within(panel).getByLabelText(enPersonaCard.fieldActive), { target: { value: 'new-card' } })
    expect(persona.store.getSnapshot()).toMatchObject({ dirty: true, values: { active: 'new-card' } })
    // Switching tabs did not drop the output-style draft.
    expect(output.store.getSnapshot().slots.ordinary.dirty).toBe(true)

    fireEvent.click(within(panel).getByRole('button', { name: enPersonaCard.save }))
    await waitFor(() => { expect(mutate).toHaveBeenCalledTimes(1) })
    expect(mutate).toHaveBeenCalledWith([{ op: 'set', path: ['active'], value: 'new-card' }], 2)
    expect(saveOutputStyle).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('tab', { name: enOutputStyle.nav }))
    const outputPanel = screen.getByRole('tabpanel')
    fireEvent.click(within(outputPanel).getAllByRole('button', { name: enOutputStyle.save })[0] as HTMLButtonElement)
    await waitFor(() => { expect(saveOutputStyle).toHaveBeenCalledTimes(1) })
    expect(saveOutputStyle.mock.calls[0]?.[0]).toMatchObject({ slot: 'ordinary', fields: { tone: 'warm' }, expectedVersion: 'v1' })
  })

  it('drops staged output-style and persona-card drafts when the page is left', async () => {
    const { view, output, persona } = setup()
    await waitFor(() => { expect(screen.getByText(enOutputStyle.ordinarySlot)).toBeTruthy() })
    fireEvent.change(screen.getAllByDisplayValue('direct')[0] as HTMLSelectElement, { target: { value: 'warm' } })
    fireEvent.click(screen.getByRole('tab', { name: enPersonaCard.nav }))
    fireEvent.change(screen.getByLabelText(enPersonaCard.fieldActive), { target: { value: 'new-card' } })
    expect(output.store.getSnapshot().slots.ordinary.dirty).toBe(true)
    expect(persona.store.getSnapshot().dirty).toBe(true)

    view.unmount()
    expect(output.store.getSnapshot().slots.ordinary).toMatchObject({ dirty: false, config: { tone: 'direct' } })
    expect(persona.store.getSnapshot()).toMatchObject({ dirty: false, values: { active: 'xiaojingyu' } })
  })
})
