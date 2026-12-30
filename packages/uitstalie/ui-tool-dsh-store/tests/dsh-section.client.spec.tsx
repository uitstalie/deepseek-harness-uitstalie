// @vitest-environment jsdom
/**
 * The `.dsh` section on the FWK core page: store settings render and save, and the rules browser
 * lists and reads one workspace's rules.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { DshStoreSection, type DshStoreSectionInjected } from '../src/client/DshStoreSection.tsx'
import type { DshStoreSettingsState } from '../src/client/settings.ts'
import { en } from '../src/client/dsh-section-locales.ts'

afterEach(cleanup)

const t = (key: keyof typeof en, params?: Record<string, string>): string =>
  params?.message === undefined ? key : `${key}:${params.message}`

function props(overrides: {
  state?: Partial<DshStoreSettingsState>
  workspaces?: { workspaceId: string; title: string }[]
  loadRules?: DshStoreSectionInjected['actions']['loadRules']
  loadRule?: DshStoreSectionInjected['actions']['loadRule']
} = {}) {
  const state: DshStoreSettingsState = {
    available: true, writable: true, ensureRoot: true, indexRoot: '', dirty: false, saving: false, failed: false,
    ...overrides.state,
  }
  const actions = {
    editEnsureRoot: vi.fn(),
    editIndexRoot: vi.fn(),
    save: vi.fn(async () => {}),
    discard: vi.fn(),
    loadRules: overrides.loadRules ?? vi.fn(async () => ({ ok: true as const, value: { root: '.dsh', entries: [{ path: 'rules/api.md', size: 12 }] } })),
    loadRule: overrides.loadRule ?? vi.fn(async () => ({ ok: true as const, value: { path: 'rules/api.md', text: 'Document public APIs.' } })),
  }
  const workspaces = overrides.workspaces ?? [{ workspaceId: 'ws-1', title: 'alpha' }]
  return {
    actions,
    props: {
      actions,
      t,
      useSnapshot: <T,>(selector: (value: DshStoreSettingsState) => T): T => selector(state),
      useWorkspaces: <T,>(selector: (value: { items: typeof workspaces }) => T): T => selector({ items: workspaces }),
    },
  }
}

describe('DshStoreSection', () => {
  it('edits staged store settings and saves through the action face', () => {
    const { actions, props: p } = props({ state: { dirty: true } })
    render(createElement(DshStoreSection, p as never))
    const checkbox = screen.getByRole('checkbox')
    fireEvent.click(checkbox)
    expect(actions.editEnsureRoot).toHaveBeenCalledWith(false)
    const input = screen.getByPlaceholderText('indexRootPlaceholder')
    fireEvent.change(input, { target: { value: 'D:/index' } })
    expect(actions.editIndexRoot).toHaveBeenCalledWith('D:/index')
    fireEvent.click(screen.getByRole('button', { name: 'save' }))
    expect(actions.save).toHaveBeenCalledTimes(1)
    expect(screen.getByText('settingsTitle')).toBeDefined()
  })

  it('lists workspace rules and reads the selected rule text', async () => {
    const { actions, props: p } = props()
    render(createElement(DshStoreSection, p as never))
    await waitFor(() => { expect(actions.loadRules).toHaveBeenCalledWith('ws-1') })
    fireEvent.click(await screen.findByRole('button', { name: 'rules/api.md' }))
    await waitFor(() => { expect(actions.loadRule).toHaveBeenCalledWith('ws-1', 'rules/api.md') })
    expect(await screen.findByText('Document public APIs.')).toBeDefined()
  })

  it('shows notices for unavailable settings, empty rules, and no workspaces', async () => {
    const unavailable = props({ state: { available: false, writable: false } })
    const view = render(createElement(DshStoreSection, unavailable.props as never))
    expect(screen.getAllByText('unavailable').length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: 'save' })).toBeNull()
    view.unmount()

    const empty = props({ loadRules: vi.fn(async () => ({ ok: true as const, value: { root: '.dsh', entries: [] } })) })
    render(createElement(DshStoreSection, empty.props as never))
    await waitFor(() => { expect(screen.getAllByText('rulesEmpty').length).toBeGreaterThan(0) })
    cleanup()

    const none = props({ workspaces: [] })
    render(createElement(DshStoreSection, none.props as never))
    expect(screen.getAllByText('rulesNoWorkspaces').length).toBeGreaterThan(0)
    expect(none.actions.loadRules).not.toHaveBeenCalled()
  })

  it('reports a failed rule read as an alert', async () => {
    const failed = props({
      loadRule: vi.fn(async () => ({ ok: false as const, error: new RemoteError('gateway/internal', 'gone', {}) })),
    })
    render(createElement(DshStoreSection, failed.props as never))
    fireEvent.click(await screen.findByRole('button', { name: 'rules/api.md' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('gone') })
  })
})
