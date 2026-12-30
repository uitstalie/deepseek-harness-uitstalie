// @vitest-environment jsdom
/**
 * The FWK core page is an empty configuration shell: it registers no child
 * slot, capability list, status list, switch, or organizer configuration.
 */
import { Context } from '@deepseek-ai/cordis'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, onTestFinished } from 'vitest'
import { CoreBundlePage } from '../src/client/CoreBundlePage.tsx'
import { apply, inject } from '../src/client/index.ts'

afterEach(cleanup)

/** Mount the browser plugin on a slot registry with the bundle-page seat. */
async function mountPlugin(): Promise<{ slots: SlotRegistry }> {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(SlotRegistry).await()
  ctx.provide('locale', {
    register: () => () => {},
    bind: () => (key: string) => key,
    resolveText: (text: unknown) => typeof text === 'string' ? text : (text as { en: string }).en,
  } as never)
  const slots = ctx.get('slots') as SlotRegistry
  slots.register({ name: 'root', children: { 'plugins.bundle.config': { kind: 'keyed', scope: 'root' } } } as never, () => null)
  await ctx.plugin({ inject: [...inject], apply }).await()
  return { slots }
}

it('registers only the FWK core page shell and withdraws it with the fiber', async () => {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(SlotRegistry).await()
  ctx.provide('locale', {
    register: () => () => {},
    bind: () => (key: string) => key,
    resolveText: (text: unknown) => typeof text === 'string' ? text : (text as { en: string }).en,
  } as never)
  const slots = ctx.get('slots') as SlotRegistry
  slots.register({ name: 'root', children: { 'plugins.bundle.config': { kind: 'keyed', scope: 'root' } } } as never, () => null)

  const fiber = await ctx.plugin({ inject: [...inject], apply }).await()
  const [entry] = slots.entries('plugins.bundle.config')
  expect(entry?.options.key).toBe('@deepseek-ai/dsh-uitstalie-fwk-core')
  expect(entry?.component).toBe(CoreBundlePage)
  expect(entry?.inject).toBeUndefined()
  expect(entry?.options !== undefined && 'children' in entry.options).toBe(false)

  await fiber.dispose()
  expect(slots.entries('plugins.bundle.config')).toEqual([])
})

it('renders the empty page shell without any child slot, capability list, or switch', () => {
  render(CoreBundlePage({
    view: 'page',
    renderSlot: () => null,
  } as never))
  expect(screen.queryByTestId('dsh-section')).toBeNull()
  expect(screen.queryByRole('switch')).toBeNull()
  expect(screen.queryByRole('list')).toBeNull()
  expect(document.body.textContent).not.toMatch(/capabilit/iu)
})

it('exposes no capability status store or gate writer in the package entry', async () => {
  await mountPlugin()
  const client = await import('../src/client/index.ts')
  expect(Object.keys(client).sort()).toEqual(['apply', 'inject', 'name'])
})
