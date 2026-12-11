/**
 * "My routes" management area: the list of existing routes in the llm-plus namespace plus inline edit/delete.
 * A pure props presentational component; all data and callbacks come from props.
 *
 * @module @deepseek-ai/dsh-client-ui-models-dev/MyRoutes
 */

import { useCallback, useMemo } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { OAuthFlowId, ProtocolName, RouteConfig } from '@deepseek-ai/dsh-llm-plus'
import { JsonField, TextField } from './fields.tsx'
import { type ModelsDevKey } from './locales.ts'
import { OAUTH_FLOW_CHOICES, type RouteDraft } from './route-edit.ts'
import styles from './ModelsDevSection.module.css'

/** Protocol options (this order is the dropdown order). */
const PROTOCOLS: readonly ProtocolName[] = ['openai-completions', 'openai-responses', 'anthropic-messages', 'gemini']

/** Component inputs (pure data + callbacks). */
export interface MyRoutesProps {
  /** Current route table (the effective value of the llm-plus namespace). */
  routes: Record<string, RouteConfig>
  /** The route id being edited and its draft. */
  editing: { routeId: string; draft: RouteDraft } | undefined
  /** Host message for an edit/delete failure. */
  failure: string | null
  t: (key: ModelsDevKey) => string
  onStartEdit: (routeId: string) => void
  onPatchDraft: (patch: Partial<RouteDraft>) => void
  onSaveEdit: () => void
  onCancelEdit: () => void
  onDelete: (routeId: string) => void
}

/** Edit form for one route (edit-surface fields: name/protocol/endpoint/credential/OAuth/extraParams/default output). */
function RouteEditForm(props: {
  draft: RouteDraft
  t: (key: ModelsDevKey) => string
  onPatch: (patch: Partial<RouteDraft>) => void
}) {
  const { draft, t, onPatch } = props
  const patch = useMemo(() => ({
    displayName: (displayName: string): void => { onPatch({ displayName }) },
    baseURL: (baseURL: string): void => { onPatch({ baseURL }) },
    apiKeyRef: (apiKeyRef: string): void => { onPatch({ apiKeyRef }) },
    headersText: (headersText: string): void => { onPatch({ headersText }) },
    bodyText: (bodyText: string): void => { onPatch({ bodyText }) },
    defaultMaxTokensText: (defaultMaxTokensText: string): void => { onPatch({ defaultMaxTokensText }) },
  }), [onPatch])
  return (
    <div className={styles.draftForm}>
      <TextField label={t('fieldDisplayName')} value={draft.displayName} onChange={patch.displayName} />
      <label className={styles.field}>
        <span className={styles.fieldLabel}>{t('fieldProtocol')}</span>
        <select
          className={styles.input}
          value={draft.protocol}
          onChange={(event) => { onPatch({ protocol: event.target.value as ProtocolName }) }}
        >
          {PROTOCOLS.map(protocol => <option key={protocol} value={protocol}>{protocol}</option>)}
        </select>
      </label>
      <TextField label={t('fieldBaseURL')} value={draft.baseURL} onChange={patch.baseURL} />
      <TextField label={t('fieldApiKeyRef')} value={draft.apiKeyRef} onChange={patch.apiKeyRef} />
      <label className={styles.field}>
        <span className={styles.fieldLabel}>{t('fieldOAuth')}</span>
        <select
          className={styles.input}
          value={draft.oauth}
          onChange={(event) => { onPatch({ oauth: event.target.value as OAuthFlowId | '' }) }}
        >
          <option value="">{t('oauthNone')}</option>
          {OAUTH_FLOW_CHOICES.map(flow => <option key={flow} value={flow}>{flow}</option>)}
        </select>
      </label>
      <JsonField label={t('fieldHeaders')} value={draft.headersText} onChange={patch.headersText} />
      <JsonField label={t('fieldBody')} value={draft.bodyText} onChange={patch.bodyText} />
      <TextField label={t('fieldMaxTokens')} value={draft.defaultMaxTokensText} onChange={patch.defaultMaxTokensText} />
    </div>
  )
}

/** Copy mapping for edit/delete failures (the store produces location keys; dictionary copy lives here). */
function failureText(failure: string, t: (key: ModelsDevKey) => string): string {
  if (failure === 'headers') return t('routeFailureHeaders')
  if (failure === 'body') return t('routeFailureBody')
  if (failure === 'maxTokens') return t('routeFailureMaxTokens')
  return failure
}

/** One route's edit/delete or save/cancel control pair, with callbacks stable across list re-renders. */
function RouteActions(props: {
  routeId: string
  editing: boolean
  t: (key: ModelsDevKey) => string
  onStartEdit: (routeId: string) => void
  onSaveEdit: () => void
  onCancelEdit: () => void
  onDelete: (routeId: string) => void
}) {
  const { routeId, editing, t, onStartEdit, onSaveEdit, onCancelEdit, onDelete } = props
  const startEdit = useCallback((): void => { onStartEdit(routeId) }, [onStartEdit, routeId])
  const remove = useCallback((): void => { onDelete(routeId) }, [onDelete, routeId])
  const save = useCallback((): void => { onSaveEdit() }, [onSaveEdit])
  const cancel = useCallback((): void => { onCancelEdit() }, [onCancelEdit])
  return editing
    ? (
      <>
        <Button variant="outline" onClick={save}>{t('routeSave')}</Button>
        <Button variant="outline" onClick={cancel}>{t('oauthCancel')}</Button>
      </>
    )
    : (
      <>
        <Button variant="outline" onClick={startEdit}>{t('routeEdit')}</Button>
        <Button variant="outline" onClick={remove}>{t('routeDelete')}</Button>
      </>
    )
}

/** "My routes" management area (renders nothing when there are no routes). */
export function MyRoutes(props: MyRoutesProps) {
  const { routes, editing, t } = props
  const ids = Object.keys(routes).sort()
  if (ids.length === 0) return null
  return (
    <div className={styles.oauthPanel}>
      <span className={styles.fieldLabel}>{t('myRoutes')}</span>
      {ids.map((routeId) => {
        const route = routes[routeId]
        if (route === undefined) return null
        const isEditing = editing?.routeId === routeId
        return (
          <div key={routeId} className={styles.rowCard}>
            <div className={styles.rowHead}>
              <span className={styles.rowTitle}>{route.displayName ?? routeId}</span>
              <span className={styles.rowMeta}>{routeId}</span>
              <span className={styles.badge}>{route.protocol}</span>
              {route.oauth !== undefined && <span className={styles.badge}>{route.oauth}</span>}
              <span className={styles.rowAction}>
                <RouteActions
                  routeId={routeId}
                  editing={isEditing}
                  t={t}
                  onStartEdit={props.onStartEdit}
                  onSaveEdit={props.onSaveEdit}
                  onCancelEdit={props.onCancelEdit}
                  onDelete={props.onDelete}
                />
              </span>
            </div>
            {isEditing && (
              <RouteEditForm draft={editing.draft} t={t} onPatch={props.onPatchDraft} />
            )}
          </div>
        )
      })}
      {props.failure !== null && <span className={styles.errorText}>{failureText(props.failure, t)}</span>}
    </div>
  )
}
