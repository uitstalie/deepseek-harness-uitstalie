/**
 * Sandbox-mode normalization and compatibility aliases.
 *
 * The released `non-critical-write` mode was folded into `home-write`; old
 * configurations and persisted Session events may still carry the removed
 * name. Every read path maps it here, so a replay or a stored config keeps
 * working without keeping a second mode in the vocabulary.
 *
 * @module dsh-sandbox/modes
 */

import { HarnessError } from '@deepseek-ai/dsh-error'
import type { SandboxMode } from './index.ts'

// BEGIN uitstalie-deepseek-flash, 2026/11/06, DH-902, home-write disabled (Low-integrity whole-tree relabel; no auto-rollback)
/**
 * Whether `home-write` may be selected or enforced in this build.
 *
 * `false` is deliberate. On Windows the ACL backend grants a home-write root by
 * writing an inheritable Low mandatory-label ACE and letting
 * `SetNamedSecurityInfoW` relabel the WHOLE existing subtree: the user home and
 * every non-system drive root get low integrity, and switching back to
 * `workspace-write` never removes those labels. Windows then treats low-integrity
 * shortcuts and scripts as Internet-sourced files. Re-enable only together with
 * a lifecycle fix that records and restores the prior label, or an explicit,
 * disclosed opt-in.
 */
export const HOME_WRITE_ENABLED: boolean = false

/** Refusal for a mode this build keeps in the vocabulary but does not enforce. */
export class SandboxModeDisabledError extends HarnessError {
  /**
   * @param mode - the disabled mode named by the request or persisted state.
   */
  constructor(mode: SandboxMode) {
    super(HOME_WRITE_DISABLED_MESSAGE, 'SANDBOX_MODE_DISABLED')
    this.name = 'SandboxModeDisabledError'
    this.mode = mode
  }

  /** The mode the caller asked to select or enforce. */
  readonly mode: SandboxMode
}

/** The single refusal text every disabled `home-write` entry point reports. */
export const HOME_WRITE_DISABLED_MESSAGE = 'home-write is disabled in this build: on Windows its ACL grant relabels the whole existing home/drive '
  + 'subtree Low integrity and never rolls that back, which makes shortcuts and applications under the home '
  + 'behave as Internet-sourced files. Use workspace-write instead. Restore an already-relabelled tree with: '
  + 'icacls "<root>" /setintegritylevel (OI)(CI)M'

/**
 * Refuse the disabled mode at every effective-mode boundary (deployment
 * default, session override, approved escalation, resolved policy).
 * @param mode - the effective mode about to be selected or enforced.
 */
export function assertSandboxModeEnabled(mode: SandboxMode): void {
  if (mode === 'home-write' && !HOME_WRITE_ENABLED) throw new SandboxModeDisabledError(mode)
}

/**
 * Every mode this build can select, enforce, and report, in vocabulary order —
 * the downstream projection of {@link HOME_WRITE_ENABLED}.
 *
 * A consumer that advertises a mode, validates one, or declares the mode a
 * completed call may report reads this set instead of listing modes itself, so
 * re-enabling `home-write` reaches every such consumer.
 */
export const ENABLED_SANDBOX_MODES: readonly SandboxMode[] = [
  'read-only',
  'workspace-write',
  // The mode stays in the type vocabulary (implementation preserved) but is not
  // selectable while the switch is off.
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- a build switch; re-enabling it makes this arm live.
  ...(HOME_WRITE_ENABLED ? ['home-write' as const] : []),
  'danger-full-access',
]
// END uitstalie-deepseek-flash

/**
 * Mode spellings that map onto a current mode. Only the folded mode needs an
 * entry; the map stays a closed object so an unknown string is a type error at
 * the call site.
 */
export const SANDBOX_MODE_ALIASES: Readonly<Record<string, SandboxMode>> = Object.freeze({
  'non-critical-write': 'home-write',
})

/**
 * Normalize one mode string from configuration or a persisted event.
 * @param value - the mode as stored or configured.
 * @returns the current mode name; unknown values are returned unchanged so the
 *   caller's validation reports them.
 */
export function normalizeSandboxMode(value: string): SandboxMode {
  return SANDBOX_MODE_ALIASES[value] ?? value as SandboxMode
}
