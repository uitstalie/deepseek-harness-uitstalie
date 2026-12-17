/* oxlint-disable react-perf/jsx-no-new-function-as-prop -- local handler props; no memoized child benefits. */
/**
 * The output-style settings page: the ordinary and super slots.
 *
 * Presentation only: values, choices, status, and paths arrive through the
 * inject face; every action calls the injected actions; every sentence comes
 * from the `settings.output-style` dictionary.
 * @module @deepseek-ai/dsh-client-ui-personality/OutputStyleSection
 */

import { useEffect } from 'react'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { type OutputStyleKey } from './locales.ts'
import type { OutputStyleDraft, OutputStyleSlotName, OutputStyleSlotState, OutputStyleState } from './store.ts'
import styles from './OutputStyleSection.module.css'

/** What the registration injects into the output-style page. */
export interface OutputStyleSectionInjected {
  /** Page actions bound to the controller. */
  actions: {
    readonly load: () => Promise<void>
    readonly reloadSlot: (slot: OutputStyleSlotName) => Promise<void>
    readonly edit: (slot: OutputStyleSlotName, field: keyof OutputStyleDraft, value: string | boolean) => void
    readonly save: (slot: OutputStyleSlotName) => Promise<void>
    readonly discard: (slot: OutputStyleSlotName) => void
  }
  /** Called once when the section opens. */
  activate: () => void
  /** Page snapshot, bound by the renderer as `useSnapshot`. */
  hooks: {
    snapshot: SnapshotStore<OutputStyleState>
  }
  /** This page's copy (`settings.output-style`). */
  t: (key: OutputStyleKey) => string
}

/** The page's props: the inject face, flattened, so a test may supply a subset. */
export type OutputStyleSectionProps = Partial<InjectFace<OutputStyleSectionInjected>>

/** The two slots in render order. */
const SLOTS: readonly OutputStyleSlotName[] = ['ordinary', 'super']

/** Status copy key for one host-reported file state. */
function statusKey(state: OutputStyleSlotState): OutputStyleKey {
  switch (state.fileStatus) {
    case 'present': return 'statusPresent'
    case 'missing': return 'statusMissing'
    case 'invalid': return 'statusInvalid'
  }
}

/** The output-style settings page. */
export function OutputStyleSection(props: OutputStyleSectionProps) {
  const { actions, useSnapshot, t, activate } = props
  // The assembly guarantees the page face; the partial props are the test path.
  if (actions === undefined || useSnapshot === undefined || t === undefined) return null
  return <OutputStyleSectionBody actions={actions} useSnapshot={useSnapshot} t={t} activate={activate} />
}

/**
 * The page body with every inject value present.
 * @param props - actions, snapshot hook, copy lookup, and activation callback.
 * @returns the two-slot form.
 */
function OutputStyleSectionBody({ actions, useSnapshot, t, activate }: {
  actions: OutputStyleSectionInjected['actions']
  useSnapshot: (selector: (state: OutputStyleState) => OutputStyleState) => OutputStyleState
  t: (key: OutputStyleKey) => string
  activate?: (() => void) | undefined
}) {
  const state = useSnapshot(snapshot => snapshot)
  useEffect(() => { activate?.() }, [activate])
  return (
    <div className={styles.section}>
      <h2 className={styles.title}>{t('title')}</h2>
      <p className={styles.intro}>{t('intro')}</p>
      <p className={styles.notice}>{t('styleEntriesNote')}</p>
      {SLOTS.map(slot => (
        <SlotCard
          key={slot}
          state={state.slots[slot]}
          actions={actions}
          t={t}
        />
      ))}
    </div>
  )
}

/** One slot card. */
function SlotCard({ state, actions, t }: {
  state: OutputStyleSlotState
  actions: OutputStyleSectionInjected['actions']
  t: (key: OutputStyleKey) => string
}) {
  const loading = state.status === 'idle' || state.status === 'loading'
  return (
    <section className={styles.card}>
      <h3 className={styles.cardTitle}>{t(state.slot === 'ordinary' ? 'ordinarySlot' : 'superSlot')}</h3>
      {state.path === '' ? null : <p className={styles.path}>{state.path}</p>}
      {loading ? <p className={styles.notice}>{t('loading')}</p> : null}
      {state.status === 'error'
        ? <p className={styles.error} role="alert">{t('loadFailed')} {state.error ?? ''}</p>
        : null}
      {state.status === 'ready' && (
        <>
          <p className={state.fileStatus === 'invalid' ? styles.error : styles.notice}>
            {t(statusKey(state))}
          </p>
          {state.error === null ? null : <p className={styles.error} role="alert">{state.error}</p>}
          {state.config !== null && (
            <div className={styles.fields}>
              <label className={styles.field}>
                <span className={styles.label}>{t('tone')}</span>
                <select
                  className={styles.input}
                  value={state.config.tone}
                  disabled={state.saving}
                  onChange={(event) => { actions.edit(state.slot, 'tone', event.target.value) }}
                >
                  {state.choices.tone.map(choice => <option key={choice} value={choice}>{choice}</option>)}
                </select>
              </label>
              <label className={styles.field}>
                <span className={styles.label}>{t('length')}</span>
                <select
                  className={styles.input}
                  value={state.config.length}
                  disabled={state.saving}
                  onChange={(event) => { actions.edit(state.slot, 'length', event.target.value) }}
                >
                  {state.choices.length.map(choice => <option key={choice} value={choice}>{choice}</option>)}
                </select>
              </label>
              <label className={styles.field}>
                <span className={styles.label}>{t('lists')}</span>
                <select
                  className={styles.input}
                  value={state.config.lists}
                  disabled={state.saving}
                  onChange={(event) => { actions.edit(state.slot, 'lists', event.target.value) }}
                >
                  {state.choices.lists.map(choice => <option key={choice} value={choice}>{choice}</option>)}
                </select>
              </label>
              {state.slot === 'super' ? (
                <label className={styles.field}>
                  <span className={styles.label}>{t('dispatchVoice')}</span>
                  <select
                    className={styles.input}
                    value={state.config.dispatchVoice}
                    disabled={state.saving}
                    onChange={(event) => { actions.edit(state.slot, 'dispatchVoice', event.target.value) }}
                  >
                    {state.choices.dispatchVoice.map(choice => <option key={choice} value={choice}>{choice}</option>)}
                  </select>
                </label>
              ) : null}
              <label className={styles.checkboxField}>
                <input
                  type="checkbox"
                  checked={state.config.leadWithConclusion}
                  disabled={state.saving}
                  onChange={(event) => { actions.edit(state.slot, 'leadWithConclusion', event.target.checked) }}
                />
                <span className={styles.label}>{t('leadWithConclusion')}</span>
              </label>
            </div>
          )}
          <div className={styles.actions}>
            <Button
              variant="outline"
              size="sm"
              disabled={!state.dirty || state.saving || state.fileStatus === 'invalid' || state.config === null}
              onClick={() => { void actions.save(state.slot) }}
            >
              {state.saving ? t('saving') : t('save')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={!state.dirty || state.saving}
              onClick={() => { actions.discard(state.slot) }}
            >
              {t('discard')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={state.saving}
              onClick={() => { void actions.reloadSlot(state.slot) }}
            >
              {t('reload')}
            </Button>
          </div>
          {state.saved ? <p className={styles.notice} role="status">{t('saved')}</p> : null}
          {state.conflict ? <p className={styles.error} role="alert">{t('conflict')}</p> : null}
          {state.saveError === null ? null : <p className={styles.error} role="alert">{t('saveFailed')} {state.saveError}</p>}
        </>
      )}
    </section>
  )
}
