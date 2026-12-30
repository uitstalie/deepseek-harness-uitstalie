/**
 * doctor: the read-only host health diagnostic for the self-developed plugin
 * bundles. It registers only the `/doctor` human command through the command
 * registry; it is not a model tool and carries no rules.
 *
 * The plugin is assembled by the FWK core bundle. Disabling or unloading that
 * bundle withdraws the command with the plugin row; enabling it restores it.
 * The diagnostic reads bundle state from the plugin manager, contribution
 * state from the organizer, and stale legacy configuration names from the
 * organizer, without writing configuration, repairing anything, or rebuilding
 * contributions.
 * @module @deepseek-ai/dsh-doctor
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-dafeiyu'
import { registerDoctorCommand } from './command.ts'

export const name = 'doctor'

/** The command reads the organizer; the plugin manager is optional at execution time. */
export const inject = ['dafeiyu']

export type {
  DoctorBundleReport,
  DoctorContributionReport,
  DoctorIssue,
  DoctorReport,
  TriState,
} from './core.ts'

/**
 * Register the `/doctor` host command.
 * @param ctx - plugin context carrying optional organizer and plugin manager services.
 */
export function apply(ctx: Context): void {
  ctx.inject(['commands'], (commandCtx) => {
    ctx.effect(() => registerDoctorCommand(commandCtx, ctx), 'doctor.commands()')
  })
}
