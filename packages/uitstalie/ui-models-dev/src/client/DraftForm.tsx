/**
 * The draft edit form for a single provider (a pure props presentational component: all data and
 * callbacks come from props, with no external state — field changes are dispatched back to the store via onPatch).
 *
 * @module @deepseek-ai/dsh-client-ui-models-dev/DraftForm
 */

import { useMemo } from 'react'
import type { CatalogModelSummary, CatalogProviderSummary } from '@deepseek-ai/dsh-models-dev/types'
import type { OAuthFlowId, ProtocolName } from '@deepseek-ai/dsh-llm-plus'
import type { ProviderDraft } from './draft.ts'
import { JsonField, TextField } from './fields.tsx'
import { fill, type ModelsDevKey } from './locales.ts'
import { OAUTH_FLOW_CHOICES } from './route-edit.ts'
import styles from './ModelsDevSection.module.css'

/** The four llm-plus protocol options (this order is the dropdown order). */
const PROTOCOLS: readonly ProtocolName[] = ['openai-completions', 'openai-responses', 'anthropic-messages', 'gemini']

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
      <label className={styles.field}>
        <span className={styles.fieldLabel}>{t('fieldProtocol')}</span>
        <select
          className={styles.input}
          value={draft.protocol}
          onChange={(event) => { onPatch({ protocol: event.target.value as ProviderDraft['protocol'] }) }}
        >
          <option value="">{t('protocolChoose')}</option>
          {PROTOCOLS.map(protocol => <option key={protocol} value={protocol}>{protocol}</option>)}
        </select>
      </label>
      <TextField label={t('fieldBaseURL')} value={draft.baseURL} onChange={patch.baseURL} />
      {provider.api?.includes('${') && (
        <span className={styles.notice}>{fill(t('interpolatedUrl'), {})}</span>
      )}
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
