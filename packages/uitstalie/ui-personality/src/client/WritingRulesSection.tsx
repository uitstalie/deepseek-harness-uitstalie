/* oxlint-disable react-perf/jsx-no-new-function-as-prop -- the local settings rows bind handlers directly; no memoized child benefits. */
/**
 * The writing-rules settings page: list, add, edit, delete, enable/disable,
 * and prompt preview.
 *
 * Presentation only: every rule, limit, resident/on-demand split, and preview
 * comes from the Host view; every sentence comes from the
 * `settings.writing-rules` dictionary.
 * @module @deepseek-ai/dsh-client-ui-personality/WritingRulesSection
 */

import { useEffect, useState } from 'react'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PersonalityWritingRuleView } from '@deepseek-ai/dsh-personality/types'
import { type WritingRulesKey } from './locales.ts'
import type { WritingRulesState } from './store.ts'
import styles from './WritingRulesSection.module.css'

/** What the registration injects into the writing-rules page. */
export interface WritingRulesSectionInjected {
  /** Page actions bound to the controller. */
  actions: {
    readonly load: () => Promise<void>
    readonly add: (rule: { id?: string; text: string; order?: number; enabled?: boolean }) => Promise<void>
    readonly updateRule: (id: string, fields: { text?: string; order?: number; enabled?: boolean }) => Promise<void>
    readonly remove: (id: string) => Promise<void>
    readonly setEnabled: (id: string, enabled: boolean) => Promise<void>
    readonly preview: () => Promise<void>
  }
  /** Called once when the section opens. */
  activate: () => void
  /** Page snapshot, bound by the renderer as `useSnapshot`. */
  hooks: {
    snapshot: SnapshotStore<WritingRulesState>
  }
  /** This page's copy (`settings.writing-rules`). */
  t: (key: WritingRulesKey) => string
}

/** The page's props: the inject face, flattened, so a test may supply a subset. */
export type WritingRulesSectionProps = Partial<InjectFace<WritingRulesSectionInjected>>

/** Parse the optional order field; `undefined` for empty or invalid text. */
function parseOrder(text: string): { readonly value?: number; readonly invalid: boolean } {
  const trimmed = text.trim()
  if (trimmed === '') return { invalid: false }
  const value = Number(trimmed)
  return Number.isSafeInteger(value) ? { value, invalid: false } : { invalid: true }
}

/** The writing-rules settings page. */
export function WritingRulesSection(props: WritingRulesSectionProps) {
  const { actions, useSnapshot, t, activate } = props
  if (actions === undefined || useSnapshot === undefined || t === undefined) return null
  return <WritingRulesSectionBody actions={actions} useSnapshot={useSnapshot} t={t} activate={activate} />
}

/**
 * The page body with every inject value present.
 * @param props - actions, snapshot hook, copy lookup, and activation callback.
 * @returns the rules editor.
 */
function WritingRulesSectionBody({ actions, useSnapshot, t, activate }: {
  actions: WritingRulesSectionInjected['actions']
  useSnapshot: (selector: (state: WritingRulesState) => WritingRulesState) => WritingRulesState
  t: (key: WritingRulesKey) => string
  activate?: (() => void) | undefined
}) {
  const state = useSnapshot(snapshot => snapshot)
  const [addId, setAddId] = useState('')
  const [addText, setAddText] = useState('')
  const [addOrder, setAddOrder] = useState('')
  const [addEnabled, setAddEnabled] = useState(true)
  const [addOrderInvalid, setAddOrderInvalid] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const [editOrder, setEditOrder] = useState('')
  const [editEnabled, setEditEnabled] = useState(true)
  const [editOrderInvalid, setEditOrderInvalid] = useState(false)
  useEffect(() => { activate?.() }, [activate])

  const view = state.view
  const invalidFile = view !== null && view.status === 'invalid'
  const submitAdd = (): void => {
    const order = parseOrder(addOrder)
    setAddOrderInvalid(order.invalid)
    if (order.invalid) return
    void actions.add({
      ...addId.trim() === '' ? {} : { id: addId.trim() },
      text: addText,
      ...order.value === undefined ? {} : { order: order.value },
      enabled: addEnabled,
    }).then(() => {
      setAddId('')
      setAddText('')
      setAddOrder('')
      setAddEnabled(true)
    })
  }
  const startEdit = (rule: PersonalityWritingRuleView): void => {
    setEditingId(rule.id)
    setEditText(rule.text)
    setEditOrder(String(rule.order))
    setEditEnabled(rule.enabled)
    setEditOrderInvalid(false)
  }
  const submitEdit = (id: string): void => {
    const order = parseOrder(editOrder)
    setEditOrderInvalid(order.invalid)
    if (order.invalid) return
    void actions.updateRule(id, {
      text: editText,
      ...order.value === undefined ? {} : { order: order.value },
      enabled: editEnabled,
    }).then(() => { setEditingId(null) })
  }

  return (
    <div className={styles.section}>
      <h2 className={styles.title}>{t('title')}</h2>
      <p className={styles.intro}>{t('intro')}</p>
      {(state.status === 'idle' || state.status === 'loading') ? <p className={styles.notice}>{t('loading')}</p> : null}
      {state.status === 'error' ? (
        <p className={styles.error} role="alert">{t('loadFailed')} {state.error ?? ''}</p>
      ) : null}
      {view !== null && (
        <>
          <div className={styles.actions}>
            <Button variant="ghost" size="sm" disabled={state.pending} onClick={() => { void actions.preview() }}>
              {t('preview')}
            </Button>
            <Button variant="ghost" size="sm" disabled={state.pending} onClick={() => { void actions.load() }}>
              {t('refresh')}
            </Button>
          </div>
          <p className={styles.notice}>
            {t('limitsTitle')}: {t('limitRules')} {view.limits.maxRules} · {t('limitChars')} {view.limits.maxTextChars} · {t('limitBytes')} {view.limits.maxEnabledTextBytes}
          </p>
          {state.error === null ? null : <p className={styles.error} role="alert">{t('statusInvalid')}: {state.error}</p>}
          {state.conflict ? <p className={styles.error} role="alert">{t('conflict')}</p> : null}
          {state.actionError === null ? null : <p className={styles.error} role="alert">{t('actionFailed')} {state.actionError}</p>}

          <section className={styles.block}>
            <h3 className={styles.blockTitle}>{t('previewTitle')}</h3>
            {view.preview === ''
              ? <p className={styles.notice}>{t('previewEmpty')}</p>
              : <pre className={styles.preview}>{view.preview}</pre>}
          </section>

          <div className={styles.columns}>
            <section className={styles.block}>
              <h3 className={styles.blockTitle}>{t('residentTitle')}</h3>
              {view.resident.length === 0
                ? <p className={styles.notice}>{t('noneResident')}</p>
                : <ul className={styles.list}>
                  {view.resident.map(rule => (
                    <li key={rule.id} className={styles.listItem}><span className={styles.ruleId}>{rule.id}</span> {rule.text}</li>
                  ))}
                </ul>}
            </section>
            <section className={styles.block}>
              <h3 className={styles.blockTitle}>{t('onDemandTitle')}</h3>
              {view.onDemand.length === 0
                ? <p className={styles.notice}>{t('noneOnDemand')}</p>
                : <ul className={styles.list}>
                  {view.onDemand.map(rule => (
                    <li key={rule.id} className={styles.listItem}><span className={styles.ruleId}>{rule.id}</span> {rule.text}</li>
                  ))}
                </ul>}
            </section>
          </div>

          <section className={styles.block}>
            {view.rules.length === 0 && <p className={styles.notice}>{t('noneRules')}</p>}
            {view.rules.length > 0 && (
              <ul className={styles.rules}>
                {view.rules.map(rule => (
                  <li key={rule.id} className={styles.ruleRow}>
                    {editingId === rule.id && (
                      <div className={styles.editForm}>
                        <label className={styles.field}>
                          <span className={styles.label}>{t('ruleText')}</span>
                          <input className={styles.input} value={editText} onChange={(event) => { setEditText(event.target.value) }} />
                        </label>
                        <label className={styles.field}>
                          <span className={styles.label}>{t('ruleOrder')}</span>
                          <input className={styles.input} inputMode="numeric" value={editOrder} onChange={(event) => { setEditOrder(event.target.value) }} />
                          {editOrderInvalid ? <span className={styles.error} role="alert">{t('invalidOrder')}</span> : null}
                        </label>
                        <label className={styles.checkboxField}>
                          <input type="checkbox" checked={editEnabled} onChange={(event) => { setEditEnabled(event.target.checked) }} />
                          <span className={styles.label}>{t('ruleEnabled')}</span>
                        </label>
                        <Button variant="outline" size="sm" disabled={state.pending} onClick={() => { submitEdit(rule.id) }}>
                          {t('save')}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => { setEditingId(null) }}>{t('cancel')}</Button>
                      </div>
                    )}
                    {editingId !== rule.id && (
                      <>
                        <span className={styles.ruleId}>{rule.id}</span>
                        <span className={styles.ruleText}>{rule.text}</span>
                        <span className={styles.ruleMeta}>{rule.order}</span>
                        <span className={styles.ruleMeta}>{rule.enabled ? t('ruleEnabled') : t('ruleDisabled')}</span>
                        <div className={styles.rowActions}>
                          <Button variant="ghost" size="sm" disabled={state.pending || invalidFile} onClick={() => { startEdit(rule) }}>
                            {t('edit')}
                          </Button>
                          <Button variant="ghost" size="sm" disabled={state.pending || invalidFile} onClick={() => { void actions.setEnabled(rule.id, !rule.enabled) }}>
                            {rule.enabled ? t('disable') : t('enable')}
                          </Button>
                          <Button variant="ghost" size="sm" disabled={state.pending || invalidFile} onClick={() => { void actions.remove(rule.id) }}>
                            {t('delete')}
                          </Button>
                        </div>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {!invalidFile && (
            <section className={styles.block}>
              <h3 className={styles.blockTitle}>{t('addTitle')}</h3>
              <div className={styles.editForm}>
                <label className={styles.field}>
                  <span className={styles.label}>{t('ruleId')}</span>
                  <input className={styles.input} value={addId} onChange={(event) => { setAddId(event.target.value) }} />
                </label>
                <label className={styles.field}>
                  <span className={styles.label}>{t('ruleText')}</span>
                  <input className={styles.input} value={addText} onChange={(event) => { setAddText(event.target.value) }} />
                </label>
                <label className={styles.field}>
                  <span className={styles.label}>{t('ruleOrder')}</span>
                  <input className={styles.input} inputMode="numeric" value={addOrder} onChange={(event) => { setAddOrder(event.target.value) }} />
                  {addOrderInvalid ? <span className={styles.error} role="alert">{t('invalidOrder')}</span> : null}
                </label>
                <label className={styles.checkboxField}>
                  <input type="checkbox" checked={addEnabled} onChange={(event) => { setAddEnabled(event.target.checked) }} />
                  <span className={styles.label}>{t('ruleEnabled')}</span>
                </label>
                <Button variant="outline" size="sm" disabled={state.pending || addText.trim() === ''} onClick={submitAdd}>
                  {t('add')}
                </Button>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  )
}
