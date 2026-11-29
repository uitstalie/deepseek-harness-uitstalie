/** Localized notification copy; the body carries identifiers only, never task state. */
import type { DesktopLocale } from '../locale.ts'
import type { NotificationCategory } from './settings.ts'
import type { NotificationEvent, NotificationCopy } from './engine.ts'

interface CategoryCopy {
  readonly title: string
  /** Placeholder tokens: {session}, {task}, {decision}. */
  readonly body: string
  readonly action: string
}

const en: Readonly<Record<NotificationCategory, CategoryCopy>> = {
  turnComplete: { title: 'Turn complete', body: 'Session {session}', action: 'Open' },
  needsInput: { title: 'Needs your input', body: 'Session {session}', action: 'Open' },
  crossSession: { title: 'New workspace message', body: 'Task {task} · session {session}', action: 'Open' },
  failure: { title: 'Task failed', body: 'Task {task} · session {session}', action: 'Open' },
}

const zh: Readonly<Record<NotificationCategory, CategoryCopy>> = {
  turnComplete: { title: '回合完成', body: '会话 {session}', action: '打开' },
  needsInput: { title: '需要你的输入', body: '会话 {session}', action: '打开' },
  crossSession: { title: '新的工作区消息', body: '任务 {task} · 会话 {session}', action: '打开' },
  failure: { title: '任务失败', body: '任务 {task} · 会话 {session}', action: '打开' },
}

const fallbackId = 'unknown'

/**
 * Build localized copy from an event's opaque ids.
 * @param locale - the shell's resolved locale.
 * @param event - classified event carrying task/session/decision ids only.
 * @returns title, identifier-only body, and the platform action label.
 */
export function notificationCopy(locale: DesktopLocale, event: NotificationEvent): NotificationCopy {
  const table = locale.id === 'zh-CN' ? zh : en
  const entry = table[event.category]
  const body = entry.body
    .replaceAll('{session}', event.sessionId ?? fallbackId)
    .replaceAll('{task}', event.taskId ?? fallbackId)
    .replaceAll('{decision}', event.decisionId ?? fallbackId)
  return { title: entry.title, body, action: entry.action }
}
