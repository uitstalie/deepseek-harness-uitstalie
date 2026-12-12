/**
 * Event types the released readers declared, derived from the historical
 * vocabularies this catalog already links rather than a hand-kept list.
 *
 * A type that appears in an earlier generation and not in the installed
 * vocabulary is retired: an installed build stopped writing it, so a stored row
 * of that type is expected history and the startup pass may mark it ignorable.
 * A type no generation ever declared was written by a newer build, and marking
 * it ignorable would silently drop a required event.
 */

import { KNOWN_SESSION_EVENT_TYPES } from '@deepseek-ai/dsh-session'
import { RELEASED_V0_EVENT_TYPES } from '@deepseek-ai/dsh-session-format-v0-to-v1'
import { RELEASED_V2_EVENT_TYPES } from '@deepseek-ai/dsh-session-format-v1-to-v2'
import { RELEASED_V3_EVENT_TYPES } from '@deepseek-ai/dsh-session-format-v3-to-v4'

/** Every event type a released format generation declared. */
export const HISTORICAL_SESSION_EVENT_TYPES: ReadonlySet<string> = new Set([
  ...RELEASED_V0_EVENT_TYPES,
  ...RELEASED_V2_EVENT_TYPES,
  ...RELEASED_V3_EVENT_TYPES,
])

/** Types a released generation declared that the installed vocabulary dropped. */
export const RETIRED_SESSION_EVENT_TYPES: ReadonlySet<string> = new Set(
  [...HISTORICAL_SESSION_EVENT_TYPES].filter(type => !KNOWN_SESSION_EVENT_TYPES.has(type)),
)
