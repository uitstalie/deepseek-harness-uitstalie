// @vitest-environment jsdom
/**
 * The overlay assembled from the real web roster. Each case hands the row an
 * explicit config through `provide` (the composition declares none), so the
 * spec covers activation, the insertion point, withdrawal, the shadowing
 * priority of a takeover, and the idle default.
 */
import { describe, expect } from 'vitest'
import { createClientTest, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import { apply as applyOverlay } from '../src/client/index.ts'
import type { CommonViewConfig } from '../src/config.ts'

/** The roster row this package occupies. */
const SELF = '@deepseek-ai/dsh-client-common-view'

/** The adopted view's list cell. */
const SLOT = 'sidebar.workspaces.session.row.action'

/** Item ids the cell holds, in the ledger's render order. */
const idsIn = (c: { ctx: { slots: { entries(name: string): readonly { options: { id?: string } }[] } } }): (string | undefined)[] =>
  c.ctx.slots.entries(SLOT).map(entry => entry.options.id)

/** Item ids paired with their shadowing priority, in the ledger's render order. */
const cellIn = (
  c: { ctx: { slots: { entries(name: string): readonly { options: { id?: string; priority?: number } }[] } } },
): (string | number | undefined)[][] =>
  c.ctx.slots.entries(SLOT).map(entry => [entry.options.id, entry.options.priority ?? 0])

/** The whole roster's first boot pays the cold module transform of every plugin package. */
const BOOT_TIMEOUT_MS = 60_000

/**
 * A harness whose row carries `config`.
 * @param config - the overlay config the row receives.
 * @returns the harness `it`.
 */
function overlayTest(config: Partial<CommonViewConfig>) {
  return createClientTest({
    roster: webApp,
    provide: {
      [SELF]: {
        // The replacement keeps the plugin's own `inject` declaration: without
        // it the fiber has no `ctx.locale` and the row fails to activate.
        inject: ['slots', 'locale'],
        apply: (ctx) => { applyOverlay(ctx, config) },
      },
    },
  })
}

describe('common-view overlay on the assembled web roster', () => {
  const itMarker = overlayTest({ sessionRowAction: true })

  itMarker('activates and inserts its marker between the native archive and pin items', async ({ start }) => {
    const c = await start()
    expect(idsIn(c)).toEqual(['archive', 'tool-dsh-store-rules', 'common-view-marker', 'pin'])
  }, BOOT_TIMEOUT_MS)

  itMarker('withdraws the marker and leaves the native items untouched', async ({ start }) => {
    const c = await start()
    await c.unload(SELF)
    await c.flush()
    expect(idsIn(c)).toEqual(['archive', 'tool-dsh-store-rules', 'pin'])
  }, BOOT_TIMEOUT_MS)

  describe('with the takeover enabled', () => {
    const itTakeover = overlayTest({ takeoverArchive: true })

    itTakeover('shadows the archive item at a lower priority than the native one', async ({ start }) => {
      const c = await start()
      expect(cellIn(c)).toEqual([
        ['archive', -1],
        ['archive', 0],
        ['tool-dsh-store-rules', 0],
        ['pin', 0],
      ])
    }, BOOT_TIMEOUT_MS)
  })

  describe('with nothing enabled', () => {
    const itIdle = overlayTest({ scaffold: false, sessionRowAction: false, takeoverArchive: false })

    itIdle('contributes nothing, so the cell keeps exactly its native items', async ({ start }) => {
      const c = await start()
      expect(idsIn(c)).toEqual(['archive', 'tool-dsh-store-rules', 'pin'])
    }, BOOT_TIMEOUT_MS)

    itIdle('mounts no scaffold in the frame-wide floating layer', async ({ start }) => {
      const c = await start()
      expect(c.ctx.slots.entries('shell.overlay').map(entry => entry.options.id)).not.toContain('common-view-scaffold')
    }, BOOT_TIMEOUT_MS)
  })

  describe('with the scaffold enabled', () => {
    const itScaffold = overlayTest({ scaffold: true })

    itScaffold('mounts the frame scaffold in the frame-wide floating layer', async ({ start }) => {
      const c = await start()
      const scaffold = c.ctx.slots.entries('shell.overlay').find(entry => entry.options.id === 'common-view-scaffold')
      expect(scaffold).toBeDefined()
      const injected = (scaffold?.inject as () => { sidebarWidth: string; topHeight: string })()
      expect(injected.sidebarWidth).toBe('280px')
      expect(injected.topHeight).toBe('44px')
    }, BOOT_TIMEOUT_MS)

    itScaffold('withdraws the scaffold when the plugin unloads', async ({ start }) => {
      const c = await start()
      await c.unload(SELF)
      await c.flush()
      expect(c.ctx.slots.entries('shell.overlay').map(entry => entry.options.id)).not.toContain('common-view-scaffold')
    }, BOOT_TIMEOUT_MS)
  })
})
