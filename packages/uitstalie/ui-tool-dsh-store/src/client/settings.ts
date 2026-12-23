/**
 * Staged `.dsh` store settings: the `store-atom` and `tool-dsh-store` profile rows edited on the
 * FWK core bundle page.
 *
 * Drafts are seeded from the accepted config-form snapshots and saved as one revision-fenced
 * mutation per row. An emptied `indexRoot` clears its override; `ensureRoot` writes the explicit
 * boolean the row declares. Saves never mirror the form state.
 *
 * @module @deepseek-ai/dsh-client-ui-tool-dsh-store/settings
 */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { SettingsPathOpView } from '@deepseek-ai/dsh-api-remotes/client'

/** `store-atom` row fields edited here. */
export interface StoreAtomRowConfig {
  /** Whether a writable session creates the workspace `.dsh` root on demand. */
  ensureRoot?: boolean
}

/** `tool-dsh-store` row fields edited here. */
export interface ToolDshStoreRowConfig {
  /** Root holding generated `projects/` files; empty uses the Harness home. */
  indexRoot?: string
}

/** What the `.dsh` settings block renders. */
export interface DshStoreSettingsState {
  /** Both row forms are served and accepted. */
  available: boolean
  /** The Host accepts writes for both rows. */
  writable: boolean
  ensureRoot: boolean
  indexRoot: string
  dirty: boolean
  saving: boolean
  failed: boolean
}

interface Draft {
  ensureRoot: boolean
  indexRoot: string
}

const EMPTY: Draft = { ensureRoot: true, indexRoot: '' }

function snapshotOf<T>(form: ConfigForm<T> | undefined): ConfigFormSnapshot<T> | undefined {
  return form?.getSnapshot()
}

/** The `.dsh` settings controller: staged fields and revision-fenced saves over two config rows. */
export class DshStoreSettingsController {
  /** The snapshot source the section binds as its render state. */
  readonly store: SnapshotStore<DshStoreSettingsState>

  private draft: Draft = { ...EMPTY }
  private baseline: Draft = { ...EMPTY }
  private saving = false
  private failed = false
  private readonly unsubscribe: () => void

  /**
   * @param storeAtom - the shared configuration form of the `store-atom` row, when served.
   * @param tool - the shared configuration form of the `tool-dsh-store` row, when served.
   */
  constructor(
    private readonly storeAtom: ConfigForm<StoreAtomRowConfig> | undefined,
    private readonly tool: ConfigForm<ToolDshStoreRowConfig> | undefined,
  ) {
    this.seed()
    this.store = createSnapshotStore(this.projection())
    const offStore = storeAtom?.subscribe(() => { this.reconcile() })
    const offTool = tool?.subscribe(() => { this.reconcile() })
    this.unsubscribe = () => {
      offStore?.()
      offTool?.()
    }
  }

  /**
   * Stage the `ensureRoot` checkbox value.
   * @param value - Whether a writable session creates the `.dsh` root.
   */
  editEnsureRoot(value: boolean): void {
    this.draft = { ...this.draft, ensureRoot: value }
    this.failed = false
    this.publish()
  }

  /**
   * Stage the `indexRoot` text as typed.
   * @param value - Text as typed; blank clears the override on save.
   */
  editIndexRoot(value: string): void {
    this.draft = { ...this.draft, indexRoot: value }
    this.failed = false
    this.publish()
  }

  /** Throw the staged values away and show the accepted rows again. */
  discard(): void {
    this.seed()
    this.failed = false
    this.publish()
  }

  /** Write every changed field in one revision-fenced mutation per row. */
  async save(): Promise<void> {
    if (this.saving || !this.dirty || !this.available) return
    this.saving = true
    this.failed = false
    this.publish()
    let failed = false
    try {
      const tasks: { readonly run: () => Promise<boolean>; readonly accepted: () => void }[] = []
      if (this.draft.ensureRoot !== this.baseline.ensureRoot && this.storeAtom !== undefined) {
        const form = this.storeAtom
        const value = this.draft.ensureRoot
        tasks.push({
          run: async () => form.mutate([{ op: 'set', path: ['ensureRoot'], value }], this.revisionOf(form)),
          accepted: () => { this.baseline = { ...this.baseline, ensureRoot: value } },
        })
      }
      if (this.draft.indexRoot !== this.baseline.indexRoot && this.tool !== undefined) {
        const form = this.tool
        const text = this.draft.indexRoot.trim()
        const operation: SettingsPathOpView = text === ''
          ? { op: 'unset', path: ['indexRoot'] }
          : { op: 'set', path: ['indexRoot'], value: text }
        tasks.push({
          run: async () => form.mutate([operation], this.revisionOf(form)),
          accepted: () => { this.baseline = { ...this.baseline, indexRoot: this.draft.indexRoot } },
        })
      }
      const answers = await Promise.all(tasks.map(async (task) => {
        try {
          return await task.run()
        } catch (_error) {
          return false
        }
      }))
      answers.forEach((accepted, index) => {
        if (accepted) tasks[index]?.accepted()
        else failed = true
      })
    } finally {
      this.failed = failed
      this.saving = false
      this.publish()
    }
  }

  /** Release the accepted-row subscriptions. */
  dispose(): void {
    this.unsubscribe()
  }

  private revisionOf(form: ConfigForm<unknown>): number | undefined {
    return form.getSnapshot().revision
  }

  /** Re-read accepted rows into the draft when nothing is staged. */
  private reconcile(): void {
    if (!this.dirty) this.seed()
    this.publish()
  }

  private seed(): void {
    const store = snapshotOf(this.storeAtom)
    const tool = snapshotOf(this.tool)
    this.baseline = {
      ensureRoot: store?.value?.ensureRoot ?? true,
      indexRoot: tool?.value?.indexRoot ?? '',
    }
    this.draft = { ...this.baseline }
  }

  private get available(): boolean {
    return this.storeAtom?.getSnapshot().status === 'ready' && this.tool?.getSnapshot().status === 'ready'
  }

  private get writable(): boolean {
    return this.storeAtom?.getSnapshot().writable === true && this.tool?.getSnapshot().writable === true
  }

  private get dirty(): boolean {
    return this.draft.ensureRoot !== this.baseline.ensureRoot || this.draft.indexRoot !== this.baseline.indexRoot
  }

  private projection(): DshStoreSettingsState {
    return {
      available: this.available,
      writable: this.available && this.writable,
      ensureRoot: this.draft.ensureRoot,
      indexRoot: this.draft.indexRoot,
      dirty: this.dirty,
      saving: this.saving,
      failed: this.failed,
    }
  }

  private publish(): void {
    this.store.set(this.projection())
  }
}
