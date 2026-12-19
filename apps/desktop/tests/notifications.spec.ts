import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DesktopNotifications,
  NOTIFICATION_DEDUPE_MS,
  NOTIFICATION_FLOOD_WINDOW_MS,
  type NotificationEvent,
  type NotificationHandle,
} from '../src/notifications/engine.ts'
import { notificationCopy } from '../src/notifications/copy.ts'
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  parseNotificationPatch,
  readNotificationSettings,
  resolve,
  saveNotificationSettings,
} from '../src/notifications/settings.ts'
import { resolveDesktopLocale } from '../src/locale.ts'
import { createNotificationChannel } from '../src/notifications/channel.ts'

const SESSION = 'session-1'
const TASK = 'task-1'

function harness(overrides: {
  settings?: Partial<typeof DEFAULT_NOTIFICATION_SETTINGS>
  supported?: boolean
  focused?: boolean
  create?: () => NotificationHandle
} = {}) {
  const shown: Array<{ title: string; body: string }> = []
  const handles: Array<NotificationHandle & { click(): void; action(): void }> = []
  const routed: NotificationEvent[] = []
  const notifications = new DesktopNotifications({
    settings: () => ({ ...DEFAULT_NOTIFICATION_SETTINGS, ...overrides.settings }),
    isSupported: () => overrides.supported ?? true,
    isFocused: () => overrides.focused ?? false,
    copy: () => ({ title: 'Title', body: `Session ${SESSION}` }),
    create: (copy) => {
      shown.push(copy)
      if (overrides.create !== undefined) return overrides.create()
      const listeners: Array<() => void> = []
      const activations: Array<() => void> = []
      const handle = {
        on: (event: 'click' | 'action', listener: () => void) => {
          const target = event === 'click' ? listeners : activations
          target.push(listener)
        },
        show: () => {},
        click: () => { for (const listener of listeners) listener() },
        action: () => { for (const listener of activations) listener() },
      }
      handles.push(handle)
      return handle
    },
    route: (event) => { routed.push(event) },
    now: () => 1_000,
  })
  return { notifications, shown, handles, routed }
}

const turnComplete: NotificationEvent = { category: 'turnComplete', sessionId: SESSION }

describe('desktop notification engine', () => {
  it('shows enabled categories and routes a click to the event target', () => {
    const { notifications, shown, handles, routed } = harness()
    expect(notifications.notify(turnComplete)).toBe(true)
    expect(shown).toHaveLength(1)
    handles[0]?.click()
    expect(routed).toEqual([turnComplete])
  })

  it('routes the action button to the same target as the toast body', () => {
    const { notifications, handles, routed } = harness()
    expect(notifications.notify(turnComplete)).toBe(true)
    handles[0]?.action()
    expect(routed).toEqual([turnComplete])
  })

  it('reports no notification when the native surface declines to create one', () => {
    const notifications = new DesktopNotifications({
      settings: () => DEFAULT_NOTIFICATION_SETTINGS,
      isSupported: () => true,
      isFocused: () => false,
      copy: () => ({ title: 't', body: 'b' }),
      create: () => undefined,
      route: () => {},
    })
    expect(notifications.notify(turnComplete)).toBe(false)
  })

  it('stays silent when the master switch or one category is off', () => {
    expect(harness({ settings: { enabled: false } }).notifications.notify(turnComplete)).toBe(false)
    expect(harness({ settings: { turnComplete: false } }).notifications.notify(turnComplete)).toBe(false)
    expect(harness({ settings: { needsInput: false } }).notifications.notify(turnComplete)).toBe(true)
  })

  it('degrades silently without platform support', () => {
    const { notifications, shown } = harness({ supported: false })
    expect(notifications.notify(turnComplete)).toBe(false)
    expect(shown).toHaveLength(0)
  })

  it('suppresses while the target window has focus', () => {
    expect(harness({ focused: true }).notifications.notify(turnComplete)).toBe(false)
  })

  it('merges repeats for one task inside the dedupe window only', () => {
    const ctx = new DesktopNotifications({
      settings: () => DEFAULT_NOTIFICATION_SETTINGS,
      isSupported: () => true,
      isFocused: () => false,
      copy: () => ({ title: 't', body: 'b' }),
      create: () => ({ on: () => {}, show: () => {} }),
      route: () => {},
      now: () => 0,
    })
    const event: NotificationEvent = { category: 'crossSession', taskId: TASK, sessionId: SESSION }
    expect(ctx.notify(event)).toBe(true)
    expect(ctx.notify(event)).toBe(false)
    const later = new DesktopNotifications({
      settings: () => DEFAULT_NOTIFICATION_SETTINGS,
      isSupported: () => true,
      isFocused: () => false,
      copy: () => ({ title: 't', body: 'b' }),
      create: () => ({ on: () => {}, show: () => {} }),
      route: () => {},
      now: () => NOTIFICATION_DEDUPE_MS,
    })
    expect(later.notify(event)).toBe(true)
  })

  it('carries the merged count into the next notification after the owner window', () => {
    let now = 0
    const merged: number[] = []
    const notifications = new DesktopNotifications({
      settings: () => DEFAULT_NOTIFICATION_SETTINGS,
      isSupported: () => true,
      isFocused: () => false,
      copy: (_event, mergedCount) => {
        merged.push(mergedCount)
        return { title: 't', body: `b ${String(mergedCount)}` }
      },
      create: () => ({ on: () => {}, show: () => {} }),
      route: () => {},
      now: () => now,
    })
    const event: NotificationEvent = { category: 'crossSession', taskId: TASK, sessionId: SESSION }
    expect(notifications.notify(event)).toBe(true)
    now = 5_000
    expect(notifications.notify(event)).toBe(false)
    expect(notifications.notify(event)).toBe(false)
    now = NOTIFICATION_FLOOD_WINDOW_MS
    expect(notifications.notify(event)).toBe(true)
    expect(merged).toEqual([0, 2])
  })

  it('shows one notification per category per minute and merges the excess into the next one', () => {
    let now = 0
    const merged: number[] = []
    const notifications = new DesktopNotifications({
      settings: () => DEFAULT_NOTIFICATION_SETTINGS,
      isSupported: () => true,
      isFocused: () => false,
      copy: (_event, mergedCount) => {
        merged.push(mergedCount)
        return { title: 't', body: `b ${String(mergedCount)}` }
      },
      create: () => ({ on: () => {}, show: () => {} }),
      route: () => {},
      now: () => now,
    })
    expect(notifications.notify({ category: 'turnComplete', sessionId: 'session-1' })).toBe(true)
    now = 1_000
    expect(notifications.notify({ category: 'turnComplete', sessionId: 'session-2' })).toBe(false)
    now = 2_000
    expect(notifications.notify({ category: 'turnComplete', sessionId: 'session-3' })).toBe(false)
    now = NOTIFICATION_FLOOD_WINDOW_MS
    expect(notifications.notify({ category: 'turnComplete', sessionId: 'session-4' })).toBe(true)
    expect(merged).toEqual([0, 2])
  })

  it('contains a failing native creation and reports no notification', () => {
    const log = vi.fn()
    const notifications = new DesktopNotifications({
      settings: () => DEFAULT_NOTIFICATION_SETTINGS,
      isSupported: () => true,
      isFocused: () => false,
      copy: () => ({ title: 't', body: 'b' }),
      create: () => { throw new Error('no notification service') },
      route: () => {},
      log,
    })
    expect(notifications.notify(turnComplete)).toBe(false)
    expect(log).toHaveBeenCalled()
  })
})

describe('notification copy', () => {
  it('localizes titles and carries identifiers only', () => {
    const en = notificationCopy(resolveDesktopLocale('en'), { category: 'failure', taskId: TASK, sessionId: SESSION })
    expect(en.title).toBe('Task failed')
    expect(en.body).toContain(TASK)
    expect(en.body).toContain(SESSION)
    const zh = notificationCopy(resolveDesktopLocale('zh-CN'), { category: 'needsInput', sessionId: SESSION })
    expect(zh.title).toBe('需要你的输入')
    expect(zh.action).toBe('打开')
  })

  it('appends the merged count in the active locale only when events were suppressed', () => {
    const en = notificationCopy(resolveDesktopLocale('en'), { category: 'turnComplete', sessionId: SESSION }, 2)
    expect(en.body).toBe('Session session-1 (+2 more)')
    const zh = notificationCopy(resolveDesktopLocale('zh-CN'), { category: 'turnComplete', sessionId: SESSION }, 2)
    expect(zh.body).toBe('会话 session-1（另 2 条）')
    const none = notificationCopy(resolveDesktopLocale('en'), { category: 'turnComplete', sessionId: SESSION })
    expect(none.body).toBe('Session session-1')
  })
})

describe('desktop host notification channel', () => {
  it('claims only notification messages and forwards the event', () => {
    const deliver = vi.fn(() => true)
    const channel = createNotificationChannel(deliver)
    const receive = channel.attach(
      { connected: true, send: () => true, kill: () => true },
      { fail: () => {}, stopping: () => false },
    )
    expect(receive({ type: 'ready' })).toBe(false)
    expect(deliver).not.toHaveBeenCalled()
    expect(receive({ type: 'notification', event: { category: 'turnComplete', sessionId: SESSION } })).toBe(true)
    expect(deliver).toHaveBeenCalledWith({ category: 'turnComplete', sessionId: SESSION })
  })
})

describe('notification settings', () => {
  let directory: string | undefined
  afterEach(async () => { directory = undefined })

  it('defaults every switch to on and resolves partial documents', () => {
    expect(resolve(undefined)).toEqual(DEFAULT_NOTIFICATION_SETTINGS)
    expect(resolve({ enabled: false })).toMatchObject({ enabled: false, turnComplete: true })
    expect(Object.values(DEFAULT_NOTIFICATION_SETTINGS).every(Boolean)).toBe(true)
  })

  it('reads defaults when the file or field is absent', async () => {
    directory = await mkdtemp(join(tmpdir(), 'dsh-notifications-'))
    expect(await readNotificationSettings(directory)).toEqual(DEFAULT_NOTIFICATION_SETTINGS)
    const path = join(directory, 'desktop', 'settings.json')
    await mkdir(join(directory, 'desktop'), { recursive: true })
    await writeFile(path, JSON.stringify({ updates: { channel: 'stable' } }))
    expect(await readNotificationSettings(directory)).toEqual(DEFAULT_NOTIFICATION_SETTINGS)
  })

  it('saves a partial patch and preserves unrelated document fields', async () => {
    directory = await mkdtemp(join(tmpdir(), 'dsh-notifications-'))
    const path = join(directory, 'desktop', 'settings.json')
    await mkdir(join(directory, 'desktop'), { recursive: true })
    await writeFile(path, JSON.stringify({ version: '1', updates: { channel: 'stable' } }))
    const next = await saveNotificationSettings(directory, { enabled: false, failure: false })
    expect(next).toMatchObject({ enabled: false, failure: false, turnComplete: true })
    const document = JSON.parse(await readFile(path, 'utf8')) as { updates?: unknown; notifications?: unknown }
    expect(document.updates).toEqual({ channel: 'stable' })
    expect(document.notifications).toMatchObject({ enabled: false, failure: false })
    expect(await readNotificationSettings(directory)).toMatchObject({ enabled: false })
  })

  it('rejects an invalid patch', () => {
    expect(() => parseNotificationPatch({ enabled: 'yes' })).toThrow('invalid settings patch')
    expect(() => parseNotificationPatch(null)).toThrow('invalid settings patch')
    expect(parseNotificationPatch({ enabled: true })).toEqual({ enabled: true })
  })

  it('refuses to overwrite a present but corrupt settings document', async () => {
    directory = await mkdtemp(join(tmpdir(), 'dsh-notifications-'))
    const path = join(directory, 'desktop', 'settings.json')
    await mkdir(join(directory, 'desktop'), { recursive: true })
    const corrupt = '{"updates": {"channel": "stable"},'
    await writeFile(path, corrupt)

    await expect(saveNotificationSettings(directory, { enabled: false }))
      .rejects.toThrow('is not valid JSON; refusing to overwrite it')
    // 文件保持原样：损坏原因与文档里的其它设置都还在
    expect(await readFile(path, 'utf8')).toBe(corrupt)
  })

  it('reports a settings path that exists but cannot be read instead of defaulting', async () => {
    directory = await mkdtemp(join(tmpdir(), 'dsh-notifications-'))
    // A directory at the settings path is EISDIR, not ENOENT: not "no settings".
    await mkdir(join(directory, 'desktop', 'settings.json'), { recursive: true })

    await expect(readNotificationSettings(directory)).rejects.toThrow('could not read')
  })
})
