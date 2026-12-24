/**
 * "My routes" management area: the list of existing routes in the llm-pi-ai providers dict plus inline edit/delete.
 * A pure props presentational component; all data and callbacks come from props.
 *
 * @module @deepseek-ai/dsh-client-ui-models-dev/MyRoutes
 */

import { useCallback, useMemo } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PiAiProviderProfile } from '@deepseek-ai/dsh-llm-pi-ai'
import type { ProtocolName } from '@deepseek-ai/dsh-models-dev/types'
import { RouteFields, TextField } from './fields.tsx'
import { type ModelsDevKey } from './locales.ts'
import { type RouteDraft } from './route-edit.ts'
import styles from './ModelsDevSection.module.css'

/** Component inputs (pure data + callbacks). */
export interface MyRoutesProps {
  /** Current route table (the effective value of the llm-pi-ai namespace). */
  routes: Record<string, PiAiProviderProfile>
  /** The route id being edited and its draft. */
  editing: { routeId: string; draft: RouteDraft } | undefined
  /** Host message for an edit/delete failure. */
  failure: string | null
  /** Protocols accepted by the host validator. */
  protocols: readonly ProtocolName[]
  t: (key: ModelsDevKey) => string
  onStartEdit: (routeId: string) => void
  onPatchDraft: (patch: Partial<RouteDraft>) => void
  onSaveEdit: () => void
  onCancelEdit: () => void
  onDelete: (routeId: string) => void
}

/** Edit form for one route (edit-surface fields: name/api/endpoint/credential/headers/body/default output). */
function RouteEditForm(props: {
  draft: RouteDraft
  protocols: readonly ProtocolName[]
  t: (key: ModelsDevKey) => string
  onPatch: (patch: Partial<RouteDraft>) => void
}) {
  const { draft, t, onPatch } = props
  const patch = useMemo(() => ({
    displayName: (displayName: string): void => { onPatch({ displayName }) },
    api: (api: string): void => { onPatch({ api }) },
    baseURL: (baseURL: string): void => { onPatch({ baseURL }) },
    apiKeyEnv: (apiKeyEnv: string): void => { onPatch({ apiKeyEnv }) },
    headersText: (headersText: string): void => { onPatch({ headersText }) },
    bodyText: (bodyText: string): void => { onPatch({ bodyText }) },
    defaultMaxTokensText: (defaultMaxTokensText: string): void => { onPatch({ defaultMaxTokensText }) },
  }), [onPatch])
  return (
    <div className={styles.draftForm}>
      <RouteFields
        t={t}
        draft={draft}
        protocols={props.protocols}
        onDisplayName={patch.displayName}
        onApi={patch.api}
        onBaseURL={patch.baseURL}
        onApiKeyEnv={patch.apiKeyEnv}
        onHeaders={patch.headersText}
        onBody={patch.bodyText}
      />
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
        <Button variant="outline" onClick={cancel}>{t('routeCancel')}</Button>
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
  const { routes, editing, protocols, t } = props
  const entries = Object.entries(routes).sort(([left], [right]) => left.localeCompare(right))
  if (entries.length === 0) return null
  return (
    <div className={styles.panel}>
      <span className={styles.fieldLabel}>{t('myRoutes')}</span>
      {entries.map(([routeId, route]) => {
        const isEditing = editing?.routeId === routeId
        return (
          <div key={routeId} className={styles.rowCard}>
            <div className={styles.rowHead}>
              <span className={styles.rowTitle}>{route.displayName ?? routeId}</span>
              <span className={styles.rowMeta}>{routeId}</span>
              {route.api !== undefined && <span className={styles.badge}>{route.api}</span>}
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
              <RouteEditForm draft={editing.draft} protocols={protocols} t={t} onPatch={props.onPatchDraft} />
            )}
          </div>
        )
      })}
      {props.failure !== null && <span className={styles.errorText}>{failureText(props.failure, t)}</span>}
    </div>
  )
}
