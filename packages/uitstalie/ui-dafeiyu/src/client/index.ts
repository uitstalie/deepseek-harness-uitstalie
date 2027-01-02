/**
 * FWK and Dafeiyu catalog sections on the Plugins page.
 * @module @deepseek-ai/dsh-client-ui-dafeiyu/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls `plugins.section.detail` declarations.
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import {
  BUNDLED_PLUGIN_CATALOG, BUNDLED_PLUGIN_SECTION, DAFEIYU_BUNDLED_PLUGIN_CATALOG, DAFEIYU_BUNDLED_PLUGIN_SECTION,
  BundledPluginCatalogDetail, createBundledPluginSectionSource, type BundledPluginDetailFace,
} from './bundled-plugin-catalog.tsx'
import { de, en, es, fr, ja, pt, ru, zh, type UiDafeiyuLocaleKey } from './locales.ts'

export type { BundledPluginCatalogEntry, BundledPluginDetailFace } from './bundled-plugin-catalog.tsx'
export type { UiDafeiyuLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Plugins-page catalog section copy owned by this plugin. */
    'uiDafeiyu': UiDafeiyuLocaleKey
  }
}

/** Locale namespace of this plugin's catalog copy. */
const NS = 'uiDafeiyu'

/** This package's plugin name. */
export const name = 'ui-dafeiyu'

/** Required services: the catalog sections read slots, locale, and the Plugins page snapshot. */
export const inject = ['slots', 'locale']

/**
 * Register the FWK and Dafeiyu Plugins-page catalog sections.
 * @param ctx - browser plugin context carrying the slot registry and locale service.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-dafeiyu: copy dictionaries')
  const t = ctx.locale.bind(NS)
  ctx.inject(['pluginSections', 'pluginPackages'], (scope) => {
    const resolveText = (text: string | { readonly en: string; readonly [locale: string]: string }): string =>
      ctx.locale.resolveText(text)
    const sections = [
      { id: BUNDLED_PLUGIN_SECTION, order: -10, catalog: BUNDLED_PLUGIN_CATALOG, label: t('fwkPluginsSection') },
      { id: DAFEIYU_BUNDLED_PLUGIN_SECTION, order: -9, catalog: DAFEIYU_BUNDLED_PLUGIN_CATALOG, label: t('dafeiyuPluginsSection') },
    ] as const
    for (const section of sections) {
      const source = createBundledPluginSectionSource({
        label: section.label,
        hook: scope.pluginPackages.hooks.pluginManager,
        resolveText,
        catalog: section.catalog,
      })
      scope.effect(
        () => scope.pluginSections.register({ id: section.id, order: section.order, source }),
        `ui-dafeiyu: ${section.id}`,
      )
      const face: BundledPluginDetailFace = {
        hooks: { pluginManager: scope.pluginPackages.hooks.pluginManager },
        ensure: () => { scope.pluginPackages.ensure() },
        resolveText,
        catalog: section.catalog,
      }
      scope.slots.inject('plugins.section.detail', () => scope.slots.register({
        name: 'plugins.section.detail',
        key: section.id,
        locale: NS,
        inject: () => face,
      }, BundledPluginCatalogDetail))
    }
  })
}
