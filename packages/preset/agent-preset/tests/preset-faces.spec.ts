/**
 * The shipped presets declare the tool face they get: every restricted preset's
 * allow list is complete, no preset restates a tool the face adds itself, and
 * no preset description states a tool its face does not carry.
 * @module @deepseek-ai/dsh-agent-preset/tests/preset-faces
 */
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { DEFAULT_SCHEMA, Type, load } from 'js-yaml'
import { describe, expect, it } from 'vitest'
import { ALWAYS_VISIBLE, presetToolFace } from '../src/tool-face.ts'

/** Repository directory holding the shipped agent presets. */
const PRESET_DIR = resolve(import.meta.dirname, '../../../bundle/web-app/presets')

/** A preset file's `!!js` expression, which the loader would evaluate; this test reads structure only. */
const JsExpression = new Type('tag:yaml.org,2002:js', {
  kind: 'scalar',
  construct: (data: string) => ({ js: data }),
})

/** Parse one preset patch file with the `!!js` tag accepted. */
const loadPreset = (text: string): unknown => load(text, { schema: DEFAULT_SCHEMA.extend([JsExpression]) })

/** One preset file's declaration row and the allow list of its tool-face row. */
interface PresetDeclaration {
  readonly file: string
  readonly text: string
  readonly description: string
  readonly allow: readonly string[]
  readonly restricted: boolean
}

interface PresetRow {
  readonly name?: string
  readonly config?: { readonly allow?: readonly string[] } | readonly PresetRow[]
}

/** Every row in a declaration, descending into `cordis:group` child-row lists. */
function flattenRows(rows: readonly PresetRow[]): PresetRow[] {
  return rows.flatMap(row => [
    row,
    ...Array.isArray(row.config) ? flattenRows(row.config as readonly PresetRow[]) : [],
  ])
}

/** Read every shipped preset file and the tool-face allow list it declares. */
function shippedPresets(): PresetDeclaration[] {
  return readdirSync(PRESET_DIR)
    .filter(file => file.endsWith('.patch.yml'))
    .map((file) => {
      const text = readFileSync(resolve(PRESET_DIR, file), 'utf8')
      const rows = loadPreset(text) as {
        insert?: readonly {
          config?: {
            description?: string
            add?: readonly PresetRow[]
            plugins?: readonly PresetRow[]
          }
        }[]
      }[]
      const declarations = rows.flatMap(row => row.insert ?? [])
      const rowsOf = declarations.flatMap(row => [
        ...row.config?.add ?? [],
        ...row.config?.plugins ?? [],
      ])
      const face = flattenRows(rowsOf).find(row => row.name === '@deepseek-ai/dsh-agent-preset/tool-face')
      const faceConfig = face?.config
      const allow = faceConfig !== undefined && !Array.isArray(faceConfig) && 'allow' in faceConfig
        ? faceConfig.allow ?? []
        : []
      return {
        file,
        text,
        description: declarations[0]?.config?.description ?? '',
        allow,
        restricted: face !== undefined,
      }
    })
}

const presets = shippedPresets()
const restricted = presets.filter(preset => preset.restricted)

describe('shipped preset tool faces', () => {
  it('reads the chat preset from config.plugins as a restricted face', () => {
    const chat = presets.find(preset => preset.file === 'chat.patch.yml')
    expect(chat?.restricted).toBe(true)
    expect(chat?.allow).toEqual(['web_fetch', 'web_search'])
  })

  it('every restricted preset declares a non-empty allow list the face accepts', () => {
    expect(presets).toHaveLength(10)
    expect(restricted.length).toBeGreaterThan(0)
    for (const preset of restricted) {
      expect(preset.allow.length, preset.file).toBeGreaterThan(0)
      expect(() => presetToolFace(preset.allow), preset.file).not.toThrow()
    }
  })

  it('no preset restates a tool the face adds itself', () => {
    for (const preset of presets) {
      for (const name of ALWAYS_VISIBLE) expect(preset.allow, preset.file).not.toContain(name)
    }
  })

  it('every tool name a restricted description mentions is on its face', () => {
    // A description that enumerates tools is a second table of the face; it
    // drifts the moment the allow list changes.
    for (const preset of restricted) {
      const mentioned = preset.description.match(/\b[a-z][a-z0-9]*_[a-z0-9_]+\b/g) ?? []
      const face = presetToolFace(preset.allow)
      for (const name of mentioned) expect([...face], `${preset.file} description names ${name}`).toContain(name)
    }
  })

  it('no preset header restates the face size', () => {
    // A prose count drifts the moment the allow list changes; the declaration
    // is the only place the face size lives.
    const counted = /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+)[- ]tool(?: face|s face)\b/i
    for (const preset of presets) {
      expect(preset.text, preset.file).not.toMatch(counted)
    }
  })

  it('keeps read-only checks and the fine-grained reply channel on the always-visible baseline', () => {
    expect(ALWAYS_VISIBLE).toEqual([
      'writing_lint', 'refresh', 'workspace_message_send', 'workspace_message_edit', 'workspace_message_retract',
    ])
    for (const file of ['reviewer.patch.yml', 'commander.patch.yml', 'actor.patch.yml', 'subagent-slim.patch.yml']) {
      const preset = restricted.find(item => item.file === file)
      expect(preset, file).toBeDefined()
      const face = presetToolFace(preset?.allow ?? [])
      expect(face.has('refresh'), file).toBe(true)
      expect(face.has('workspace_message_send'), file).toBe(true)
      expect(face.has('workspace_message_edit'), file).toBe(true)
      expect(face.has('workspace_message_retract'), file).toBe(true)
      for (const composite of ['workspace_sessions', 'workspace_tasks', 'workspace_message']) {
        expect(face.has(composite), `${file} keeps ${composite}`).toBe(false)
      }
      for (const name of face) {
        expect(name.startsWith('workspace_intents'), `${file} does not keep the retired ${name}`).toBe(false)
      }
    }
  })
})
