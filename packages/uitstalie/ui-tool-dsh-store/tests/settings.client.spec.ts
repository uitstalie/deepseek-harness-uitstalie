/**
 * `.dsh` store settings: staged `store-atom` and `tool-dsh-store` rows save as revision-fenced
 * mutations, discard resets, and unavailable forms refuse edits.
 */

import { stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import { describe, expect, it } from 'vitest'
import { DshStoreSettingsController, type StoreAtomRowConfig, type ToolDshStoreRowConfig } from '../src/client/settings.ts'

function storeForm(value: StoreAtomRowConfig | undefined = { ensureRoot: true }, options: { writable?: boolean; status?: 'ready' | 'unavailable'; accepted?: boolean; revision?: number } = {}) {
  const stub = stubConfigForm<StoreAtomRowConfig>()
  stub.publish({
    status: options.status ?? (value === undefined ? 'unavailable' : 'ready'),
    value,
    revision: options.revision ?? 3,
    writable: options.writable ?? true,
  })
  stub.mutate.mockResolvedValue(options.accepted ?? true)
  return { form: stub.scope, mutate: stub.mutate }
}

function toolForm(value: ToolDshStoreRowConfig | undefined = { indexRoot: '' }, options: { writable?: boolean; status?: 'ready' | 'unavailable'; accepted?: boolean; revision?: number } = {}) {
  const stub = stubConfigForm<ToolDshStoreRowConfig>()
  stub.publish({
    status: options.status ?? (value === undefined ? 'unavailable' : 'ready'),
    value,
    revision: options.revision ?? 7,
    writable: options.writable ?? true,
  })
  stub.mutate.mockResolvedValue(options.accepted ?? true)
  return { form: stub.scope, mutate: stub.mutate }
}

describe('DshStoreSettingsController', () => {
  it('seeds both accepted rows with the documented defaults', () => {
    const controller = new DshStoreSettingsController(storeForm({ ensureRoot: true }).form, toolForm({ indexRoot: 'D:/index' }).form)
    expect(controller.store.getSnapshot()).toMatchObject({
      available: true, writable: true, ensureRoot: true, indexRoot: 'D:/index', dirty: false,
    })
    controller.dispose()
  })

  it('saves each changed row with its own revision fence', async () => {
    const store = storeForm({ ensureRoot: true })
    const tool = toolForm({ indexRoot: '' })
    const controller = new DshStoreSettingsController(store.form, tool.form)
    controller.editEnsureRoot(false)
    controller.editIndexRoot('D:/index')
    expect(controller.store.getSnapshot().dirty).toBe(true)

    await controller.save()

    expect(store.mutate).toHaveBeenCalledWith([{ op: 'set', path: ['ensureRoot'], value: false }], 3)
    expect(tool.mutate).toHaveBeenCalledWith([{ op: 'set', path: ['indexRoot'], value: 'D:/index' }], 7)
    expect(controller.store.getSnapshot()).toMatchObject({ dirty: false, failed: false })
    controller.dispose()
  })

  it('clears an emptied indexRoot override and discards staged edits', async () => {
    const store = storeForm({ ensureRoot: true })
    const tool = toolForm({ indexRoot: 'D:/old' })
    const controller = new DshStoreSettingsController(store.form, tool.form)
    controller.editIndexRoot('   ')
    await controller.save()
    expect(tool.mutate).toHaveBeenCalledWith([{ op: 'unset', path: ['indexRoot'] }], 7)
    expect(controller.store.getSnapshot().indexRoot).toBe('   ')

    controller.editEnsureRoot(false)
    controller.editIndexRoot('changed')
    controller.discard()
    expect(controller.store.getSnapshot()).toMatchObject({ ensureRoot: true, indexRoot: 'D:/old', dirty: false })
    controller.dispose()
  })

  it('refuses writes while a form is unavailable and reports a refused save', async () => {
    const unavailable = new DshStoreSettingsController(storeForm({ ensureRoot: true }).form, toolForm({}, { status: 'unavailable' }).form)
    unavailable.editIndexRoot('D:/x')
    await unavailable.save()
    expect(unavailable.store.getSnapshot()).toMatchObject({ available: false, writable: false })
    unavailable.dispose()

    const store = storeForm({ ensureRoot: true }, { accepted: false })
    const tool = toolForm({ indexRoot: '' })
    const refused = new DshStoreSettingsController(store.form, tool.form)
    refused.editEnsureRoot(false)
    await refused.save()
    expect(refused.store.getSnapshot()).toMatchObject({ failed: true, ensureRoot: false, dirty: true })
    refused.dispose()
  })
})
