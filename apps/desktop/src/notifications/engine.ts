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
  /** Label of the platform action button; the shell omits the button without one. */
  readonly action?: string
}

/** Minimal native notification surface the engine depends on. */
export interface NotificationHandle {
  /**
   * Attach a routing listener. `click` is the toast body; `action` is one of the
   * platform action buttons, which the shell exposes with a label.
   * @param event - which activation to observe.
   * @param listener - called when the platform reports that activation.
   */
  on(event: 'click' | 'action', listener: () => void): void
  /** Show the notification; the engine attaches routing listeners first. */
  show(): void
}

/** Injected shell capabilities; tests replace every one. */
export interface DesktopNotificationsOptions {
  readonly settings: () => NotificationSettings
  readonly isSupported: () => boolean
  /** True when the event's target window already has focus. */
  readonly isFocused: (event: NotificationEvent) => boolean
  /**
   * Build localized copy for one event.
   * @param event - the classified shell event.
   * @param mergedCount - events suppressed in the dedupe or flood window and merged into this notification.
   */
  readonly copy: (event: NotificationEvent, mergedCount: number) => NotificationCopy
  readonly create: (copy: NotificationCopy) => NotificationHandle | undefined
  readonly route: (event: NotificationEvent) => void
  readonly now?: () => number
  readonly log?: (message: string) => void
}

/** A repeated event for the same owner inside this window is suppressed. */
export const NOTIFICATION_DEDUPE_MS = 30_000

/** One category shows at most one notification per flood window; the rest merge into the next one. */
export const NOTIFICATION_FLOOD_WINDOW_MS = 60_000

/** One owner key: a task wins, then a session, then the category itself. */
function dedupeKey(event: NotificationEvent): string {
  return event.taskId ?? event.sessionId ?? event.category
}

/** Apply settings, platform support, focus suppression, merge-count suppression, and click routing. */
export class DesktopNotifications {
  private readonly lastShown = new Map<string, number>()
  private readonly pendingByOwner = new Map<string, number>()
  private readonly lastShownByCategory = new Map<NotificationCategory, number>()
  private readonly pendingByCategory = new Map<NotificationCategory, number>()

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
    const categoryPrevious = this.lastShownByCategory.get(event.category)
    const ownerBusy = previous !== undefined && now - previous < NOTIFICATION_DEDUPE_MS
    const categoryBusy = categoryPrevious !== undefined && now - categoryPrevious < NOTIFICATION_FLOOD_WINDOW_MS
    if (ownerBusy || categoryBusy) {
      if (ownerBusy) this.pendingByOwner.set(key, (this.pendingByOwner.get(key) ?? 0) + 1)
      else this.pendingByCategory.set(event.category, (this.pendingByCategory.get(event.category) ?? 0) + 1)
      return false
    }
    const mergedCount = (this.pendingByOwner.get(key) ?? 0) + (this.pendingByCategory.get(event.category) ?? 0)
    this.pendingByOwner.delete(key)
    this.pendingByCategory.delete(event.category)
    this.lastShown.set(key, now)
    this.lastShownByCategory.set(event.category, now)
    try {
      const handle = this.options.create(this.options.copy(event, mergedCount))
      if (handle === undefined) return false
      // Both activations open the target: the toast body and its action button
      // are two ways to say "take me there".
      handle.on('click', () => { this.options.route(event) })
      handle.on('action', () => { this.options.route(event) })
      handle.show()
      return true
    } catch (error) {
      this.options.log?.(`desktop notifications: could not show: ${String(error)}`)
      return false
    }
  }
}
