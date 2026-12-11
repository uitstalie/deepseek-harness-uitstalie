/**
 * The draft edit form for a single provider (a pure props presentational component: all data and
 * callbacks come from props, with no external state — field changes are dispatched back to the store via onPatch).
 *
 * @module @deepseek-ai/dsh-client-ui-models-dev/DraftForm
 */

import { useMemo } from 'react'
import type { CatalogModelSummary, CatalogProviderSummary } from '@deepseek-ai/dsh-models-dev/types'
import type { OAuthFlowId } from '@deepseek-ai/dsh-llm-plus'
import type { ProviderDraft } from './draft.ts'
import { CredentialFields, JsonField, SelectField, TextField } from './fields.tsx'
import { fill, type ModelsDevKey } from './locales.ts'
import { PROTOCOLS } from './route-edit.ts'
import styles from './ModelsDevSection.module.css'

/** Component inputs (pure data + callbacks). */
export interface DraftFormProps {
  provider: CatalogProviderSummary
  draft: ProviderDraft
  /** Model data for subset mode ('loading' = fetching). */
  models: readonly CatalogModelSummary[] | 'loading' | undefined
  t: (key: ModelsDevKey) => string
  onPatch: (patch: Partial<ProviderDraft>) => void
  onModelMode: (mode: ProviderDraft['modelMode']) => void
  onToggleModel: (modelId: string, checked: boolean) => void
}

/** Model subset picker (two states: follow the whole catalog / chosen subset). */
function ModelPicker(props: DraftFormProps) {
  const { draft, models, t } = props
  return (
    <div className={styles.field}>
      <span className={styles.fieldLabel}>{t('fieldModels')}</span>
      <label className={styles.radioRow}>
        <input
          type="radio"
          checked={draft.modelMode === 'all'}
          onChange={() => { props.onModelMode('all') }}
        />
        <span>{t('modelsAll')}</span>
      </label>
      <label className={styles.radioRow}>
        <input
          type="radio"
          checked={draft.modelMode === 'subset'}
          onChange={() => { props.onModelMode('subset') }}
        />
        <span>{t('modelsSubset')}</span>
      </label>
      {draft.modelMode === 'subset' && (
        <div className={styles.modelList}>
          {models === undefined || models === 'loading'
            ? <span className={styles.notice}>{t('modelsLoading')}</span>
            : models.map(model => (
              <label key={model.id} className={styles.modelRow}>
                <input
                  type="checkbox"
                  checked={draft.modelIds.includes(model.id)}
                  onChange={(event) => { props.onToggleModel(model.id, event.target.checked) }}
                />
                <span>{model.name ?? model.id}</span>
              </label>
            ))}
        </div>
      )}
    </div>
  )
}

/** Draft edit form: route id/display name/protocol/endpoint/credential/extraParams/model subset. */
export function DraftForm(props: DraftFormProps) {
  const { provider, draft, t, onPatch } = props
  // One stable handler per edited field: the form controls are components, so a
  // fresh arrow per render would defeat their memoization.
  const patch = useMemo(() => ({
    routeId: (routeId: string): void => { onPatch({ routeId }) },
    displayName: (displayName: string): void => { onPatch({ displayName }) },
    protocol: (protocol: string): void => { onPatch({ protocol: protocol as ProviderDraft['protocol'] }) },
    oauth: (oauth: string): void => { onPatch({ oauth: oauth as OAuthFlowId | '' }) },
    baseURL: (baseURL: string): void => { onPatch({ baseURL }) },
    apiKeyRef: (apiKeyRef: string): void => { onPatch({ apiKeyRef }) },
    apiKey: (apiKey: string): void => { onPatch({ apiKey }) },
    headersText: (headersText: string): void => { onPatch({ headersText }) },
    bodyText: (bodyText: string): void => { onPatch({ bodyText }) },
  }), [onPatch])
  return (
    <div className={styles.draftForm}>
      <TextField label={t('fieldRouteId')} value={draft.routeId} onChange={patch.routeId} />
      <TextField label={t('fieldDisplayName')} value={draft.displayName} onChange={patch.displayName} />
      <SelectField
        label={t('fieldProtocol')}
        value={draft.protocol}
        choices={PROTOCOLS}
        emptyLabel={t('protocolChoose')}
        onChange={patch.protocol}
      />
      <TextField label={t('fieldBaseURL')} value={draft.baseURL} onChange={patch.baseURL} />
      {provider.api?.includes('${') && (
        <span className={styles.notice}>{fill(t('interpolatedUrl'), {})}</span>
      )}
      <CredentialFields
        apiKeyRef={draft.apiKeyRef}
        oauth={draft.oauth}
        apiKeyRefLabel={t('fieldApiKeyRef')}
        oauthLabel={t('fieldOAuth')}
        oauthNoneLabel={t('oauthNone')}
        onApiKeyRef={patch.apiKeyRef}
        onOAuth={patch.oauth}
      />
      <TextField
        label={t('fieldApiKey')}
        type="password"
        value={draft.apiKey}
        placeholder={t('apiKeyPlaceholder')}
        onChange={patch.apiKey}
      />
      <JsonField label={t('fieldHeaders')} value={draft.headersText} onChange={patch.headersText} />
      <JsonField label={t('fieldBody')} value={draft.bodyText} onChange={patch.bodyText} />
      <ModelPicker {...props} />
    </div>
  )
}
