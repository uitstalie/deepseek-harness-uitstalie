import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../../../..')
const BUNDLE_DIR = join(ROOT, 'packages/uitstalie/workspace-bundle')
const TOOLS_DIR = join(ROOT, 'packages/uitstalie/workspace-tools')
const STORAGE_DIR = join(ROOT, 'packages/workspace/workspace-storage')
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
      readonly cleanup?: unknown
      readonly externalCleanup?: unknown
    }
  }
}

function readJson(path: string): Manifest {
  return JSON.parse(readFileSync(path, 'utf8')) as Manifest
}

describe('workspace plugin bundle', () => {
  it('declares the FWK core requirement and bundles only the retained workspace-tools package', () => {
    const manifest = readJson(join(BUNDLE_DIR, 'package.json'))
    expect(manifest.name).toBe('@deepseek-ai/dsh-uitstalie-workspace')
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(manifest.dsh?.bundle?.requires).toEqual([CORE_BUNDLE])
    expect(manifest.dsh?.bundle?.cleanup).toBeUndefined()
    expect(manifest.dsh?.bundle?.externalCleanup).toBeUndefined()
    expect(manifest.dependencies).toEqual({ '@deepseek-ai/dsh-workspace-tools': 'workspace:*' })
    expect(manifest.bundledDependencies).toEqual(['@deepseek-ai/dsh-workspace-tools'])
    expect(manifest.files).toEqual(expect.arrayContaining(['cordis.patch.yml', 'icon.svg', 'locale/*.json', 'src']))
    const tools = readJson(join(TOOLS_DIR, 'package.json'))
    expect(tools.name).toBe('@deepseek-ai/dsh-workspace-tools')
    expect(tools.version).toBe(manifest.version)
    expect(tools.dependencies?.['@deepseek-ai/dsh-workspace-storage']).toBe('workspace:*')
    expect(readFileSync(join(BUNDLE_DIR, 'src/index.ts'), 'utf8')).toContain('export {}')
  })

  it('inserts workspace-tools once, removes the old built-in rows, and leaves the storage row on the built-in component', () => {
    const patch = readFileSync(join(BUNDLE_DIR, 'cordis.patch.yml'), 'utf8')
    expect(patch.match(/- id: workspace-tools/gu)).toHaveLength(1)
    expect(patch).toContain("name: '@deepseek-ai/dsh-workspace-tools'")
    const basePatch = readFileSync(join(ROOT, 'packages/bundle/base/cordis.patch.uitstalie.yml'), 'utf8')
    const webPatch = readFileSync(join(ROOT, 'packages/bundle/web-app/cordis.patch.uitstalie.yml'), 'utf8')
    expect(basePatch).toContain("name: '@deepseek-ai/dsh-workspace-storage'")
    expect(basePatch).not.toContain('dsh-workspace-tools')
    expect(webPatch).not.toContain('workspace-tools')
    const base = readJson(join(ROOT, 'packages/bundle/base/package.json'))
    const web = readJson(join(ROOT, 'packages/bundle/web-app/package.json'))
    expect(base.dependencies?.['@deepseek-ai/dsh-workspace-storage']).toBe('workspace:*')
    expect(base.dependencies?.['@deepseek-ai/dsh-workspace-tools']).toBeUndefined()
    expect(base.dependencies?.['@deepseek-ai/dsh-uitstalie-workspace']).toBeUndefined()
    expect(web.dependencies?.['@deepseek-ai/dsh-workspace-tools']).toBeUndefined()
    expect(web.dependencies?.['@deepseek-ai/dsh-uitstalie-workspace']).toBeUndefined()
  })

  it('enables task-bound completion notices by default in the shipped bundle row', () => {
    const patch = readFileSync(join(BUNDLE_DIR, 'cordis.patch.yml'), 'utf8')
    expect(patch).toContain('- id: workspace-tools')
    expect(patch).toContain("name: '@deepseek-ai/dsh-workspace-tools'")
    expect(patch).toMatch(/config:\n\s+completionNotice: task-bound/u)
  })

  it('keeps the tool surface on workspace-tools and delegates storage and legacy startup to the built-in package', () => {
    const entry = readFileSync(join(TOOLS_DIR, 'src/index.ts'), 'utf8')
    expect(entry).toContain("export { apply, Config, inject, name } from './api.ts'")
    const api = readFileSync(join(TOOLS_DIR, 'src/api.ts'), 'utf8')
    expect(api).toContain('workspaceTools(ctx, toolOptions, messageQueue)')
    expect(api).toContain("id: 'workspace-tools'")
    expect(api).toContain('export const inject = [\'tools\', \'dafeiyu\', \'dshStore\', \'sessionQuery\', \'workspaceRegistry\', \'fs\']')
    expect(api).not.toContain('mountWorkspaceStorageMirror')
    expect(api).not.toContain('resolveWorkspaceStorageMode')
    const reads = readFileSync(join(TOOLS_DIR, 'src/read-inputs.ts'), 'utf8')
    expect(reads).toContain('read_inputs')
    expect(readFileSync(join(TOOLS_DIR, 'src/startup.ts'), 'utf8'))
      .toContain("export { apply, inject, name } from '@deepseek-ai/dsh-workspace-storage'")
    const storage = readFileSync(join(STORAGE_DIR, 'src/index.ts'), 'utf8')
    expect(storage).toContain('mountWorkspaceStorageRoute(ctx, home)')
    expect(storage).toContain('mountWorkspaceStorageMirror(scope, { home, mode })')
    expect(storage).toContain('registerRemovalGuard')
    expect(existsSync(join(STORAGE_DIR, 'src/removal-guard.ts'))).toBe(true)
  })

  it('declares no user-data cleanup paths and carries display metadata in every shipped locale', () => {
    const manifest = readJson(join(BUNDLE_DIR, 'package.json'))
    const serialized = JSON.stringify(manifest.dsh?.bundle ?? {})
    for (const shared of ['sessions', 'storages', 'workspaces', 'workspace', 'projects', '.dsh', 'plugin-packages']) {
      expect(serialized).not.toContain(shared)
    }
    expect(serialized).not.toContain('cleanup')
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
