/**
 * `.dsh` browser half: mounts the store's read-only Remote namespace, registers one occupant of
 * the session menu item seat, and contributes the `.dsh` rules and store settings section to
 * the FWK core plugin page.
 *
 * The Remote entry is mounted here rather than declared in `inject`: the
 * namespace exists only after this apply's own `$mount`, so a module-level
 * requirement would wait forever on a service only this plugin can provide. The
 * inner `ctx.inject` waits for it after the mount.
 * @module @deepseek-ai/dsh-client-ui-tool-dsh-store/client
 */

import type { Context } from '@deepseek-ai/cordis'
// Type-only: pulls the session menu item seat declaration into this program.
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
// Type-only: pulls the locale service and namespace map into this program.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-dafeiyu/client'
// Type-only: pulls the ctx.remote merge and the ClientRemote method types.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
// Type-only: pulls the store's Remote boundary and error-code declarations.
import type {} from '@deepseek-ai/dsh-tool-dsh-store/types'
import storeRemote from '@deepseek-ai/dsh-tool-dsh-store/remote'
import { DshStoreSection, type DshStoreSectionInjected } from './DshStoreSection.tsx'
import { de as dshDe, en as dshEn, es as dshEs, fr as dshFr, ja as dshJa, pt as dshPt, ru as dshRu, zh as dshZh, type DshSectionKey } from './dsh-section-locales.ts'
import { SessionRulesMenuItem } from './RulesButton.tsx'
import type { RulesButtonInjected } from './RulesButton.tsx'
import { de, en, es, fr, ja, pt, ru, zh, type RulesKey } from './locales.ts'
import { DshStoreSettingsController, type StoreAtomRowConfig, type ToolDshStoreRowConfig } from './settings.ts'

export type { RulesButtonInjected, RulesButtonProps } from './RulesButton.tsx'
export type { RulesKey } from './locales.ts'
export type { DshSectionKey } from './dsh-section-locales.ts'
export type { DshStoreSettingsState } from './settings.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Sidebar rules button copy. */
    'sidebar.tool-dsh-store': RulesKey
    /** `.dsh` section copy on the FWK core plugin page. */
    'sidebar.tool-dsh-store.dsh': DshSectionKey
  }
}

export const name = 'ui-tool-dsh-store'
/** Slots, copy binding, and the Remote carrier; `remote.dshStore` arrives in the inner scope. */
export const inject = ['slots', 'locale', 'remote']

/** Locale namespace of this package's copy. */
const NS = 'sidebar.tool-dsh-store'

/** Locale namespace of the `.dsh` section copy. */
const NS_DSH = 'sidebar.tool-dsh-store.dsh'

/** The session menu item seat this plugin occupies. */
const SEAT = 'sidebar.workspaces.session.menu.item'

/**
 * Mount the rules Remote namespace and register the row button.
 * @param ctx - browser plugin context carrying slots, locale, and the Remote carrier.
 */
export async function apply(ctx: Context): Promise<void> {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-tool-dsh-store: copy dictionaries')
  ctx.effect(() => ctx.locale.register(NS_DSH, {
    zh: dshZh, en: dshEn, ja: dshJa, es: dshEs, fr: dshFr, de: dshDe, ru: dshRu, pt: dshPt,
  }), 'ui-tool-dsh-store: .dsh section copy dictionaries')
  const t = ctx.locale.bind(NS) as RulesButtonInjected['t']
  const tDsh = ctx.locale.bind(NS_DSH) as (key: DshSectionKey, params?: Record<string, string>) => string
  const mounted = ctx.get('remote.dshStore') === undefined ? await ctx.remote.$mount(storeRemote) : undefined

  if (mounted !== undefined) {
    ctx.effect(() => async () => { await mounted() }, 'ui-tool-dsh-store: remote mount')
  }
  ctx.inject(['slots', 'remote.dshStore'], (scoped) => {
    const forms = scoped.get('configForms')
    const settings = new DshStoreSettingsController(
      forms?.get<StoreAtomRowConfig>('store-atom'),
      forms?.get<ToolDshStoreRowConfig>('tool-dsh-store'),
    )
    scoped.effect(() => () => { settings.dispose() }, 'ui-tool-dsh-store: settings controller')
    scoped.slots.inject(SEAT, () => scoped.slots.register({
      name: SEAT,
      id: 'tool-dsh-store-rules',
      order: 100,
      inject: (): RulesButtonInjected => ({
        t,
        loadRules: workspaceId => scoped.remote.dshStore.listRules(workspaceId),
        loadRule: (workspaceId, path) => scoped.remote.dshStore.readRule(workspaceId, path),
      }),
    }, SessionRulesMenuItem))
    scoped.slots.inject('fwkCore.dsh', () => scoped.slots.register({
      name: 'fwkCore.dsh',
      inject: (): DshStoreSectionInjected => ({
        actions: {
          editEnsureRoot: (value) => { settings.editEnsureRoot(value) },
          editIndexRoot: (value) => { settings.editIndexRoot(value) },
          save: () => settings.save(),
          discard: () => { settings.discard() },
          loadRules: workspaceId => scoped.remote.dshStore.listRules(workspaceId),
          loadRule: (workspaceId, path) => scoped.remote.dshStore.readRule(
            workspaceId, path,
          ),
        },
        hooks: { snapshot: settings.store },
        t: tDsh,
      }),
    }, DshStoreSection))
  })
}
