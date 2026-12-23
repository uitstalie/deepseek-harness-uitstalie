import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PLUGIN_BUNDLES } from './build-plugin-packages.ts'

const ROOT = resolve(import.meta.dirname, '..')
const TOKEN_BUNDLE = '@deepseek-ai/dsh-uitstalie-token-calculator'
const CORE_BUNDLE = '@deepseek-ai/dsh-uitstalie-fwk-core'
const INTERNAL_TOKEN = '@deepseek-ai/dsh-token-calculator'

interface Manifest {
  readonly name?: string
  readonly version?: string
  readonly files?: string[]
  readonly dependencies?: Record<string, string>
  readonly bundledDependencies?: string[]
  readonly dsh?: { readonly bundle?: { readonly patch?: string; readonly requires?: string[] } }
}

function readJson(path: string): Manifest {
  return JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as Manifest
}

describe('self-developed plugin bundles', () => {
  it('registers token-calculator in the build and keeps every bundle manifest aligned with its packaged dependencies', () => {
    const token = PLUGIN_BUNDLES.find(bundle => bundle.name === TOKEN_BUNDLE)
    expect(token).toEqual({
      dir: 'packages/uitstalie/token-calculator-bundle',
      name: TOKEN_BUNDLE,
      dependencies: [INTERNAL_TOKEN],
    })
    for (const bundle of PLUGIN_BUNDLES) {
      const manifest = readJson(`${bundle.dir}/package.json`)
      expect(manifest.name).toBe(bundle.name)
      expect(Object.keys(manifest.dependencies ?? {}).sort()).toEqual([...bundle.dependencies].sort())
      expect([...(manifest.bundledDependencies ?? [])].sort()).toEqual([...bundle.dependencies].sort())
      expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
      expect(existsSync(join(ROOT, bundle.dir, 'cordis.patch.yml'))).toBe(true)
    }
  })

  it('declares the FWK core requirement on token-calculator and keeps the internal token-calculator package intact', () => {
    const manifest = readJson('packages/uitstalie/token-calculator-bundle/package.json')
    expect(manifest.dsh?.bundle?.requires).toEqual([CORE_BUNDLE])
    const patch = readFileSync(join(ROOT, 'packages/uitstalie/token-calculator-bundle/cordis.patch.yml'), 'utf8')
    expect(patch).toContain("- id: token-calculator\n      name: '@deepseek-ai/dsh-token-calculator'")

    const internal = readJson('packages/uitstalie/token-calculator/package.json')
    expect(internal.name).toBe(INTERNAL_TOKEN)
    expect(internal.version).toBe(manifest.version)
    expect(internal.files).toContain('assets/deepseek-v4.tokenizer.json.gz')
    expect(internal.files).toContain('src')
    expect(existsSync(join(ROOT, 'packages/uitstalie/token-calculator/assets/deepseek-v4.tokenizer.json.gz'))).toBe(true)
    expect(readFileSync(join(ROOT, 'packages/uitstalie/token-calculator/src/tool.ts'), 'utf8')).toContain('name: TOKEN_TOOL_NAME')
    expect(readFileSync(join(ROOT, 'packages/uitstalie/token-calculator/src/api.ts'), 'utf8')).toContain('countTokensTool()')

    for (const path of ['packages/uitstalie/models/package.json', 'packages/uitstalie/fwk-core/package.json']) {
      const bundle = readJson(path)
      expect(bundle.dsh?.bundle?.requires).toBeUndefined()
    }
  })

  it('keeps the token-calculator bundle and internal package outside the DSH, Desktop Host, base, and web-app runtime dependencies', () => {
    for (const path of [
      'apps/cli/package.json',
      'apps/desktop-host/package.json',
      'packages/bundle/base/package.json',
      'packages/bundle/web-app/package.json',
    ]) {
      const dependencies = readJson(path).dependencies ?? {}
      expect(Object.keys(dependencies)).not.toContain(TOKEN_BUNDLE)
      expect(Object.keys(dependencies)).not.toContain(INTERNAL_TOKEN)
    }
    for (const path of [
      'packages/bundle/base/cordis.patch.uitstalie.yml',
      'packages/bundle/web-app/cordis.patch.uitstalie.yml',
    ]) {
      const patch = readFileSync(join(ROOT, path), 'utf8')
      expect(patch).not.toContain(`'${INTERNAL_TOKEN}'`)
      expect(patch).not.toContain('id: token-calculator')
    }
    const cli = readJson('apps/cli/package.json')
    expect(cli.files).toContain('plugin-packages/*.tgz')
    expect(cli.files).toContain('plugin-packages/bundled-plugins.json')
  })
})
