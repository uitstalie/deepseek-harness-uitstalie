/**
 * The `/doctor` human command: the same read-only diagnostic report rendered
 * as plain text.
 * @module @deepseek-ai/dsh-doctor/command
 */

import type { Context } from '@deepseek-ai/cordis'
import { CommandDefinitionId } from '@deepseek-ai/dsh-commands/brand'
import type { CommandDefinition, CommandResult } from '@deepseek-ai/dsh-commands'
import { collectDoctorReport, formatDoctorReport } from './core.ts'

/** Name of the registered command. */
export const DOCTOR_COMMAND_NAME = 'doctor'

/**
 * Build the `/doctor` command definition over the shared diagnostic core.
 * @param ctx - plugin context carrying `dafeiyu` and optionally `pluginManager`.
 * @returns the command definition to register with the command registry.
 */
export function doctorCommand(ctx: Context): CommandDefinition {
  return {
    definitionId: CommandDefinitionId('@deepseek-ai/dsh-doctor'),
    name: DOCTOR_COMMAND_NAME,
    description: 'Run the read-only plugin health diagnostic',
    handler: async (): Promise<CommandResult> => {
      const report = await collectDoctorReport(ctx)
      return {
        kind: report.healthy ? 'success' : 'error',
        text: formatDoctorReport(report),
      }
    },
  }
}

/**
 * Register `/doctor` on a context that carries the command registry.
 * @param commandCtx - context carrying `commands`.
 * @param source - plugin context the diagnostic reads.
 * @returns the registration disposer.
 */
export function registerDoctorCommand(commandCtx: Context, source: Context): () => void {
  return commandCtx.commands.register(doctorCommand(source))
}
