/**
 * doctor: the read-only health diagnostic for the self-developed plugin
 * bundles. It registers the agent `doctor` tool through a generic dafeiyu
 * contribution and the `/doctor` human command through the command registry;
 * both call the same `collectDoctorReport()` core.
 *
 * The plugin is assembled by the FWK core bundle. Disabling or unloading that
 * bundle withdraws both entries with the plugin row; enabling it restores both.
 * The diagnostic reads bundle state from the plugin manager, contribution
 * state from the organizer, and stale legacy configuration names from the
 * organizer, without writing configuration, repairing anything, or rebuilding
 * contributions.
 * @module @deepseek-ai/dsh-doctor
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Contribution } from '@deepseek-ai/dsh-dafeiyu'
import { registerDoctorCommand } from './command.ts'
import { doctorTool } from './tool.ts'

export const name = 'doctor'

/** The organizer wires the tool; the plugin manager is read optionally at execution time. */
export const inject = ['dafeiyu', 'tools']

export {
  SELF_DEVELOPED_BUNDLES,
  collectDoctorReport,
  formatDoctorReport,
} from './core.ts'
export type {
  DoctorBundleReport,
  DoctorContributionReport,
  DoctorIssue,
  DoctorReport,
  TriState,
} from './core.ts'
export {
  DOCTOR_COMMAND_NAME,
  doctorCommand,
  registerDoctorCommand,
} from './command.ts'
export { DOCTOR_TOOL_NAME, doctorTool } from './tool.ts'

/**
 * Register the `doctor` tool contribution and the `/doctor` command.
 * @param ctx - plugin context carrying the organizer and tool registry.
 */
export function apply(ctx: Context): void {
  const registration = ctx.dafeiyu.register({
    id: 'doctor',
    create: (): Contribution => ({
      tools: () => [{ ...doctorTool(ctx), minRole: 'agent' }],
    }),
  })
  ctx.effect(() => registration, 'doctor.register()')

  ctx.inject(['commands'], (commandCtx) => {
    ctx.effect(() => registerDoctorCommand(commandCtx, ctx), 'doctor.commands()')
  })
}
