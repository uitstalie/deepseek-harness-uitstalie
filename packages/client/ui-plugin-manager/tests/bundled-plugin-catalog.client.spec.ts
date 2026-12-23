// @vitest-environment jsdom
/**
 * The built-in FWK and Dafeiyu catalog sections list every self-developed bundle in its family,
 * claim installed packages for the standard bundle page, and resolve missing offline metadata.
 */

import { describe, expect, it } from 'vitest'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import {
  BUNDLED_PLUGIN_CATALOG, DAFEIYU_BUNDLED_PLUGIN_CATALOG, createBundledPluginSectionSource,
} from '../src/client/bundled-plugin-catalog.tsx'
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
  it('lists models, fwk-core, token-calculator, home-backup, writing-lint, and workspace as owned catalog entries with offline metadata', () => {
    expect(BUNDLED_PLUGIN_CATALOG.map(bundle => bundle.packageName)).toEqual([
      '@deepseek-ai/dsh-uitstalie-models',
      '@deepseek-ai/dsh-uitstalie-fwk-core',
      '@deepseek-ai/dsh-uitstalie-token-calculator',
      '@deepseek-ai/dsh-uitstalie-home-backup',
      '@deepseek-ai/dsh-uitstalie-writing-lint',
      '@deepseek-ai/dsh-uitstalie-workspace',
    ])
    const source = createBundledPluginSectionSource({
      t: key => key === 'fwkPluginsSection' ? 'FWK plugins' : key,
      resolveText: text => typeof text === 'string' ? text : text.en,
      hook: storeOf([
        pkg('@deepseek-ai/dsh-uitstalie-models', 'FWK models'),
        pkg('@deepseek-ai/dsh-uitstalie-fwk-core', 'FWK core', { installed: true, enabled: true, availability: 'profile' }),
        pkg('@deepseek-ai/dsh-uitstalie-token-calculator', 'Token calculator'),
        pkg('@deepseek-ai/dsh-uitstalie-home-backup', 'Home backup', { installed: true, enabled: true, availability: 'profile' }),
        pkg('@deepseek-ai/dsh-uitstalie-writing-lint', 'Writing lint', { installed: true, enabled: true, availability: 'profile' }),
        pkg('@deepseek-ai/dsh-uitstalie-workspace', 'Workspace'),
      ]),
    })
    expect(source.getSnapshot()).toMatchObject({
      label: 'FWK plugins',
      ownedPackages: [
        '@deepseek-ai/dsh-uitstalie-models',
        '@deepseek-ai/dsh-uitstalie-fwk-core',
        '@deepseek-ai/dsh-uitstalie-token-calculator',
        '@deepseek-ai/dsh-uitstalie-home-backup',
        '@deepseek-ai/dsh-uitstalie-writing-lint',
        '@deepseek-ai/dsh-uitstalie-workspace',
      ],
      entries: [
        { id: 'models', label: 'FWK models', packageName: '@deepseek-ai/dsh-uitstalie-models', enabled: false },
        { id: 'fwk-core', label: 'FWK core', packageName: '@deepseek-ai/dsh-uitstalie-fwk-core', enabled: true },
        { id: 'token-calculator', label: 'Token calculator', packageName: '@deepseek-ai/dsh-uitstalie-token-calculator', enabled: false },
        { id: 'home-backup', label: 'Home backup', packageName: '@deepseek-ai/dsh-uitstalie-home-backup', enabled: true },
        { id: 'writing-lint', label: 'Writing lint', packageName: '@deepseek-ai/dsh-uitstalie-writing-lint', enabled: true },
        { id: 'workspace', label: 'Workspace', packageName: '@deepseek-ai/dsh-uitstalie-workspace', enabled: false },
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
      '@deepseek-ai/dsh-uitstalie-writing-lint',
      '@deepseek-ai/dsh-uitstalie-workspace',
    ])
  })

  it('lists memory and personality in the Dafeiyu section and keeps every bundle owned by exactly one section', () => {
    expect(DAFEIYU_BUNDLED_PLUGIN_CATALOG).toEqual([
      { id: 'memory', packageName: '@deepseek-ai/dsh-uitstalie-memory' },
      { id: 'personality', packageName: '@deepseek-ai/dsh-uitstalie-personality' },
    ])
    const fwk: readonly string[] = BUNDLED_PLUGIN_CATALOG.map(bundle => bundle.packageName)
    const dafeiyu: readonly string[] = DAFEIYU_BUNDLED_PLUGIN_CATALOG.map(bundle => bundle.packageName)
    expect(dafeiyu).toEqual(['@deepseek-ai/dsh-uitstalie-memory', '@deepseek-ai/dsh-uitstalie-personality'])
    expect(fwk.filter(name => dafeiyu.includes(name))).toEqual([])
    expect(fwk).toContain('@deepseek-ai/dsh-uitstalie-writing-lint')
    expect(dafeiyu).not.toContain('@deepseek-ai/dsh-uitstalie-writing-lint')
    expect(new Set([...fwk, ...dafeiyu]).size).toBe(fwk.length + dafeiyu.length)
    const source = createBundledPluginSectionSource({
      t: key => key === 'dafeiyuPluginsSection' ? 'Dafeiyu plugins' : key,
      resolveText: text => typeof text === 'string' ? text : text.en,
      hook: storeOf([
        pkg('@deepseek-ai/dsh-uitstalie-memory', 'Memory'),
        pkg('@deepseek-ai/dsh-uitstalie-personality', 'Personality', { enabled: true }),
      ]),
      catalog: DAFEIYU_BUNDLED_PLUGIN_CATALOG,
      labelKey: 'dafeiyuPluginsSection',
    })
    expect(source.getSnapshot()).toMatchObject({
      label: 'Dafeiyu plugins',
      ownedPackages: ['@deepseek-ai/dsh-uitstalie-memory', '@deepseek-ai/dsh-uitstalie-personality'],
      entries: [
        { id: 'memory', label: 'Memory', packageName: '@deepseek-ai/dsh-uitstalie-memory', enabled: false },
        { id: 'personality', label: 'Personality', packageName: '@deepseek-ai/dsh-uitstalie-personality', enabled: true },
      ],
    })
    expect(source.getSnapshot().entries.map(entry => entry.id)).not.toContain('persona-card')
  })
})
