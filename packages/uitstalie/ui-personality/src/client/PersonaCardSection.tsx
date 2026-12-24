/**
 * The persona-card configuration block on the personality bundle page: the volatile `enabled`,
 * `active`, and `maxBytes` fields of the `persona-card` row, staged and saved as one mutation.
 *
 * Presentation only: every value arrives through the inject face, every action calls the injected
 * actions, and every sentence comes from the `settings.persona-card` dictionary.
 *
 * @module @deepseek-ai/dsh-client-ui-personality/PersonaCardSection
 */

import { useCallback, useEffect, useRef } from 'react'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { type PersonaCardKey } from './locales.ts'
import type { PersonaCardSettingsField, PersonaCardSettingsState } from './settings.ts'
import styles from './PersonaCardSection.module.css'

/** What the registration injects into the persona-card block. */
export interface PersonaCardSectionInjected {
  /** The block actions (edit, discard, save), bound to the controller. */
  actions: {
    readonly edit: (field: PersonaCardSettingsField, value: string) => void
    readonly save: () => Promise<void>
    readonly discard: () => void
  }
  /** Block snapshot, bound by the renderer as `useSnapshot`. */
  hooks: {
    snapshot: SnapshotStore<PersonaCardSettingsState>
  }
  /** This block's copy (`settings.persona-card`). */
  t: (key: PersonaCardKey) => string
}

/** The block's props: the inject face, flattened, so a test may supply a subset. */
export type PersonaCardSectionProps = Partial<InjectFace<PersonaCardSectionInjected>>

/** The persona-card configuration block. */
export function PersonaCardSection(props: PersonaCardSectionProps) {
  const { actions, useSnapshot, t } = props
  // The assembly guarantees the block face; the partial props are the test path that supplies it.
  if (actions === undefined || useSnapshot === undefined || t === undefined) return null
  return <PersonaCardSectionBody actions={actions} useSnapshot={useSnapshot} t={t} />
}

/**
 * The block body, with every inject value present.
 * @param props - the block actions, snapshot hook, and copy lookup.
 * @returns the persona-card settings form.
 */
function PersonaCardSectionBody({ actions, useSnapshot, t }: {
  actions: PersonaCardSectionInjected['actions']
  useSnapshot: (selector: (state: PersonaCardSettingsState) => PersonaCardSettingsState) => PersonaCardSettingsState
  t: (key: PersonaCardKey) => string
}) {
  const state = useSnapshot(snapshot => snapshot)
  const save = useCallback((): void => { void actions.save() }, [actions])
  const discard = useCallback((): void => { actions.discard() }, [actions])
  const discardOnLeave = useRef(actions.discard)
  discardOnLeave.current = actions.discard
  // The Plugins page drops staged edits when its configuration page is left; unmount is that leave.
  useEffect(() => () => { discardOnLeave.current() }, [])

  if (!state.available) return <p className={styles.notice}>{t('unavailable')}</p>
  const invalidBytes = state.invalid.includes('maxBytes')
  return (
    <div className={styles.section}>
      <h2 className={styles.title}>{t('title')}</h2>
      <p className={styles.intro}>{t('intro')}</p>
      <div className={styles.fields}>
        <label className={styles.field}>
          <span className={styles.label}>{t('fieldEnabled')}</span>
          <input
            type="checkbox"
            checked={state.values.enabled === 'true'}
            onChange={(event) => { actions.edit('enabled', event.target.checked ? 'true' : 'false') }}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.label}>{t('fieldActive')}</span>
          <input
            className={styles.input}
            value={state.values.active}
            placeholder={t('placeholderActive')}
            onChange={(event) => { actions.edit('active', event.target.value) }}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.label}>{t('fieldMaxBytes')}</span>
          <input
            className={styles.input}
            value={state.values.maxBytes}
            inputMode="numeric"
            placeholder={t('placeholderMaxBytes')}
            aria-invalid={invalidBytes || undefined}
            onChange={(event) => { actions.edit('maxBytes', event.target.value) }}
          />
          {invalidBytes ? <span className={styles.invalid} role="alert">{t('invalidField')}</span> : null}
        </label>
      </div>
      <p className={styles.notice}>{t('staleNote')}</p>
      <div className={styles.actions}>
        <Button
          variant="outline"
          size="sm"
          disabled={!state.dirty || state.saving || state.invalid.length > 0 || !state.writable}
          onClick={save}
        >
          {state.saving ? t('saving') : t('save')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={!state.dirty || state.saving}
          onClick={discard}
        >
          {t('discard')}
        </Button>
      </div>
      {state.failed ? <p className={styles.error} role="alert">{t('saveFailed')}</p> : null}
    </div>
  )
}
