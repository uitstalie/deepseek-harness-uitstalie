/**
 * Page controller for persona card import/delete previews and user confirmation.
 *
 * Every read and write crosses the `remote.personality` host API. Previewing writes nothing;
 * confirming first records a real settings-page approval and then installs that exact approved
 * proposal. Failures keep the host error text and the actual receipt visible.
 * @module @deepseek-ai/dsh-client-ui-personality/persona-import
 */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  PersonaCardDeleteRequest,
  PersonaCardImportRequest,
  PersonaCardInvalidView,
  PersonaCardListingView,
  PersonaCardProposalView,
  PersonaCardSummaryView,
} from '@deepseek-ai/dsh-personality/types'

/** The persona card remote methods this controller calls. */
export interface PersonaImportWire {
  /** List installed cards and invalid entries. */
  listPersonaCards(signal?: AbortSignal): Promise<RemoteResult<PersonaCardListingView>>
  /** List proposals visible to the settings page. */
  listPersonaCardProposals(signal?: AbortSignal): Promise<RemoteResult<PersonaCardProposalView[]>>
  /** Validate and preview an import without writing. */
  previewPersonaCardImport(request: PersonaCardImportRequest, signal?: AbortSignal): Promise<RemoteResult<PersonaCardProposalView>>
  /** Preview deleting an observed card without writing. */
  previewPersonaCardDelete(request: PersonaCardDeleteRequest, signal?: AbortSignal): Promise<RemoteResult<PersonaCardProposalView>>
  /** Record the settings-page approval. */
  approvePersonaCardProposal(proposalId: string, signal?: AbortSignal): Promise<RemoteResult<PersonaCardProposalView>>
  /** Record a settings-page rejection/cancellation. */
  rejectPersonaCardProposal(proposalId: string, signal?: AbortSignal): Promise<RemoteResult<PersonaCardProposalView>>
  /** Install the approved proposal through the guarded host write and reload. */
  installPersonaCardProposal(proposalId: string, signal?: AbortSignal): Promise<RemoteResult<PersonaCardProposalView>>
  /** Reload the provider cache and return the listing. */
  reloadPersonaCards?(signal?: AbortSignal): Promise<RemoteResult<unknown>>
}

/** Render state of the persona card import/delete section. */
export interface PersonaImportState {
  /** Load state of the card list. */
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  /** Directory read by the host. */
  readonly directory: string
  /** Valid installed cards. */
  readonly cards: readonly PersonaCardSummaryView[]
  /** Corrupt or unsafe entries reported by the host. */
  readonly invalid: readonly PersonaCardInvalidView[]
  /** Host loader warnings. */
  readonly warnings: readonly string[]
  /** Pasted or file-read V2/V3 JSON text. */
  readonly draft: string
  /** Optional desired card id. */
  readonly cardId: string
  /** Whether an existing cardId should be replaced rather than refused. */
  readonly replaceExisting: boolean
  /** Whether a request is in flight. */
  readonly busy: boolean
  /** Host or transport failure detail. */
  readonly error: string | null
  /** Proposal currently shown for review/confirmation. */
  readonly proposal: PersonaCardProposalView | null
  /** Pending or approved proposals listed by the host. */
  readonly pending: readonly PersonaCardProposalView[]
}

/** Initial empty state. */
const INITIAL: PersonaImportState = {
  status: 'idle',
  directory: '',
  cards: [],
  invalid: [],
  warnings: [],
  draft: '',
  cardId: '',
  replaceExisting: false,
  busy: false,
  error: null,
  proposal: null,
  pending: [],
}

/** One-line message from an unknown failure. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Controller over the host persona card admin RPCs.
 */
export class PersonaImportController {
  /** Snapshot source the section binds as `useSnapshot`. */
  readonly store: SnapshotStore<PersonaImportState> = createSnapshotStore(INITIAL)

  /**
   * @param wire - the `remote.personality` persona card methods.
   */
  constructor(private readonly wire: PersonaImportWire) {}

  /** Load installed cards and proposals from the host. */
  async load(): Promise<void> {
    this.patch({ status: this.state.status === 'ready' ? 'ready' : 'loading', error: null })
    try {
      const [listing, proposals] = await Promise.all([
        this.wire.listPersonaCards(),
        this.wire.listPersonaCardProposals(),
      ])
      if (!listing.ok) {
        this.patch({ status: 'error', error: listing.error.message })
        return
      }
      if (!proposals.ok) {
        this.patch({
          status: 'ready',
          directory: listing.value.directory,
          cards: listing.value.cards,
          invalid: listing.value.invalid,
          warnings: listing.value.warnings,
          error: proposals.error.message,
        })
        return
      }
      this.patch({
        status: 'ready',
        directory: listing.value.directory,
        cards: listing.value.cards,
        invalid: listing.value.invalid,
        warnings: listing.value.warnings,
        pending: proposals.value.filter(proposal => proposal.state === 'pending' || proposal.state === 'approved'),
      })
    } catch (error: unknown) {
      this.patch({ status: 'error', error: messageOf(error) })
    }
  }

  /**
   * Stage pasted or file-read JSON.
   * @param text - raw Character Card V2/V3 JSON text.
   */
  setDraft(text: string): void {
    this.patch({ draft: text, error: null })
  }

  /**
   * Stage the optional card id.
   * @param cardId - desired card id or empty for automatic safe generation.
   */
  setCardId(cardId: string): void {
    this.patch({ cardId, error: null })
  }

  /**
   * Stage whether an existing cardId is an explicit replacement.
   * @param replace - true to preview replaceIfVersion instead of a collision.
   */
  setReplaceExisting(replace: boolean): void {
    this.patch({ replaceExisting: replace, error: null })
  }

  /** Ask the host to validate and preview the staged import. Writes nothing. */
  async previewImport(): Promise<void> {
    if (this.state.busy || this.state.draft.trim() === '') return
    this.patch({ busy: true, error: null })
    try {
      const request: PersonaCardImportRequest = {
        json: this.state.draft,
        ...this.state.cardId.trim() === '' ? {} : { cardId: this.state.cardId.trim() },
        ...this.state.cardId.trim() === '' ? {} : { replaceExisting: this.state.replaceExisting },
      }
      const result = await this.wire.previewPersonaCardImport(request)
      if (!result.ok) {
        this.patch({ busy: false, error: result.error.message })
        return
      }
      this.patch({ busy: false, proposal: result.value, error: null })
      await this.load()
    } catch (error: unknown) {
      this.patch({ busy: false, error: messageOf(error) })
    }
  }

  /**
   * Ask the host to preview deleting one observed card. Writes nothing.
   * @param cardId - existing card id.
   */
  async previewDelete(cardId: string): Promise<void> {
    if (this.state.busy) return
    this.patch({ busy: true, error: null })
    try {
      const result = await this.wire.previewPersonaCardDelete({ cardId })
      if (!result.ok) {
        this.patch({ busy: false, error: result.error.message })
        return
      }
      this.patch({ busy: false, proposal: result.value, error: null })
    } catch (error: unknown) {
      this.patch({ busy: false, error: messageOf(error) })
    }
  }

  /**
   * Show one existing proposal for review.
   * @param proposal - proposal view from the pending list.
   */
  selectProposal(proposal: PersonaCardProposalView): void {
    this.patch({ proposal, error: null })
  }

  /**
   * Confirm the shown proposal: record the settings-page approval, then install it.
   * A failure leaves the actual host receipt visible.
   */
  async confirmProposal(): Promise<void> {
    const current = this.state.proposal
    if (current === null || this.state.busy) return
    this.patch({ busy: true, error: null })
    try {
      let proposal = current
      if (proposal.state === 'pending') {
        const approved = await this.wire.approvePersonaCardProposal(proposal.proposalId)
        if (!approved.ok) {
          this.patch({ busy: false, error: approved.error.message })
          return
        }
        proposal = approved.value
        this.patch({ proposal })
      }
      if (proposal.state !== 'approved') {
        this.patch({ busy: false, error: null })
        return
      }
      const installed = await this.wire.installPersonaCardProposal(proposal.proposalId)
      if (!installed.ok) {
        this.patch({ busy: false, error: installed.error.message })
        return
      }
      this.patch({
        busy: false,
        proposal: installed.value,
        ...installed.value.receipt?.ok === true ? {} : { error: installed.value.receipt?.error ?? null },
      })
      await this.load()
    } catch (error: unknown) {
      this.patch({ busy: false, error: messageOf(error) })
    }
  }

  /** Reject or cancel the shown proposal. Nothing is written. */
  async cancelProposal(): Promise<void> {
    const current = this.state.proposal
    if (current === null || this.state.busy) return
    if (current.state !== 'pending' && current.state !== 'approved') return
    this.patch({ busy: true, error: null })
    try {
      const result = await this.wire.rejectPersonaCardProposal(current.proposalId)
      if (!result.ok) {
        this.patch({ busy: false, error: result.error.message })
        return
      }
      this.patch({ busy: false, proposal: result.value, error: null })
      await this.load()
    } catch (error: unknown) {
      this.patch({ busy: false, error: messageOf(error) })
    }
  }

  /** Close a terminal proposal from the review panel. */
  dismissProposal(): void {
    this.patch({ proposal: null, error: null })
  }

  /** Reload the provider cache and refresh the listing. */
  async reload(): Promise<void> {
    if (this.state.busy) return
    this.patch({ busy: true, error: null })
    try {
      if (this.wire.reloadPersonaCards !== undefined) {
        const result = await this.wire.reloadPersonaCards()
        if (!result.ok) {
          this.patch({ busy: false, error: result.error.message })
          return
        }
      }
      this.patch({ busy: false })
      await this.load()
    } catch (error: unknown) {
      this.patch({ busy: false, error: messageOf(error) })
    }
  }

  /** Read the current snapshot. */
  private get state(): PersonaImportState {
    return this.store.getSnapshot()
  }

  /** Merge one partial state change into the snapshot store. */
  private patch(change: Partial<PersonaImportState>): void {
    this.store.set({ ...this.state, ...change })
  }
}

/** Default export for compatibility with the settings page wiring. */
export default PersonaImportController
