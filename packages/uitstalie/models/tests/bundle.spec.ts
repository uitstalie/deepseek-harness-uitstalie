import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../../../..')
const BUNDLE_DIR = join(ROOT, 'packages/uitstalie/models')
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
    }
  }
}

function readJson(path: string): Manifest {
  return JSON.parse(readFileSync(path, 'utf8')) as Manifest
}

describe('models plugin bundle', () => {
  it('declares the FWK core requirement and bundles the models catalog packages', () => {
    const manifest = readJson(join(BUNDLE_DIR, 'package.json'))
    expect(manifest.name).toBe('@deepseek-ai/dsh-uitstalie-models')
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(manifest.dsh?.bundle?.requires).toEqual([CORE_BUNDLE])
    expect(manifest.dependencies).toEqual({
      '@deepseek-ai/dsh-models-dev': 'workspace:*',
      '@deepseek-ai/dsh-llm-plus': 'workspace:*',
      '@deepseek-ai/dsh-client-ui-models-dev': 'workspace:*',
    })
    expect(manifest.bundledDependencies).toEqual([
      '@deepseek-ai/dsh-models-dev',
      '@deepseek-ai/dsh-llm-plus',
      '@deepseek-ai/dsh-client-ui-models-dev',
    ])
    expect(manifest.files).toEqual(expect.arrayContaining(['cordis.patch.yml', 'icon.svg', 'locale/*.json', 'src']))
    for (const internalPath of ['packages/uitstalie/models-dev', 'packages/uitstalie/llm-plus', 'packages/uitstalie/ui-models-dev']) {
      const internal = readJson(join(ROOT, internalPath, 'package.json'))
      expect(internal.version).toBe(manifest.version)
    }
  })

  it('inserts the retained rows and keeps the models cache as the only cleanup data', () => {
    const manifest = readJson(join(BUNDLE_DIR, 'package.json'))
    expect(manifest.dsh?.bundle?.cleanup).toEqual([{
      id: 'models-cache',
      path: 'cache/models-dev.json',
      kind: 'file',
      title: {
        en: 'Downloaded models.dev catalog cache',
        zh: '已下载的 models.dev 目录缓存',
      },
    }])
    expect(manifest.icon).toBe('./icon.svg')
    expect(existsSync(join(BUNDLE_DIR, 'icon.svg'))).toBe(true)
    const patch = readFileSync(join(BUNDLE_DIR, 'cordis.patch.yml'), 'utf8')
    expect(patch).toContain("name: '@deepseek-ai/dsh-models-dev'")
    expect(patch).toContain("name: '@deepseek-ai/dsh-llm-plus'")
    expect(patch).toContain("name: '@deepseek-ai/dsh-client-ui-models-dev'")
  })
})
