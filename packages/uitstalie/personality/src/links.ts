/**
 * Explicit links between the code-level Agent role and an output-style slot.
 *
 * The role stays a code-level distinction for permissions and tools; it no
 * longer selects an output-style file by name. A link table maps every
 * `AgentRole` to one output-style slot, and the default table reproduces the
 * historical selection (super → super slot, other roles → ordinary slot).
 * Configuration may override individual links; an unknown role or slot fails
 * at load instead of falling back.
 * @module @deepseek-ai/dsh-personality/links
 */

import { HarnessError } from '@deepseek-ai/dsh-error'
import type { AgentRole } from '@deepseek-ai/dsh-agent'
import { OUTPUT_STYLE_SLOTS } from './output-style.ts'
import type { OutputStyleSlot } from './output-style.ts'

/** Every Agent role a link must bind. */
export const OUTPUT_STYLE_ROLES = ['agent', 'subagent', 'super'] as const satisfies readonly AgentRole[]

/** One linked Agent role. */
export type OutputStyleRole = typeof OUTPUT_STYLE_ROLES[number]

/** Default role → output-style slot links; reproduces the historical selection. */
export const DEFAULT_OUTPUT_STYLE_LINKS: Readonly<Record<OutputStyleRole, OutputStyleSlot>> = Object.freeze({
  agent: 'ordinary',
  subagent: 'ordinary',
  super: 'super',
})

/** Typed failure for an invalid output-style link table. */
export class PersonalityLinkError extends HarnessError {
  /**
   * @param message - reason naming the unknown role or slot.
   */
  constructor(message: string) {
    super(message, 'PERSONALITY_INVALID_LINK')
  }
}

/**
 * Resolve the effective role → slot link table.
 * @param overrides - configured links keyed by role; omitted keys keep the defaults.
 * @returns a complete table covering every role.
 * @throws PersonalityLinkError when a configured role or slot is unknown or the value is not a mapping.
 */
export function resolveOutputStyleLinks(
  overrides: Readonly<Record<string, unknown>> | undefined,
): Readonly<Record<OutputStyleRole, OutputStyleSlot>> {
  if (overrides === undefined) return DEFAULT_OUTPUT_STYLE_LINKS
  if (typeof overrides !== 'object' || overrides === null || Array.isArray(overrides)) {
    throw new PersonalityLinkError('outputStyleLinks must be a mapping from role to output-style slot')
  }
  const resolved: Record<OutputStyleRole, OutputStyleSlot> = { ...DEFAULT_OUTPUT_STYLE_LINKS }
  for (const [role, slot] of Object.entries(overrides)) {
    if (!(OUTPUT_STYLE_ROLES as readonly string[]).includes(role)) {
      throw new PersonalityLinkError(
        `outputStyleLinks has unknown role ${JSON.stringify(role)}; expected one of: ${OUTPUT_STYLE_ROLES.join(', ')}`,
      )
    }
    if (typeof slot !== 'string' || !(OUTPUT_STYLE_SLOTS as readonly string[]).includes(slot)) {
      throw new PersonalityLinkError(
        `outputStyleLinks.${role} has unknown slot ${JSON.stringify(slot)}; expected one of: ${OUTPUT_STYLE_SLOTS.join(', ')}`,
      )
    }
    resolved[role as OutputStyleRole] = slot as OutputStyleSlot
  }
  return resolved
}

/**
 * Select the output-style slot for one resolved role through the link table.
 * @param role - Agent role; an absent runtime role is the ordinary `agent`.
 * @param links - complete link table returned by {@link resolveOutputStyleLinks}.
 * @returns the linked output-style slot.
 * @throws PersonalityLinkError when the role has no link in the table.
 */
export function outputStyleSlotFor(
  role: string | undefined,
  links: Readonly<Record<OutputStyleRole, OutputStyleSlot>>,
): OutputStyleSlot {
  const key = role ?? 'agent'
  if (!(OUTPUT_STYLE_ROLES as readonly string[]).includes(key)) {
    throw new PersonalityLinkError(`agent role ${JSON.stringify(key)} has no output-style link`)
  }
  return links[key as OutputStyleRole]
}
