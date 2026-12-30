/**
 * The agent-facing `doctor` tool: a read-only wrapper around the shared
 * diagnostic core.
 * @module @deepseek-ai/dsh-doctor/tool
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { collectDoctorReport, formatDoctorReport } from './core.ts'
import type { DoctorReport } from './core.ts'

/** Model-facing tool name. */
export const DOCTOR_TOOL_NAME = 'doctor'

/** Output schema of the shared structured doctor report. */
const doctorOutputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    healthy: { type: 'boolean', required: true },
    bundles: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string', required: true },
          installed: { type: 'string', enum: ['yes', 'no', 'unknown'], required: true },
          selected: { type: 'string', enum: ['yes', 'no', 'unknown'], required: true },
          enabled: { type: 'string', enum: ['yes', 'no', 'unknown'], required: true },
          availability: { type: 'string', enum: ['installation', 'profile', 'missing', 'unknown'], required: true },
          healthy: { type: 'boolean', required: true },
          error: {
            type: 'object',
            additionalProperties: false,
            properties: {
              code: { type: 'string', required: true },
              diagnostic: { type: 'string' },
            },
          },
        },
      },
    },
    contributions: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string', required: true },
          state: { type: 'string', enum: ['starting', 'active', 'failed', 'stopped'], required: true },
          failure: { type: 'string' },
        },
      },
    },
    issues: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          severity: { type: 'string', enum: ['error', 'warning', 'info'], required: true },
          code: { type: 'string', required: true },
          subject: { type: 'string', required: true },
          message: { type: 'string', required: true },
        },
      },
    },
  },
} as const

/**
 * Build the `doctor` tool definition over the shared diagnostic core.
 * @param ctx - plugin context carrying `dafeiyu` and optionally `pluginManager`.
 * @returns the read-only `doctor` tool definition.
 */
export function doctorTool(ctx: Context): ToolDefinition {
  return defineTool({
    lease: 'read',
    name: DOCTOR_TOOL_NAME,
    description:
      'Run the read-only DeepSeek Harness doctor diagnostic. Reports each self-developed plugin bundle\'s '
      + 'installation, selection, and live enablement, every registered generic contribution state, '
      + 'failed contributions or plugin rows, dependency blocks, and stale legacy configuration. '
      + 'It never writes configuration, repairs anything, or rebuilds contributions.',
    parameters: {},
    output: {
      schema: doctorOutputSchema,
      render: (_args, value) => [{ type: 'text', text: formatDoctorReport(value as DoctorReport) }],
    },
    async execute() {
      return collectDoctorReport(ctx)
    },
  })
}
