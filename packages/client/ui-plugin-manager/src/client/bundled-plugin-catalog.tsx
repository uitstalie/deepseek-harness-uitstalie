/**
 * Built-in catalog sections for self-developed FWK and Dafeiyu plugin bundles on the Plugins page.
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

/** The section id registered for the Dafeiyu family's self-developed bundles. */
export const DAFEIYU_BUNDLED_PLUGIN_SECTION = 'dafeiyu-plugins'

/** One static catalog entry naming a self-developed bundle. */
export interface BundledPluginCatalogEntry {
  readonly id: string
  readonly packageName: string
}

/** Self-developed built-in bundles exposed by the FWK catalog section, in display order. */
export const BUNDLED_PLUGIN_CATALOG = [
  { id: 'models', packageName: '@deepseek-ai/dsh-uitstalie-models' },
  { id: 'fwk-core', packageName: '@deepseek-ai/dsh-uitstalie-fwk-core' },
  { id: 'token-calculator', packageName: '@deepseek-ai/dsh-uitstalie-token-calculator' },
  { id: 'home-backup', packageName: '@deepseek-ai/dsh-uitstalie-home-backup' },
  { id: 'writing-lint', packageName: '@deepseek-ai/dsh-uitstalie-writing-lint' },
  { id: 'workspace', packageName: '@deepseek-ai/dsh-uitstalie-workspace' },
] as const satisfies readonly BundledPluginCatalogEntry[]

/** Self-developed built-in bundles exposed by the Dafeiyu catalog section, in display order. */
export const DAFEIYU_BUNDLED_PLUGIN_CATALOG = [
  { id: 'memory', packageName: '@deepseek-ai/dsh-uitstalie-memory' },
  { id: 'personality', packageName: '@deepseek-ai/dsh-uitstalie-personality' },
] as const satisfies readonly BundledPluginCatalogEntry[]

/** Every catalog entry across the self-developed family sections. */
export const ALL_BUNDLED_PLUGIN_CATALOG: readonly BundledPluginCatalogEntry[] = [
  ...BUNDLED_PLUGIN_CATALOG,
  ...DAFEIYU_BUNDLED_PLUGIN_CATALOG,
]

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
  /** Entries rendered by this section; defaults to the FWK catalog. */
  readonly catalog?: readonly BundledPluginCatalogEntry[]
  /** Locale key naming this section; defaults to `fwkPluginsSection`. */
  readonly labelKey?: PluginManagerLocaleKey
}

/**
 * Build a catalog section observable from the page controller's bundle snapshot.
 * @param options - translator, localized-text resolver, and the shared bundle snapshot store.
 * @returns Section snapshot source for `ctx.pluginSections.register`.
 */
export function createBundledPluginSectionSource(options: BundledPluginCatalogOptions): HostObservable<PluginSectionSnapshot> {
  const catalog = options.catalog ?? BUNDLED_PLUGIN_CATALOG
  let cached: PluginSectionSnapshot | undefined
  let dirty = true
  const listeners = new Set<() => void>()
  const notify = (): void => {
    dirty = true
    for (const listener of [...listeners]) listener()
  }
  const build = (): PluginSectionSnapshot => {
    const state = options.hook.getSnapshot()
    const entries: PluginSectionEntry[] = catalog.map((bundle) => {
      const pkg = state.packages.find(item => item.name === bundle.packageName)
      const title = pkg?.meta?.title === undefined ? bundle.packageName : options.resolveText(pkg.meta.title)
      return {
        id: bundle.id,
        label: title,
        packageName: bundle.packageName,
        enabled: pkg?.enabled === true,
        ...pkg?.meta?.icon === undefined ? {} : { iconSrc: pkg.meta.icon },
      }
    })
    return {
      label: options.t(options.labelKey ?? 'fwkPluginsSection'),
      entries,
      ownedPackages: catalog.map(bundle => bundle.packageName),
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
  const catalogEntry = ALL_BUNDLED_PLUGIN_CATALOG.find(bundle => bundle.id === entryId)
  if (catalogEntry === undefined) return null
  const pkg = state.packages.find(item => item.name === catalogEntry.packageName)
  const title = pkg?.meta?.title === undefined ? catalogEntry.packageName : resolveText(pkg.meta.title)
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
