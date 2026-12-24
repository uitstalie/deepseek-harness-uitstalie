/**
 * Shared small form field components (used by both DraftForm and the MyRoutes edit form).
 * Pure props: label + value + onChange.
 *
 * @module @deepseek-ai/dsh-client-ui-models-dev/fields
 */

import styles from './ModelsDevSection.module.css'
import type { ModelsDevKey } from './locales.ts'

/** A label + text input row. */
export function TextField(props: {
  label: string
  value: string
  placeholder?: string
  type?: string
  onChange: (value: string) => void
}) {
  return (
    <label className={styles.field}>
      <span className={styles.fieldLabel}>{props.label}</span>
      <input
        className={styles.input}
        type={props.type ?? 'text'}
        value={props.value}
        {...(props.placeholder === undefined ? {} : { placeholder: props.placeholder })}
        onChange={(event) => { props.onChange(event.target.value) }}
      />
    </label>
  )
}

/** A label + select row with string choices; `emptyLabel` adds the blank option first. */
export function SelectField(props: {
  label: string
  value: string
  choices: readonly string[]
  emptyLabel?: string
  onChange: (value: string) => void
}) {
  return (
    <label className={styles.field}>
      <span className={styles.fieldLabel}>{props.label}</span>
      <select
        className={styles.input}
        value={props.value}
        onChange={(event) => { props.onChange(event.target.value) }}
      >
        {props.emptyLabel === undefined ? null : <option value="">{props.emptyLabel}</option>}
        {props.choices.map(choice => <option key={choice} value={choice}>{choice}</option>)}
      </select>
    </label>
  )
}

/** The API-key reference and optional one-time secret fields both draft forms share. */
export function CredentialFields(props: {
  apiKeyEnv: string
  apiKeyEnvLabel: string
  apiKey?: string
  apiKeyLabel?: string
  apiKeyPlaceholder?: string
  onApiKeyEnv: (value: string) => void
  onApiKey?: (value: string) => void
}) {
  return (
    <>
      <TextField label={props.apiKeyEnvLabel} value={props.apiKeyEnv} onChange={props.onApiKeyEnv} />
      {props.apiKey !== undefined
        && props.onApiKey !== undefined
        && props.apiKeyLabel !== undefined
        && (
          <TextField
            label={props.apiKeyLabel}
            type="password"
            value={props.apiKey}
            {...(props.apiKeyPlaceholder === undefined ? {} : { placeholder: props.apiKeyPlaceholder })}
            onChange={props.onApiKey}
          />
        )}
    </>
  )
}

/** A label + JSON textarea row. */
export function JsonField(props: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <label className={styles.field}>
      <span className={styles.fieldLabel}>{props.label}</span>
      <textarea
        className={styles.textarea}
        rows={2}
        value={props.value}
        onChange={(event) => { props.onChange(event.target.value) }}
      />
    </label>
  )
}

/** The route fields shared by the catalog draft form and the "my routes" edit form. */
export function RouteFields(props: {
  t: (key: ModelsDevKey) => string
  draft: {
    readonly displayName: string
    readonly api: string
    readonly baseURL: string
    readonly apiKeyEnv: string
    readonly headersText: string
    readonly bodyText: string
  }
  interpolationNotice?: string | undefined
  secret?: {
    readonly apiKey: string
    readonly apiKeyLabel: string
    readonly apiKeyPlaceholder: string
    onApiKey: (value: string) => void
  }
  onDisplayName: (value: string) => void
  /** Protocols accepted by the host validator. */
  protocols: readonly string[]
  onApi: (value: string) => void
  onBaseURL: (value: string) => void
  onApiKeyEnv: (value: string) => void
  onHeaders: (value: string) => void
  onBody: (value: string) => void
}) {
  const { t, draft } = props
  return (
    <>
      <TextField label={t('fieldDisplayName')} value={draft.displayName} onChange={props.onDisplayName} />
      <SelectField
        label={t('fieldProtocol')}
        value={draft.api}
        choices={props.protocols}
        emptyLabel={t('protocolChoose')}
        onChange={props.onApi}
      />
      <TextField label={t('fieldBaseURL')} value={draft.baseURL} onChange={props.onBaseURL} />
      {props.interpolationNotice !== undefined
        && <span className={styles.notice}>{props.interpolationNotice}</span>}
      <CredentialFields
        apiKeyEnv={draft.apiKeyEnv}
        apiKeyEnvLabel={t('fieldApiKeyRef')}
        {...props.secret === undefined
          ? {}
          : {
            apiKey: props.secret.apiKey,
            apiKeyLabel: props.secret.apiKeyLabel,
            apiKeyPlaceholder: props.secret.apiKeyPlaceholder,
            onApiKey: props.secret.onApiKey,
          }}
        onApiKeyEnv={props.onApiKeyEnv}
      />
      <JsonField label={t('fieldHeaders')} value={draft.headersText} onChange={props.onHeaders} />
      <JsonField label={t('fieldBody')} value={draft.bodyText} onChange={props.onBody} />
    </>
  )
}
