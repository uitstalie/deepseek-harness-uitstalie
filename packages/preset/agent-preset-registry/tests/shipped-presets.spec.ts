/**
 * The shipped presets declare the display copy the locale dictionaries carry:
 * every preset names both keys, and each preset's keys follow its own id so no
 * two presets share one. A preset that stops declaring copy fails here.
 * @module @deepseek-ai/dsh-agent-preset-registry/tests/shipped-presets
 */
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { DEFAULT_SCHEMA, Type, load } from 'js-yaml'
import { describe, expect, it } from 'vitest'

/** Repository directory holding the shipped agent presets. */
const PRESET_DIR = resolve(import.meta.dirname, '../../../bundle/web-app/presets')

/** A preset file's `!!js` expression, which the loader would evaluate; this test reads structure only. */
const JsExpression = new Type('tag:yaml.org,2002:js', {
  kind: 'scalar',
  construct: (data: string) => ({ js: data }),
})

/** Parse one preset patch file with the `!!js` tag accepted. */
const loadPreset = (text: string): unknown => load(text, { schema: DEFAULT_SCHEMA.extend([JsExpression]) })

/** One preset file and the copy declaration its preset row publishes. */
interface PresetDeclaration {
  /** File name inside {@link PRESET_DIR}. */
  readonly file: string
  /** Preset id the row declares. */
  readonly id: string | undefined
  /** Display copy keys the row declares, as written. */
  readonly copy: { readonly name?: unknown; readonly description?: unknown } | undefined
}

/** Read every shipped preset file and the display copy it declares. */
function shippedPresets(): PresetDeclaration[] {
  return readdirSync(PRESET_DIR)
    .filter(file => file.endsWith('.patch.yml'))
    .map((file) => {
      const text = readFileSync(resolve(PRESET_DIR, file), 'utf8')
      const rows = loadPreset(text) as {
        insert?: readonly {
          config?: { id?: string; copy?: { name?: unknown; description?: unknown } }
        }[]
      }[]
      const declaration = rows.flatMap(row => row.insert ?? [])[0]
      return { file, id: declaration?.config?.id, copy: declaration?.config?.copy }
    })
}

/** The copy key a preset id derives for one field, for example `presetSubagentSlimName`. */
function derivedKey(id: string, field: 'Name' | 'Description'): string {
  const pascal = id.split('-').map(part => `${part.charAt(0).toUpperCase()}${part.slice(1)}`).join('')
  return `preset${pascal}${field}`
}

const presets = shippedPresets()

describe('shipped preset display copy', () => {
  it('every shipped preset declares both copy keys', () => {
    expect(presets).toHaveLength(10)
    for (const preset of presets) {
      expect(typeof preset.copy?.name, preset.file).toBe('string')
      expect(typeof preset.copy?.description, preset.file).toBe('string')
    }
  })

  it('names the keys of its own preset, so no two presets share one', () => {
    const keys: string[] = []
    for (const preset of presets) {
      expect(typeof preset.id, preset.file).toBe('string')
      expect(preset.copy?.name, preset.file).toBe(derivedKey(preset.id ?? '', 'Name'))
      expect(preset.copy?.description, preset.file).toBe(derivedKey(preset.id ?? '', 'Description'))
      keys.push(String(preset.copy?.name), String(preset.copy?.description))
    }
    expect(new Set(keys).size).toBe(presets.length * 2)
  })
})
