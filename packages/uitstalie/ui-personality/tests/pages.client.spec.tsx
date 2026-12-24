/* oxlint-disable sonarjs/no-identical-functions -- each test defines its own snapshot hook over a mock controller. */
// @vitest-environment jsdom
/**
 * Browser-half tests: the plugin registers the bundle configuration page and mounts
 * the Remote namespace, all dictionaries keep the same keys across languages,
 * and the pages render and dispatch edits/saves/actions through their
 * controllers.
 */
import { describe, expect, it, vi, afterEach } from 'vitest'
import { useSyncExternalStore } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { RemoteError, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  PersonalityOutputStyleChoices,
  PersonalityOutputStyleView,
  PersonalityWritingRulesView,
} from '@deepseek-ai/dsh-personality/types'
import { apply, inject } from '../src/client/index.ts'
import { OutputStyleSection } from '../src/client/OutputStyleSection.tsx'
import { WritingRulesSection } from '../src/client/WritingRulesSection.tsx'
import {
  deOutputStyle, dePersonaCard, deWritingRules, enOutputStyle, enPersonaCard, enWritingRules,
  esOutputStyle, esPersonaCard, esWritingRules, frOutputStyle, frPersonaCard, frWritingRules,
  jaOutputStyle, jaPersonaCard, jaWritingRules, ptOutputStyle, ptPersonaCard, ptWritingRules,
  ruOutputStyle, ruPersonaCard, ruWritingRules, zhOutputStyle, zhPersonaCard, zhWritingRules,
  enPersonaImport, zhPersonaImport,
} from '../src/client/locales.ts'
import {
  OutputStyleController,
  WritingRulesController,
  type OutputStyleWire,
  type WritingRulesWire,
} from '../src/client/store.ts'
import { PERSONALITY_BUNDLE_PACKAGE } from '../src/section.ts'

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
    rules: [
      { id: 'no-em-dash', text: 'No em dash.', enabled: true, order: 10 },
      { id: 'tail-rule', text: 'Tail rule.', enabled: true, order: 30 },
    ],
    version: 'r1',
    resident: [{ id: 'no-em-dash', text: 'No em dash.', enabled: true, order: 10 }],
    onDemand: [{ id: 'tail-rule', text: 'Tail rule.', enabled: true, order: 30 }],
    residentLimit: 20,
    preview: 'More specific rules take priority.\n- No em dash.',
    limits: { maxRules: 100, maxTextChars: 240, maxEnabledTextBytes: 32768 },
  }
}

afterEach(cleanup)

describe('plugin entry', () => {
  it('mounts the Remote namespace, registers three dictionaries, and contributes one bundle page instead of Settings sections', async () => {
    const registered: { spec: { name: string; key: string }; component: unknown }[] = []
    const localeRegister = vi.fn((_namespace: string, _dictionary: unknown): (() => void) => () => {})
    const mount = vi.fn(async () => vi.fn(async (): Promise<void> => {}))
    const personality = {
      readOutputStyle: vi.fn(), saveOutputStyle: vi.fn(),
      readWritingRules: vi.fn(), applyWritingRules: vi.fn(),
    }
    const scoped = {
      remote: { personality },
      get: (): undefined => undefined,
      effect: (callback: () => unknown): unknown => callback(),
      slots: {
        inject: (_name: string, setup: () => unknown) => setup(),
        register: (spec: { name: string; key: string }, component: unknown) => {
          registered.push({ spec, component })
          return (): void => {}
        },
      },
    }
    const ctx = {
      get: (): undefined => undefined,
      remote: { $mount: mount },
      effect: (callback: () => unknown): unknown => callback(),
      locale: {
        register: localeRegister,
        bind: (namespace: string) => (key: string): string => `${namespace}:${key}`,
      },
      inject: (_deps: readonly string[], callback: (scope: typeof scoped) => void): void => { callback(scoped) },
    }
    await apply(ctx as never)
    expect(mount).toHaveBeenCalledTimes(1)
    expect(localeRegister.mock.calls.map(call => call[0])).toEqual([
      'settings.output-style', 'settings.writing-rules', 'settings.persona-card', 'settings.persona-import',
    ])
    expect(registered).toHaveLength(1)
    expect(registered[0]?.spec).toMatchObject({ name: 'plugins.bundle.config', key: PERSONALITY_BUNDLE_PACKAGE })
    expect(inject).toContain('remote')
  })

  it('keeps every dictionary key-balanced', () => {
    const pairs = [
      [enOutputStyle, zhOutputStyle, jaOutputStyle, esOutputStyle, frOutputStyle, deOutputStyle, ruOutputStyle, ptOutputStyle],
      [enWritingRules, zhWritingRules, jaWritingRules, esWritingRules, frWritingRules, deWritingRules, ruWritingRules, ptWritingRules],
      [enPersonaCard, zhPersonaCard, jaPersonaCard, esPersonaCard, frPersonaCard, dePersonaCard, ruPersonaCard, ptPersonaCard],
      [enPersonaImport, zhPersonaImport],
    ]
    for (const dictionaries of pairs) {
      const keys = Object.keys(dictionaries[0] as Record<string, string>).sort()
      for (const dictionary of dictionaries) {
        expect(Object.keys(dictionary).sort()).toEqual(keys)
      }
    }
  })
})

describe('OutputStyleSection', () => {
  it('renders both slots, stages an edit, and saves through the controller', async () => {
    const save = vi.fn<(request: unknown, signal?: AbortSignal) => Promise<RemoteResult<PersonalityOutputStyleView>>>(async () => ok(outputView('ordinary')))
    const wire: OutputStyleWire = {
      readOutputStyle: async slot => ok(outputView(slot === 'super' ? 'super' : 'ordinary')),
      saveOutputStyle: save,
    }
    const controller = new OutputStyleController(wire)
    await controller.load()
    const useSnapshot = <S,>(selector: (state: ReturnType<typeof controller.store.getSnapshot>) => S): S =>
      useSyncExternalStore(
        onChange => controller.store.subscribe(onChange),
        () => selector(controller.store.getSnapshot()),
      )
    render(<OutputStyleSection
      actions={{
        load: () => controller.load(),
        reloadSlot: slot => controller.loadSlot(slot),
        edit: (slot, field, value) => { controller.edit(slot, field, value) },
        save: slot => controller.save(slot),
        discard: (slot) => { controller.discard(slot) },
      }}
      activate={() => {}}
      useSnapshot={useSnapshot}
      t={key => enOutputStyle[key]}
    />)
    expect(screen.getByText(enOutputStyle.ordinarySlot)).toBeTruthy()
    expect(screen.getByText(enOutputStyle.superSlot)).toBeTruthy()
    expect(screen.getByText(enOutputStyle.dispatchVoice)).toBeTruthy()
    const toneSelects = screen.getAllByDisplayValue('direct')
    fireEvent.change(toneSelects[0] as HTMLSelectElement, { target: { value: 'warm' } })
    fireEvent.click(screen.getAllByRole('button', { name: enOutputStyle.save })[0] as HTMLButtonElement)
    await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      slot: 'ordinary',
      fields: { tone: 'warm', leadWithConclusion: true },
      expectedVersion: 'v1',
    })
  })

  it('shows the conflict notice after a stale save', async () => {
    let reads = 0
    const wire: OutputStyleWire = {
      readOutputStyle: async (slot) => {
        reads += 1
        return ok(outputView(slot === 'super' ? 'super' : 'ordinary'))
      },
      saveOutputStyle: async () => ({
        ok: false as const,
        error: new RemoteError('personality/stale-version', 'changed', { file: 'x' }),
      }),
    }
    const controller = new OutputStyleController(wire)
    await controller.load()
    controller.edit('ordinary', 'tone', 'warm')
    await controller.save('ordinary')
    expect(reads).toBeGreaterThan(2)
    const useSnapshot = <S,>(selector: (state: ReturnType<typeof controller.store.getSnapshot>) => S): S =>
      useSyncExternalStore(
        onChange => controller.store.subscribe(onChange),
        () => selector(controller.store.getSnapshot()),
      )
    render(<OutputStyleSection
      actions={{
        load: () => controller.load(), reloadSlot: slot => controller.loadSlot(slot),
        edit: (slot, field, value) => { controller.edit(slot, field, value) },
        save: slot => controller.save(slot), discard: (slot) => { controller.discard(slot) },
      }}
      useSnapshot={useSnapshot}
      t={key => enOutputStyle[key]}
    />)
    expect(screen.getByText(enOutputStyle.conflict)).toBeTruthy()
  })
})

describe('WritingRulesSection', () => {
  it('renders rules, resident/on-demand split, preview, and sends add and enable actions', async () => {
    const applyMock = vi.fn<
      (request: unknown, signal?: AbortSignal) => Promise<RemoteResult<PersonalityWritingRulesView>>
    >(async () => ok(rulesView()))
    const wire: WritingRulesWire = {
      readWritingRules: async () => ok(rulesView()),
      applyWritingRules: applyMock,
    }
    const controller = new WritingRulesController(wire)
    await controller.load()
    const useSnapshot = <S,>(selector: (state: ReturnType<typeof controller.store.getSnapshot>) => S): S =>
      useSyncExternalStore(
        onChange => controller.store.subscribe(onChange),
        () => selector(controller.store.getSnapshot()),
      )
    render(<WritingRulesSection
      actions={{
        load: () => controller.load(),
        add: rule => controller.add(rule),
        updateRule: (id, fields) => controller.updateRule(id, fields),
        remove: id => controller.remove(id),
        setEnabled: (id, enabled) => controller.setEnabled(id, enabled),
        preview: () => controller.preview(),
      }}
      activate={() => {}}
      useSnapshot={useSnapshot}
      t={key => enWritingRules[key]}
    />)
    expect(screen.getByText(enWritingRules.residentTitle)).toBeTruthy()
    expect(screen.getByText(enWritingRules.onDemandTitle)).toBeTruthy()
    expect(screen.getAllByText('No em dash.').length).toBeGreaterThan(0)
    expect(screen.getByText(/More specific rules take priority\./)).toBeTruthy()
    expect(screen.getByText(/Host limits: Rules 100/)).toBeTruthy()

    fireEvent.change(screen.getByLabelText(enWritingRules.ruleText), { target: { value: 'Fresh rule.' } })
    fireEvent.click(screen.getByRole('button', { name: enWritingRules.add }))
    await waitFor(() => { expect(applyMock).toHaveBeenCalled() })
    expect(applyMock.mock.calls[0]?.[0]).toMatchObject({
      input: { action: 'add', text: 'Fresh rule.', enabled: true },
      expectedVersion: 'r1',
    })

    const disableButtons = screen.getAllByRole('button', { name: enWritingRules.disable })
    fireEvent.click(disableButtons[0] as HTMLButtonElement)
    await waitFor(() => { expect(applyMock).toHaveBeenCalledTimes(2) })
    expect(applyMock.mock.calls[1]?.[0]).toMatchObject({
      input: { action: 'disable', id: 'no-em-dash' },
      expectedVersion: 'r1',
    })
  })

  it('shows the invalid-file error and hides the add form while the file cannot be parsed', async () => {
    const wire: WritingRulesWire = {
      readWritingRules: async () => ok({
        ...rulesView(),
        status: 'invalid',
        rules: [],
        resident: [],
        onDemand: [],
        preview: '',
        error: 'WRITING_RULES.yaml.rules must be a sequence',
      }),
      applyWritingRules: vi.fn(),
    }
    const controller = new WritingRulesController(wire)
    await controller.load()
    const useSnapshot = <S,>(selector: (state: ReturnType<typeof controller.store.getSnapshot>) => S): S =>
      useSyncExternalStore(
        onChange => controller.store.subscribe(onChange),
        () => selector(controller.store.getSnapshot()),
      )
    render(<WritingRulesSection
      actions={{
        load: () => controller.load(),
        add: rule => controller.add(rule),
        updateRule: (id, fields) => controller.updateRule(id, fields),
        remove: id => controller.remove(id),
        setEnabled: (id, enabled) => controller.setEnabled(id, enabled),
        preview: () => controller.preview(),
      }}
      useSnapshot={useSnapshot}
      t={key => enWritingRules[key]}
    />)
    expect(screen.getByRole('alert').textContent).toContain('WRITING_RULES.yaml.rules must be a sequence')
    expect(screen.queryByRole('button', { name: enWritingRules.add })).toBeNull()
  })
})
