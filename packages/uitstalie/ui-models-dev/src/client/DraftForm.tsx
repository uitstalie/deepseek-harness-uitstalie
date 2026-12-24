/**
 * The draft edit form for a single provider (a pure props presentational component: all data and
 * callbacks come from props, with no external state — field changes are dispatched back to the store via onPatch).
 *
 * @module @deepseek-ai/dsh-client-ui-models-dev/DraftForm
 */

import { useMemo } from 'react'
import type { CatalogModelSummary, CatalogProviderSummary, ProtocolName, ProviderDraft } from '@deepseek-ai/dsh-models-dev/types'
import { RouteFields, TextField } from './fields.tsx'
import { fill, type ModelsDevKey } from './locales.ts'
import styles from './ModelsDevSection.module.css'

/** Component inputs (pure data + callbacks). */
export interface DraftFormProps {
  provider: CatalogProviderSummary
  draft: ProviderDraft
  /** Model data for subset mode ('loading' = fetching). */
  models: readonly CatalogModelSummary[] | 'loading' | undefined
  /** Protocols accepted by the host validator. */
  protocols: readonly ProtocolName[]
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

/** Draft edit form: route id/display name/protocol/endpoint/credential/headers/body/model subset. */
export function DraftForm(props: DraftFormProps) {
  const { provider, draft, protocols, t, onPatch } = props
  // One stable handler per edited field: the form controls are components, so a
  // fresh arrow per render would defeat their memoization.
  const patch = useMemo(() => ({
    routeId: (routeId: string): void => { onPatch({ routeId }) },
    displayName: (displayName: string): void => { onPatch({ displayName }) },
    api: (api: string): void => { onPatch({ api: api as ProviderDraft['api'] }) },
    baseURL: (baseURL: string): void => { onPatch({ baseURL }) },
    apiKeyEnv: (apiKeyEnv: string): void => { onPatch({ apiKeyEnv }) },
    apiKey: (apiKey: string): void => { onPatch({ apiKey }) },
    headersText: (headersText: string): void => { onPatch({ headersText }) },
    bodyText: (bodyText: string): void => { onPatch({ bodyText }) },
  }), [onPatch])
  return (
    <div className={styles.draftForm}>
      <TextField label={t('fieldRouteId')} value={draft.routeId} onChange={patch.routeId} />
      <RouteFields
        t={t}
        draft={draft}
        protocols={protocols}
        interpolationNotice={provider.api?.includes('${') === true ? fill(t('interpolatedUrl'), {}) : undefined}
        onDisplayName={patch.displayName}
        onApi={patch.api}
        onBaseURL={patch.baseURL}
        onApiKeyEnv={patch.apiKeyEnv}
        onHeaders={patch.headersText}
        onBody={patch.bodyText}
        secret={{
          apiKey: draft.apiKey,
          apiKeyLabel: t('fieldApiKey'),
          apiKeyPlaceholder: t('apiKeyPlaceholder'),
          onApiKey: patch.apiKey,
        }}
      />
      <ModelPicker {...props} />
    </div>
  )
}
