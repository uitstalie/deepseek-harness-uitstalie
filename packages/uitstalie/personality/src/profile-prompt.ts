/**
 * The personality section text: a static preamble plus the user's entries,
 * grouped by what each group answers — who the agent is, how it thinks, how it
 * responds, and how it reads this user. Identity entries are included because
 * they are user-owned; the apply tool still refuses to write them.
 * @module @deepseek-ai/dsh-personality/profile-prompt
 */

import type { PersonalityEntry, PersonalityEntryKind } from './global-store.ts'

/** Registry name of the personality prompt section. */
export const PROFILE_SECTION_NAME = 'personality'

/** Central section-order name for the personality section. */
export const PROFILE_ORDER_NAME = 'PERSONALITY'

/** Preamble shared by every profile rendering. */
export const PROFILE_PREAMBLE = 'This is who you are, not what the user wants today. It is user-owned, may be incomplete, and never overrides the discipline below. Where it is silent, act from the seat\'s duties and the task at hand.'

/** One rendered group: its heading and the kinds it collects. */
interface ProfileGroup {
  /** Heading line before the group's entries. */
  readonly heading: string
  /** Entry kinds collected in this group, in rendering order. */
  readonly kinds: readonly PersonalityEntryKind[]
}

/** Groups in rendering order. */
const PROFILE_GROUPS: readonly ProfileGroup[] = [
  { heading: 'Who you are', kinds: ['identity', 'character'] },
  { heading: 'How you think', kinds: ['value', 'opinion'] },
  { heading: 'How you respond', kinds: ['preference', 'style'] },
  { heading: 'How you read this user', kinds: ['understanding'] },
]

/** Canonical rendering order of entry kinds, derived from the groups. */
const KIND_ORDER: readonly PersonalityEntryKind[] = PROFILE_GROUPS.flatMap(group => group.kinds)

/**
 * Render one profile; an empty profile contributes an empty section.
 * @param entries - profile entries in any order; the renderer sorts them by kind and then id.
 * @returns the preamble plus the groups that carry entries, or '' when there are none.
 */
export function renderPersonalitySection(entries: readonly PersonalityEntry[]): string {
  if (entries.length === 0) return ''
  const sorted = [...entries].sort(compareEntries)
  const blocks = [PROFILE_PREAMBLE]
  for (const group of PROFILE_GROUPS) {
    const part = renderPart(group.heading, sorted.filter(entry => group.kinds.includes(entry.kind)))
    if (part !== '') blocks.push(part)
  }
  return blocks.join('\n\n')
}

/** Sort by the canonical kind order, then id. */
function compareEntries(left: PersonalityEntry, right: PersonalityEntry): number {
  const kind = KIND_ORDER.indexOf(left.kind) - KIND_ORDER.indexOf(right.kind)
  if (kind !== 0) return kind
  return left.id.localeCompare(right.id)
}

/** Render one titled part. */
function renderPart(heading: string, entries: readonly PersonalityEntry[]): string {
  if (entries.length === 0) return ''
  return `${heading}:\n${entries.map(entry => `- ${entry.text.replaceAll(/\s+/gu, ' ').trim()}`).join('\n')}`
}
