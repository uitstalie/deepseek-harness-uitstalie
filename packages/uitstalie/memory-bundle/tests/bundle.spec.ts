import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../../../..')
const BUNDLE_DIR = join(ROOT, 'packages/uitstalie/memory-bundle')
const MEMORY_DIR = join(ROOT, 'packages/uitstalie/memory')
const UI_DIR = join(ROOT, 'packages/uitstalie/ui-memory')
const CORE_BUNDLE = '@deepseek-ai/dsh-uitstalie-fwk-core'

interface Manifest {
  readonly name: string
  readonly version: string
  readonly icon?: string
  readonly files?: string[]
  readonly dependencies?: Record<string, string>
  readonly bundledDependencies?: string[]
  readonly dsh?: {
    readonly bundle?: {
      readonly patch?: string
      readonly requires?: readonly string[]
      readonly cleanup?: readonly Record<string, unknown>[]
      readonly externalCleanup?: unknown
    }
  }
}

function readJson(path: string): Manifest {
  return JSON.parse(readFileSync(path, 'utf8')) as Manifest
}

describe('memory plugin bundle', () => {
  it('declares the FWK core requirement and bundles the retained memory and ui-memory packages', () => {
    const manifest = readJson(join(BUNDLE_DIR, 'package.json'))
    expect(manifest.name).toBe('@deepseek-ai/dsh-uitstalie-memory')
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(manifest.dsh?.bundle?.requires).toEqual([CORE_BUNDLE])
    expect(manifest.dependencies).toEqual({
      '@deepseek-ai/dsh-memory': 'workspace:*',
      '@deepseek-ai/dsh-client-ui-memory': 'workspace:*',
    })
    expect(manifest.bundledDependencies).toEqual([
      '@deepseek-ai/dsh-memory',
      '@deepseek-ai/dsh-client-ui-memory',
    ])
    expect(manifest.files).toEqual(expect.arrayContaining(['cordis.patch.yml', 'icon.svg', 'locale/*.json', 'src']))
    const internal = readJson(join(MEMORY_DIR, 'package.json'))
    expect(internal.name).toBe('@deepseek-ai/dsh-memory')
    expect(internal.version).toBe(manifest.version)
    expect(internal.files).toContain('lib/index.js')
    const ui = readJson(join(UI_DIR, 'package.json'))
    expect(ui.name).toBe('@deepseek-ai/dsh-client-ui-memory')
    expect(ui.version).toBe(manifest.version)
    expect(ui.files).toContain('lib/client.js')
  })

  it('inserts both retained rows once and keeps the memory form on the bundle page instead of Settings', () => {
    const patch = readFileSync(join(BUNDLE_DIR, 'cordis.patch.yml'), 'utf8')
    expect(patch.match(/- id: memory/gu)).toHaveLength(1)
    expect(patch.match(/- id: ui-memory/gu)).toHaveLength(1)
    expect(patch).toContain("name: '@deepseek-ai/dsh-memory'")
    expect(patch).toContain("name: '@deepseek-ai/dsh-client-ui-memory'")
    expect(patch).not.toContain('dafeiyu')
    expect(patch).not.toContain('ui-dafeiyu')

    const entry = readFileSync(join(UI_DIR, 'src/client/index.ts'), 'utf8')
    expect(entry).toContain("scoped.slots.inject('plugins.bundle.config'")
    expect(entry).toContain('key: MEMORY_BUNDLE_PACKAGE')
    expect(entry).not.toContain("'settings.section'")
    expect(entry).toContain("scoped.get('configForms')?.get<MemoryRowConfig>('memory')")
    expect(readFileSync(join(UI_DIR, 'src/section.ts'), 'utf8'))
      .toContain("MEMORY_BUNDLE_PACKAGE = '@deepseek-ai/dsh-uitstalie-memory'")

    const provider = readFileSync(join(MEMORY_DIR, 'src/api.ts'), 'utf8')
    expect(provider).toContain("id: 'memory'")
    expect(provider).not.toContain('enabledByDefault')
    expect(provider).not.toContain('settings: { sectionId')
    expect(provider).toContain("inject = ['dafeiyu', 'fs', 'systemEnvironment']")
    expect(provider).toContain('memoryTools(ctx,')
    expect(provider).toContain('registerMemoryCommands(commandCtx)')
    expect(readFileSync(join(BUNDLE_DIR, 'src/index.ts'), 'utf8')).toContain('export {}')
  })

  it('declares only the bundle-owned memory directory as cleanup data', () => {
    const manifest = readJson(join(BUNDLE_DIR, 'package.json'))
    expect(manifest.dsh?.bundle?.cleanup).toEqual([{
      id: 'memory-data',
      path: 'memory',
      kind: 'directory',
      title: {
        en: 'Global memory store, archive, and migration records',
        zh: '全局记忆存储、归档与迁移记录',
      },
    }])
    expect(manifest.dsh?.bundle?.externalCleanup).toBeUndefined()
    const serialized = JSON.stringify(manifest.dsh?.bundle?.cleanup)
    for (const shared of ['sessions', 'storages', 'workspaces', 'projects', '.dsh', 'user', 'cache', 'plugin-packages']) {
      expect(serialized).not.toContain(shared)
    }
  })

  it('carries display metadata and an icon in every shipped locale', () => {
    const manifest = readJson(join(BUNDLE_DIR, 'package.json'))
    expect(manifest.icon).toBe('./icon.svg')
    expect(existsSync(join(BUNDLE_DIR, 'icon.svg'))).toBe(true)
    for (const language of ['de', 'en', 'es', 'fr', 'ja', 'pt', 'ru', 'zh']) {
      const locale = JSON.parse(readFileSync(join(BUNDLE_DIR, 'locale', `${language}.json`), 'utf8')) as {
        meta?: { title?: string; description?: string }
      }
      expect(locale.meta?.title).toEqual(expect.any(String))
      expect(locale.meta?.description).toEqual(expect.any(String))
    }
  })
})
