/**
 * Shared small form field components (used by both DraftForm and the MyRoutes edit form).
 * Pure props: label + value + onChange.
 *
 * @module @deepseek-ai/dsh-client-ui-models-dev/fields
 */

import { OAUTH_FLOW_CHOICES } from './route-edit.ts'
import styles from './ModelsDevSection.module.css'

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

/** The OAuth flow select shared by both draft forms (blank option first). */
export function OAuthSelect(props: {
  label: string
  emptyLabel: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <SelectField
      label={props.label}
      value={props.value}
      choices={OAUTH_FLOW_CHOICES}
      emptyLabel={props.emptyLabel}
      onChange={props.onChange}
    />
  )
}

/** The API-key reference and OAuth flow fields both draft forms share. */
export function CredentialFields(props: {
  apiKeyRef: string
  oauth: string
  apiKeyRefLabel: string
  oauthLabel: string
  oauthNoneLabel: string
  apiKey?: string
  apiKeyLabel?: string
  apiKeyPlaceholder?: string
  onApiKeyRef: (value: string) => void
  onOAuth: (value: string) => void
  onApiKey?: (value: string) => void
}) {
  return (
    <>
      <TextField label={props.apiKeyRefLabel} value={props.apiKeyRef} onChange={props.onApiKeyRef} />
      <OAuthSelect
        label={props.oauthLabel}
        emptyLabel={props.oauthNoneLabel}
        value={props.oauth}
        onChange={props.onOAuth}
      />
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
