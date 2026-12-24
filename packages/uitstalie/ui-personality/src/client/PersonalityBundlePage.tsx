/**
 * The personality bundle page: output style, writing rules, and persona-card configuration in
 * three tab panels on one `plugins.bundle.config` page keyed by the bundle package name.
 *
 * Every panel stays mounted while another tab is shown, so each controller keeps its own draft and
 * save controls; leaving the page unmounts all three panels and drops their staged edits.
 *
 * @module @deepseek-ai/dsh-client-ui-personality/PersonalityBundlePage
 */

import { useEffect, useRef, useState } from 'react'
import { type OutputStyleKey } from './locales.ts'
import { type WritingRulesKey } from './locales.ts'
import { type PersonaCardKey } from './locales.ts'
import { OutputStyleSection } from './OutputStyleSection.tsx'
import type { OutputStyleSectionInjected } from './OutputStyleSection.tsx'
import { WritingRulesSection } from './WritingRulesSection.tsx'
import type { WritingRulesSectionInjected } from './WritingRulesSection.tsx'
import { PersonaCardSection } from './PersonaCardSection.tsx'
import type { PersonaCardSectionInjected } from './PersonaCardSection.tsx'
import { PersonaImportSection } from './PersonaImportSection.tsx'
import type { PersonaImportSectionInjected } from './PersonaImportSection.tsx'
import type { OutputStyleState } from './store.ts'
import type { WritingRulesState } from './store.ts'
import type { PersonaCardSettingsState } from './settings.ts'
import type { PersonaImportState } from './persona-import.ts'
import { type PersonalityPageTab, PERSONALITY_PAGE_TABS } from '../section.ts'
import styles from './PersonalityBundlePage.module.css'

/** Stable no-op used when a test supplies no activation callback. */
const noActivate = (): void => {}

/** What the bundle-page registration injects. */
export interface PersonalityBundlePageInjected {
  /** Panel actions, each bound to its own controller. */
  actions: {
    readonly outputStyle: OutputStyleSectionInjected['actions']
    readonly writingRules: WritingRulesSectionInjected['actions']
    readonly personaCard: PersonaCardSectionInjected['actions']
    readonly personaImport?: PersonaImportSectionInjected['actions']
  }
  /** Load the output-style slots when the page opens. */
  activateOutputStyle: () => void
  /** Load the writing rules when the page opens. */
  activateWritingRules: () => void
  /** Drop every staged draft when the page is left. */
  discardOnLeave: () => void
  /** Panel snapshots, bound by the renderer as `useOutputStyle`, `useWritingRules`, and `usePersonaCard`. */
  hooks: {
    outputStyle: OutputStyleSectionInjected['hooks']['snapshot']
    writingRules: WritingRulesSectionInjected['hooks']['snapshot']
    personaCard: PersonaCardSectionInjected['hooks']['snapshot']
    personaImport?: PersonaImportSectionInjected['hooks']['snapshot']
  }
  /** Output-style copy lookup. */
  tOutputStyle: (key: OutputStyleKey) => string
  /** Writing-rules copy lookup. */
  tWritingRules: (key: WritingRulesKey) => string
  /** Persona-card copy lookup. */
  tPersonaCard: (key: PersonaCardKey) => string
  /** Persona-card import/delete copy lookup. */
  tPersonaImport?: (key: import('./locales.ts').PersonaImportKey) => string
}

/** Props the renderer supplies to the personality bundle page. */
export interface PersonalityBundlePageProps extends Partial<PersonalityBundlePageInjected> {
  readonly useOutputStyle?: <S>(selector: (state: OutputStyleState) => S) => S
  readonly useWritingRules?: <S>(selector: (state: WritingRulesState) => S) => S
  readonly usePersonaCard?: <S>(selector: (state: PersonaCardSettingsState) => S) => S
  readonly usePersonaImport?: <S>(selector: (state: PersonaImportState) => S) => S
}

/** The personality bundle page. */
export function PersonalityBundlePage(props: PersonalityBundlePageProps) {
  const {
    actions, activateOutputStyle, activateWritingRules, discardOnLeave,
    useOutputStyle, useWritingRules, usePersonaCard, usePersonaImport,
    tOutputStyle, tWritingRules, tPersonaCard, tPersonaImport,
  } = props
  const [tab, setTab] = useState<PersonalityPageTab>('output-style')
  const discardOnLeaveRef = useRef(discardOnLeave)
  discardOnLeaveRef.current = discardOnLeave
  useEffect(() => () => { discardOnLeaveRef.current?.() }, [])
  // The assembly guarantees the page face; the partial props are the test path that supplies it.
  if (
    actions === undefined || useOutputStyle === undefined || useWritingRules === undefined
    || usePersonaCard === undefined || tOutputStyle === undefined || tWritingRules === undefined
    || tPersonaCard === undefined
  ) return null
  const tabLabels: Record<PersonalityPageTab, string> = {
    'output-style': tOutputStyle('nav'),
    'writing-rules': tWritingRules('nav'),
    'persona-card': tPersonaCard('nav'),
  }
  return (
    <div className={styles.page} data-personality-bundle-page>
      <div className={styles.tabs} role="tablist" aria-label={tOutputStyle('nav')}>
        {PERSONALITY_PAGE_TABS.map(entry => (
          <button
            key={entry}
            type="button"
            role="tab"
            id={`personality-tab-${entry}`}
            aria-controls={`personality-panel-${entry}`}
            aria-selected={tab === entry}
            className={styles.tab}
            onClick={() => { setTab(entry) }}
          >
            {tabLabels[entry]}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id="personality-panel-output-style"
        aria-labelledby="personality-tab-output-style"
        hidden={tab !== 'output-style'}
      >
        <OutputStyleSection
          actions={actions.outputStyle}
          activate={activateOutputStyle ?? noActivate}
          useSnapshot={useOutputStyle}
          t={tOutputStyle}
        />
      </div>
      <div
        role="tabpanel"
        id="personality-panel-writing-rules"
        aria-labelledby="personality-tab-writing-rules"
        hidden={tab !== 'writing-rules'}
      >
        <WritingRulesSection
          actions={actions.writingRules}
          activate={activateWritingRules ?? noActivate}
          useSnapshot={useWritingRules}
          t={tWritingRules}
        />
      </div>
      <div
        role="tabpanel"
        id="personality-panel-persona-card"
        aria-labelledby="personality-tab-persona-card"
        hidden={tab !== 'persona-card'}
      >
        <PersonaCardSection
          actions={actions.personaCard}
          useSnapshot={usePersonaCard}
          t={tPersonaCard}
        />
        {actions.personaImport !== undefined && usePersonaImport !== undefined && tPersonaImport !== undefined ? (
          <PersonaImportSection
            actions={actions.personaImport}
            useSnapshot={usePersonaImport}
            t={tPersonaImport}
          />
        ) : null}
      </div>
    </div>
  )
}
