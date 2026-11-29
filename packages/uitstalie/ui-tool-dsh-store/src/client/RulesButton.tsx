/**
 * Workspace-row rules button: a read-only view of one workspace's `.dsh` rules,
 * opened from the sidebar row that owns it.
 *
 * The rule list is the shared `Menu`, so its placement, portalling, keyboard
 * walk, and focus return are the same ones every other row menu uses; reading a
 * rule opens the shared `Modal`, which owns the surface material and Escape
 * handling. An empty or failed listing answers in the same modal instead of an
 * empty dropdown. Nothing in this package writes.
 * @module @deepseek-ai/dsh-client-ui-tool-dsh-store/RulesButton
 */

import { useRef, useState } from 'react'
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
import type { SessionId } from '@deepseek-ai/dsh-session/types'
// Type-only: pulls the store's Remote error-code declarations into this program.
import type {} from '@deepseek-ai/dsh-tool-dsh-store/types'
import css from './RulesButton.module.css'
import type { RulesKey } from './locales.ts'

/** The workspace-row owner share this occupant receives. */
export interface RulesButtonOwnerProps {
  /** Identity of the Workspace whose row renders this button. */
  readonly workspaceId: string
  /** Display label of that row, used in the accessible name. */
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
  const workspace = useWorkspaces(snapshot => snapshot.items.find(item => item.sessionIds.includes(sessionId as SessionId)))
  if (workspace === undefined) return null
  const [, setMenuOpen] = useMenuOpenState()
  return (
    <WorkspaceRulesMenuItem
      workspaceId={workspace.workspaceId}
      label={workspace.title}
      displayTitle={displayTitle}
      dismiss={() => { setMenuOpen(false) }}
      {...injected}
    />
  )
}

/** One open modal from the session menu: a rule list, a rule, or a notice. */
type MenuModal =
  | { kind: 'list'; title: string; entries: readonly { path: string; size: number }[] }
  | RuleModal

/** Session-menu rules entry: opens a modal list instead of anchoring a row menu. */
function WorkspaceRulesMenuItem({ workspaceId, label, displayTitle, dismiss, t, loadRules, loadRule }: RulesButtonProps & {
  readonly displayTitle: string
  readonly dismiss: () => void
}) {
  const [modal, setModal] = useState<MenuModal | null>(null)
  const open = async (): Promise<void> => {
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
  }
  const openRule = async (path: string): Promise<void> => {
    setModal({ kind: 'notice', title: path, body: t('loading') })
    const result = await loadRule(workspaceId, path)
    setModal(result.ok
      ? { kind: 'rule', title: path, body: result.value.text }
      : { kind: 'alert', title: path, body: t('ruleFailed', { message: result.error.message }) })
  }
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
        <Modal
          open
          onClose={() => { setModal(null) }}
          closeLabel={t('close')}
          title={modal.title}
          footer={<Button variant="outline" onClick={() => { setModal(null) }}>{t('close')}</Button>}
        >
          {modal.kind === 'list'
            ? (
              <div className={css.ruleList}>
                {modal.entries.map(entry => (
                  <Button key={entry.path} variant="outline" onClick={() => { void openRule(entry.path) }}>{entry.path}</Button>
                ))}
              </div>
            )
            : modal.kind === 'rule'
              ? <CodeBlock code={modal.body} copyLabel={t('copy')} copiedLabel={t('copied')} />
              : (
                <div
                  className={modal.kind === 'alert' ? `${css.notice} ${css.noticeAlert}` : css.notice}
                  {...modal.kind === 'alert' ? { role: 'alert' } : {}}
                >
                  {modal.body}
                </div>
              )}
        </Modal>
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
  const openMenu = async (): Promise<void> => {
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
  }

  /** Read one rule into the dialog; the menu closes first so focus returns to the mark. */
  const openRule = async (path: string): Promise<void> => {
    setEntries(null)
    setModal({ title: path, body: t('loading'), kind: 'notice' })
    const result = await loadRule(workspaceId, path)
    setModal(result.ok
      ? { title: path, body: result.value.text, kind: 'rule' }
      : { title: path, body: t('ruleFailed', { message: result.error.message }), kind: 'alert' })
  }

  return (
    <>
      <Menu
        open={entries !== null}
        portal
        align="end"
        side="bottom"
        items={(entries ?? []).map(entry => ({ id: entry.path, label: entry.path }))}
        onSelect={(id) => { void openRule(id) }}
        onClose={() => { setEntries(null) }}
        anchor={(
          <Tooltip label={t('button')} side="bottom" align="end" delayMs={500}>
            <Button
              ref={trigger}
              size="sm"
              className={css.trigger}
              aria-label={t('buttonAria', { name: label })}
              icon={<IconChecklistOutlineRegular size={14} />}
              onClick={(event) => { event.stopPropagation(); void openMenu() }}
            />
          </Tooltip>
        )}
      />
      {modal !== null && (
        <Modal
          open
          onClose={() => { setModal(null) }}
          closeLabel={t('close')}
          title={modal.title}
          footer={<Button variant="outline" onClick={() => { setModal(null) }}>{t('close')}</Button>}
        >
          {modal.kind === 'rule'
            ? <CodeBlock code={modal.body} copyLabel={t('copy')} copiedLabel={t('copied')} />
            : (
              <div
                className={modal.kind === 'alert' ? `${css.notice} ${css.noticeAlert}` : css.notice}
                {...modal.kind === 'alert' ? { role: 'alert' } : {}}
              >
                {modal.body}
              </div>
            )}
        </Modal>
      )}
    </>
  )
}
