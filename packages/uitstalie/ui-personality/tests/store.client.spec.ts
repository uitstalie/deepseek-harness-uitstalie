/**
 * Controller tests: loading both slots and the rules view, version-fenced
 * saves/mutations, stale conflicts that reload, server validation errors,
 * preview, and missing/invalid states.
 */
import { describe, expect, it, vi } from 'vitest'
import { RemoteError, type RemoteFailure, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  PersonalityOutputStyleChoices,
  PersonalityOutputStyleView,
  PersonalityWritingRulesView,
} from '@deepseek-ai/dsh-personality/types'
import {
  OutputStyleController,
  WritingRulesController,
  type OutputStyleWire,
  type WritingRulesWire,
} from '../src/client/store.ts'

const CHOICES: PersonalityOutputStyleChoices = {
  tone: ['direct', 'dry', 'warm', 'neutral'],
  length: ['terse', 'normal', 'detailed'],
  lists: ['never', 'comparisons', 'steps'],
  dispatchVoice: ['terse', 'coaching', 'neutral'],
}

const ok = <T>(value: T): RemoteResult<T> => ({ ok: true as const, value })
const fail = <T>(error: RemoteFailure): RemoteResult<T> => ({ ok: false as const, error })

function outputView(overrides: Partial<PersonalityOutputStyleView> = {}): PersonalityOutputStyleView {
  return {
    slot: 'ordinary',
    path: '/home/.dsh/personality/OUTPUT_STYLE.yaml',
    status: 'present',
    config: { tone: 'direct', length: 'terse', leadWithConclusion: true, lists: 'comparisons', dispatchVoice: 'terse' },
    version: 'v1',
    choices: CHOICES,
    ...overrides,
  }
}

function outputWire(views: { ordinary: PersonalityOutputStyleView; super: PersonalityOutputStyleView }): {
  wire: OutputStyleWire
  save: ReturnType<typeof vi.fn<(request: unknown, signal?: AbortSignal) => Promise<RemoteResult<PersonalityOutputStyleView>>>>
  read: ReturnType<typeof vi.fn<(slot: string, signal?: AbortSignal) => Promise<RemoteResult<PersonalityOutputStyleView>>>>
} {
  const save = vi.fn<
    (request: unknown, signal?: AbortSignal) => Promise<RemoteResult<PersonalityOutputStyleView>>
  >(async () => ok(views.ordinary))
  const read = vi.fn<
    (slot: string, signal?: AbortSignal) => Promise<RemoteResult<PersonalityOutputStyleView>>
  >(async slot => ok(slot === 'super' ? views.super : views.ordinary))
  return { wire: { readOutputStyle: read, saveOutputStyle: save }, save, read }
}

function rulesView(overrides: Partial<PersonalityWritingRulesView> = {}): PersonalityWritingRulesView {
  return {
    path: '/home/.dsh/personality/WRITING_RULES.yaml',
    status: 'ok',
    rules: [{ id: 'no-em-dash', text: 'No em dash.', enabled: true, order: 10 }],
    version: 'r1',
    resident: [{ id: 'no-em-dash', text: 'No em dash.', enabled: true, order: 10 }],
    onDemand: [],
    residentLimit: 20,
    preview: 'More specific rules take priority.\n- No em dash.',
    limits: { maxRules: 100, maxTextChars: 240, maxEnabledTextBytes: 32768 },
    ...overrides,
  }
}

function rulesWire(initial: PersonalityWritingRulesView): {
  wire: WritingRulesWire
  read: ReturnType<typeof vi.fn<(signal?: AbortSignal) => Promise<RemoteResult<PersonalityWritingRulesView>>>>
  apply: ReturnType<typeof vi.fn<(request: unknown, signal?: AbortSignal) => Promise<RemoteResult<PersonalityWritingRulesView>>>>
} {
  const read = vi.fn<(signal?: AbortSignal) => Promise<RemoteResult<PersonalityWritingRulesView>>>(async () => ok(initial))
  const apply = vi.fn<
    (request: unknown, signal?: AbortSignal) => Promise<RemoteResult<PersonalityWritingRulesView>>
  >(async () => ok(initial))
  return { wire: { readWritingRules: read, applyWritingRules: apply }, read, apply }
}

describe('OutputStyleController', () => {
  it('loads both slots, tracks edits, and saves with the observed version', async () => {
    const { wire, save } = outputWire({
      ordinary: outputView(),
      super: outputView({
        slot: 'super', path: '/super', version: 's1',
        config: { tone: 'dry', length: 'normal', leadWithConclusion: false, lists: 'steps', dispatchVoice: 'coaching' },
      }),
    })
    save.mockResolvedValue(ok(outputView({
      config: { tone: 'warm', length: 'terse', leadWithConclusion: true, lists: 'comparisons', dispatchVoice: 'terse' },
      version: 'v2',
    })))
    const controller = new OutputStyleController(wire)
    await controller.load()
    expect(controller.store.getSnapshot().slots.ordinary).toMatchObject({
      status: 'ready', fileStatus: 'present', version: 'v1', dirty: false,
    })
    expect(controller.store.getSnapshot().slots.super.config?.tone).toBe('dry')

    controller.edit('ordinary', 'tone', 'warm')
    expect(controller.store.getSnapshot().slots.ordinary.dirty).toBe(true)
    await controller.save('ordinary')
    expect(save).toHaveBeenCalledWith({
      slot: 'ordinary',
      fields: { tone: 'warm', length: 'terse', leadWithConclusion: true, lists: 'comparisons', dispatchVoice: 'terse' },
      expectedVersion: 'v1',
    })
    expect(controller.store.getSnapshot().slots.ordinary).toMatchObject({
      saved: true, dirty: false, version: 'v2', config: { tone: 'warm' },
    })
  })

  it('omits expectedVersion for a missing slot and creates with defaults', async () => {
    const missing = outputView({
      status: 'missing', version: undefined as never,
      config: { tone: 'direct', length: 'terse', leadWithConclusion: true, lists: 'comparisons', dispatchVoice: 'terse' },
      path: '/ordinary',
    })
    const { wire, save } = outputWire({ ordinary: missing, super: outputView({ slot: 'super', path: '/super' }) })
    save.mockResolvedValue(ok(outputView({ status: 'present', version: 'v1' })))
    const controller = new OutputStyleController(wire)
    await controller.load()
    expect(controller.store.getSnapshot().slots.ordinary.version).toBeNull()
    controller.edit('ordinary', 'tone', 'warm')
    await controller.save('ordinary')
    expect(save.mock.calls[0]?.[0]).not.toHaveProperty('expectedVersion')
  })

  it('reloads on a stale conflict and keeps the conflict notice without overwriting', async () => {
    const { wire, save, read } = outputWire({ ordinary: outputView(), super: outputView({ slot: 'super' }) })
    save.mockResolvedValue(fail(new RemoteError('personality/stale-version', 'changed', { file: 'x' })))
    read.mockImplementation(async (slot: string) => ok(slot === 'ordinary'
      ? outputView({ version: 'v2', config: { tone: 'neutral', length: 'terse', leadWithConclusion: true, lists: 'comparisons', dispatchVoice: 'terse' } })
      : outputView({ slot: 'super' })))
    const controller = new OutputStyleController(wire)
    await controller.load()
    controller.edit('ordinary', 'tone', 'warm')
    await controller.save('ordinary')
    const slot = controller.store.getSnapshot().slots.ordinary
    expect(slot.conflict).toBe(true)
    expect(slot.config?.tone).toBe('neutral')
    expect(slot.version).toBe('v2')
    expect(slot.dirty).toBe(false)
    expect(slot.saveError).toBeNull()
  })

  it('shows a server validation error without discarding the staged values', async () => {
    const { wire, save } = outputWire({ ordinary: outputView(), super: outputView({ slot: 'super' }) })
    save.mockResolvedValue(fail(new RemoteError('personality/invalid-output-style', 'tone must be one of: direct', { slot: 'ordinary' })))
    const controller = new OutputStyleController(wire)
    await controller.load()
    controller.edit('ordinary', 'tone', 'warm')
    await controller.save('ordinary')
    expect(controller.store.getSnapshot().slots.ordinary).toMatchObject({
      saveError: 'tone must be one of: direct',
      dirty: true,
      config: { tone: 'warm' },
    })
  })

  it('discards staged values and surfaces read failures explicitly', async () => {
    const { wire, read } = outputWire({ ordinary: outputView(), super: outputView({ slot: 'super' }) })
    const controller = new OutputStyleController(wire)
    await controller.load()
    controller.edit('ordinary', 'tone', 'warm')
    controller.discard('ordinary')
    expect(controller.store.getSnapshot().slots.ordinary).toMatchObject({ config: { tone: 'direct' }, dirty: false })
    read.mockImplementation(async (slot: string) => slot === 'ordinary'
      ? fail(new RemoteError('gateway/internal', 'boom', {}))
      : ok(outputView({ slot: 'super' })))
    await controller.loadSlot('ordinary')
    expect(controller.store.getSnapshot().slots.ordinary).toMatchObject({ status: 'error', error: 'boom' })
  })
})

describe('WritingRulesController', () => {
  it('loads the document and sends mutations with the observed version', async () => {
    const { wire, apply } = rulesWire(rulesView())
    apply.mockResolvedValue(ok(rulesView({
      rules: [{ id: 'no-em-dash', text: 'No em dash.', enabled: true, order: 10 }, { id: 'new', text: 'New rule.', enabled: true, order: 20 }],
      version: 'r2',
    })))
    const controller = new WritingRulesController(wire)
    await controller.load()
    expect(controller.store.getSnapshot()).toMatchObject({ status: 'ready', conflict: false })
    expect(controller.store.getSnapshot().view?.resident).toHaveLength(1)

    await controller.add({ text: 'New rule.', order: 20, enabled: true })
    expect(apply).toHaveBeenCalledWith({
      input: { action: 'add', text: 'New rule.', order: 20, enabled: true },
      expectedVersion: 'r1',
    })
    expect(controller.store.getSnapshot().view?.version).toBe('r2')

    await controller.updateRule('new', { text: 'Changed.', order: 30, enabled: false })
    expect(apply).toHaveBeenLastCalledWith({
      input: { action: 'update', id: 'new', text: 'Changed.', order: 30, enabled: false },
      expectedVersion: 'r2',
    })
    await controller.remove('new')
    expect(apply).toHaveBeenLastCalledWith({ input: { action: 'remove', id: 'new' }, expectedVersion: 'r2' })
    await controller.setEnabled('no-em-dash', false)
    expect(apply).toHaveBeenLastCalledWith({ input: { action: 'disable', id: 'no-em-dash' }, expectedVersion: 'r2' })
    await controller.setEnabled('no-em-dash', true)
    expect(apply).toHaveBeenLastCalledWith({ input: { action: 'enable', id: 'no-em-dash' }, expectedVersion: 'r2' })
  })

  it('previews through the Host and does not write', async () => {
    const { wire, apply } = rulesWire(rulesView())
    const controller = new WritingRulesController(wire)
    await controller.load()
    await controller.preview()
    expect(apply).toHaveBeenCalledWith({ input: { action: 'preview' }, expectedVersion: 'r1' })
    expect(controller.store.getSnapshot().actionError).toBeNull()
  })

  it('reloads and marks a conflict on a stale write', async () => {
    const { wire, read, apply } = rulesWire(rulesView())
    apply.mockResolvedValue(fail(new RemoteError('personality/stale-version', 'changed', { file: 'x' })))
    read.mockResolvedValue(ok(rulesView({
      rules: [{ id: 'other', text: 'Other rule.', enabled: true, order: 5 }],
      version: 'r9',
      preview: 'More specific rules take priority.\n- Other rule.',
    })))
    const controller = new WritingRulesController(wire)
    await controller.load()
    await controller.add({ text: 'New rule.' })
    const state = controller.store.getSnapshot()
    expect(state.conflict).toBe(true)
    expect(state.view?.version).toBe('r9')
    expect(state.view?.rules[0]?.id).toBe('other')
    expect(state.pending).toBe(false)
  })

  it('surfaces Host validation errors and an invalid file state', async () => {
    const { wire, apply } = rulesWire(rulesView())
    apply.mockResolvedValue(fail(new RemoteError('personality/invalid-writing-rules', 'over the 240-character limit', { action: 'add' })))
    const controller = new WritingRulesController(wire)
    await controller.load()
    await controller.add({ text: 'x'.repeat(241) })
    expect(controller.store.getSnapshot()).toMatchObject({
      actionError: 'over the 240-character limit',
      conflict: false,
    })

    const invalidWire = rulesWire(rulesView({ status: 'invalid', rules: [], resident: [], onDemand: [], preview: '', error: 'bad file' }))
    const invalid = new WritingRulesController(invalidWire.wire)
    await invalid.load()
    expect(invalid.store.getSnapshot()).toMatchObject({ status: 'ready', error: 'bad file' })

    const failing = rulesWire(rulesView())
    failing.read.mockResolvedValue(fail(new RemoteError('gateway/internal', 'offline', {})))
    const broken = new WritingRulesController(failing.wire)
    await broken.load()
    expect(broken.store.getSnapshot()).toMatchObject({ status: 'error', error: 'offline' })
  })
})
