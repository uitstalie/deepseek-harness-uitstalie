/**
 * Lossless `persona/v1` Markdown file serialization and parsing.
 *
 * A card file is YAML frontmatter plus an optional Markdown body. Serialization validates the
 * card with the same parser and verifies that parsing the produced text returns the same card.
 * @module @deepseek-ai/dsh-persona-card/serialize
 */

import { isDeepStrictEqual } from 'node:util'
import { stringify } from 'yaml'
import { parsePersonaCard } from './card.ts'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { parse } from 'yaml'
import type { ParsePersonaOptions, PersonaCard, PersonaResult } from './types.ts'

/** Typed failure while serializing an invalid persona card. */
export class PersonaSerializationError extends HarnessError {
  /**
   * @param message - failed validation or round-trip reason.
   */
  constructor(message: string) {
    super(message, 'PERSONA_SERIALIZE_INVALID')
  }
}

/**
 * Parse one Markdown card file: YAML frontmatter plus optional body.
 * @param text - the file contents.
 * @param options - the injection budget.
 * @returns the parsed card, or the validation failure.
 */
export const parsePersonaFile = (text: string, options: { maxBytes?: number } = {}): PersonaResult<PersonaCard> => {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/u.exec(text)
  if (match === null) {
    return Object.freeze({ ok: false, error: Object.freeze({ code: 'invalid-card', message: 'a card file needs a YAML frontmatter block' }) })
  }
  let front: unknown
  try {
    front = parse(match[1] ?? '')
  } catch (error: unknown) {
    return Object.freeze({ ok: false, error: Object.freeze({ code: 'invalid-card', message: `invalid YAML frontmatter: ${error instanceof Error ? error.message : String(error)}` }) })
  }
  if (typeof front !== 'object' || front === null || Array.isArray(front)) {
    return Object.freeze({ ok: false, error: Object.freeze({ code: 'invalid-card', message: 'frontmatter must be a YAML object' }) })
  }
  const body = (match[2] ?? '').trim()
  return parsePersonaCard({ ...(front as Record<string, unknown>), ...(body === '' ? {} : { body }) }, options)
}

/**
 * Serialize one persona card to the canonical Markdown file text.
 *
 * The parser normalizes and validates the card first; the produced text is parsed again and
 * must yield a deeply equal card. Quarantined imported fields remain inside `metadata` and the
 * renderer never promotes them into instructions.
 * @param card - persona card to serialize.
 * @param options - the injection budget checked before and after serialization.
 * @returns YAML frontmatter and an optional trimmed Markdown body.
 * @throws PersonaSerializationError when the card is invalid or the round trip does not preserve it.
 */
export function serializePersonaFile(card: PersonaCard, options: ParsePersonaOptions = {}): string {
  const parsed = parsePersonaCard(card, options)
  if (!parsed.ok) {
    throw new PersonaSerializationError(`cannot serialize persona card (${parsed.error.code}): ${parsed.error.message}`)
  }
  const value = parsed.value
  const body = value.body?.trim()
  const expected: PersonaCard = body === undefined || body === ''
    ? stripBody(value)
    : { ...value, body }
  const front: Record<string, unknown> = {
    schema: expected.schema,
    name: expected.name,
  }
  for (const field of ['description', 'personality', 'scenario', 'style', 'examples'] as const) {
    if (expected[field] !== undefined) front[field] = expected[field]
  }
  if (expected.greetings !== undefined && expected.greetings.length > 0) front.greetings = [...expected.greetings]
  if (expected.state_schema !== undefined) front.state_schema = expected.state_schema
  if (expected.lorebook !== undefined) front.lorebook = expected.lorebook
  if (expected.metadata !== undefined) front.metadata = expected.metadata
  const yaml = stringify(front, { lineWidth: 0 })
  const text = `---\n${yaml}---\n${body === undefined || body === '' ? '' : `\n${body}\n`}`
  const reparsed = parsePersonaFile(text, options)
  if (!reparsed.ok) {
    throw new PersonaSerializationError(`serialized persona card does not parse: ${reparsed.error.message}`)
  }
  if (!isDeepStrictEqual(reparsed.value, expected)) {
    throw new PersonaSerializationError('serialized persona card does not preserve every mapped, metadata, and quarantine field')
  }
  return text
}

/** Drop an empty or whitespace-only body. */
function stripBody(card: PersonaCard): PersonaCard {
  if (card.body === undefined) return card
  const { body: _omitted, ...rest } = card
  return rest
}
