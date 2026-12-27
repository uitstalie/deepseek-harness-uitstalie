import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../../../..')
const BUNDLE_DIR = join(ROOT, 'packages/uitstalie/home-backup-bundle')
const INTERNAL_DIR = join(ROOT, 'packages/uitstalie/home-backup')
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
      readonly requires?: unknown
      readonly cleanup?: unknown
      readonly externalCleanup?: readonly Record<string, unknown>[]
    }
  }
}

function readJson(path: string): Manifest {
  return JSON.parse(readFileSync(path, 'utf8')) as Manifest
}

describe('home-backup plugin bundle', () => {
  it('declares the FWK core requirement and keeps system-environment optional', () => {
    const manifest = readJson(join(BUNDLE_DIR, 'package.json'))
    expect(manifest.name).toBe('@deepseek-ai/dsh-uitstalie-home-backup')
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(manifest.dsh?.bundle?.requires).toEqual([CORE_BUNDLE])
    expect(manifest.dsh?.bundle?.cleanup).toBeUndefined()
    expect(Object.keys(manifest.dependencies ?? {})).toEqual(['@deepseek-ai/dsh-home-backup'])
    expect(manifest.bundledDependencies).toEqual(['@deepseek-ai/dsh-home-backup'])
    const internal = readJson(join(INTERNAL_DIR, 'package.json'))
    expect(internal.name).toBe('@deepseek-ai/dsh-home-backup')
    expect(internal.version).toBe(manifest.version)
    expect(internal.dependencies?.['@deepseek-ai/dsh-system-environment']).toBeUndefined()
    expect(internal.files).toContain('lib/index.js')
  })

  it('declares only the verified external destination as cleanup metadata', () => {
    const manifest = readJson(join(BUNDLE_DIR, 'package.json'))
    expect(manifest.dsh?.bundle?.externalCleanup).toEqual([{
      id: 'backup-snapshots',
      rowId: 'home-backup',
      field: 'destination',
      defaultDirectory: 'dsh-backups',
      entryPrefix: 'snapshot-',
      entryManifest: 'manifest.json',
      title: {
        en: 'Home-backup snapshots in the configured destination',
        zh: '配置目标目录中的 home 备份快照',
      },
    }])
  })

  it('inserts the retained internal package once without a hardcoded destination or UI page', () => {
    const patch = readFileSync(join(BUNDLE_DIR, 'cordis.patch.yml'), 'utf8')
    expect(patch.match(/- id: home-backup/gu)).toHaveLength(1)
    expect(patch).toContain("name: '@deepseek-ai/dsh-home-backup'")
    expect(patch).not.toContain('destination:')
    const api = readFileSync(join(INTERNAL_DIR, 'src/api.ts'), 'utf8')
    expect(api).toContain('ctx.get(SYSTEM_ENVIRONMENT_SERVICE)')
    expect(api).toContain('resolveDshHome()')
    expect(api).not.toContain('settings.section')
    expect(api).not.toContain('plugins.bundle.config')
    expect(readFileSync(join(BUNDLE_DIR, 'src/index.ts'), 'utf8')).toContain('export {}')
    const internal = readJson(join(INTERNAL_DIR, 'package.json'))
    expect(internal.files).not.toContain('lib/client.js')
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
