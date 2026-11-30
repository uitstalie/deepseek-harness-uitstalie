/** The Electron-backed notification surface: action label, show order, and both activations. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'

interface RecordedNotification {
  readonly options: Record<string, unknown>
  readonly listeners: Map<string, Array<(...args: unknown[]) => void>>
  shown: boolean
  emit(event: string, ...args: unknown[]): void
}

const recorded: RecordedNotification[] = []
let supported = true

vi.mock('electron', () => {
  class FakeNotification {
    static isSupported(): boolean {
      return supported
    }

    readonly listeners = new Map<string, Array<(...args: unknown[]) => void>>()
    shown = false
    readonly options: Record<string, unknown>

    constructor(options: Record<string, unknown>) {
      this.options = options
      recorded.push(this as unknown as RecordedNotification)
    }

    on(event: string, listener: (...args: unknown[]) => void): this {
      const listeners = this.listeners.get(event) ?? []
      listeners.push(listener)
      this.listeners.set(event, listeners)
      return this
    }

    show(): void {
      this.shown = true
    }

    emit(event: string, ...args: unknown[]): void {
      for (const listener of this.listeners.get(event) ?? []) listener(...args)
    }
  }
  return { Notification: FakeNotification }
})

const { createDesktopNotificationService } = await import('../src/notifications/desktop.ts')
const { resolveDesktopLocale } = await import('../src/locale.ts')

/** Build the shell service over the recording native surface. */
function service(locale: 'en' | 'zh-CN') {
  const open = vi.fn()
  // Routing shows and focuses the product window before naming the Session.
  const window = {
    isDestroyed: () => false, isMinimized: () => false, isFocused: () => false, show: () => {}, focus: () => {},
  } as unknown as BrowserWindow
  const created = createDesktopNotificationService({
    userData: 'C:/tmp/userData',
    window: () => window,
    locale: () => resolveDesktopLocale(locale),
    open,
  })
  return { created, open }
}

beforeEach(() => {
  recorded.length = 0
  supported = true
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('native notification surface', () => {
  it('labels the action button with the localized copy and shows after routing is attached', () => {
    const { created } = service('zh-CN')
    expect(created.notify({ category: 'crossSession', sessionId: 'session-1', taskId: 'task-1' })).toBe(true)
    const notification = recorded[0]!
    // NotificationAction carries `text`; an empty label means the field name is wrong.
    expect(notification.options.actions).toEqual([{ type: 'button', text: '打开' }])
    expect(notification.shown).toBe(true)
    // Both activations are wired before the toast can be clicked.
    expect(notification.listeners.get('click')).toHaveLength(1)
    expect(notification.listeners.get('action')).toHaveLength(1)
  })

  it('routes the toast body and the action button to the named Session', () => {
    const { created, open } = service('en')
    created.notify({ category: 'turnComplete', sessionId: 'session-1' })
    const notification = recorded[0]!
    notification.emit('action', {}, 0)
    notification.emit('click')
    expect(open.mock.calls).toEqual([
      [{ sessionId: 'session-1' }],
      [{ sessionId: 'session-1' }],
    ])
  })

  it('degrades without platform support', () => {
    supported = false
    const { created } = service('en')
    expect(created.notify({ category: 'turnComplete', sessionId: 'session-1' })).toBe(false)
    expect(recorded).toHaveLength(0)
  })
})
