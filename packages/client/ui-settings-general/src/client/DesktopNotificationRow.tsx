/** General Settings switch for one Desktop notification category. */
import { useCallback } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DesktopNotificationField, DesktopNotificationView } from '../types.ts'
import type { SettingsKey } from './locales.ts'
import css from './DeveloperToolsRow.module.css'

/** Copy keys per switch; typed so every field needs its own title and description. */
const COPY: Readonly<Record<DesktopNotificationField, { readonly title: SettingsKey; readonly description: SettingsKey }>> = {
  enabled: { title: 'notifications.enabled.title', description: 'notifications.enabled.description' },
  turnComplete: { title: 'notifications.turnComplete.title', description: 'notifications.turnComplete.description' },
  needsInput: { title: 'notifications.needsInput.title', description: 'notifications.needsInput.description' },
  crossSession: { title: 'notifications.crossSession.title', description: 'notifications.crossSession.description' },
  failure: { title: 'notifications.failure.title', description: 'notifications.failure.description' },
}

/** Accepted switch state and writer supplied by the settings owner. */
export interface DesktopNotificationRowInjected {
  hooks: { notifications: ObservableSnapshot<DesktopNotificationView> }
  field: DesktopNotificationField
  set(field: DesktopNotificationField, value: boolean): Promise<void>
}

/**
 * Render one Desktop notification toggle.
 * @param props - observed settings, the switch this row owns, writer and localized copy.
 * @returns the General Settings row.
 */
export function DesktopNotificationRow({ useNotifications, field, set, t }:
  PropsRuntime<'settings.general.group.notifications.item'> & PropsLocale<'settings'> & InjectFace<DesktopNotificationRowInjected>) {
  const view = useNotifications(value => value)
  const copy = COPY[field]
  const change = useCallback((next: boolean): void => { void set(field, next) }, [set, field])
  return <div className={css.row}>
    <div>
      <div className={css.title}>{t(copy.title)}</div>
      <div className={css.description}>{t(copy.description)}</div>
      {view.failed && <div role="alert">{t('notifications.error')}</div>}
    </div>
    <Switch checked={view.settings?.[field] ?? true} disabled={view.busy} label={t(copy.title)} onChange={change} />
  </div>
}
