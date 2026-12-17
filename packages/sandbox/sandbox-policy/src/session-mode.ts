/**
 * Projects sandbox/mode events over the deployment default for both model context and tool execution. A
 * granted escalation takes precedence for that operation only.
 * @see [The per-session store](../README.md#the-per-session-store)
 * @module dsh-sandbox-policy/session-mode
 */

import type { Session } from '@deepseek-ai/dsh-session'
// uitstalie-deepseek-flash, 2026/11/06, DH-902, home-write disabled (Low-integrity whole-tree relabel; no auto-rollback)
import { HOME_WRITE_ENABLED, assertSandboxModeEnabled } from '@deepseek-ai/dsh-sandbox'
import type { SandboxMode } from '@deepseek-ai/dsh-sandbox'

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * The session's sandbox mode was switched — log-only (like `approval/*`;
     * NOT a surface event, carries no `surfaceOp`): durable and replayable,
     * never in the model transcript. The LAST such event is the session's
     * override (folded by the sandboxMode projection unit). `source: 'delegation'` marks
     * an override seeded into a child, `source: 'default'` marks the initial
     * deployment default pinned at Session creation, and an absent source is a
     * runtime switch or an explicit user choice.
     */
    'sandbox/mode': {
      mode: SandboxMode
      /** Marks where the value came from; an absent source is an explicit switch. */
      source?: 'delegation' | 'default'
    }
  }
}

/** Every {@link SandboxMode}, for option advertisement and runtime validation of untrusted mode strings. */
// BEGIN uitstalie-deepseek-flash, 2026/11/06, DH-902, home-write disabled (Low-integrity whole-tree relabel; no auto-rollback)
export const SANDBOX_MODES: readonly SandboxMode[] = [
  'read-only',
  'workspace-write',
  // The mode stays in the type vocabulary (implementation preserved) but is not
  // advertised or selectable while the switch is off.
  ...(HOME_WRITE_ENABLED ? ['home-write' as const] : []),
  'danger-full-access',
]
// END uitstalie-deepseek-flash

/**
 * THE write path for a session's sandbox-mode override: appends exactly one
 * `sandbox/mode` event — the switch IS its event; nothing mutates mode state
 * out of band. Takes effect on the session's next confined call (bash or fs)
 * — consumers read the shared projection state.
 * @param session - the session the override belongs to.
 * @param mode - the mode every subsequent confined call in this session runs
 *   under (until the next switch).
 * @param source - source marker: `'default'` for the initial deployment
 *   value pinned at creation, `'delegation'` for an inherited child value;
 *   omitted for an explicit runtime/user switch.
 */
export function setSandboxMode(
  session: Session,
  mode: SandboxMode,
  source?: 'delegation' | 'default',
): void {
  // uitstalie-deepseek-flash, 2026/11/06, DH-902, home-write disabled: refuse the write path, not just the read path
  assertSandboxModeEnabled(mode)
  session.append('sandbox/mode', { mode, ...source === undefined ? {} : { source } })
}
