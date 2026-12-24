import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../../../..')
const BUNDLE_DIR = join(ROOT, 'packages/uitstalie/personality-bundle')
const PERSONALITY_DIR = join(ROOT, 'packages/uitstalie/personality')
const UI_DIR = join(ROOT, 'packages/uitstalie/ui-personality')
const PERSONA_DIR = join(ROOT, 'packages/uitstalie/persona-card')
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

describe('personality plugin bundle', () => {
  it('declares the FWK core requirement and bundles the retained personality, ui-personality, and persona-card packages', () => {
    const manifest = readJson(join(BUNDLE_DIR, 'package.json'))
    expect(manifest.name).toBe('@deepseek-ai/dsh-uitstalie-personality')
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(manifest.dsh?.bundle?.requires).toEqual([CORE_BUNDLE])
    expect(manifest.dependencies).toEqual({
      '@deepseek-ai/dsh-personality': 'workspace:*',
      '@deepseek-ai/dsh-client-ui-personality': 'workspace:*',
      '@deepseek-ai/dsh-persona-card': 'workspace:*',
    })
    expect(manifest.bundledDependencies).toEqual([
      '@deepseek-ai/dsh-personality',
      '@deepseek-ai/dsh-client-ui-personality',
      '@deepseek-ai/dsh-persona-card',
    ])
    expect(manifest.files).toEqual(expect.arrayContaining(['cordis.patch.yml', 'icon.svg', 'locale/*.json', 'src']))
    const internal = readJson(join(PERSONALITY_DIR, 'package.json'))
    expect(internal.name).toBe('@deepseek-ai/dsh-personality')
    expect(internal.version).toBe(manifest.version)
    expect(internal.files).toContain('lib/index.js')
    const ui = readJson(join(UI_DIR, 'package.json'))
    expect(ui.name).toBe('@deepseek-ai/dsh-client-ui-personality')
    expect(ui.version).toBe(manifest.version)
    expect(ui.files).toContain('lib/client.js')
    const persona = readJson(join(PERSONA_DIR, 'package.json'))
    expect(persona.name).toBe('@deepseek-ai/dsh-persona-card')
    expect(persona.version).toBe(manifest.version)
    expect(persona.files).toContain('lib/index.js')
  })

  it('inserts the three retained rows once, keeps persona-card default-off, and puts every form on the personality bundle page', () => {
    const patch = readFileSync(join(BUNDLE_DIR, 'cordis.patch.yml'), 'utf8')
    expect(patch.match(/- id: persona-card/gu)).toHaveLength(1)
    expect(patch.match(/- id: personality/gu)).toHaveLength(1)
    expect(patch.match(/- id: ui-personality/gu)).toHaveLength(1)
    expect(patch).toContain("name: '@deepseek-ai/dsh-persona-card'")
    expect(patch).toContain("name: '@deepseek-ai/dsh-personality'")
    expect(patch).toContain("name: '@deepseek-ai/dsh-client-ui-personality'")
    expect(patch).not.toContain('dafeiyu')
    expect(patch).not.toContain('ui-dafeiyu')

    const provider = readFileSync(join(PERSONA_DIR, 'src/provider.ts'), 'utf8')
    expect(provider).toContain("id: 'persona'")
    expect(provider).toContain('enabled: z.boolean().default(false).volatile()')
    expect(provider).not.toContain('enabledByDefault')
    expect(provider).toContain('watcher = watch(directory, { persistent: false }')

    const entry = readFileSync(join(UI_DIR, 'src/client/index.ts'), 'utf8')
    expect(entry).toContain("scoped.slots.inject('plugins.bundle.config'")
    expect(entry).toContain('key: PERSONALITY_BUNDLE_PACKAGE')
    expect(entry).not.toContain("'settings.section'")
    expect(entry).toContain("'settings.output-style'")
    expect(entry).toContain("'settings.writing-rules'")
    expect(entry).toContain("'settings.persona-card'")
    expect(readFileSync(join(UI_DIR, 'src/section.ts'), 'utf8'))
      .toContain("PERSONALITY_BUNDLE_PACKAGE = '@deepseek-ai/dsh-uitstalie-personality'")
    const page = readFileSync(join(UI_DIR, 'src/client/PersonalityBundlePage.tsx'), 'utf8')
    expect(page).toContain('OutputStyleSection')
    expect(page).toContain('WritingRulesSection')
    expect(page).toContain('PersonaCardSection')
    expect(page).toContain('discardOnLeave')

    expect(readFileSync(join(BUNDLE_DIR, 'src/index.ts'), 'utf8')).toContain('export {}')
  })

  it('declares only the bundle-owned personality and persona directories as cleanup data', () => {
    const manifest = readJson(join(BUNDLE_DIR, 'package.json'))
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
    const serialized = JSON.stringify(manifest.dsh?.bundle?.cleanup)
    for (const shared of ['sessions', 'storages', 'workspaces', 'projects', '.dsh', 'user', 'cache', 'plugin-packages', 'memory']) {
      expect(serialized).not.toContain(shared)
    }
  })

  it('keeps profile overrides and the profile tarball copy out of the manifest cleanup list and leaves them to the Host plan', () => {
    const manifest = readJson(join(BUNDLE_DIR, 'package.json'))
    const serialized = JSON.stringify(manifest.dsh?.bundle?.cleanup)
    expect(serialized).not.toContain('cordis.patch.yml')
    expect(serialized).not.toContain('profile-tarball')
    expect(serialized).not.toContain('tarball')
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
