/**
 * Session context-menu rules entry: a read-only view of one workspace's `.dsh`
 * rules, opened from the sidebar row's context menu.
 *
 * The rule list opens in a modal, so its placement, keyboard walk, and focus
 * return are the same ones every other dialog uses; reading a rule reuses the
 * shared `Modal`, which owns the surface material and Escape handling. An empty
 * or failed listing answers in the same modal instead of an empty menu. Nothing
 * in this package writes.
 * @module @deepseek-ai/dsh-client-ui-tool-dsh-store/RulesButton
 */

import { useCallback, useRef, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import {
  Button,
  CodeBlock,
  IconChecklistOutlineRegular,
  Menu,
  Modal,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the store's Remote error-code declarations into this program.
import type {} from '@deepseek-ai/dsh-tool-dsh-store/types'
import css from './RulesButton.module.css'
import type { RulesKey } from './locales.ts'

/** The workspace owner share this rules view receives. */
export interface RulesButtonOwnerProps {
  /** Identity of the Workspace whose rules this entry opens. */
  readonly workspaceId: string
  /** Display label of the Workspace, used in the accessible name. */
  readonly label: string
}

/** Injected share of the rules button registration. */
export interface RulesButtonInjected {
  /** Localized copy of this package's dictionary. */
  t: (key: RulesKey, params?: Record<string, string>) => string
  /** The workspace's loaded rule set. */
  loadRules: ClientRemote['dshStore']['listRules']
  /** One rule's complete text. */
  loadRule: ClientRemote['dshStore']['readRule']
}

/** Row owner share plus the injected share. */
export type RulesButtonProps = RulesButtonOwnerProps & RulesButtonInjected

/** Session-menu wrapper: resolves the Workspace that owns the row before opening its rules. */
export type SessionRulesMenuItemProps = PropsRuntime<'sidebar.workspaces.session.menu.item'> & RulesButtonInjected

/**
 * Render the rules menu entry for a Session row when that Session belongs to a Workspace.
 * @param props - Session row owner share, injected rules access, menu dismiss hook, and Workspace selector.
 * @returns the menu item, or null for an ungrouped Session.
 */
export function SessionRulesMenuItem({ sessionId, displayTitle, useWorkspaces, useMenuOpenState, ...injected }: SessionRulesMenuItemProps) {
  const workspace = useWorkspaces(snapshot => snapshot.items.find(item => item.sessionIds.includes(sessionId)))
  if (workspace === undefined) return null
  const [, setMenuOpen] = useMenuOpenState()
  const dismiss = useCallback((): void => { setMenuOpen(false) }, [setMenuOpen])
  return (
    <WorkspaceRulesMenuItem
      workspaceId={workspace.workspaceId}
      label={workspace.title}
      displayTitle={displayTitle}
      dismiss={dismiss}
      {...injected}
    />
  )
}

/** The dialog chrome both rule entry points share: title, close label, and footer button. */
function RuleModalChrome(props: {
  title: string
  closeLabel: string
  onClose: () => void
  children: ReactNode
}) {
  return (
    <Modal
      open
      onClose={props.onClose}
      closeLabel={props.closeLabel}
      title={props.title}
      footer={<Button variant="outline" onClick={props.onClose}>{props.closeLabel}</Button>}
    >
      {props.children}
    </Modal>
  )
}

/** One open modal from the session menu: a rule list, a rule, or a notice. */
type MenuModal =
  | { kind: 'list'; title: string; entries: readonly { path: string; size: number }[] }
  | RuleModal

/** One rule entry of the modal list, with a click callback stable across list re-renders. */
function RuleEntryButton(props: {
  path: string
  openRule: (path: string) => Promise<void>
  children: string
}) {
  const { path, openRule } = props
  const open = useCallback((): void => { void openRule(path) }, [openRule, path])
  return <Button variant="outline" onClick={open}>{props.children}</Button>
}

/** Session-menu rules entry: opens a modal list instead of anchoring a row menu. */
function WorkspaceRulesMenuItem({ workspaceId, label, displayTitle, dismiss, t, loadRules, loadRule }: RulesButtonProps & {
  readonly displayTitle: string
  readonly dismiss: () => void
}) {
  const [modal, setModal] = useState<MenuModal | null>(null)
  const open = useCallback(async (): Promise<void> => {
    dismiss()
    const result = await loadRules(workspaceId)
    if (!result.ok) {
      setModal({ kind: 'alert', title: t('title', { name: label }), body: t('loadFailed', { message: result.error.message }) })
      return
    }
    if (result.value.entries.length === 0) {
      setModal({ kind: 'notice', title: t('title', { name: label }), body: `${t('empty')} ${t('emptyHint')}` })
      return
    }
    setModal({ kind: 'list', title: t('title', { name: label }), entries: result.value.entries })
  }, [dismiss, loadRules, workspaceId, t, label])
  const openRule = useCallback(async (path: string): Promise<void> => {
    setModal({ kind: 'notice', title: path, body: t('loading') })
    const result = await loadRule(workspaceId, path)
    setModal(result.ok
      ? { kind: 'rule', title: path, body: result.value.text }
      : { kind: 'alert', title: path, body: t('ruleFailed', { message: result.error.message }) })
  }, [loadRule, workspaceId, t])
  const closeModal = useCallback((): void => { setModal(null) }, [])
  return (
    <>
      <button
        type="button"
        role="menuitem"
        className={css.menuItem}
        aria-label={t('buttonAria', { name: displayTitle })}
        onClick={() => { void open() }}
      >
        <IconChecklistOutlineRegular size={14} />
        <span>{t('button')}</span>
      </button>
      {modal !== null && (
        <RuleModalChrome title={modal.title} closeLabel={t('close')} onClose={closeModal}>
          {modal.kind === 'list' && (
            <div className={css.ruleList}>
              {modal.entries.map(entry => (
                <RuleEntryButton key={entry.path} path={entry.path} openRule={openRule}>{entry.path}</RuleEntryButton>
              ))}
            </div>
          )}
          {modal.kind === 'rule' && (
            <CodeBlock code={modal.body} copyLabel={t('copy')} copiedLabel={t('copied')} />
          )}
          {modal.kind !== 'list' && modal.kind !== 'rule' && <NoticeBody modal={modal} />}
        </RuleModalChrome>
      )}
    </>
  )
}

/** The rule list while the menu is open; null keeps the menu closed. */
type RuleMenu = readonly { path: string; size: number }[] | null

/** One open modal: a rule being read, or a notice about the listing. */
interface RuleModal {
  /** Dialog title: the workspace for a notice, the rule path for a rule. */
  title: string
  /** Body text: the notice copy, or the rule text. */
  body: string
  /**
   * How the body reads: `rule` renders through the shared code block, `notice`
   * is plain copy, and `alert` is a notice the reader must notice.
   */
  kind: 'rule' | 'notice' | 'alert'
}

/** Dialog body for a notice, or for an alert the reader must notice. */
function NoticeBody({ modal }: { modal: RuleModal }) {
  const isAlert = modal.kind === 'alert'
  return (
    <div
      className={isAlert ? `${css.notice} ${css.noticeAlert}` : css.notice}
      {...isAlert ? { role: 'alert' } : {}}
    >
      {modal.body}
    </div>
  )
}

/**
 * Render the rules mark and its menu and dialog.
 * @param props - the row's workspace identity plus the injected loaders and copy.
 * @returns the anchored menu trigger and, while open, the dialog.
 */
export function RulesButton({ workspaceId, label, t, loadRules, loadRule }: RulesButtonProps) {
  const [entries, setEntries] = useState<RuleMenu>(null)
  const [modal, setModal] = useState<RuleModal | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  /** Load the workspace's rules: a menu when there are any, a notice otherwise. */
  const openMenu = useCallback(async (): Promise<void> => {
    const result = await loadRules(workspaceId)
    if (!result.ok) {
      setModal({ title: t('title', { name: label }), body: t('loadFailed', { message: result.error.message }), kind: 'alert' })
      return
    }
    if (result.value.entries.length === 0) {
      setModal({ title: t('title', { name: label }), body: `${t('empty')} ${t('emptyHint')}`, kind: 'notice' })
      return
    }
    setEntries(result.value.entries)
  }, [loadRules, workspaceId, t, label])

  /** Read one rule into the dialog; the menu closes first so focus returns to the mark. */
  const openRule = useCallback(async (path: string): Promise<void> => {
    setEntries(null)
    setModal({ title: path, body: t('loading'), kind: 'notice' })
    const result = await loadRule(workspaceId, path)
    setModal(result.ok
      ? { title: path, body: result.value.text, kind: 'rule' }
      : { title: path, body: t('ruleFailed', { message: result.error.message }), kind: 'alert' })
  }, [loadRule, workspaceId, t])
  const selectRule = useCallback((id: string): void => { void openRule(id) }, [openRule])
  const closeMenu = useCallback((): void => { setEntries(null) }, [])
  const triggerMenu = useCallback((event: MouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation()
    void openMenu()
  }, [openMenu])
  const closeModal = useCallback((): void => { setModal(null) }, [])

  return (
    <>
      <Menu
        open={entries !== null}
        portal
        align="end"
        side="bottom"
        items={(entries ?? []).map(entry => ({ id: entry.path, label: entry.path }))}
        onSelect={selectRule}
        onClose={closeMenu}
        anchor={(
          <Tooltip label={t('button')} side="bottom" align="end" delayMs={500}>
            <Button
              ref={trigger}
              size="sm"
              className={css.trigger}
              aria-label={t('buttonAria', { name: label })}
              icon={<IconChecklistOutlineRegular size={14} />}
              onClick={triggerMenu}
            />
          </Tooltip>
        )}
      />
      {modal !== null && (
        <RuleModalChrome title={modal.title} closeLabel={t('close')} onClose={closeModal}>
          {modal.kind === 'rule' && (
            <CodeBlock code={modal.body} copyLabel={t('copy')} copiedLabel={t('copied')} />
          )}
          {modal.kind !== 'rule' && <NoticeBody modal={modal} />}
        </RuleModalChrome>
      )}
    </>
  )
}
