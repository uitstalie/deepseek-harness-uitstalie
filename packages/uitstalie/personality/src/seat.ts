/**
 * Seat profiles: how much of the persona and style layers one agent renders.
 *
 * A seat is derived from the Session's agent-preset id. Dialogue seats (the
 * long-running super and general-purpose agents) render the full persona and
 * output style; task seats render the brief identity and no persona or
 * style, keeping the writing rules. A seat never changes the tool face or the
 * wire contract.
 * @module @deepseek-ai/dsh-personality/seat
 */

/** Conversation kind a seat serves. */
export type SeatMode = 'dialogue' | 'task'

/** Persona rendering depth of a seat. */
export type SeatPersona = 'full' | 'brief'

/** Output-style rendering depth of a seat. */
export type SeatStyle = 'full' | 'off'

/** Rendering switches of one seat. */
export interface SeatProfile {
  /** Conversation kind; dialogue seats accumulate persona and style. */
  readonly mode: SeatMode
  /** Persona rendering depth. */
  readonly persona: SeatPersona
  /** Output-style rendering depth. */
  readonly style: SeatStyle
}

/** Seat name used for an absent or unregistered preset. */
export const GENERAL_PURPOSE_SEAT = 'general-purpose'

/** The profile shared by a dialogue seat and by the unknown-preset fallback. */
const DIALOGUE_PROFILE: SeatProfile = Object.freeze({ mode: 'dialogue', persona: 'full', style: 'full' })

/** The profile shared by every task seat. */
const TASK_PROFILE: SeatProfile = Object.freeze({ mode: 'task', persona: 'brief', style: 'off' })

/** Profiles by agent-preset id. */
export const SEAT_PROFILES: Readonly<Record<string, SeatProfile>> = Object.freeze({
  commander: DIALOGUE_PROFILE,
  cordis: DIALOGUE_PROFILE,
  allround: DIALOGUE_PROFILE,
  chat: DIALOGUE_PROFILE,
  [GENERAL_PURPOSE_SEAT]: DIALOGUE_PROFILE,
  actor: TASK_PROFILE,
  reviewer: TASK_PROFILE,
  'subagent-slim': TASK_PROFILE,
  minimal: TASK_PROFILE,
  standard: TASK_PROFILE,
  ptc: TASK_PROFILE,
})

/** Section name of the task-seat identity line. */
export const SEAT_BRIEF_SECTION_NAME = 'harness:seat-brief'

/**
 * Task-seat identity and duties text. `{{seat}}` and `{{seat_duties}}` are
 * registered by the agent loop from the Session's preset; the preset persona
 * prefix states only the identity line, so these duties are stated once.
 */
export const SEAT_BRIEF_TEXT = 'You are the {{seat}}. Your job in this session is {{seat_duties}}. The work is judged by what it produces: reply content-first and do not adopt a voice.'

/**
 * Resolve the rendering profile of one preset.
 * @param presetId - the Session's agent-preset id, or undefined when it has none.
 * @returns the registered profile, or the dialogue general-purpose profile for an unregistered preset.
 */
export function seatProfileFor(presetId: string | undefined): SeatProfile {
  return (presetId === undefined ? undefined : SEAT_PROFILES[presetId]) ?? DIALOGUE_PROFILE
}
