/**
 * The persona card management block: installed cards with invalid-card warnings, a V2/V3 JSON
 * chooser/paste box, host preview with the real warnings/quarantine names/content summary/digest,
 * explicit user confirmation, guarded install, and a pending proposal list.
 *
 * Presentation only: the host owns parsing, previews, digests, guards, and reloads. No text from
 * this component writes a card.
 * @module @deepseek-ai/dsh-client-ui-personality/PersonaImportSection
 */

import { useCallback, useEffect, useRef } from 'react'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PersonaCardProposalView } from '@deepseek-ai/dsh-personality/types'
import type { PersonaImportState } from './persona-import.ts'
import type { PersonaImportKey } from './locales.ts'
import styles from './PersonaCardSection.module.css'

/** What the registration injects into the persona import block. */
export interface PersonaImportSectionInjected {
  /** Block actions bound to the controller. */
  actions: {
    readonly load: () => Promise<void>
    readonly setDraft: (text: string) => void
    readonly setCardId: (cardId: string) => void
    readonly setReplaceExisting: (replace: boolean) => void
    readonly previewImport: () => Promise<void>
    readonly previewDelete: (cardId: string) => Promise<void>
    readonly selectProposal: (proposal: PersonaCardProposalView) => void
    readonly confirmProposal: () => Promise<void>
    readonly cancelProposal: () => Promise<void>
    readonly dismissProposal: () => void
    readonly reload: () => Promise<void>
  }
  /** Block snapshot bound as `useSnapshot`. */
  hooks: {
    snapshot: SnapshotStore<PersonaImportState>
  }
  /** Copy lookup for `settings.persona-import`. */
  t: (key: PersonaImportKey) => string
}

/** The import block's props: inject face flattened, partial for tests. */
export type PersonaImportSectionProps = Partial<InjectFace<PersonaImportSectionInjected>>

/** The persona card import/delete block. */
export function PersonaImportSection(props: PersonaImportSectionProps) {
  const { actions, useSnapshot, t } = props
  if (actions === undefined || useSnapshot === undefined || t === undefined) return null
  return <PersonaImportSectionBody actions={actions} useSnapshot={useSnapshot} t={t} />
}

/**
 * The fully injected import block.
 * @param props - actions, snapshot hook, and copy lookup.
 * @returns the persona card management UI.
 */
export function PersonaImportSectionBody({ actions, useSnapshot, t }: {
  actions: PersonaImportSectionInjected['actions']
  useSnapshot: (selector: (state: PersonaImportState) => PersonaImportState) => PersonaImportState
  t: (key: PersonaImportKey) => string
}) {
  const state = useSnapshot(snapshot => snapshot)
  const loadRef = useRef(actions.load)
  loadRef.current = actions.load
  useEffect(() => { void loadRef.current() }, [])
  const onFile = useCallback((file: File | undefined): void => {
    if (file === undefined) return
    void file.text().then((text) => { actions.setDraft(text) }, () => { actions.setDraft('') })
  }, [actions])
  const preview = useCallback((): void => { void actions.previewImport() }, [actions])
  const reload = useCallback((): void => { void actions.reload() }, [actions])
  const confirm = useCallback((): void => { void actions.confirmProposal() }, [actions])
  const cancel = useCallback((): void => { void actions.cancelProposal() }, [actions])
  const previewDelete = useCallback((cardId: string): void => { void actions.previewDelete(cardId) }, [actions])
  const selectProposal = useCallback((item: PersonaCardProposalView): void => { actions.selectProposal(item) }, [actions])
  const dismiss = useCallback((): void => { actions.dismissProposal() }, [actions])
  const busy = state.busy
  const proposal = state.proposal
  return (
    <div className={styles.section} data-persona-import-section>
      <h2 className={styles.title}>{t('title')}</h2>
      <p className={styles.intro}>{t('intro')}</p>
      {state.error !== null ? <p className={styles.error} role="alert">{state.error}</p> : null}
      <div className={styles.actions}>
        <Button variant="outline" size="sm" disabled={busy} onClick={reload}>{t('reload')}</Button>
      </div>

      <h3 className={styles.title}>{t('cardsTitle')}</h3>
      {state.status === 'loading' ? <p className={styles.notice}>{t('loading')}</p> : null}
      {state.cards.length === 0 && state.status !== 'loading'
        ? <p className={styles.notice}>{t('noCards')}</p>
        : null}
      {state.cards.length > 0 ? (
        <ul className={styles.list}>
          {state.cards.map(card => (
            <CardRow key={card.id} card={card} busy={busy} t={t} onPreviewDelete={previewDelete} />
          ))}
        </ul>
      ) : null}
      {state.invalid.length > 0 ? (
        <>
          <h3 className={styles.title}>{t('invalidTitle')}</h3>
          <ul className={styles.list}>
            {state.invalid.map(entry => (
              <li key={entry.id} className={styles.invalid}>{entry.id} ({entry.path}): {entry.error}</li>
            ))}
          </ul>
        </>
      ) : null}
      {state.warnings.length > 0 ? (
        <>
          <h3 className={styles.title}>{t('warningsTitle')}</h3>
          <ul className={styles.list}>
            {state.warnings.map((warning, index) => <li key={index} className={styles.notice}>{warning}</li>)}
          </ul>
        </>
      ) : null}

      <h3 className={styles.title}>{t('importTitle')}</h3>
      <p className={styles.notice}>{t('importHint')}</p>
      <label className={styles.field}>
        <span className={styles.label}>{t('fileLabel')}</span>
        <input
          type="file"
          accept=".json,application/json"
          aria-label={t('fileLabel')}
          onChange={(event) => { onFile(event.target.files?.[0]) }}
        />
      </label>
      <label className={styles.field}>
        <span className={styles.label}>{t('jsonLabel')}</span>
        <textarea
          className={styles.textarea}
          aria-label={t('jsonLabel')}
          placeholder={t('jsonPlaceholder')}
          value={state.draft}
          rows={8}
          onChange={(event) => { actions.setDraft(event.target.value) }}
        />
      </label>
      <div className={styles.fields}>
        <label className={styles.field}>
          <span className={styles.label}>{t('cardIdLabel')}</span>
          <input
            className={styles.input}
            aria-label={t('cardIdLabel')}
            placeholder={t('cardIdPlaceholder')}
            value={state.cardId}
            onChange={(event) => { actions.setCardId(event.target.value) }}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.label}>{t('replaceExisting')}</span>
          <input
            type="checkbox"
            aria-label={t('replaceExisting')}
            checked={state.replaceExisting}
            onChange={(event) => { actions.setReplaceExisting(event.target.checked) }}
          />
        </label>
      </div>
      <div className={styles.actions}>
        <Button
          variant="outline"
          size="sm"
          disabled={busy || state.draft.trim() === ''}
          onClick={preview}
        >
          {t('preview')}
        </Button>
      </div>

      {state.pending.length > 0 ? (
        <>
          <h3 className={styles.title}>{t('pendingTitle')}</h3>
          <ul className={styles.list}>
            {state.pending.map(item => (
              <PendingRow key={item.proposalId} item={item} busy={busy} t={t} onSelect={selectProposal} />
            ))}
          </ul>
        </>
      ) : null}

      {proposal !== null ? (
        <div data-persona-proposal>
          <h3 className={styles.title}>{t('proposalTitle')}: {proposal.proposalId}</h3>
          <p className={styles.notice}>
            {proposal.kind === 'import' ? t('kindImport') : t('kindDelete')} {proposal.cardId} — {proposal.cardName} — {proposal.state}
          </p>
          <p className={styles.notice}>{t('contentDigest')}: {proposal.contentDigest}</p>
          <p className={styles.notice}>{t('proposalDigest')}: {proposal.digest}</p>
          <p className={styles.notice}>{t('target')}: {proposal.target.exists ? t('targetExisting') : t('targetNew')}{proposal.target.replace ? ` (${t('replaceExisting')})` : ''}</p>
          <h4 className={styles.title}>{t('contentSummary')}</h4>
          <pre className={styles.pre}>{proposal.contentSummary}</pre>
          <h4 className={styles.title}>{t('warningsTitle')}</h4>
          {proposal.warnings.length === 0
            ? <p className={styles.notice}>{t('noWarnings')}</p>
            : (
              <ul className={styles.list}>
                {proposal.warnings.map((warning, index) => <li key={index} className={styles.notice}>{warning}</li>)}
              </ul>
            )}
          <h4 className={styles.title}>{t('quarantinedTitle')}</h4>
          <p className={styles.notice}>{proposal.quarantined.length === 0 ? t('noQuarantined') : proposal.quarantined.join(', ')}</p>
          {proposal.approval !== undefined ? (
            <p className={styles.notice}>{t('approval')}: {proposal.approval.channel} / {proposal.approval.userId} / {proposal.approval.sessionId ?? t('settingsPage')} / {proposal.approval.approvedAt} / {proposal.approval.digest}</p>
          ) : null}
          {proposal.receipt !== undefined ? (
            <>
              <h4 className={styles.title}>{t('receipt')}</h4>
              <pre className={styles.pre}>{formatReceipt(proposal.receipt)}</pre>
            </>
          ) : null}
          <div className={styles.actions}>
            {proposal.state === 'pending' || proposal.state === 'approved' ? (
              <>
                <Button variant="outline" size="sm" disabled={busy} onClick={confirm}>
                  {proposal.state === 'pending'
                    ? (proposal.kind === 'import' ? t('confirmImport') : t('confirmDelete'))
                    : t('confirmInstall')}
                </Button>
                <Button variant="ghost" size="sm" disabled={busy} onClick={cancel}>{t('cancel')}</Button>
              </>
            ) : (
              <Button variant="ghost" size="sm" onClick={dismiss}>{t('dismiss')}</Button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}

/** One installed card row with a stable delete-preview callback. */
function CardRow({ card, busy, t, onPreviewDelete }: {
  card: PersonaImportState['cards'][number]
  busy: boolean
  t: (key: PersonaImportKey) => string
  onPreviewDelete: (cardId: string) => void
}) {
  const onDelete = useCallback((): void => { onPreviewDelete(card.id) }, [onPreviewDelete, card.id])
  return (
    <li className={styles.item}>
      <span>{t('cardLinePrefix')} <strong>{card.id}</strong> — {card.name} ({card.origin === 'import' ? t('originImport') : t('originManual')}, {card.available ? t('cardAvailable') : t('cardUnavailable')})</span>
      <Button variant="ghost" size="sm" disabled={busy} onClick={onDelete}>{t('deleteCard')}</Button>
    </li>
  )
}

/** One pending proposal row with a stable review callback. */
function PendingRow({ item, busy, t, onSelect }: {
  item: PersonaCardProposalView
  busy: boolean
  t: (key: PersonaImportKey) => string
  onSelect: (item: PersonaCardProposalView) => void
}) {
  const onReview = useCallback((): void => { onSelect(item) }, [onSelect, item])
  return (
    <li className={styles.item}>
      <span>{item.proposalId} — {item.kind === 'import' ? t('kindImport') : t('kindDelete')} {item.cardId} ({item.state === 'pending' ? t('statePending') : t('stateApproved')})</span>
      <Button variant="ghost" size="sm" disabled={busy} onClick={onReview}>{t('review')}</Button>
    </li>
  )
}

/** Render the actual receipt fields without hiding partial outcomes. */
function formatReceipt(receipt: NonNullable<PersonaCardProposalView['receipt']>): string {
  const lines = [
    `outcome: ${receipt.outcome}`,
    `ok: ${String(receipt.ok)}`,
    `fileWritten: ${String(receipt.fileWritten)}`,
    `fileDeleted: ${String(receipt.fileDeleted)}`,
    `available: ${String(receipt.available)}`,
    `reloaded: ${String(receipt.reloaded)}`,
    `fileState: ${receipt.fileState}`,
  ]
  if (receipt.path !== undefined) lines.push(`path: ${receipt.path}`)
  if (receipt.version !== undefined) lines.push(`version: ${receipt.version}`)
  if (receipt.digest !== undefined) lines.push(`digest: ${receipt.digest}`)
  if (receipt.error !== undefined) lines.push(`error: ${receipt.error}`)
  if (receipt.code !== undefined) lines.push(`code: ${receipt.code}`)
  if (receipt.reloadError !== undefined) lines.push(`reloadError: ${receipt.reloadError}`)
  if (receipt.currentCardRemoved !== undefined) lines.push(`currentCardRemoved: ${String(receipt.currentCardRemoved)}`)
  if (receipt.selectedSessions !== undefined) lines.push(`selectedSessions: ${receipt.selectedSessions.join(', ') || '(none)'}`)
  return lines.join('\n')
}
