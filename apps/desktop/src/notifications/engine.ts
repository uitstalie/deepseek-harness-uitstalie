/** Gate, suppression, dedupe, and click routing for desktop notifications. */
import type { NotificationCategory, NotificationSettings } from './settings.ts'

/** One reminder the shell has decided to show, identified only by opaque ids. */
export interface NotificationEvent {
  readonly category: NotificationCategory
  readonly sessionId?: string | undefined
  readonly taskId?: string | undefined
  readonly decisionId?: string | undefined
}

/** Localized copy for one event. */
export interface NotificationCopy {
  readonly title: string
  readonly body: string
  /** Windows-only action button label; ignored elsewhere. */
  readonly action?: string
}

/** Minimal native notification surface the engine depends on. */
export interface NotificationHandle {
  on(event: 'click', listener: () => void): void
}

/** Injected shell capabilities; tests replace every one. */
export interface DesktopNotificationsOptions {
  readonly settings: () => NotificationSettings
  readonly isSupported: () => boolean
  /** True when the event's target window already has focus. */
  readonly isFocused: (event: NotificationEvent) => boolean
  readonly copy: (event: NotificationEvent) => NotificationCopy
  readonly create: (copy: NotificationCopy) => NotificationHandle | undefined
  readonly route: (event: NotificationEvent) => void
  readonly now?: () => number
  readonly log?: (message: string) => void
}

/** A repeated event for the same owner inside this window is suppressed. */
export const NOTIFICATION_DEDUPE_MS = 30_000

/** One owner key: a task wins, then a session, then the category itself. */
function dedupeKey(event: NotificationEvent): string {
  return event.taskId ?? event.sessionId ?? event.category
}

/** Apply settings, platform support, focus suppression, dedupe, and click routing. */
export class DesktopNotifications {
  private readonly lastShown = new Map<string, number>()

  /** @param options - injected shell capabilities. */
  constructor(private readonly options: DesktopNotificationsOptions) {}

  /**
   * Show one notification when every gate permits it.
   * @param event - the classified shell event.
   * @returns whether a native notification was created.
   */
  notify(event: NotificationEvent): boolean {
    const settings = this.options.settings()
    if (!settings.enabled || !settings[event.category]) return false
    if (!this.options.isSupported()) return false
    if (this.options.isFocused(event)) return false
    const now = (this.options.now ?? Date.now)()
    const key = dedupeKey(event)
    const previous = this.lastShown.get(key)
    if (previous !== undefined && now - previous < NOTIFICATION_DEDUPE_MS) return false
    this.lastShown.set(key, now)
    try {
      const handle = this.options.create(this.options.copy(event))
      handle?.on('click', () => { this.options.route(event) })
      return true
    } catch (error) {
      this.options.log?.(`desktop notifications: could not show: ${String(error)}`)
      return false
    }
  }
}
