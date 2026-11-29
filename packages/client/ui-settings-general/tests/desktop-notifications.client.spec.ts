import { describe, expect, it, vi } from 'vitest'
import { DesktopNotificationSource } from '../src/client/desktop-notification-source.ts'
import type { DesktopNotificationBridge, DesktopNotificationSettings } from '../src/types.ts'

const DEFAULTS: DesktopNotificationSettings = {
  enabled: true, turnComplete: true, needsInput: true, crossSession: true, failure: true,
}

function bridge(overrides: Partial<DesktopNotificationBridge> = {}): DesktopNotificationBridge {
  return {
    get: vi.fn(async () => DEFAULTS),
    set: vi.fn(async (patch: Partial<DesktopNotificationSettings>) => ({ ...DEFAULTS, ...patch })),
    ...overrides,
  }
}

describe('desktop notification settings source', () => {
  it('loads the switches and mirrors a toggle', async () => {
    const set = vi.fn(async (patch: Partial<DesktopNotificationSettings>) => ({ ...DEFAULTS, ...patch }))
    const source = new DesktopNotificationSource(bridge({ set }))
    await Promise.resolve()
    await Promise.resolve()
    expect(source.store.getSnapshot().settings).toEqual(DEFAULTS)
    await source.set('failure', false)
    expect(set).toHaveBeenCalledWith({ failure: false })
    expect(source.store.getSnapshot().settings?.failure).toBe(false)
    expect(source.store.getSnapshot().failed).toBe(false)
  })

  it('reports a failed load and a failed write', async () => {
    const failingGet = new DesktopNotificationSource(bridge({ get: vi.fn(async () => { throw new Error('no') }) }))
    await Promise.resolve()
    await Promise.resolve()
    expect(failingGet.store.getSnapshot().failed).toBe(true)
    const failingSet = new DesktopNotificationSource(bridge({ set: vi.fn(async () => { throw new Error('no') }) }))
    await failingSet.set('enabled', false)
    expect(failingSet.store.getSnapshot().failed).toBe(true)
    expect(failingSet.store.getSnapshot().busy).toBe(false)
  })

  it('ignores a late load after disposal', async () => {
    const source = new DesktopNotificationSource(bridge())
    source.dispose()
    await Promise.resolve()
    await Promise.resolve()
    expect(source.store.getSnapshot().settings).toBeUndefined()
  })
})
