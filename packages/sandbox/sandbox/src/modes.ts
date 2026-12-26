/**
 * Legacy sandbox-mode rejection.
 *
 * Historical session logs and configurations may still carry the retired
 * `home-write` mode and its `non-critical-write` alias. This build has no
 * implementation for either, so every read path normalizes those names to a
 * single refusal: replay fails loudly instead of silently widening or
 * narrowing the recorded policy.
 *
 * @module dsh-sandbox/modes
 */

import { HarnessError } from '@deepseek-ai/dsh-error'
import type { SandboxMode } from './index.ts'

/** Retired mode names still recognized so old logs and configurations are refused, not misread. */
export const RETIRED_SANDBOX_MODES = ['home-write', 'non-critical-write'] as const

/** One retired sandbox mode name. */
export type RetiredSandboxMode = (typeof RETIRED_SANDBOX_MODES)[number]

/** Refusal for a retired mode name read from a historical session log or an old configuration. */
export class SandboxModeRetiredError extends HarnessError {
  /**
   * @param mode - the retired mode name carried by the log or configuration.
   */
  constructor(mode: RetiredSandboxMode) {
    super(
      `sandbox mode "${mode}" is no longer supported: this build implements only read-only, workspace-write, and danger-full-access. Use workspace-write instead.`,
      'SANDBOX_MODE_RETIRED',
    )
    this.name = 'SandboxModeRetiredError'
    this.mode = mode
  }

  /** The retired mode the caller supplied. */
  readonly mode: RetiredSandboxMode
}

/**
 * Check whether a mode string names a retired mode.
 * @param value - the mode string from a log or configuration.
 * @returns true when the value names a retired mode.
 */
export function isRetiredSandboxMode(value: string): value is RetiredSandboxMode {
  return (RETIRED_SANDBOX_MODES as readonly string[]).includes(value)
}

/**
 * Normalize one mode string from configuration or a persisted event.
 * Retired names are refused; current names pass through, and unknown values are
 * returned unchanged so the caller's validation reports them.
 * @param value - the mode as stored or configured.
 * @returns the current mode name.
 * @throws {SandboxModeRetiredError} when the value names a retired mode.
 */
export function normalizeSandboxMode(value: string): SandboxMode {
  if (isRetiredSandboxMode(value)) throw new SandboxModeRetiredError(value)
  return value as SandboxMode
}
