import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PLUGIN_BUNDLES } from './build-plugin-packages.ts'

const ROOT = resolve(import.meta.dirname, '..')
const TOKEN_BUNDLE = '@deepseek-ai/dsh-uitstalie-token-calculator'
const CORE_BUNDLE = '@deepseek-ai/dsh-uitstalie-fwk-core'
const INTERNAL_TOKEN = '@deepseek-ai/dsh-token-calculator'
const HOME_BUNDLE = '@deepseek-ai/dsh-uitstalie-home-backup'
const INTERNAL_HOME = '@deepseek-ai/dsh-home-backup'
const MEMORY_BUNDLE = '@deepseek-ai/dsh-uitstalie-memory'
const INTERNAL_MEMORY = '@deepseek-ai/dsh-memory'
const INTERNAL_UI_MEMORY = '@deepseek-ai/dsh-client-ui-memory'
const PERSONALITY_BUNDLE = '@deepseek-ai/dsh-uitstalie-personality'
const INTERNAL_PERSONALITY = '@deepseek-ai/dsh-personality'
const INTERNAL_UI_PERSONALITY = '@deepseek-ai/dsh-client-ui-personality'
const INTERNAL_PERSONA_CARD = '@deepseek-ai/dsh-persona-card'
const WRITING_LINT_BUNDLE = '@deepseek-ai/dsh-uitstalie-writing-lint'
const INTERNAL_WRITING_LINT = '@deepseek-ai/dsh-tool-writing-lint'
const WORKSPACE_BUNDLE = '@deepseek-ai/dsh-uitstalie-workspace'
const INTERNAL_WORKSPACE_TOOLS = '@deepseek-ai/dsh-workspace-tools'
const INTERNAL_WORKSPACE_STORAGE = '@deepseek-ai/dsh-workspace-storage'

interface Manifest {
  readonly name?: string
  readonly version?: string
  readonly files?: string[]
  readonly dependencies?: Record<string, string>
  readonly bundledDependencies?: string[]
  readonly dsh?: {
    readonly bundle?: {
      readonly patch?: string
      readonly requires?: string[]
      readonly cleanup?: unknown[]
      readonly externalCleanup?: unknown[]
    }
  }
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
    const home = PLUGIN_BUNDLES.find(bundle => bundle.name === HOME_BUNDLE)
    expect(home).toEqual({
      dir: 'packages/uitstalie/home-backup-bundle',
      name: HOME_BUNDLE,
      dependencies: [INTERNAL_HOME],
    })
    const memory = PLUGIN_BUNDLES.find(bundle => bundle.name === MEMORY_BUNDLE)
    expect(memory).toEqual({
      dir: 'packages/uitstalie/memory-bundle',
      name: MEMORY_BUNDLE,
      dependencies: [INTERNAL_MEMORY, INTERNAL_UI_MEMORY],
    })
    const personality = PLUGIN_BUNDLES.find(bundle => bundle.name === PERSONALITY_BUNDLE)
    expect(personality).toEqual({
      dir: 'packages/uitstalie/personality-bundle',
      name: PERSONALITY_BUNDLE,
      dependencies: [INTERNAL_PERSONALITY, INTERNAL_UI_PERSONALITY, INTERNAL_PERSONA_CARD],
    })
    const writingLint = PLUGIN_BUNDLES.find(bundle => bundle.name === WRITING_LINT_BUNDLE)
    expect(writingLint).toEqual({
      dir: 'packages/uitstalie/writing-lint-bundle',
      name: WRITING_LINT_BUNDLE,
      dependencies: [INTERNAL_WRITING_LINT],
    })
    const workspace = PLUGIN_BUNDLES.find(bundle => bundle.name === WORKSPACE_BUNDLE)
    expect(workspace).toEqual({
      dir: 'packages/uitstalie/workspace-bundle',
      name: WORKSPACE_BUNDLE,
      dependencies: [INTERNAL_WORKSPACE_TOOLS],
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
    expect(internal.files).not.toContain('assets/deepseek-v4.tokenizer.json.gz')
    expect(internal.files).toContain('src')
    expect(existsSync(join(ROOT, 'packages/uitstalie/token-calculator/assets/deepseek-v4.tokenizer.json.gz'))).toBe(false)
    const tokenizer = readJson('packages/llm/deepseek-tokenizer/package.json')
    expect(tokenizer.name).toBe('@deepseek-ai/dsh-deepseek-tokenizer')
    expect(tokenizer.files).toContain('assets/deepseek-v4.tokenizer.json.gz')
    expect(existsSync(join(ROOT, 'packages/llm/deepseek-tokenizer/assets/deepseek-v4.tokenizer.json.gz'))).toBe(true)
    expect(readFileSync(join(ROOT, 'packages/uitstalie/token-calculator/src/tool.ts'), 'utf8')).toContain('name: TOKEN_TOOL_NAME')
    expect(readFileSync(join(ROOT, 'packages/uitstalie/token-calculator/src/api.ts'), 'utf8')).toContain('countTokensTool()')

    expect(readJson('packages/uitstalie/fwk-core/package.json').dsh?.bundle?.requires).toBeUndefined()
    expect(readJson('packages/uitstalie/models/package.json').dsh?.bundle?.requires).toEqual([CORE_BUNDLE])
    const homeBundle = readJson('packages/uitstalie/home-backup-bundle/package.json')
    expect(homeBundle.dsh?.bundle?.requires).toEqual([CORE_BUNDLE])
  })

  it('packages home-backup with the FWK core requirement and declares only its verified external destination for cleanup', () => {
    const manifest = readJson('packages/uitstalie/home-backup-bundle/package.json')
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(manifest.dsh?.bundle?.requires).toEqual([CORE_BUNDLE])
    expect(manifest.dsh?.bundle?.cleanup).toBeUndefined()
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
    const patch = readFileSync(join(ROOT, 'packages/uitstalie/home-backup-bundle/cordis.patch.yml'), 'utf8')
    expect(patch).toContain("- id: home-backup\n      name: '@deepseek-ai/dsh-home-backup'")
    const internal = readJson('packages/uitstalie/home-backup/package.json')
    expect(internal.name).toBe(INTERNAL_HOME)
    expect(internal.version).toBe(manifest.version)
    expect(internal.files).toContain('lib/index.js')
    expect(readFileSync(join(ROOT, 'packages/uitstalie/home-backup/src/api.ts'), 'utf8'))
      .toContain("ctx.get('systemEnvironment')")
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
      expect(Object.keys(dependencies)).not.toContain(HOME_BUNDLE)
      expect(Object.keys(dependencies)).not.toContain(INTERNAL_HOME)
      expect(Object.keys(dependencies)).not.toContain(MEMORY_BUNDLE)
      expect(Object.keys(dependencies)).not.toContain(INTERNAL_MEMORY)
      expect(Object.keys(dependencies)).not.toContain(INTERNAL_UI_MEMORY)
      expect(Object.keys(dependencies)).not.toContain(PERSONALITY_BUNDLE)
      expect(Object.keys(dependencies)).not.toContain(INTERNAL_PERSONALITY)
      expect(Object.keys(dependencies)).not.toContain(INTERNAL_UI_PERSONALITY)
      expect(Object.keys(dependencies)).not.toContain(INTERNAL_PERSONA_CARD)
      expect(Object.keys(dependencies)).not.toContain(WRITING_LINT_BUNDLE)
      expect(Object.keys(dependencies)).not.toContain(INTERNAL_WRITING_LINT)
      expect(Object.keys(dependencies)).not.toContain(WORKSPACE_BUNDLE)
      expect(Object.keys(dependencies)).not.toContain(INTERNAL_WORKSPACE_TOOLS)
    }
    for (const path of [
      'packages/bundle/base/cordis.patch.uitstalie.yml',
      'packages/bundle/web-app/cordis.patch.uitstalie.yml',
    ]) {
      const patch = readFileSync(join(ROOT, path), 'utf8')
      expect(patch).not.toContain(`'${INTERNAL_TOKEN}'`)
      expect(patch).not.toContain('id: token-calculator')
      expect(patch).not.toContain(`'${INTERNAL_HOME}'`)
      expect(patch).not.toContain('id: home-backup')
      expect(patch).not.toContain(`'${INTERNAL_MEMORY}'`)
      expect(patch).not.toContain(`'${INTERNAL_UI_MEMORY}'`)
      expect(patch).not.toContain('id: memory')
      expect(patch).not.toContain('id: ui-memory')
      expect(patch).not.toContain(`'${INTERNAL_PERSONALITY}'`)
      expect(patch).not.toContain(`'${INTERNAL_UI_PERSONALITY}'`)
      expect(patch).not.toContain(`'${INTERNAL_PERSONA_CARD}'`)
      expect(patch).not.toContain('id: personality')
      expect(patch).not.toContain('id: ui-personality')
      expect(patch).not.toContain('id: persona-card')
      expect(patch).not.toContain(`'${INTERNAL_WRITING_LINT}'`)
      expect(patch).not.toContain('id: tool-writing-lint')
      expect(patch).not.toContain(`'${INTERNAL_WORKSPACE_TOOLS}'`)
      expect(patch).not.toContain('id: workspace-tools')
    }
    const cli = readJson('apps/cli/package.json')
    expect(cli.files).toContain('plugin-packages/*.tgz')
    expect(cli.files).toContain('plugin-packages/bundled-plugins.json')
  })

  it('keeps the built-in workspace storage component in dsh-base and packages workspace-tools only in its bundle', () => {
    const base = readJson('packages/bundle/base/package.json')
    expect(base.dependencies?.[INTERNAL_WORKSPACE_STORAGE]).toBe('workspace:*')
    expect(base.dependencies?.[INTERNAL_WORKSPACE_TOOLS]).toBeUndefined()
    const basePatch = readFileSync(join(ROOT, 'packages/bundle/base/cordis.patch.uitstalie.yml'), 'utf8')
    expect(basePatch).toContain("name: '@deepseek-ai/dsh-workspace-storage'")
    expect(basePatch).not.toContain(INTERNAL_WORKSPACE_TOOLS)
    const web = readJson('packages/bundle/web-app/package.json')
    expect(web.dependencies?.[INTERNAL_WORKSPACE_TOOLS]).toBeUndefined()
    const webPatch = readFileSync(join(ROOT, 'packages/bundle/web-app/cordis.patch.uitstalie.yml'), 'utf8')
    expect(webPatch).not.toContain('workspace-tools')
    const storage = readJson('packages/workspace/workspace-storage/package.json')
    expect(storage.name).toBe(INTERNAL_WORKSPACE_STORAGE)
    expect(storage.dependencies?.[INTERNAL_WORKSPACE_TOOLS]).toBeUndefined()
    const tools = readJson('packages/uitstalie/workspace-tools/package.json')
    expect(tools.dependencies?.[INTERNAL_WORKSPACE_STORAGE]).toBe('workspace:*')
    expect(readFileSync(join(ROOT, 'packages/uitstalie/workspace-tools/src/startup.ts'), 'utf8'))
      .toContain(`from '${INTERNAL_WORKSPACE_STORAGE}'`)
    expect(existsSync(join(ROOT, 'packages/uitstalie/workspace-tools/src/workspace-storage-route.ts'))).toBe(false)
    expect(existsSync(join(ROOT, 'packages/workspace/workspace-storage/src/workspace-storage-route.ts'))).toBe(true)
  })

  it('carries the display metadata and icon the tarball descriptor embeds for home-backup', () => {
    const manifest = readJson('packages/uitstalie/home-backup-bundle/package.json') as Manifest & {
      readonly icon?: string
    }
    expect(manifest.icon).toBe('./icon.svg')
    expect(existsSync(join(ROOT, 'packages/uitstalie/home-backup-bundle/icon.svg'))).toBe(true)
    for (const language of ['de', 'en', 'es', 'fr', 'ja', 'pt', 'ru', 'zh']) {
      const locale = JSON.parse(readFileSync(join(ROOT, `packages/uitstalie/home-backup-bundle/locale/${language}.json`), 'utf8')) as {
        meta?: { title?: string; description?: string }
      }
      expect(locale.meta?.title).toEqual(expect.any(String))
      expect(locale.meta?.description).toEqual(expect.any(String))
    }
  })

  it('packages memory with its FWK core requirement, retained internal packages, and plugin-owned memory directory', () => {
    const manifest = readJson('packages/uitstalie/memory-bundle/package.json')
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(manifest.dsh?.bundle?.requires).toEqual([CORE_BUNDLE])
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
    expect(manifest.dependencies).toEqual({ [INTERNAL_MEMORY]: 'workspace:*', [INTERNAL_UI_MEMORY]: 'workspace:*' })
    expect(manifest.bundledDependencies).toEqual([INTERNAL_MEMORY, INTERNAL_UI_MEMORY])
    const patch = readFileSync(join(ROOT, 'packages/uitstalie/memory-bundle/cordis.patch.yml'), 'utf8')
    expect(patch).toContain("- id: memory\n      name: '@deepseek-ai/dsh-memory'")
    expect(patch).toContain("- id: ui-memory\n      name: '@deepseek-ai/dsh-client-ui-memory'")
    expect(patch.match(/id: memory/gu)).toHaveLength(1)
    expect(patch.match(/id: ui-memory/gu)).toHaveLength(1)
    const internalMemory = readJson('packages/uitstalie/memory/package.json')
    expect(internalMemory.name).toBe(INTERNAL_MEMORY)
    expect(internalMemory.version).toBe(manifest.version)
    expect(internalMemory.files).toContain('lib/index.js')
    const internalUi = readJson('packages/uitstalie/ui-memory/package.json')
    expect(internalUi.name).toBe(INTERNAL_UI_MEMORY)
    expect(internalUi.version).toBe(manifest.version)
    expect(internalUi.files).toContain('lib/client.js')
    const uiIndex = readFileSync(join(ROOT, 'packages/uitstalie/ui-memory/src/client/index.ts'), 'utf8')
    expect(uiIndex).toContain("'plugins.bundle.config'")
    expect(uiIndex).toContain('MEMORY_BUNDLE_PACKAGE')
    expect(uiIndex).not.toContain("'settings.section'")
    expect(readFileSync(join(ROOT, 'packages/uitstalie/ui-memory/src/section.ts'), 'utf8'))
      .toContain(`MEMORY_BUNDLE_PACKAGE = '${MEMORY_BUNDLE}'`)
  })

  it('carries the display metadata and icon the tarball descriptor embeds for memory', () => {
    const manifest = readJson('packages/uitstalie/memory-bundle/package.json') as Manifest & {
      readonly icon?: string
    }
    expect(manifest.icon).toBe('./icon.svg')
    expect(existsSync(join(ROOT, 'packages/uitstalie/memory-bundle/icon.svg'))).toBe(true)
    for (const language of ['de', 'en', 'es', 'fr', 'ja', 'pt', 'ru', 'zh']) {
      const locale = JSON.parse(readFileSync(join(ROOT, `packages/uitstalie/memory-bundle/locale/${language}.json`), 'utf8')) as {
        meta?: { title?: string; description?: string }
      }
      expect(locale.meta?.title).toEqual(expect.any(String))
      expect(locale.meta?.description).toEqual(expect.any(String))
    }
  })

  it('packages personality with its FWK core requirement, retained internal packages, and plugin-owned personality directories', () => {
    const manifest = readJson('packages/uitstalie/personality-bundle/package.json')
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(manifest.dsh?.bundle?.requires).toEqual([CORE_BUNDLE])
    expect(manifest.dsh?.bundle?.cleanup).toEqual([
      {
        id: 'personality-data',
        path: 'personality',
        kind: 'directory',
        title: {
          en: 'Global personality profile, output-style slots, writing rules, and legacy backup',
          zh: '全局人格档案、输出风格槽位、写作规则与旧版备份',
        },
      },
      {
        id: 'persona-cards',
        path: 'persona',
        kind: 'directory',
        title: {
          en: 'Role-play persona card files',
          zh: '角色扮演角色卡文件',
        },
      },
    ])
    expect(manifest.dsh?.bundle?.externalCleanup).toBeUndefined()
    expect(manifest.dependencies).toEqual({
      [INTERNAL_PERSONALITY]: 'workspace:*',
      [INTERNAL_UI_PERSONALITY]: 'workspace:*',
      [INTERNAL_PERSONA_CARD]: 'workspace:*',
    })
    expect(manifest.bundledDependencies).toEqual([
      INTERNAL_PERSONALITY, INTERNAL_UI_PERSONALITY, INTERNAL_PERSONA_CARD,
    ])
    const patch = readFileSync(join(ROOT, 'packages/uitstalie/personality-bundle/cordis.patch.yml'), 'utf8')
    expect(patch).toContain("- id: persona-card\n      name: '@deepseek-ai/dsh-persona-card'")
    expect(patch).toContain("- id: personality\n      name: '@deepseek-ai/dsh-personality'")
    expect(patch).toContain("- id: ui-personality\n      name: '@deepseek-ai/dsh-client-ui-personality'")
    expect(patch.match(/id: persona-card/gu)).toHaveLength(1)
    expect(patch.match(/id: personality/gu)).toHaveLength(1)
    expect(patch.match(/id: ui-personality/gu)).toHaveLength(1)
    const internalPersonality = readJson('packages/uitstalie/personality/package.json')
    expect(internalPersonality.name).toBe(INTERNAL_PERSONALITY)
    expect(internalPersonality.version).toBe(manifest.version)
    expect(internalPersonality.files).toContain('lib/index.js')
    const internalUi = readJson('packages/uitstalie/ui-personality/package.json')
    expect(internalUi.name).toBe(INTERNAL_UI_PERSONALITY)
    expect(internalUi.version).toBe(manifest.version)
    expect(internalUi.files).toContain('lib/client.js')
    const internalPersona = readJson('packages/uitstalie/persona-card/package.json')
    expect(internalPersona.name).toBe(INTERNAL_PERSONA_CARD)
    expect(internalPersona.version).toBe(manifest.version)
    expect(internalPersona.files).toContain('lib/index.js')
    const uiIndex = readFileSync(join(ROOT, 'packages/uitstalie/ui-personality/src/client/index.ts'), 'utf8')
    expect(uiIndex).toContain("'plugins.bundle.config'")
    expect(uiIndex).toContain('PERSONALITY_BUNDLE_PACKAGE')
    expect(uiIndex).not.toContain("'settings.section'")
    expect(readFileSync(join(ROOT, 'packages/uitstalie/ui-personality/src/section.ts'), 'utf8'))
      .toContain(`PERSONALITY_BUNDLE_PACKAGE = '${PERSONALITY_BUNDLE}'`)
  })

  it('carries the display metadata and icon the tarball descriptor embeds for personality', () => {
    const manifest = readJson('packages/uitstalie/personality-bundle/package.json') as Manifest & {
      readonly icon?: string
    }
    expect(manifest.icon).toBe('./icon.svg')
    expect(existsSync(join(ROOT, 'packages/uitstalie/personality-bundle/icon.svg'))).toBe(true)
    for (const language of ['de', 'en', 'es', 'fr', 'ja', 'pt', 'ru', 'zh']) {
      const locale = JSON.parse(readFileSync(join(ROOT, `packages/uitstalie/personality-bundle/locale/${language}.json`), 'utf8')) as {
        meta?: { title?: string; description?: string }
      }
      expect(locale.meta?.title).toEqual(expect.any(String))
      expect(locale.meta?.description).toEqual(expect.any(String))
    }
  })

  it('packages writing-lint with the FWK core requirement, its own rule reader, and no cleanup paths', () => {
    const manifest = readJson('packages/uitstalie/writing-lint-bundle/package.json')
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(manifest.dsh?.bundle?.requires).toEqual([CORE_BUNDLE])
    expect(manifest.dsh?.bundle?.cleanup).toBeUndefined()
    expect(manifest.dsh?.bundle?.externalCleanup).toBeUndefined()
    expect(manifest.dependencies).toEqual({ [INTERNAL_WRITING_LINT]: 'workspace:*' })
    expect(manifest.bundledDependencies).toEqual([INTERNAL_WRITING_LINT])

    const patch = readFileSync(join(ROOT, 'packages/uitstalie/writing-lint-bundle/cordis.patch.yml'), 'utf8')
    expect(patch).toContain("- id: tool-writing-lint\n      name: '@deepseek-ai/dsh-tool-writing-lint'")
    expect(patch.match(/id: tool-writing-lint/gu)).toHaveLength(1)
    expect(patch).not.toContain('requires:')
    expect(patch).not.toContain('dsh-personality')
    expect(patch).not.toContain('dsh-uitstalie-fwk-core')

    const internal = readJson('packages/uitstalie/tool-writing-lint/package.json')
    expect(internal.name).toBe(INTERNAL_WRITING_LINT)
    expect(internal.version).toBe(manifest.version)
    expect(internal.dependencies?.['@deepseek-ai/dsh-personality']).toBeUndefined()
    expect(internal.dependencies?.['@deepseek-ai/dsh-home-paths']).toBe('workspace:*')
    expect(internal.dependencies?.['yaml']).toBeDefined()
    expect(internal.files).toEqual(expect.arrayContaining(['assets', 'lib/index.js', 'src']))
    const lint = readFileSync(join(ROOT, 'packages/uitstalie/tool-writing-lint/src/lint.ts'), 'utf8')
    expect(lint).toContain("from './writing-rules.ts'")
    expect(lint).not.toContain('@deepseek-ai/dsh-personality')
    const reader = readFileSync(join(ROOT, 'packages/uitstalie/tool-writing-lint/src/writing-rules.ts'), 'utf8')
    expect(reader).toContain("from '@deepseek-ai/dsh-home-paths'")
    expect(reader).not.toContain('@deepseek-ai/dsh-personality')
    expect(reader).not.toContain('@deepseek-ai/dsh-uitstalie-')

    const base = readJson('packages/bundle/base/package.json')
    expect(base.dependencies?.['@deepseek-ai/dsh-tool-writing-lint']).toBeUndefined()
    const basePatch = readFileSync(join(ROOT, 'packages/bundle/base/cordis.patch.yml'), 'utf8')
    expect(basePatch).not.toContain('tool-writing-lint')
    const webApp = readJson('packages/bundle/web-app/package.json')
    expect(webApp.dependencies?.['@deepseek-ai/dsh-tool-writing-lint']).toBeUndefined()
    const webPatch = readFileSync(join(ROOT, 'packages/bundle/web-app/cordis.patch.uitstalie.yml'), 'utf8')
    expect(webPatch).not.toContain('tool-writing-lint')
    for (const asset of ['assets/rules.yaml', 'assets/lint-text.mjs']) {
      expect(existsSync(join(ROOT, 'packages/uitstalie/tool-writing-lint', asset))).toBe(true)
    }
  })

  it('carries the display metadata and icon the tarball descriptor embeds for writing-lint', () => {
    const manifest = readJson('packages/uitstalie/writing-lint-bundle/package.json') as Manifest & {
      readonly icon?: string
    }
    expect(manifest.icon).toBe('./icon.svg')
    expect(existsSync(join(ROOT, 'packages/uitstalie/writing-lint-bundle/icon.svg'))).toBe(true)
    for (const language of ['de', 'en', 'es', 'fr', 'ja', 'pt', 'ru', 'zh']) {
      const locale = JSON.parse(readFileSync(join(ROOT, `packages/uitstalie/writing-lint-bundle/locale/${language}.json`), 'utf8')) as {
        meta?: { title?: string; description?: string }
      }
      expect(locale.meta?.title).toEqual(expect.any(String))
      expect(locale.meta?.description).toEqual(expect.any(String))
    }
  })

  it('packages workspace with its FWK core requirement, retained toolset, and no deletable data paths', () => {
    const manifest = readJson('packages/uitstalie/workspace-bundle/package.json')
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(manifest.dsh?.bundle?.requires).toEqual([CORE_BUNDLE])
    expect(manifest.dsh?.bundle?.cleanup).toBeUndefined()
    expect(manifest.dsh?.bundle?.externalCleanup).toBeUndefined()
    expect(manifest.dependencies).toEqual({ [INTERNAL_WORKSPACE_TOOLS]: 'workspace:*' })
    expect(manifest.bundledDependencies).toEqual([INTERNAL_WORKSPACE_TOOLS])
    const patch = readFileSync(join(ROOT, 'packages/uitstalie/workspace-bundle/cordis.patch.yml'), 'utf8')
    expect(patch).toContain("- id: workspace-tools\n      name: '@deepseek-ai/dsh-workspace-tools'")
    expect(patch.match(/id: workspace-tools/gu)).toHaveLength(1)
    const internal = readJson('packages/uitstalie/workspace-tools/package.json')
    expect(internal.name).toBe(INTERNAL_WORKSPACE_TOOLS)
    expect(internal.version).toBe(manifest.version)
    expect(internal.dependencies?.[INTERNAL_WORKSPACE_STORAGE]).toBe('workspace:*')
    expect(internal.files).toContain('lib/*.js')
    expect(readFileSync(join(ROOT, 'packages/uitstalie/workspace-tools/src/index.ts'), 'utf8'))
      .toContain("export { apply, Config, inject, name } from './api.ts'")
    expect(readFileSync(join(ROOT, 'packages/uitstalie/workspace-tools/src/read-inputs.ts'), 'utf8'))
      .toContain('read_inputs')
  })

  it('carries the display metadata and icon the tarball descriptor embeds for workspace', () => {
    const manifest = readJson('packages/uitstalie/workspace-bundle/package.json') as Manifest & {
      readonly icon?: string
    }
    expect(manifest.icon).toBe('./icon.svg')
    expect(existsSync(join(ROOT, 'packages/uitstalie/workspace-bundle/icon.svg'))).toBe(true)
    for (const language of ['de', 'en', 'es', 'fr', 'ja', 'pt', 'ru', 'zh']) {
      const locale = JSON.parse(readFileSync(join(ROOT, `packages/uitstalie/workspace-bundle/locale/${language}.json`), 'utf8')) as {
        meta?: { title?: string; description?: string }
      }
      expect(locale.meta?.title).toEqual(expect.any(String))
      expect(locale.meta?.description).toEqual(expect.any(String))
    }
  })
})
