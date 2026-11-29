/** Host channel receiving classified attention signals from the Desktop Host process. */
import type { DesktopHostChannel } from '../host-process.ts'

/**
 * Build the channel that forwards Host attention signals to the notification engine.
 * @param deliver - validates and shows one untrusted event.
 * @returns the channel attached to every spawned Host.
 */
export function createNotificationChannel(deliver: (event: unknown) => boolean): DesktopHostChannel {
  return {
    attach() {
      return (message: unknown): boolean => {
        if (typeof message !== 'object' || message === null || Array.isArray(message)) return false
        if ((message as { type?: unknown }).type !== 'notification') return false
        deliver((message as { event?: unknown }).event)
        return true
      }
    },
  }
}
