/**
 * The `.dsh` section on the FWK core plugin page: store configuration forms plus a read-only
 * rules browser for one workspace, while the Session-menu Rules entry stays in the sidebar.
 *
 * @module @deepseek-ai/dsh-client-ui-tool-dsh-store/DshStoreSection
 */

import { useCallback, useEffect, useState } from 'react'
import type { ChangeEvent, ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { StoreRuleEntry } from '@deepseek-ai/dsh-tool-dsh-store/types'
import type { DshSectionKey } from './dsh-section-locales.ts'
import type { DshStoreSettingsState } from './settings.ts'
import styles from './DshStoreSection.module.css'

type RulesListAnswer = Awaited<ReturnType<ClientRemote['dshStore']['listRules']>>
type RuleAnswer = Awaited<ReturnType<ClientRemote['dshStore']['readRule']>>

/** The face injected into the `.dsh` section. */
export interface DshStoreSectionInjected {
  /** Staged settings and rules actions bound to the page controller and store Remote. */
  actions: {
    readonly editEnsureRoot: (value: boolean) => void
    readonly editIndexRoot: (value: string) => void
    readonly save: () => Promise<void>
    readonly discard: () => void
    readonly loadRules: (workspaceId: string) => Promise<RulesListAnswer>
    readonly loadRule: (workspaceId: string, path: string) => Promise<RuleAnswer>
  }
  hooks: {
    /** The staged settings snapshot, bound by the renderer as `useSnapshot`. */
    snapshot: SnapshotStore<DshStoreSettingsState>
  }
  /** Copy for the `.dsh` section dictionary. */
  t: (key: DshSectionKey, params?: Record<string, string>) => string
}

/** Props of the `.dsh` section rendered inside the FWK core plugin page. */
export type DshStoreSectionProps = PropsRuntime<'fwkCore.dsh'> & InjectFace<DshStoreSectionInjected>

interface RulesView {
  readonly status: 'idle' | 'loading' | 'ready' | 'failed'
  readonly root?: string
  readonly entries: readonly StoreRuleEntry[]
  readonly error?: string
}

interface RuleView {
  readonly status: 'idle' | 'loading' | 'ready' | 'failed'
  readonly path?: string
  readonly text?: string
  readonly error?: string
}

const IDLE_RULES: RulesView = { status: 'idle', entries: [] }
const IDLE_RULE: RuleView = { status: 'idle' }

function RuleEntryButton(props: {
  readonly entry: StoreRuleEntry
  readonly selected: boolean
  readonly onOpen: (path: string) => void
}): ReactNode {
  const open = useCallback((): void => { props.onOpen(props.entry.path) }, [props.onOpen, props.entry.path])
  return (
    <li>
      <button
        type="button"
        className={props.selected ? `${styles.ruleItem} ${styles.ruleItemActive}` : styles.ruleItem}
        onClick={open}
      >
        {props.entry.path}
      </button>
    </li>
  )
}

/**
 * Render `.dsh` store settings and the read-only rules browser.
 * @param props - standard Workspace hook, settings snapshot, copy, and actions.
 * @returns The `.dsh` section.
 */
export function DshStoreSection(props: DshStoreSectionProps): ReactNode {
  const { actions, useSnapshot, t, useWorkspaces } = props
  const settings = useSnapshot(snapshot => snapshot)
  const workspaces = useWorkspaces(snapshot => snapshot.items)
  const [selectedWorkspace, setSelectedWorkspace] = useState<string | undefined>(undefined)
  const [rules, setRules] = useState<RulesView>(IDLE_RULES)
  const [rule, setRule] = useState<RuleView>(IDLE_RULE)

  useEffect(() => {
    if (selectedWorkspace === undefined && workspaces.length > 0) {
      const first = workspaces[0]
      if (first !== undefined) setSelectedWorkspace(String(first.workspaceId))
    }
  }, [workspaces, selectedWorkspace])

  const loadRules = actions.loadRules
  useEffect(() => {
    if (selectedWorkspace === undefined) {
      setRules(IDLE_RULES)
      setRule(IDLE_RULE)
      return
    }
    let live = true
    setRules({ status: 'loading', entries: [] })
    setRule(IDLE_RULE)
    void loadRules(selectedWorkspace).then((answer) => {
      if (!live) return
      if (answer.ok) setRules({ status: 'ready', root: answer.value.root, entries: answer.value.entries })
      else setRules({ status: 'failed', entries: [], error: answer.error.message })
    }).catch((error: unknown) => {
      if (live) setRules({ status: 'failed', entries: [], error: String(error) })
    })
    return () => { live = false }
  }, [selectedWorkspace, loadRules])

  const changeWorkspace = useCallback((event: ChangeEvent<HTMLSelectElement>): void => {
    setSelectedWorkspace(event.target.value)
  }, [])

  const loadRule = actions.loadRule
  const openRule = useCallback((path: string): void => {
    if (selectedWorkspace === undefined) return
    setRule({ status: 'loading', path })
    void loadRule(selectedWorkspace, path).then((answer) => {
      if (answer.ok) setRule({ status: 'ready', path: answer.value.path, text: answer.value.text })
      else setRule({ status: 'failed', path, error: answer.error.message })
    }).catch((error: unknown) => {
      setRule({ status: 'failed', path, error: String(error) })
    })
  }, [loadRule, selectedWorkspace])

  const save = useCallback((): void => { void actions.save() }, [actions])
  const discard = useCallback((): void => { actions.discard() }, [actions])

  let rulesBody: ReactNode
  if (workspaces.length === 0) {
    rulesBody = <p className={styles.notice}>{t('rulesNoWorkspaces')}</p>
  } else if (rules.status === 'loading' || rules.status === 'idle') {
    rulesBody = <p className={styles.notice}>{t('rulesLoading')}</p>
  } else if (rules.status === 'failed') {
    rulesBody = <p className={styles.error} role="alert">{t('rulesFailed', { message: rules.error ?? '' })}</p>
  } else if (rules.entries.length === 0) {
    rulesBody = <p className={styles.notice}>{t('rulesEmpty')}</p>
  } else {
    rulesBody = (
      <ul className={styles.ruleList}>
        {rules.entries.map(entry => (
          <RuleEntryButton
            key={entry.path}
            entry={entry}
            selected={rule.path === entry.path}
            onOpen={openRule}
          />
        ))}
      </ul>
    )
  }

  let ruleBody: ReactNode = null
  if (rule.status === 'loading') {
    ruleBody = <p className={styles.notice}>{t('rulesLoading')}</p>
  } else if (rule.status === 'failed') {
    ruleBody = <p className={styles.error} role="alert">{t('ruleFailed', { message: rule.error ?? '' })}</p>
  } else if (rule.status === 'ready') {
    ruleBody = <pre className={styles.ruleText} data-dsh-rule-text>{rule.text}</pre>
  } else if (workspaces.length > 0) {
    ruleBody = <p className={styles.notice}>{t('rulePick')}</p>
  }

  let settingsBody: ReactNode
  if (!settings.available) {
    settingsBody = <p className={styles.notice} role="status">{t('unavailable')}</p>
  } else {
    const controlsDisabled = !settings.writable || settings.saving
    settingsBody = (
      <>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={settings.ensureRoot}
            disabled={controlsDisabled}
            onChange={(event) => { actions.editEnsureRoot(event.currentTarget.checked) }}
          />
          <span>{t('ensureRootLabel')}</span>
        </label>
        <p className={styles.hint}>{t('ensureRootHint')}</p>
        <label className={styles.field}>
          <span>{t('indexRootLabel')}</span>
          <input
            type="text"
            value={settings.indexRoot}
            placeholder={t('indexRootPlaceholder')}
            disabled={controlsDisabled}
            onChange={(event) => { actions.editIndexRoot(event.currentTarget.value) }}
          />
        </label>
        <div className={styles.actions}>
          <Button
            variant="outline"
            size="sm"
            disabled={!settings.dirty || settings.saving || !settings.writable}
            onClick={save}
          >
            {settings.saving ? t('saving') : t('save')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={!settings.dirty || settings.saving}
            onClick={discard}
          >
            {t('discard')}
          </Button>
        </div>
        {settings.failed ? <p className={styles.error} role="alert">{t('saveFailed')}</p> : null}
      </>
    )
  }

  const selectedWorkspaceTitle = selectedWorkspace === undefined
    ? undefined
    : workspaces.find(item => String(item.workspaceId) === selectedWorkspace)?.title

  return (
    <section className={styles.section} data-fwk-core-dsh>
      <h2 className={styles.title}>{t('dshTitle')}</h2>
      <p className={styles.intro}>{t('dshIntro')}</p>
      <h3 className={styles.subtitle}>{t('settingsTitle')}</h3>
      {settingsBody}
      <h3 className={styles.subtitle}>{t('rulesTitle')}</h3>
      <p className={styles.intro}>{t('rulesIntro')}</p>
      {workspaces.length === 0 ? null : (
        <label className={styles.field}>
          <span>{t('rulesWorkspace')}{selectedWorkspaceTitle === undefined ? '' : `: ${selectedWorkspaceTitle}`}</span>
          <select value={selectedWorkspace ?? ''} onChange={changeWorkspace} aria-label={t('rulesWorkspace')}>
            {workspaces.map(item => (
              <option key={String(item.workspaceId)} value={String(item.workspaceId)}>
                {item.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {rulesBody}
      {ruleBody}
    </section>
  )
}
