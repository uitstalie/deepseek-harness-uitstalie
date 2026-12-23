// @vitest-environment jsdom
/**
 * The capability list: the settings section it registers, and what it renders
 * from `remote.dafeiyu` plus the organizer's settings namespace.
 *
 * The registration case boots the real plugin against the slot registry and a
 * scripted Remote face; the rendering cases drive the component with a
 * controller over the same scripted face, so a state badge, a gate switch and
 * a provider link are asserted as the reader sees them.
 */

import { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { StoredEntry } from '@deepseek-ai/dsh-client-ui-slots/client'
import { TestRemote } from '@deepseek-ai/dsh-client-test-runtime'
import type { CapabilityStatus } from '@deepseek-ai/dsh-dafeiyu/types'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useMemo, useSyncExternalStore } from 'react'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import {
  CapabilitiesSection, type CapabilitiesSectionInjected,
} from '../src/client/CapabilitiesSection.tsx'
import { CoreBundlePage } from '../src/client/CoreBundlePage.tsx'
import { apply, inject } from '../src/client/index.ts'
import { providerBundleForSection } from '../src/client/provider-navigation.ts'
import { CapabilityStore, type CapabilityGate, type CapabilityWire } from '../src/client/store.ts'

afterEach(cleanup)

/** Copy stub: the cases assert dictionary keys, never localized sentences. */
const t = (key: string): string => key

/** Entries the scripted organizer answers, covering every public state. */
const ENTRIES: CapabilityStatus[] = [
  {
    id: 'memory',
    present: true,
    enabled: true,
    state: 'active',
    label: 'Memory',
    description: 'Session summaries',
  },
  {
    id: 'jira',
    present: true,
    enabled: false,
    state: 'disabled',
    label: 'Jira',
    description: 'Workspace issue ledger',
    settings: { sectionId: 'memory', order: 200 },
  },
  {
    id: 'ghost',
    present: false,
    enabled: true,
    state: 'missing',
  },
]

/** A scripted Remote face whose entries the gate mutation may replace. */
function wire(initial: CapabilityStatus[] = ENTRIES): {
  readonly remote: CapabilityWire
  readonly set: (next: CapabilityStatus[]) => void
} {
  let entries = [...initial]
  return {
    remote: { status: async () => ({ ok: true as const, value: entries }) },
    set: (next) => { entries = next },
  }
}

/** The inject face a registration stored, read back through the slot's type-erased seat. */
function isCapabilitiesSectionInjected(face: unknown): face is CapabilitiesSectionInjected {
  if (typeof face !== 'object' || face === null) return false
  const record = face as Record<string, unknown>
  const hooks = record['hooks']
  const actions = record['actions']
  return hooks !== null && typeof hooks === 'object'
    && actions !== null && typeof actions === 'object'
    && typeof record['t'] === 'function'
    && typeof record['activate'] === 'function'
}

function injectFaceOf(entry: StoredEntry | undefined): CapabilitiesSectionInjected {
  const face = entry?.inject?.()
  if (!isCapabilitiesSectionInjected(face)) {
    throw new Error('expected the capability list section to inject its page face')
  }
  return face
}

/** A gate stub recording every mutation. */
function gate(answer: (ops: readonly { op: string; path: readonly string[]; value?: unknown }[]) => boolean = () => true): {
  readonly gate: CapabilityGate
  readonly calls: Array<readonly { op: string; path: readonly string[]; value?: unknown }[]>
} {
  const calls: Array<readonly { op: string; path: readonly string[]; value?: unknown }[]> = []
  return {
    calls,
    gate: {
      mutate: async (ops) => {
        calls.push(ops)
        return answer(ops)
      },
    },
  }
}

/**
 * Render the page over one controller.
 * @param controller - the page controller to drive.
 * @param copy - the page's copy stub.
 * @param openProvider - the plugin-page navigation callback, when the case exercises it.
 */
function mountPage(
  controller: CapabilityStore,
  copy: (key: string) => string = t,
  openProvider?: (id: string) => void,
): void {
  function Harness() {
    const subscribe = useMemo(() => (listener: () => void) => controller.store.subscribe(listener), [])
    const useSnapshot = useMemo(
      () => <T,>(selector: (snapshot: ReturnType<typeof controller.store.getSnapshot>) => T): T =>
        selector(useSyncExternalStore(subscribe, () => controller.store.getSnapshot())),
      [subscribe],
    )
    return (
      <CapabilitiesSection
        actions={{ load: () => controller.load(), setEnabled: (id, enabled) => controller.setEnabled(id, enabled) }}
        activate={() => { void controller.load() }}
        useSnapshot={useSnapshot}
        t={copy}
        {...openProvider === undefined ? {} : { openProvider }}
      />
    )
  }
  render(<Harness />)
}

/** Mount the plugin on a context whose Remote and config forms are scripted. */
async function mountPlugin(remote: CapabilityWire, form: CapabilityGate) {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(SlotRegistry).await()
  const locale = new LocaleRuntime(ctx)
  locale.setLocale('zh')
  ctx.provide('locale', locale)
  ctx.provide('configForms', { get: () => form } as never)
  new TestRemote(ctx, { dafeiyu: remote })
  const slots = ctx.get('slots') as SlotRegistry
  const navigation = { openBundle: vi.fn(), openItem: vi.fn(), openList: vi.fn(), openSection: vi.fn() }
  ctx.provide('pluginNavigation', navigation)
  slots.register({ name: 'root', children: { 'plugins.bundle.config': { kind: 'keyed', scope: 'root' } } } as never, () => null)
  return { ctx, slots, navigation }
}

it('registers the merged FWK core plugin page with its .dsh child slot and withdraws it with the fiber', async () => {
  const { ctx, slots, navigation } = await mountPlugin(wire().remote, gate().gate)

  const fiber = await ctx.plugin({ inject: [...inject], apply }).await()

  const [entry] = slots.entries('plugins.bundle.config')
  expect(entry?.options.key).toBe('@deepseek-ai/dsh-uitstalie-fwk-core')
  expect(entry?.component).toBe(CoreBundlePage)
  const injected = injectFaceOf(entry)
  expect(injected.t('title')).toBe('能力')
  expect(injected.hooks.snapshot.getSnapshot().status).toBe('idle')
  injected.openProvider('memory')
  expect(navigation.openBundle).toHaveBeenCalledWith('@deepseek-ai/dsh-uitstalie-memory')
  injected.openProvider('token-calculator')
  expect(navigation.openBundle).toHaveBeenCalledWith('@deepseek-ai/dsh-uitstalie-token-calculator')

  await fiber.dispose()
  expect(slots.entries('plugins.bundle.config')).toEqual([])
})

it('maps the token-calculator capability section to the token calculator bundle page', () => {
  expect(providerBundleForSection('token-calculator')).toBe('@deepseek-ai/dsh-uitstalie-token-calculator')
})

it('maps the memory capability section to the memory bundle page', () => {
  expect(providerBundleForSection('memory')).toBe('@deepseek-ai/dsh-uitstalie-memory')
})

it('maps writing-lint section ids to the writing lint bundle page', () => {
  expect(providerBundleForSection('writing-lint')).toBe('@deepseek-ai/dsh-uitstalie-writing-lint')
  expect(providerBundleForSection('tool-writing-lint')).toBe('@deepseek-ai/dsh-uitstalie-writing-lint')
})

it('maps legacy workspace provider section ids to the workspace bundle page', () => {
  expect(providerBundleForSection('workspace')).toBe('@deepseek-ai/dsh-uitstalie-workspace')
  expect(providerBundleForSection('workspace-tools')).toBe('@deepseek-ai/dsh-uitstalie-workspace')
})

it('lists every capability with its state and description', async () => {
  mountPage(new CapabilityStore(wire().remote, gate().gate))

  await waitFor(() => { expect(screen.getByText('Memory')).toBeDefined() })
  expect(screen.getByText('Session summaries')).toBeDefined()
  expect(screen.getByText('Jira')).toBeDefined()
  expect(screen.getByText('Workspace issue ledger')).toBeDefined()
  // A provider without a label falls back to its id; a missing one shows the note.
  expect(screen.getByText('ghost')).toBeDefined()
  expect(screen.getByText('missingNote')).toBeDefined()
  // Three switches: two present capabilities, one missing (disabled).
  const switches = screen.getAllByRole('switch')
  expect(switches).toHaveLength(3)
  expect(switches[0]?.getAttribute('aria-checked')).toBe('true')
  expect(switches[1]?.getAttribute('aria-checked')).toBe('false')
  expect(switches[2]?.hasAttribute('disabled')).toBe(true)
})

it('writes the organizer gate and shows the state the host reconciled to', async () => {
  const scripted = wire()
  const scriptedGate = gate((ops) => {
    const value = ops[0]?.value === true
    const state = value ? 'active' : 'disabled'
    scripted.set(ENTRIES.map(entry => entry.id === 'jira'
      ? { ...entry, enabled: value, state }
      : entry))
    return true
  })
  mountPage(new CapabilityStore(scripted.remote, scriptedGate.gate))

  const switches = await screen.findAllByRole('switch')
  fireEvent.click(switches[1]!)

  await waitFor(() => {
    expect(scriptedGate.calls).toEqual([[{
      op: 'set',
      path: ['capabilities', 'jira', 'enabled'],
      value: true,
    }]])
  })
  await waitFor(() => { expect(screen.getAllByRole('switch')[1]?.getAttribute('aria-checked')).toBe('true') })
})

it('opens the provider\'s plugin page through plugin navigation', async () => {
  const openProvider = vi.fn()
  mountPage(new CapabilityStore(wire().remote, gate().gate), t, openProvider)

  fireEvent.click(await screen.findByRole('button', { name: 'openPlugin' }))
  expect(openProvider).toHaveBeenCalledWith('memory')
})

it('reports a refused switch and leaves the gate untouched', async () => {
  mountPage(new CapabilityStore(wire().remote, gate(() => false).gate))

  const switches = await screen.findAllByRole('switch')
  fireEvent.click(switches[1]!)

  await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('updateRefused') })
  expect(screen.getAllByRole('switch')[1]?.getAttribute('aria-checked')).toBe('false')
})

it('reports a failed list read and retries it', async () => {
  let failing = true
  const remote: CapabilityWire = {
    status: async () => failing
      ? {
        ok: false as const,
        error: new RemoteError('gateway/internal', 'the organizer is not mounted', {}),
      }
      : { ok: true as const, value: ENTRIES },
  }
  mountPage(new CapabilityStore(remote, gate().gate), key => key === 'failed' ? 'failed: {message}' : key)

  await waitFor(() => {
    expect(screen.getByRole('alert').textContent).toContain('the organizer is not mounted')
  })

  failing = false
  fireEvent.click(screen.getByRole('button', { name: 'retry' }))
  await waitFor(() => { expect(screen.getByText('Memory')).toBeDefined() })
})
