/** Electron-backed assembly of the notification engine. */
import { Notification, type BrowserWindow } from 'electron'
import type { DesktopLocale } from '../locale.ts'
import { notificationCopy } from './copy.ts'
import { DesktopNotifications, type NotificationEvent } from './engine.ts'
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  parseNotificationPatch,
  readNotificationSettings,
  saveNotificationSettings,
  type NotificationSettings,
} from './settings.ts'

/** Routed target reported to the renderer after a notification click. */
export interface NotificationTarget {
  readonly sessionId?: string | undefined
  readonly taskId?: string | undefined
}

/** One untrusted renderer event; shape is validated before use. */
function parseEvent(value: unknown): NotificationEvent | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const category = record.category
  if (category !== 'turnComplete' && category !== 'needsInput' && category !== 'crossSession' && category !== 'failure') return undefined
  const text = (key: string): string | undefined => {
    const raw = record[key]
    return typeof raw === 'string' && raw.length > 0 && raw.length <= 256 ? raw : undefined
  }
  return { category, sessionId: text('sessionId'), taskId: text('taskId'), decisionId: text('decisionId') }
}

/**
 * Build the shell-owned notification service.
 * @param options - userData path, current window, locale source, and renderer routing hook.
 */
export function createDesktopNotificationService(options: {
  readonly userData: string
  readonly window: () => BrowserWindow | undefined
  readonly locale: () => DesktopLocale
  readonly open: (target: NotificationTarget) => void
}): {
  settings(): NotificationSettings
  refresh(): Promise<NotificationSettings>
  update(patch: unknown): Promise<NotificationSettings>
  notify(value: unknown): boolean
  parseEvent: typeof parseEvent
} {
  let current: NotificationSettings = DEFAULT_NOTIFICATION_SETTINGS
  const engine = new DesktopNotifications({
    settings: () => current,
    isSupported: () => Notification.isSupported(),
    // Focus suppression stays conservative: any focused shell window means the
    // person is already looking at the application.
    isFocused: () => {
      const window = options.window()
      return window !== undefined && !window.isDestroyed() && window.isFocused()
    },
    copy: (event, mergedCount) => notificationCopy(options.locale(), event, mergedCount),
    create: (copy) => {
      // The action label travels as `text`: `title` is not a NotificationAction
      // field, and a button built from it renders empty.
      const actions = copy.action === undefined ? [] : [{ type: 'button' as const, text: copy.action }]
      const notification = new Notification({ title: copy.title, body: copy.body, ...actions.length === 0 ? {} : { actions } })
      notification.on('failed', () => {})
      return {
        on: (event, listener) => {
          if (event === 'click') notification.on('click', () => { listener() })
          else notification.on('action', () => { listener() })
        },
        show: () => { notification.show() },
      }
    },
    route: (event) => {
      const window = options.window()
      if (window === undefined || window.isDestroyed()) return
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
      options.open({ sessionId: event.sessionId, taskId: event.taskId })
    },
    log: (message) => { console.warn(message) },
  })
  return {
    settings: () => current,
    async refresh() {
      current = await readNotificationSettings(options.userData)
      return current
    },
    async update(patch) {
      current = await saveNotificationSettings(options.userData, parseNotificationPatch(patch))
      return current
    },
    notify(value) {
      const event = parseEvent(value)
      return event === undefined ? false : engine.notify(event)
    },
    parseEvent,
  }
}
