/**
 * Built-in catalog section for self-developed FWK plugin bundles on the Plugins page.
 *
 * The section uses the same `ctx.pluginSections` workspace mechanism as the official connectors:
 * installed entries are claimed through `ownedPackages` and open the standard bundle detail page
 * (switch and Remove); a missing entry opens an install view whose Install action starts the
 * existing install dialog with the local tarball target offered by the running Host.
 */
import { useEffect, type ReactNode } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { PluginManagerLocaleKey } from './locales.ts'
import type { PluginManagerState } from './manager-store.ts'
import type { PluginSectionEntry, PluginSectionSnapshot } from './slot-contract.ts'

/** The section id registered into `ctx.pluginSections` and `plugins.section.detail`. */
export const BUNDLED_PLUGIN_SECTION = 'fwk-plugins'

/** The self-developed bundle this first catalog exposes. */
export const BUNDLED_PLUGIN_PACKAGE = '@deepseek-ai/dsh-uitstalie-models'

/** Minimal face the section detail needs from the page controller. */
export interface BundledPluginDetailFace {
  readonly hooks: { readonly pluginManager: SnapshotStore<PluginManagerState> }
  readonly ensure: () => void
  readonly resolveText: (text: string | { readonly en: string; readonly [locale: string]: string }) => string
}

/** Options needed to build the observable catalog section. */
export interface BundledPluginCatalogOptions {
  readonly t: (key: PluginManagerLocaleKey) => string
  readonly resolveText: (text: string | { readonly en: string; readonly [locale: string]: string }) => string
  readonly hook: SnapshotStore<PluginManagerState>
}

/**
 * Build the FWK section observable from the page controller's bundle snapshot.
 * @param options - translator, localized-text resolver, and the shared bundle snapshot store.
 * @returns Section snapshot source for `ctx.pluginSections.register`.
 */
export function createBundledPluginSectionSource(options: BundledPluginCatalogOptions): HostObservable<PluginSectionSnapshot> {
  let cached: PluginSectionSnapshot | undefined
  let dirty = true
  const listeners = new Set<() => void>()
  const notify = (): void => {
    dirty = true
    for (const listener of [...listeners]) listener()
  }
  const build = (): PluginSectionSnapshot => {
    const state = options.hook.getSnapshot()
    const pkg = state.packages.find(item => item.name === BUNDLED_PLUGIN_PACKAGE)
    const title = pkg?.meta?.title === undefined ? BUNDLED_PLUGIN_PACKAGE : options.resolveText(pkg.meta.title)
    const entries: PluginSectionEntry[] = [{
      id: 'models',
      label: title,
      packageName: BUNDLED_PLUGIN_PACKAGE,
      enabled: pkg?.enabled === true,
      ...pkg?.meta?.icon === undefined ? {} : { iconSrc: pkg.meta.icon },
    }]
    return {
      label: options.t('fwkPluginsSection'),
      entries,
      ownedPackages: [BUNDLED_PLUGIN_PACKAGE],
    }
  }
  return {
    getSnapshot: () => {
      if (dirty || cached === undefined) { cached = build(); dirty = false }
      return cached
    },
    subscribe: (listener) => {
      listeners.add(listener)
      const off = options.hook.subscribe(notify)
      return () => {
        listeners.delete(listener)
        off()
      }
    },
  }
}

/** Props of the catalog detail renderer. */
export type BundledPluginDetailProps = PropsRuntime<'plugins.section.detail'> & PropsRenderFactories
  & PropsLocale<'pluginManager'> & InjectFace<BundledPluginDetailFace>

/**
 * Detail view for a missing self-developed bundle entry.
 * @param props - selected entry, factory renderer, locale translator, and catalog face.
 * @returns The shared plugin detail shell with the Install action, or null for an unknown entry.
 */
export function BundledPluginCatalogDetail(props: BundledPluginDetailProps): ReactNode {
  const { entryId, renderFactorySlot, t, usePluginManager, ensure, resolveText } = props
  const state = usePluginManager(value => value)
  if (entryId !== 'models') return null
  const pkg = state.packages.find(item => item.name === BUNDLED_PLUGIN_PACKAGE)
  const title = pkg?.meta?.title === undefined ? BUNDLED_PLUGIN_PACKAGE : resolveText(pkg.meta.title)
  const description = pkg?.meta?.description === undefined ? undefined : resolveText(pkg.meta.description)
  useEffect(() => { ensure() }, [ensure])
  const target = pkg?.installTarget
  return renderFactorySlot('plugins.detail.shell', {
    ...pkg?.meta?.icon === undefined ? {} : { iconSrc: pkg.meta.icon },
    title,
    statusTag: t('statusNotInstalled'),
    ...description === undefined ? {} : { description },
    ...pkg?.error === undefined ? {} : { notice: { message: pkg.error.diagnostic ?? pkg.error.code } },
    ...target === undefined ? {} : {
      primaryAction: {
        label: t('unifiedInstallPlugin'),
        ariaLabel: t('unifiedInstallPlugin'),
        icon: 'install' as const,
        onClick: () => { props.install({ spec: target.spec, title, version: target.version }) },
      },
    },
  })
}
