import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../../../..')
const BUNDLE_DIR = join(ROOT, 'packages/uitstalie/writing-lint-bundle')
const TOOL_DIR = join(ROOT, 'packages/uitstalie/tool-writing-lint')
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
      readonly externalCleanup?: unknown
    }
  }
}

function readJson(path: string): Manifest {
  return JSON.parse(readFileSync(path, 'utf8')) as Manifest
}

describe('writing-lint plugin bundle', () => {
  it('declares the FWK core requirement and bundles only the retained tool-writing-lint package', () => {
    const manifest = readJson(join(BUNDLE_DIR, 'package.json'))
    expect(manifest.name).toBe('@deepseek-ai/dsh-uitstalie-writing-lint')
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(manifest.dsh?.bundle?.requires).toEqual([CORE_BUNDLE])
    expect(manifest.dsh?.bundle?.cleanup).toBeUndefined()
    expect(manifest.dsh?.bundle?.externalCleanup).toBeUndefined()
    expect(manifest.dependencies).toEqual({ '@deepseek-ai/dsh-tool-writing-lint': 'workspace:*' })
    expect(manifest.bundledDependencies).toEqual(['@deepseek-ai/dsh-tool-writing-lint'])
    expect(manifest.files).toEqual(expect.arrayContaining(['cordis.patch.yml', 'icon.svg', 'locale/*.json', 'src']))
    const internal = readJson(join(TOOL_DIR, 'package.json'))
    expect(internal.name).toBe('@deepseek-ai/dsh-tool-writing-lint')
    expect(internal.version).toBe(manifest.version)
    expect(internal.files).toEqual(expect.arrayContaining(['assets', 'lib/index.js', 'src', 'locale/*.json']))
  })

  it('inserts the retained row once and has no duplicate built-in row in base or web-app', () => {
    const patch = readFileSync(join(BUNDLE_DIR, 'cordis.patch.yml'), 'utf8')
    expect(patch.match(/- id: tool-writing-lint/gu)).toHaveLength(1)
    expect(patch).toContain("name: '@deepseek-ai/dsh-tool-writing-lint'")
    expect(patch).not.toContain('dsh-uitstalie-fwk-core')
    expect(patch).not.toContain('dsh-personality')

    const base = readJson(join(ROOT, 'packages/bundle/base/package.json'))
    const webApp = readJson(join(ROOT, 'packages/bundle/web-app/package.json'))
    expect(base.dependencies?.['@deepseek-ai/dsh-tool-writing-lint']).toBeUndefined()
    expect(webApp.dependencies?.['@deepseek-ai/dsh-tool-writing-lint']).toBeUndefined()
    expect(base.dependencies?.['@deepseek-ai/dsh-uitstalie-writing-lint']).toBeUndefined()
    expect(webApp.dependencies?.['@deepseek-ai/dsh-uitstalie-writing-lint']).toBeUndefined()
    for (const path of ['packages/bundle/base/cordis.patch.yml', 'packages/bundle/web-app/cordis.patch.uitstalie.yml']) {
      const text = readFileSync(join(ROOT, path), 'utf8')
      expect(text).not.toContain('tool-writing-lint')
      expect(text).not.toContain('@deepseek-ai/dsh-tool-writing-lint')
    }
    expect(readFileSync(join(BUNDLE_DIR, 'src/index.ts'), 'utf8')).toContain('export {}')
  })

  it('decouples the rule reader from personality and ships the existing checker and rule assets', () => {
    const internal = readJson(join(TOOL_DIR, 'package.json'))
    expect(internal.dependencies?.['@deepseek-ai/dsh-personality']).toBeUndefined()
    expect(internal.dependencies?.['@deepseek-ai/dsh-home-paths']).toBe('workspace:*')
    expect(internal.dependencies?.['yaml']).toBeDefined()
    expect(internal.dependencies?.['@deepseek-ai/dsh-uitstalie-writing-lint']).toBeUndefined()

    const lint = readFileSync(join(TOOL_DIR, 'src/lint.ts'), 'utf8')
    expect(lint).toContain("from './writing-rules.ts'")
    expect(lint).not.toContain('@deepseek-ai/dsh-personality')
    const reader = readFileSync(join(TOOL_DIR, 'src/writing-rules.ts'), 'utf8')
    expect(reader).toContain("from '@deepseek-ai/dsh-home-paths'")
    expect(reader).toContain("from 'yaml'")
    expect(reader).not.toContain('@deepseek-ai/dsh-personality')
    expect(reader).not.toContain('@deepseek-ai/dsh-uitstalie-')
    expect(reader).toContain('WRITING_RULES_RESIDENT_MAX = 20')
    expect(reader).toContain("WRITING_RULES_DIRECTORY = 'personality'")
    expect(reader).toContain("WRITING_RULES_FILE_NAME = 'WRITING_RULES.yaml'")

    const tool = readFileSync(join(TOOL_DIR, 'src/tool.ts'), 'utf8')
    const entry = readFileSync(join(TOOL_DIR, 'src/index.ts'), 'utf8')
    expect(tool).toContain("WRITING_LINT_TOOL_NAME = 'writing_lint'")
    expect(entry).toContain("export const name = 'tool-writing-lint'")
    expect(entry).toContain("export const inject = ['tools']")
    expect(`${tool}\n${entry}`).not.toContain('settings.section')
    expect(`${tool}\n${entry}`).not.toContain('plugins.bundle.config')

    for (const asset of ['assets/rules.yaml', 'assets/lint-text.mjs']) {
      expect(existsSync(join(TOOL_DIR, asset))).toBe(true)
    }
  })

  it('declares no user-data cleanup paths and only read-only or shared data outside the bundle', () => {
    const manifest = readJson(join(BUNDLE_DIR, 'package.json'))
    const bundle = manifest.dsh?.bundle ?? {}
    expect(bundle.requires).toEqual([CORE_BUNDLE])
    const serialized = JSON.stringify(bundle)
    for (const shared of ['personality', 'memory', 'sessions', 'storages', 'workspaces', 'projects', '.dsh', 'WRITING_RULES', 'rules.yaml', 'plugin-packages']) {
      expect(serialized).not.toContain(shared)
    }
    expect(serialized).not.toContain('cleanup')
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
