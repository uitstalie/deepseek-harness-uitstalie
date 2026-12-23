// @vitest-environment jsdom
/**
 * The built-in FWK catalog section lists every self-developed bundle, claims installed packages
 * for the standard bundle page, and resolves each missing entry's offline metadata.
 */

import { describe, expect, it } from 'vitest'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { BUNDLED_PLUGIN_CATALOG, createBundledPluginSectionSource } from '../src/client/bundled-plugin-catalog.tsx'
import type { PluginManagerState, PackageView } from '../src/client/manager-store.ts'

function pkg(name: string, title: string, overrides: Partial<PackageView> = {}): PackageView {
  return {
    name, official: false, bundled: true, availability: 'missing',
    installed: false, optional: false, removable: false, enabled: false, rows: [],
    meta: { title: { en: title, zh: title }, description: { en: `${title} description` }, icon: 'data:image/svg+xml;base64,PHN2Zy8+' },
    ...overrides,
  }
}

function storeOf(packages: readonly PackageView[]): SnapshotStore<PluginManagerState> {
  return createSnapshotStore<PluginManagerState>({ packages, status: 'ready' } as never)
}

describe('bundled plugin FWK section', () => {
  it('lists models, fwk-core, token-calculator, and home-backup as owned catalog entries with offline metadata', () => {
    expect(BUNDLED_PLUGIN_CATALOG.map(bundle => bundle.packageName)).toEqual([
      '@deepseek-ai/dsh-uitstalie-models',
      '@deepseek-ai/dsh-uitstalie-fwk-core',
      '@deepseek-ai/dsh-uitstalie-token-calculator',
      '@deepseek-ai/dsh-uitstalie-home-backup',
    ])
    const source = createBundledPluginSectionSource({
      t: key => key === 'fwkPluginsSection' ? 'FWK plugins' : key,
      resolveText: text => typeof text === 'string' ? text : text.en,
      hook: storeOf([
        pkg('@deepseek-ai/dsh-uitstalie-models', 'FWK models'),
        pkg('@deepseek-ai/dsh-uitstalie-fwk-core', 'FWK core', { installed: true, enabled: true, availability: 'profile' }),
        pkg('@deepseek-ai/dsh-uitstalie-token-calculator', 'Token calculator'),
        pkg('@deepseek-ai/dsh-uitstalie-home-backup', 'Home backup', { installed: true, enabled: true, availability: 'profile' }),
      ]),
    })
    expect(source.getSnapshot()).toMatchObject({
      label: 'FWK plugins',
      ownedPackages: [
        '@deepseek-ai/dsh-uitstalie-models',
        '@deepseek-ai/dsh-uitstalie-fwk-core',
        '@deepseek-ai/dsh-uitstalie-token-calculator',
        '@deepseek-ai/dsh-uitstalie-home-backup',
      ],
      entries: [
        { id: 'models', label: 'FWK models', packageName: '@deepseek-ai/dsh-uitstalie-models', enabled: false },
        { id: 'fwk-core', label: 'FWK core', packageName: '@deepseek-ai/dsh-uitstalie-fwk-core', enabled: true },
        { id: 'token-calculator', label: 'Token calculator', packageName: '@deepseek-ai/dsh-uitstalie-token-calculator', enabled: false },
        { id: 'home-backup', label: 'Home backup', packageName: '@deepseek-ai/dsh-uitstalie-home-backup', enabled: true },
      ],
    })
  })

  it('falls back to the package name before metadata arrives', () => {
    const source = createBundledPluginSectionSource({
      t: key => key,
      resolveText: text => typeof text === 'string' ? text : text.en,
      hook: storeOf([]),
    })
    expect(source.getSnapshot().entries.map(entry => entry.label)).toEqual([
      '@deepseek-ai/dsh-uitstalie-models',
      '@deepseek-ai/dsh-uitstalie-fwk-core',
      '@deepseek-ai/dsh-uitstalie-token-calculator',
      '@deepseek-ai/dsh-uitstalie-home-backup',
    ])
  })
})
