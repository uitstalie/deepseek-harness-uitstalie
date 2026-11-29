/** Notification preferences stored beside the shell's update settings. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { z } from 'zod'
import type {
  DesktopNotificationCategory,
  DesktopNotificationPatch,
  DesktopNotificationSettings,
} from '../ipc.ts'

/** Shared category, settings, and patch types owned by the Desktop IPC surface. */
export type NotificationCategory = DesktopNotificationCategory
/** Effective notification switches. */
export type NotificationSettings = DesktopNotificationSettings
/** Partial switch change. */
export type NotificationPatch = DesktopNotificationPatch

/** User-facing notification categories; each maps to one settings switch. */
export const NOTIFICATION_CATEGORIES: readonly DesktopNotificationCategory[] = ['turnComplete', 'needsInput', 'crossSession', 'failure']

/** Defaults when the settings file or one field is absent. */
export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  enabled: true,
  turnComplete: true,
  needsInput: true,
  crossSession: true,
  failure: true,
}

const documentSchema = z.looseObject({
  notifications: z.looseObject({
    enabled: z.boolean().optional(),
    turnComplete: z.boolean().optional(),
    needsInput: z.boolean().optional(),
    crossSession: z.boolean().optional(),
    failure: z.boolean().optional(),
  }).optional(),
})

function settingsPath(userData: string): string {
  return join(userData, 'desktop', 'settings.json')
}

/** Read every switch, defaulting absent or unreadable values to on. */
export async function readNotificationSettings(userData: string): Promise<NotificationSettings> {
  let raw: string
  try { raw = await readFile(settingsPath(userData), 'utf8') } catch { return DEFAULT_NOTIFICATION_SETTINGS }
  let value: unknown
  try { value = JSON.parse(raw) } catch { return DEFAULT_NOTIFICATION_SETTINGS }
  const parsed = documentSchema.safeParse(value)
  if (!parsed.success) return DEFAULT_NOTIFICATION_SETTINGS
  return resolve(parsed.data.notifications)
}

/** Resolve the effective settings from one untrusted document section. */
export function resolve(section: NotificationPatch | undefined): NotificationSettings {
  if (section === undefined) return DEFAULT_NOTIFICATION_SETTINGS
  return {
    enabled: section.enabled ?? DEFAULT_NOTIFICATION_SETTINGS.enabled,
    turnComplete: section.turnComplete ?? DEFAULT_NOTIFICATION_SETTINGS.turnComplete,
    needsInput: section.needsInput ?? DEFAULT_NOTIFICATION_SETTINGS.needsInput,
    crossSession: section.crossSession ?? DEFAULT_NOTIFICATION_SETTINGS.crossSession,
    failure: section.failure ?? DEFAULT_NOTIFICATION_SETTINGS.failure,
  }
}

/**
 * Validate one untrusted settings patch arriving over IPC.
 * @param value - untrusted patch object.
 * @returns accepted boolean fields.
 */
export function parseNotificationPatch(value: unknown): NotificationPatch {
  const result = z.looseObject({
    enabled: z.boolean().optional(),
    turnComplete: z.boolean().optional(),
    needsInput: z.boolean().optional(),
    crossSession: z.boolean().optional(),
    failure: z.boolean().optional(),
  }).safeParse(value)
  if (!result.success) throw new Error('notifications: invalid settings patch')
  return result.data
}

/** Persist a partial switch change while preserving every other document field. */
export async function saveNotificationSettings(
  userData: string,
  patch: NotificationPatch,
): Promise<NotificationSettings> {
  const path = settingsPath(userData)
  return withFileLock(path, async () => {
    let document: Record<string, unknown> = {}
    try {
      const raw = await readFile(path, 'utf8')
      const parsed: unknown = JSON.parse(raw)
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) document = parsed as Record<string, unknown>
    } catch { /* first save */ }
    const current = resolve(document.notifications as NotificationPatch | undefined)
    const next: NotificationSettings = {
      enabled: patch.enabled ?? current.enabled,
      turnComplete: patch.turnComplete ?? current.turnComplete,
      needsInput: patch.needsInput ?? current.needsInput,
      crossSession: patch.crossSession ?? current.crossSession,
      failure: patch.failure ?? current.failure,
    }
    const written: Record<string, boolean> = {}
    for (const key of ['enabled', 'turnComplete', 'needsInput', 'crossSession', 'failure'] as const) {
      const value = patch[key]
      if (value !== undefined) written[key] = value
    }
    const updated = { ...document, notifications: { ...(document.notifications as object | undefined), ...written } }
    await writeFileAtomic(path, JSON.stringify(updated, null, 2) + '\n', { mode: 0o600 })
    return next
  })
}
