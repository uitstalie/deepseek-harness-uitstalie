/**
 * Page controllers for the output-style and writing-rules settings pages.
 *
 * Controllers hold view state only: every read and write crosses the
 * personality Remote namespace, the Host validates fields and limits, and a
 * stale-version failure reloads the latest state while setting an explicit
 * conflict notice.
 * @module @deepseek-ai/dsh-client-ui-personality/store
 */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
// Type-only: pulls the personality Remote error codes into this program.
import type {} from '@deepseek-ai/dsh-personality/types'
import type {
  PersonalityOutputStyleChoices,
  PersonalityOutputStyleFields,
  PersonalityOutputStyleSaveRequest,
  PersonalityOutputStyleView,
  PersonalityWritingRuleInput,
  PersonalityWritingRulesRequest,
  PersonalityWritingRulesView,
} from '@deepseek-ai/dsh-personality/types'

/** The two output-style slot names the page edits. */
export type OutputStyleSlotName = 'ordinary' | 'super'

/** The output-style Remote methods this page calls. */
export interface OutputStyleWire {
  /** Read one slot. */
  readOutputStyle(slot: string, signal?: AbortSignal): Promise<RemoteResult<PersonalityOutputStyleView>>
  /** Save one slot with the observed version. */
  saveOutputStyle(request: PersonalityOutputStyleSaveRequest, signal?: AbortSignal): Promise<RemoteResult<PersonalityOutputStyleView>>
}

/** Editable output-style fields as the controls hold them. */
export interface OutputStyleDraft {
  /** Tone value. */
  tone: string
  /** Length value. */
  length: string
  /** Conclusion flag. */
  leadWithConclusion: boolean
  /** List style value. */
  lists: string
  /** Dispatch voice value. */
  dispatchVoice: string
}

/** One slot's render state. */
export interface OutputStyleSlotState {
  /** Slot name. */
  readonly slot: OutputStyleSlotName
  /** Read state of the slot. */
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  /** Host-reported file state. */
  readonly fileStatus: 'present' | 'missing' | 'invalid'
  /** Absolute file path shown by the Host. */
  readonly path: string
  /** Current staged fields. */
  readonly config: OutputStyleDraft | null
  /** Fields loaded from the Host, for dirty detection and discard. */
  readonly baseline: OutputStyleDraft | null
  /** Allowed enum values reported by the Host. */
  readonly choices: PersonalityOutputStyleChoices
  /** Observed store version, when the file exists. */
  readonly version: string | null
  /** File parse or read failure shown to the reader. */
  readonly error: string | null
  /** Whether a save is in flight. */
  readonly saving: boolean
  /** Whether staged fields differ from the loaded fields. */
  readonly dirty: boolean
  /** Whether the last save succeeded. */
  readonly saved: boolean
  /** Whether the last save hit a stale conflict and the page reloaded. */
  readonly conflict: boolean
  /** Save failure detail, including invalid fields rejected by the Host. */
  readonly saveError: string | null
}

/** Both slots' render state. */
export interface OutputStyleState {
  /** Per-slot state keyed by slot name. */
  readonly slots: Readonly<Record<OutputStyleSlotName, OutputStyleSlotState>>
}

/** The writing-rules Remote methods this page calls. */
export interface WritingRulesWire {
  /** Read the rules document and its preview. */
  readWritingRules(signal?: AbortSignal): Promise<RemoteResult<PersonalityWritingRulesView>>
  /** Apply one mutation or preview request. */
  applyWritingRules(request: PersonalityWritingRulesRequest, signal?: AbortSignal): Promise<RemoteResult<PersonalityWritingRulesView>>
}

/** The writing-rules page's render state. */
export interface WritingRulesState {
  /** Load state of the document. */
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  /** Latest document view; absent before the first successful load. */
  readonly view: PersonalityWritingRulesView | null
  /** Load or file failure shown to the reader. */
  readonly error: string | null
  /** Whether a mutation or preview is in flight. */
  readonly pending: boolean
  /** Whether the last action hit a stale conflict and the page reloaded. */
  readonly conflict: boolean
  /** Failure detail of the last action, including Host validation errors. */
  readonly actionError: string | null
}

/** Empty choices before the first Host answer. */
const EMPTY_CHOICES: PersonalityOutputStyleChoices = Object.freeze({
  tone: [],
  length: [],
  lists: [],
  dispatchVoice: [],
})

/** One-line message from an unknown failure. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** A fresh slot state before any read. */
function initialSlot(slot: OutputStyleSlotName): OutputStyleSlotState {
  return {
    slot,
    status: 'idle',
    fileStatus: 'missing',
    path: '',
    config: null,
    baseline: null,
    choices: EMPTY_CHOICES,
    version: null,
    error: null,
    saving: false,
    dirty: false,
    saved: false,
    conflict: false,
    saveError: null,
  }
}

/** Copy one draft so baseline and staged values cannot share a mutable object. */
function copyDraft(fields: PersonalityOutputStyleFields): OutputStyleDraft {
  return {
    tone: fields.tone,
    length: fields.length,
    leadWithConclusion: fields.leadWithConclusion,
    lists: fields.lists,
    dispatchVoice: fields.dispatchVoice,
  }
}

/** Whether two drafts differ. */
function differs(left: OutputStyleDraft | null, right: OutputStyleDraft | null): boolean {
  if (left === null || right === null) return left !== right
  return left.tone !== right.tone
    || left.length !== right.length
    || left.leadWithConclusion !== right.leadWithConclusion
    || left.lists !== right.lists
    || left.dispatchVoice !== right.dispatchVoice
}

/** Build one slot state from a Host view. */
function slotFromView(slot: OutputStyleSlotName, view: PersonalityOutputStyleView): OutputStyleSlotState {
  const config = view.config === undefined ? null : copyDraft(view.config)
  return {
    slot,
    status: 'ready',
    fileStatus: view.status,
    path: view.path,
    config,
    baseline: config === null ? null : copyDraft(config),
    choices: view.choices,
    version: view.version ?? null,
    error: view.error ?? null,
    saving: false,
    dirty: false,
    saved: false,
    conflict: false,
    saveError: null,
  }
}

/**
 * The output-style page controller: two independent slots over the Remote.
 */
export class OutputStyleController {
  /** The snapshot source the page binds as `useSnapshot`. */
  readonly store: SnapshotStore<OutputStyleState> = createSnapshotStore({
    slots: { ordinary: initialSlot('ordinary'), super: initialSlot('super') },
  })

  /**
   * @param wire - the personality Remote methods for the two slots.
   */
  constructor(private readonly wire: OutputStyleWire) {}

  /** Read both slots from the Host. */
  async load(): Promise<void> {
    await Promise.all([this.loadSlot('ordinary'), this.loadSlot('super')])
  }

  /**
   * Re-read one slot.
   * @param slot - slot to read.
   */
  async loadSlot(slot: OutputStyleSlotName): Promise<void> {
    this.updateSlot(slot, { status: this.state.slots[slot].status === 'ready' ? 'ready' : 'loading', conflict: false })
    let result: RemoteResult<PersonalityOutputStyleView>
    try {
      result = await this.wire.readOutputStyle(slot)
    } catch (error: unknown) {
      this.updateSlot(slot, { status: 'error', error: messageOf(error) })
      return
    }
    if (!result.ok) {
      this.updateSlot(slot, { status: 'error', error: result.error.message })
      return
    }
    this.setSlot(slot, slotFromView(slot, result.value))
  }

  /**
   * Stage one field change.
   * @param slot - slot being edited.
   * @param field - field to change.
   * @param value - new field value.
   */
  edit(slot: OutputStyleSlotName, field: keyof OutputStyleDraft, value: string | boolean): void {
    const current = this.state.slots[slot]
    if (current.config === null) return
    let next: OutputStyleDraft
    if (field === 'leadWithConclusion') {
      next = { ...current.config, leadWithConclusion: value === true }
    } else if (typeof value === 'string') {
      next = { ...current.config, [field]: value }
    } else {
      return
    }
    this.updateSlot(slot, {
      config: next,
      dirty: differs(next, current.baseline),
      saved: false,
      conflict: false,
      saveError: null,
    })
  }

  /**
   * Discard staged fields and show the loaded values again.
   * @param slot - slot to reset.
   */
  discard(slot: OutputStyleSlotName): void {
    const current = this.state.slots[slot]
    if (current.baseline === null) return
    this.updateSlot(slot, { config: { ...current.baseline }, dirty: false, saved: false, conflict: false, saveError: null })
  }

  /**
   * Save one slot through its version guard. A stale failure reloads the
   * current values and sets the conflict notice instead of overwriting.
   * @param slot - slot to save.
   */
  async save(slot: OutputStyleSlotName): Promise<void> {
    const current = this.state.slots[slot]
    if (current.saving || !current.dirty || current.config === null || current.fileStatus === 'invalid') return
    this.updateSlot(slot, { saving: true, saved: false, conflict: false, saveError: null })
    let result: RemoteResult<PersonalityOutputStyleView>
    try {
      result = await this.wire.saveOutputStyle({
        slot,
        fields: { ...current.config },
        ...current.version === null ? {} : { expectedVersion: current.version },
      })
    } catch (error: unknown) {
      this.updateSlot(slot, { saving: false, saveError: messageOf(error) })
      return
    }
    if (result.ok) {
      this.setSlot(slot, { ...slotFromView(slot, result.value), saved: true })
      return
    }
    if (result.error.code === 'personality/stale-version') {
      await this.reloadAfterConflict(slot)
      return
    }
    this.updateSlot(slot, { saving: false, saveError: result.error.message })
  }

  /** Reload after a stale conflict and keep the conflict notice visible. */
  private async reloadAfterConflict(slot: OutputStyleSlotName): Promise<void> {
    try {
      const result = await this.wire.readOutputStyle(slot)
      if (result.ok) {
        this.setSlot(slot, { ...slotFromView(slot, result.value), conflict: true })
      } else {
        this.updateSlot(slot, { saving: false, conflict: true, error: result.error.message })
      }
    } catch (error: unknown) {
      this.updateSlot(slot, { saving: false, conflict: true, error: messageOf(error) })
    }
  }

  private get state(): OutputStyleState {
    return this.store.getSnapshot()
  }

  private setSlot(slot: OutputStyleSlotName, next: OutputStyleSlotState): void {
    this.store.set({ slots: { ...this.state.slots, [slot]: next } })
  }

  private updateSlot(slot: OutputStyleSlotName, patch: Partial<OutputStyleSlotState>): void {
    this.setSlot(slot, { ...this.state.slots[slot], ...patch })
  }
}

/**
 * The writing-rules page controller: one document view over the Remote.
 */
export class WritingRulesController {
  /** The snapshot source the page binds as `useSnapshot`. */
  readonly store: SnapshotStore<WritingRulesState> = createSnapshotStore({
    status: 'idle',
    view: null,
    error: null,
    pending: false,
    conflict: false,
    actionError: null,
  })

  /**
   * @param wire - the personality Remote methods for writing rules.
   */
  constructor(private readonly wire: WritingRulesWire) {}

  private get state(): WritingRulesState {
    return this.store.getSnapshot()
  }

  private update(patch: Partial<WritingRulesState>): void {
    this.store.set({ ...this.state, ...patch })
  }

  /** Read the document; the page calls this when it opens. */
  async load(): Promise<void> {
    this.update({ status: this.state.view === null ? 'loading' : this.state.status, error: null })
    let result: RemoteResult<PersonalityWritingRulesView>
    try {
      result = await this.wire.readWritingRules()
    } catch (error: unknown) {
      this.update({ status: 'error', error: messageOf(error) })
      return
    }
    if (!result.ok) {
      this.update({ status: 'error', error: result.error.message })
      return
    }
    this.applyView(result.value, false, null)
  }

  /**
   * Apply one mutation or preview request through the Host.
   * @param input - action and fields.
   */
  async apply(input: PersonalityWritingRuleInput): Promise<void> {
    if (this.state.pending) return
    const version = this.state.view?.version
    this.update({ pending: true, actionError: null })
    let result: RemoteResult<PersonalityWritingRulesView>
    try {
      result = await this.wire.applyWritingRules({
        input,
        ...version === undefined ? {} : { expectedVersion: version },
      })
    } catch (error: unknown) {
      this.update({ pending: false, actionError: messageOf(error) })
      return
    }
    if (result.ok) {
      this.applyView(result.value, false, null)
      return
    }
    if (result.error.code === 'personality/stale-version') {
      await this.reloadAfterConflict()
      return
    }
    this.update({ pending: false, actionError: result.error.message })
  }

  /**
   * Add one rule.
   * @param rule - rule fields to add.
   */
  async add(rule: { id?: string; text: string; order?: number; enabled?: boolean }): Promise<void> {
    await this.apply({
      action: 'add',
      ...rule.id === undefined ? {} : { id: rule.id },
      text: rule.text,
      ...rule.order === undefined ? {} : { order: rule.order },
      ...rule.enabled === undefined ? {} : { enabled: rule.enabled },
    })
  }

  /**
   * Update one rule's supplied fields.
   * @param id - rule id.
   * @param fields - supplied fields.
   */
  async updateRule(id: string, fields: { text?: string; order?: number; enabled?: boolean }): Promise<void> {
    await this.apply({
      action: 'update',
      id,
      ...fields.text === undefined ? {} : { text: fields.text },
      ...fields.order === undefined ? {} : { order: fields.order },
      ...fields.enabled === undefined ? {} : { enabled: fields.enabled },
    })
  }

  /**
   * Delete one rule.
   * @param id - rule id.
   */
  async remove(id: string): Promise<void> {
    await this.apply({ action: 'remove', id })
  }

  /**
   * Enable or disable one rule.
   * @param id - rule id.
   * @param enabled - whether the rule is enabled.
   */
  async setEnabled(id: string, enabled: boolean): Promise<void> {
    await this.apply({ action: enabled ? 'enable' : 'disable', id })
  }

  /** Refresh the server-rendered prompt preview without writing. */
  async preview(): Promise<void> {
    await this.apply({ action: 'preview' })
  }

  /** Reload after a stale conflict and keep the conflict notice visible. */
  private async reloadAfterConflict(): Promise<void> {
    try {
      const result = await this.wire.readWritingRules()
      if (result.ok) {
        this.applyView(result.value, true, null)
      } else {
        this.update({ pending: false, conflict: true, error: result.error.message })
      }
    } catch (error: unknown) {
      this.update({ pending: false, conflict: true, error: messageOf(error) })
    }
  }

  /** Publish one Host view with the requested status flags. */
  private applyView(view: PersonalityWritingRulesView, conflict: boolean, actionError: string | null): void {
    this.update({
      status: 'ready',
      view,
      error: view.status === 'invalid' ? view.error ?? null : null,
      pending: false,
      conflict,
      actionError,
    })
  }
}
