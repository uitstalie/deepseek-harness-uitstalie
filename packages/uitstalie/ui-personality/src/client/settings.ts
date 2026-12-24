/**
 * The persona-card row's editable fields, staged over the shared configuration form.
 *
 * The `persona-card` row keeps `enabled`, `active`, and `maxBytes` volatile, so saving applies to
 * the running provider on the next write. The controller seeds its draft from the accepted
 * snapshot, writes one revision-fenced mutation for the fields that changed, and never mirrors
 * the form's state.
 *
 * @module @deepseek-ai/dsh-client-ui-personality/settings
 */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { SettingsPathOpView } from '@deepseek-ai/dsh-api-remotes/client'

/** The `persona-card` row fields this page edits. */
export interface PersonaCardRowConfig {
  /** Whether the default-off persona card contribution is active; owned by this row's settings. */
  enabled?: boolean
  /** Card id (file name without `.md`) used by sessions that never chose one; empty disables the section. */
  active?: string
  /** Injection budget for one card, in UTF-8 bytes. */
  maxBytes?: number
}

/** Every editable field, in render order. */
export const PERSONA_CARD_SETTINGS_FIELDS = ['enabled', 'active', 'maxBytes'] as const

/** One editable field. */
export type PersonaCardSettingsField = (typeof PERSONA_CARD_SETTINGS_FIELDS)[number]

/** What the persona-card settings block renders. */
export interface PersonaCardSettingsState {
  /** Whether the Host serves the row's volatile form to this client. */
  available: boolean
  /** Whether the Host accepts writes. */
  writable: boolean
  /** The staged values, as the reader typed them. */
  values: Readonly<Record<PersonaCardSettingsField, string>>
  /** Fields whose staged text is not a positive integer (numeric fields only). */
  invalid: readonly PersonaCardSettingsField[]
  /** Whether any staged value differs from the accepted row. */
  dirty: boolean
  /** Whether a save is crossing the wire. */
  saving: boolean
  /** Whether the last save did not land as staged. */
  failed: boolean
}

/** A whole-row draft as text. */
type Draft = Record<PersonaCardSettingsField, string>

/** The empty draft a row that has never written these fields shows. */
const EMPTY: Draft = { enabled: 'false', active: '', maxBytes: '' }

/** The snapshot a deployment without the settings service reports: no form, writes refused. */
const UNAVAILABLE: ConfigFormSnapshot<PersonaCardRowConfig> = Object.freeze({
  status: 'unavailable',
  value: undefined,
  base: undefined,
  user: undefined,
  revision: undefined,
  writable: false,
})

/** Read the accepted row as text. */
function draftOf(snapshot: ConfigFormSnapshot<PersonaCardRowConfig>): Draft {
  const value = snapshot.value
  if (value === undefined) return { ...EMPTY }
  return {
    enabled: value.enabled === true ? 'true' : 'false',
    active: value.active ?? '',
    maxBytes: value.maxBytes === undefined ? '' : String(value.maxBytes),
  }
}

/** Whether one staged numeric field is empty or a positive safe integer. */
function validNumber(text: string): boolean {
  if (text === '') return true
  return /^\d+$/u.test(text) && Number.isSafeInteger(Number(text)) && Number(text) >= 1
}

/** The persona-card settings controller: staged fields and one revision-fenced save. */
export class PersonaCardSettingsController {
  /** The snapshot source the block binds as its render state. */
  readonly store: SnapshotStore<PersonaCardSettingsState>

  private draft: Draft = { ...EMPTY }
  private baseline: Draft = { ...EMPTY }
  private saving = false
  private failed = false
  private readonly unsubscribe: () => void

  /**
   * @param form - the shared configuration form of the `persona-card` row, when the settings
   *   service is composed; omitting it renders the block unavailable and refuses writes.
   */
  constructor(private readonly form: ConfigForm<PersonaCardRowConfig> | undefined) {
    this.seed()
    this.store = createSnapshotStore(this.projection())
    this.unsubscribe = form?.subscribe(() => { this.reconcile() }) ?? (() => {})
  }

  /**
   * Stage one field as typed.
   * @param field - which field changed.
   * @param text - the text as typed.
   */
  edit(field: PersonaCardSettingsField, text: string): void {
    this.draft = { ...this.draft, [field]: text }
    this.publish()
  }

  /** Throw the staged values away and show the accepted row again. */
  discard(): void {
    this.seed()
    this.failed = false
    this.publish()
  }

  /** Write every changed field in one revision-fenced mutation. */
  async save(): Promise<void> {
    if (this.form === undefined || this.saving || !this.dirty || !this.valid) return
    this.saving = true
    this.failed = false
    this.publish()
    try {
      const accepted = await this.form.mutate(this.operations(), this.accepted().revision)
      this.failed = !accepted
      if (accepted) this.seed()
    } catch {
      this.failed = true
    } finally {
      this.saving = false
      this.publish()
    }
  }

  /** Release the accepted-section subscription. */
  dispose(): void {
    this.unsubscribe()
  }

  /** Re-read the accepted row into the draft when nothing is staged. */
  private reconcile(): void {
    if (!this.dirty) this.seed()
    this.publish()
  }

  /** Seed the draft and baseline from the accepted section. */
  private seed(): void {
    this.baseline = draftOf(this.accepted())
    this.draft = { ...this.baseline }
  }

  /** Build the write plan for the changed fields: empty text clears the override. */
  private operations(): readonly SettingsPathOpView[] {
    const operations: SettingsPathOpView[] = []
    for (const field of PERSONA_CARD_SETTINGS_FIELDS) {
      if (this.draft[field] === this.baseline[field]) continue
      const text = this.draft[field].trim()
      if (text === '') {
        operations.push({ op: 'unset', path: [field] })
        continue
      }
      let value: string | number | boolean = text
      if (field === 'maxBytes') value = Number(text)
      if (field === 'enabled') value = this.draft.enabled === 'true'
      operations.push({ op: 'set', path: [field], value })
    }
    return operations
  }

  /** Whether every staged numeric field parses. */
  private get valid(): boolean {
    return validNumber(this.draft.maxBytes)
  }

  /** The invalid staged fields, for the block's inline warnings. */
  private invalidFields(): readonly PersonaCardSettingsField[] {
    return validNumber(this.draft.maxBytes) ? [] : ['maxBytes']
  }

  /** Whether a save would write at least one field. */
  private get dirty(): boolean {
    return PERSONA_CARD_SETTINGS_FIELDS.some(field => this.draft[field] !== this.baseline[field])
  }

  /** The accepted row snapshot, or the unavailable one when no settings service is composed. */
  private accepted(): ConfigFormSnapshot<PersonaCardRowConfig> {
    return this.form?.getSnapshot() ?? UNAVAILABLE
  }

  /** Build the block's render state from the accepted section and the staged draft. */
  private projection(): PersonaCardSettingsState {
    const snapshot = this.accepted()
    return {
      available: snapshot.status === 'ready',
      writable: snapshot.writable,
      values: Object.freeze({ ...this.draft }),
      invalid: Object.freeze(this.invalidFields()),
      dirty: this.dirty,
      saving: this.saving,
      failed: this.failed,
    }
  }

  private publish(): void {
    this.store.set(this.projection())
  }
}
