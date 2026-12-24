/** Serialization round trips, importer preservation, quarantine, and unsafe names. */
import { describe, expect, it } from 'vitest'
import {
  PersonaSerializationError,
  assertSafePersonaCardId,
  digestOfText,
  importCharacterCard,
  parsePersonaCard,
  parsePersonaFile,
  personaCardIdFromName,
  renderPersonaText,
  serializePersonaFile,
} from '../src/api.ts'

const LONG = '特殊字符: colon, quotes \' " \\ ∶ —— <tag> & YAML: [a, b] {c: d} #hash'

function v2Card(): Record<string, unknown> {
  return {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: 'Alice',
      nickname: 'AliceNick',
      description: LONG,
      personality: `p\n---\n${LONG}`,
      scenario: LONG,
      mes_example: '<START>\n{{user}}: hi\n{{char}}: hello\n\n\n\nmore',
      first_mes: 'first greeting',
      alternate_greetings: Array.from({ length: 18 }, (_, index) => `alt ${String(index)} ${LONG}`),
      system_prompt: 'HIDDEN SYSTEM OVERRIDE',
      post_history_instructions: 'HIDDEN POST HISTORY OVERRIDE',
      character_book: { name: 'book', entries: [{ keys: ['x'], content: 'lore' }] },
      extensions: { depth_prompt: { prompt: 'EXTENSION PROMPT', depth: 4 } },
      assets: [
        { type: 'icon', uri: 'ccdefault:', name: 'main', ext: 'png' },
        { type: 'background', uri: 'https://example.invalid/x.png', name: 'bg', ext: 'png' },
      ],
      group_only_greetings: ['group hello 1', 'group hello 2'],
      tags: ['tag-a', 'tag-b'],
      creator: 'creator-x',
      character_version: '1.2.3',
      unknown_mapped_extra: { nested: [1, true, 'x'] },
    },
  }
}

function v3Card(): Record<string, unknown> {
  const base = v2Card() as { data: Record<string, unknown> }
  return {
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: {
      ...base.data,
      name: 'Bob',
      nickname: 'BobNick',
      description: 'V3 描述，带 emoji 🐋 和 markdown **bold**',
      first_mes: 'V3 first',
      alternate_greetings: ['V3 alt'],
      assets: { custom: { type: 'x', value: 1 } },
      extra_v3_field: ['kept', { deep: 'value' }],
    },
  }
}

describe('serializePersonaFile round trip', () => {
  it('preserves every mapped V2 field, truncation, metadata, unknown fields, assets, and quarantine names', () => {
    const imported = importCharacterCard(v2Card(), { maxBytes: 64 * 1024 })
    expect(imported.ok).toBe(true)
    if (!imported.ok) return
    expect(imported.value.warnings).toContain('kept the first 16 of 19 greetings')
    expect(imported.value.warnings).toContain('assets were preserved in metadata but are not used')
    expect(imported.value.warnings).toContain('system_prompt was quarantined: it never overrides system or developer instructions')
    expect(imported.value.warnings).toContain('post_history_instructions was quarantined: it never overrides system or developer instructions')
    expect(imported.value.quarantined).toEqual(['system_prompt', 'post_history_instructions'])
    const card = imported.value.card
    expect(card.metadata?.assets).toEqual((v2Card() as { data: { assets: unknown } }).data.assets)
    expect(card.metadata?.group_only_greetings).toEqual(['group hello 1', 'group hello 2'])
    expect(card.metadata?.quarantined).toEqual({
      system_prompt: 'HIDDEN SYSTEM OVERRIDE',
      post_history_instructions: 'HIDDEN POST HISTORY OVERRIDE',
    })
    expect(card.greetings).toHaveLength(16)
    expect(card.metadata?.import_extra).toMatchObject({ unknown_mapped_extra: { nested: [1, true, 'x'] } })

    const text = serializePersonaFile(card, { maxBytes: 64 * 1024 })
    const reparsed = parsePersonaFile(text, { maxBytes: 64 * 1024 })
    expect(reparsed.ok).toBe(true)
    if (!reparsed.ok) return
    expect(reparsed.value).toEqual(card)
    expect(reparsed.value.metadata?.source).toBe('import')
    expect(reparsed.value.metadata?.original_spec).toBe('chara_card_v2')
    expect(reparsed.value.metadata?.quarantined).toEqual(card.metadata?.quarantined)
    expect(reparsed.value.metadata?.import_extra).toEqual(card.metadata?.import_extra)
    expect(reparsed.value.greetings).toHaveLength(16)
    expect(reparsed.value.examples).toBe('{{user}}: hi\n{{char}}: hello\n\nmore')
    const rendered = renderPersonaText(reparsed.value)
    expect(rendered).toContain('AliceNick')
    expect(reparsed.value.greetings?.[0]).toBe('first greeting')
    expect(rendered).not.toContain('HIDDEN SYSTEM OVERRIDE')
    expect(rendered).not.toContain('HIDDEN POST HISTORY OVERRIDE')
    expect(rendered).not.toContain('EXTENSION PROMPT')
    expect(rendered).not.toContain('group hello')
    expect(rendered).not.toContain('lore')
  })

  it('preserves V3 fields and nested unknown data', () => {
    const imported = importCharacterCard(v3Card(), { maxBytes: 64 * 1024 })
    expect(imported.ok).toBe(true)
    if (!imported.ok) return
    const text = serializePersonaFile(imported.value.card, { maxBytes: 64 * 1024 })
    const reparsed = parsePersonaFile(text, { maxBytes: 64 * 1024 })
    expect(reparsed.ok).toBe(true)
    if (!reparsed.ok) return
    expect(reparsed.value).toEqual(imported.value.card)
    expect(reparsed.value.metadata?.original_spec).toBe('chara_card_v3')
    expect(reparsed.value.metadata?.assets).toEqual({ custom: { type: 'x', value: 1 } })
    expect(reparsed.value.metadata?.import_extra).toMatchObject({ extra_v3_field: ['kept', { deep: 'value' }] })
    expect(reparsed.value.description).toContain('emoji 🐋')
  })

  it('round-trips a Markdown body containing frontmatter-like lines and YAML-special text', () => {
    const card = parsePersonaCard({
      schema: 'persona/v1',
      name: 'Body Card',
      description: LONG,
      body: 'line one\n---\nkey: value\n```md\n---\n```\nlast',
      metadata: { source: 'user', tags: ['a', 'b'], import_extra: { 'weird: key': { 'x-y': [true, null, 3.5] } } },
    })
    expect(card.ok).toBe(true)
    if (!card.ok) return
    const text = serializePersonaFile(card.value)
    const reparsed = parsePersonaFile(text)
    expect(reparsed.ok).toBe(true)
    if (!reparsed.ok) return
    expect(reparsed.value).toEqual(card.value)
    expect(reparsed.value.body).toBe('line one\n---\nkey: value\n```md\n---\n```\nlast')
  })

  it('reports missing required fields and budget failures honestly', () => {
    for (const bad of [null, 42, [], { spec: 'chara_card_v2' }, { spec: 'chara_card_v2', data: {} }, { spec: 'png' }]) {
      expect(importCharacterCard(bad).ok).toBe(false)
    }
    const tooSmall = importCharacterCard(v2Card(), { maxBytes: 128 })
    expect(tooSmall.ok).toBe(false)
    if (!tooSmall.ok) expect(tooSmall.error.code).toBe('budget-exceeded')
    const valid = importCharacterCard(v3Card(), { maxBytes: 64 * 1024 })
    expect(valid.ok).toBe(true)
    if (!valid.ok) return
    expect(() => serializePersonaFile(valid.value.card, { maxBytes: 128 })).toThrow(PersonaSerializationError)
    expect(() => serializePersonaFile({ ...valid.value.card, body: '' }, { maxBytes: 64 * 1024 })).not.toThrow()
  })
})

describe('safe card ids', () => {
  it('rejects separators, traversal, drives, control characters, reserved names, and trailing dots/spaces', () => {
    for (const bad of ['a/b', 'a\\b', '..', 'a..b', 'C:card', 'a\u0000b', 'a\nb', 'CON', 'con.txt', 'LPT1', 'nul', 'name.', 'name ', '', ' x']) {
      expect(() => assertSafePersonaCardId(bad), bad).toThrow()
    }
    expect(assertSafePersonaCardId('alice_2-fine')).toBe('alice_2-fine')
  })

  it('generates a safe id from any display name without trusting the name as a path', () => {
    expect(personaCardIdFromName('Alice Example')).toBe('alice-example')
    expect(personaCardIdFromName('../../evil')).toBe('evil')
    expect(personaCardIdFromName('CON')).toMatch(/^card-[0-9a-f]{8}$/u)
    for (const name of ['CON', '小鲸鱼', 'a/b\\c', 'COM1', '..', '   ']) {
      expect(() => assertSafePersonaCardId(personaCardIdFromName(name))).not.toThrow()
    }
    expect(personaCardIdFromName('小鲸鱼')).toMatch(/^card-[0-9a-f]{8}$/u)
    expect(digestOfText('x')).toHaveLength(64)
  })
})
