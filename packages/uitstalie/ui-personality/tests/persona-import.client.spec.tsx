// @vitest-environment jsdom
/** Persona card import/delete UI: preview writes nothing, explicit UI confirm approves then installs. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSyncExternalStore } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  PersonaCardListingView,
  PersonaCardProposalView,
} from '@deepseek-ai/dsh-personality/types'
import { PersonaImportController, type PersonaImportWire } from '../src/client/persona-import.ts'
import { PersonaImportSection } from '../src/client/PersonaImportSection.tsx'
import { enPersonaImport } from '../src/client/locales.ts'

const ok = <T,>(value: T): RemoteResult<T> => ({ ok: true as const, value })
const fail = <T,>(message: string): RemoteResult<T> => ({ ok: false as const, error: { message } as never })

function listing(withCarol = false): PersonaCardListingView {
  return {
    directory: '/home/.dsh/persona',
    cards: [
      { id: 'alice', name: 'Alice', version: 'v1', digest: 'a'.repeat(64), origin: 'manual', available: true },
      ...(withCarol ? [{ id: 'carol', name: 'Carol', version: 'v2', digest: 'c'.repeat(64), origin: 'import' as const, available: true }] : []),
    ],
    invalid: [],
    warnings: [],
  }
}

function proposal(overrides: Partial<PersonaCardProposalView> = {}): PersonaCardProposalView {
  return {
    proposalId: 'pcard_1',
    kind: 'import',
    state: 'pending',
    origin: 'ui',
    sessionId: null,
    createdAt: '2026-12-24T00:00:00.000Z',
    expiresAt: '2026-12-24T00:15:00.000Z',
    digest: 'd'.repeat(64),
    version: 1,
    cardId: 'carol',
    cardName: 'Carol',
    warnings: ['system_prompt was quarantined: it never overrides system or developer instructions'],
    quarantined: ['system_prompt'],
    contentDigest: 'b'.repeat(64),
    contentSummary: 'Create persona card "carol".\nQuarantined fields (metadata only; never rendered): system_prompt.',
    target: { exists: false, replace: false },
    confirmWith: 'Use the settings page Confirm button.',
    ...overrides,
  }
}

const approval = {
  channel: 'settings-ui' as const,
  userId: 'owner',
  sessionId: null,
  approvedAt: '2026-12-24T00:01:00.000Z',
  proposalId: 'pcard_1',
  digest: 'd'.repeat(64),
  version: 1 as const,
}

function wireOf(withCarolRef: { value: boolean }) {
  const previewPersonaCardImport = vi.fn(async () => ok(proposal()))
  const previewPersonaCardDelete = vi.fn(async (request: { cardId: string }) => ok(proposal({ kind: 'delete', cardId: request.cardId, cardName: 'Alice', sessionId: 'session-a' })))
  const approvePersonaCardProposal = vi.fn(async () => ok(proposal({ state: 'approved', approval })))
  const installPersonaCardProposal = vi.fn(async () => {
    withCarolRef.value = true
    return ok(proposal({
      state: 'installed',
      approval,
      receipt: {
        outcome: 'installed', ok: true, fileWritten: true, fileDeleted: false, available: true,
        cardId: 'carol', path: '/home/.dsh/persona/carol.md', version: 'v2', digest: 'c'.repeat(64),
        reloaded: true, fileState: 'written',
      },
    }))
  })
  const rejectPersonaCardProposal = vi.fn(async () => ok(proposal({ state: 'cancelled' })))
  const listPersonaCards = vi.fn(async () => ok(listing(withCarolRef.value)))
  const listPersonaCardProposals = vi.fn(async () => ok([]))
  const reloadPersonaCards = vi.fn(async () => ok({ ok: true }))
  const wire: PersonaImportWire = {
    listPersonaCards,
    listPersonaCardProposals,
    previewPersonaCardImport,
    previewPersonaCardDelete,
    approvePersonaCardProposal,
    rejectPersonaCardProposal,
    installPersonaCardProposal,
    reloadPersonaCards,
  }
  return {
    wire,
    listPersonaCards,
    previewPersonaCardImport,
    previewPersonaCardDelete,
    approvePersonaCardProposal,
    installPersonaCardProposal,
    rejectPersonaCardProposal,
    reloadPersonaCards,
  }
}

afterEach(cleanup)

describe('PersonaImportController', () => {
  it('previews with zero approve/install calls, then confirms by approving first and installing the exact approved proposal', async () => {
    const withCarol = { value: false }
    const w = wireOf(withCarol)
    const controller = new PersonaImportController(w.wire)
    await controller.load()
    expect(controller.store.getSnapshot().cards.map(card => card.id)).toEqual(['alice'])
    controller.setDraft('{"spec":"chara_card_v2","data":{"name":"Carol"}}')
    await controller.previewImport()
    expect(w.previewPersonaCardImport).toHaveBeenCalledWith({
      json: '{"spec":"chara_card_v2","data":{"name":"Carol"}}',
    })
    expect(w.approvePersonaCardProposal).not.toHaveBeenCalled()
    expect(w.installPersonaCardProposal).not.toHaveBeenCalled()
    expect(withCarol.value).toBe(false)
    expect(controller.store.getSnapshot().proposal?.state).toBe('pending')

    await controller.confirmProposal()
    expect(w.approvePersonaCardProposal).toHaveBeenCalledTimes(1)
    expect(w.installPersonaCardProposal).toHaveBeenCalledTimes(1)
    const approveOrder = w.approvePersonaCardProposal.mock.invocationCallOrder[0] as number
    const installOrder = w.installPersonaCardProposal.mock.invocationCallOrder[0] as number
    expect(approveOrder).toBeLessThan(installOrder)
    expect(w.approvePersonaCardProposal).toHaveBeenCalledWith('pcard_1')
    expect(w.installPersonaCardProposal).toHaveBeenCalledWith('pcard_1')
    expect(controller.store.getSnapshot().proposal?.state).toBe('installed')
    expect(controller.store.getSnapshot().proposal?.receipt?.outcome).toBe('installed')
    expect(controller.store.getSnapshot().cards.map(card => card.id)).toEqual(['alice', 'carol'])
  })

  it('rejects/cancels without installing and surfaces host errors without claiming success', async () => {
    const withCarol = { value: false }
    const w = wireOf(withCarol)
    const controller = new PersonaImportController(w.wire)
    controller.setDraft('{}')
    await controller.previewImport()
    await controller.cancelProposal()
    expect(w.rejectPersonaCardProposal).toHaveBeenCalledWith('pcard_1')
    expect(w.installPersonaCardProposal).not.toHaveBeenCalled()
    expect(controller.store.getSnapshot().proposal?.state).toBe('cancelled')

    w.previewPersonaCardImport.mockResolvedValueOnce(fail('the input is not valid JSON: unexpected token'))
    controller.setDraft('not json')
    await controller.previewImport()
    expect(controller.store.getSnapshot().error).toContain('not valid JSON')
    expect(controller.store.getSnapshot().proposal?.state).toBe('cancelled')

    w.previewPersonaCardDelete.mockResolvedValueOnce(fail('persona card "alice" changed after it was read'))
    await controller.previewDelete('alice')
    expect(controller.store.getSnapshot().error).toContain('changed after it was read')
    expect(w.approvePersonaCardProposal).toHaveBeenCalledTimes(0)
  })
})

describe('PersonaImportSection', () => {
  it('shows the real warnings/quarantine/summary before confirmation and confirms through the UI click', async () => {
    const withCarol = { value: false }
    const w = wireOf(withCarol)
    const controller = new PersonaImportController(w.wire)
    const useSnapshot = <S,>(selector: (state: ReturnType<typeof controller.store.getSnapshot>) => S): S =>
      useSyncExternalStore(onChange => controller.store.subscribe(onChange), () => selector(controller.store.getSnapshot()))
    const actions = {
      load: () => controller.load(),
      setDraft: (text: string) => { controller.setDraft(text) },
      setCardId: (cardId: string) => { controller.setCardId(cardId) },
      setReplaceExisting: (replace: boolean) => { controller.setReplaceExisting(replace) },
      previewImport: () => controller.previewImport(),
      previewDelete: (cardId: string) => controller.previewDelete(cardId),
      selectProposal: (item: PersonaCardProposalView) => { controller.selectProposal(item) },
      confirmProposal: () => controller.confirmProposal(),
      cancelProposal: () => controller.cancelProposal(),
      dismissProposal: () => { controller.dismissProposal() },
      reload: () => controller.reload(),
    }
    render(<PersonaImportSection actions={actions} useSnapshot={useSnapshot} t={key => enPersonaImport[key]} />)
    await waitFor(() => { expect(screen.getByText(/alice/u)).toBeTruthy() })
    expect(screen.getByLabelText(enPersonaImport.fileLabel)).toBeTruthy()
    fireEvent.change(screen.getByLabelText(enPersonaImport.jsonLabel), { target: { value: '{"spec":"chara_card_v2","data":{"name":"Carol"}}' } })
    fireEvent.click(screen.getByRole('button', { name: enPersonaImport.preview }))
    await waitFor(() => { expect(screen.getByText(enPersonaImport.contentSummary)).toBeTruthy() })
    expect(screen.getByText(/system_prompt was quarantined/u)).toBeTruthy()
    expect(screen.getByText('system_prompt')).toBeTruthy()
    expect(screen.getAllByText(/Create persona card "carol"/u).length).toBeGreaterThan(0)
    expect(screen.getByText(/Content SHA-256: bbbbbbbb/u)).toBeTruthy()
    expect(w.approvePersonaCardProposal).not.toHaveBeenCalled()
    expect(w.installPersonaCardProposal).not.toHaveBeenCalled()
    expect(withCarol.value).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: enPersonaImport.confirmImport }))
    await waitFor(() => { expect(w.installPersonaCardProposal).toHaveBeenCalledTimes(1) })
    expect(w.approvePersonaCardProposal).toHaveBeenCalledTimes(1)
    await waitFor(() => { expect(screen.getByText(/outcome: installed/u)).toBeTruthy() })
    expect(screen.getByText(/available: true/u)).toBeTruthy()
  })

  it('previews deleting an installed card and confirms with the delete button', async () => {
    const withCarol = { value: true }
    const w = wireOf(withCarol)
    const controller = new PersonaImportController(w.wire)
    const useSnapshot = <S,>(selector: (state: ReturnType<typeof controller.store.getSnapshot>) => S): S =>
      useSyncExternalStore(onChange => controller.store.subscribe(onChange), () => selector(controller.store.getSnapshot()))
    const actions = {
      load: () => controller.load(),
      setDraft: (text: string) => { controller.setDraft(text) },
      setCardId: (cardId: string) => { controller.setCardId(cardId) },
      setReplaceExisting: (replace: boolean) => { controller.setReplaceExisting(replace) },
      previewImport: () => controller.previewImport(),
      previewDelete: (cardId: string) => controller.previewDelete(cardId),
      selectProposal: (item: PersonaCardProposalView) => { controller.selectProposal(item) },
      confirmProposal: () => controller.confirmProposal(),
      cancelProposal: () => controller.cancelProposal(),
      dismissProposal: () => { controller.dismissProposal() },
      reload: () => controller.reload(),
    }
    render(<PersonaImportSection actions={actions} useSnapshot={useSnapshot} t={key => enPersonaImport[key]} />)
    await waitFor(() => { expect(screen.getByText(/carol/u)).toBeTruthy() })
    const deleteButtons = screen.getAllByRole('button', { name: enPersonaImport.deleteCard })
    fireEvent.click(deleteButtons[0] as HTMLButtonElement)
    await waitFor(() => { expect(w.previewPersonaCardDelete).toHaveBeenCalledWith({ cardId: 'alice' }) })
    expect(screen.getByRole('button', { name: enPersonaImport.confirmDelete })).toBeTruthy()
    expect(w.installPersonaCardProposal).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: enPersonaImport.confirmDelete }))
    await waitFor(() => { expect(w.approvePersonaCardProposal).toHaveBeenCalledTimes(1) })
    await waitFor(() => { expect(w.installPersonaCardProposal).toHaveBeenCalledTimes(1) })
  })
})
