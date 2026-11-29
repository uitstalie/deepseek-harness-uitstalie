/** Client-owned observation of the optional Desktop notification switches. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {
  DesktopNotificationBridge,
  DesktopNotificationField,
  DesktopNotificationSettings,
  DesktopNotificationView,
} from '../types.ts'

/** Loads the switches once, then applies each toggle to the preload and mirrors the answer. */
export class DesktopNotificationSource {
  /** Framework-observed settings and write state shared by every row. */
  readonly store = createSnapshotStore<DesktopNotificationView>({ failed: false, busy: false })
  private live = true

  /** @param bridge - Optional isolated Electron API, absent in ordinary browsers. */
  constructor(private readonly bridge: DesktopNotificationBridge | undefined) {
    void bridge?.get().then((settings) => {
      if (this.live) this.store.set({ settings, failed: false, busy: false })
    }, () => {
      if (this.live) this.store.set({ ...this.store.getSnapshot(), failed: true })
    })
  }

  /**
   * Persist one switch and mirror the resolved settings.
   * @param field - switch to change.
   * @param value - next boolean value.
   */
  async set(field: DesktopNotificationField, value: boolean): Promise<void> {
    if (this.bridge === undefined) return
    this.store.set({ ...this.store.getSnapshot(), busy: true, failed: false })
    try {
      const settings: DesktopNotificationSettings = await this.bridge.set({ [field]: value })
      if (this.live) this.store.set({ settings, busy: false, failed: false })
    } catch {
      if (this.live) this.store.set({ ...this.store.getSnapshot(), busy: false, failed: true })
    }
  }

  /** Detach the carrier and ignore late results. */
  dispose(): void { this.live = false }
}
