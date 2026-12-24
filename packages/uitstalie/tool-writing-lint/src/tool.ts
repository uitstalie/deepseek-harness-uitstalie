/**
 * Model-facing `writing_lint` tool: run the bundled word/sentence checks over files.
 * @module @deepseek-ai/dsh-tool-writing-lint/tool
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { lintFiles, loadLintWritingRules } from './lint.ts'

/** Model-facing tool name. */
export const WRITING_LINT_TOOL_NAME = 'writing_lint'

/** Render one report as a compact human summary. */
function renderSummary(report: {
  readonly totalErrors: number
  readonly results: readonly {
    readonly file: string
    readonly type: string
    readonly counts: { readonly error: number; readonly warn: number; readonly info: number }
    readonly hits: readonly {
      readonly line: number
      readonly severity: string
      readonly check: string
      readonly message: string
    }[]
  }[]
  readonly promptOnly: readonly string[]
  readonly writingRules: {
    readonly status: string
    readonly onDemand: readonly { readonly id: string; readonly text: string }[]
    readonly error?: string
  }
}): string {
  const lines = [`writing_lint: ${String(report.totalErrors)} error(s) in ${String(report.results.length)} file(s)`]
  for (const result of report.results) {
    lines.push(`${result.file} [${result.type}] error=${String(result.counts.error)} warn=${String(result.counts.warn)} info=${String(result.counts.info)}`)
    for (const hit of result.hits.filter(item => item.severity !== 'info').slice(0, 20)) {
      lines.push(`  ${hit.severity === 'error' ? 'E' : 'W'} ${String(hit.line)} ${hit.check} ${hit.message}`)
    }
  }
  if (report.writingRules.status === 'unavailable') {
    lines.push(`writing_rules unavailable: ${report.writingRules.error ?? 'unknown read failure'}`)
  } else if (report.writingRules.onDemand.length > 0) {
    lines.push(`writing_rules: ${String(report.writingRules.onDemand.length)} enabled rule(s) not resident in the prompt; apply them while revising:`)
    for (const rule of report.writingRules.onDemand) lines.push(`  - [${rule.id}] ${rule.text}`)
  }
  if (report.promptOnly.length === 0) {
    lines.push('prompt_only: none in the active rules.yaml')
  } else {
    lines.push(`prompt_only: ${String(report.promptOnly.length)} rule(s) from the active rules.yaml; judgment-only guidance for self-check, not machine-checked and not counted in errors, warnings, or hits:`)
    for (const rule of report.promptOnly) lines.push(`  - ${rule}`)
  }
  return lines.join('\n')
}

/**
 * Build the `writing_lint` tool definition.
 * @returns tool definition registered through `ctx.tools`.
 */
export function writingLintTool(): ToolDefinition {
  return defineTool({
    lease: 'read',
    name: WRITING_LINT_TOOL_NAME,
    description:
      'Run the bundled writing rules over one or more non-code documents and return per-file error, warn, and info counts '
      + 'plus machine-readable hits. Every agent must run this before delivering a non-code document (Markdown, HTML, plain text, '
      + 'Word .docx, PowerPoint .pptx, Excel .xlsx) and fix every error before delivery; warnings are advisory. '
      + 'HTML checks cover visible text only (script and style excluded). Legacy .doc, PDF, and other unsupported formats fail '
      + 'explicitly instead of being read as text. The report also carries the enabled writing rules beyond the resident prompt '
      + 'core from the user\'s WRITING_RULES.yaml for self-check. It also returns the complete prompt_only rules from the active '
      + 'rules.yaml: judgment-only guidance for self-check that is not machine-checked and does not affect error, warning, or info counts. '
      + 'A report with errors still returns normally. Dialogue replies are not linted.',
    parameters: {
      files: {
        type: 'array',
        items: { type: 'string' },
        required: true,
        description: 'Files to check, as paths the process can read.',
      },
      rules: {
        type: 'string',
        description: 'Optional rules.yaml path; defaults to the rule set bundled with the tool. Prompt-only rules are read from the same active file.',
      },
      noInfo: {
        type: 'boolean',
        description: 'Drop info-severity hits from the report; default false.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          totalErrors: { type: 'integer', required: true },
          promptOnly: {
            type: 'array',
            required: true,
            items: { type: 'string' },
          },
          results: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                file: { type: 'string', required: true },
                type: { type: 'string', required: true },
                counts: {
                  type: 'object',
                  required: true,
                  additionalProperties: false,
                  properties: {
                    error: { type: 'integer', required: true },
                    warn: { type: 'integer', required: true },
                    info: { type: 'integer', required: true },
                  },
                },
                hits: {
                  type: 'array',
                  required: true,
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      line: { type: 'integer', required: true },
                      severity: { type: 'string', required: true },
                      check: { type: 'string', required: true },
                      message: { type: 'string', required: true },
                    },
                  },
                },
              },
            },
          },
          writingRules: {
            type: 'object',
            required: true,
            additionalProperties: false,
            properties: {
              status: { type: 'string', required: true },
              residentCount: { type: 'integer', required: true },
              onDemand: {
                type: 'array',
                required: true,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    id: { type: 'string', required: true },
                    text: { type: 'string', required: true },
                  },
                },
              },
              error: { type: 'string' },
            },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderSummary(value) }],
    },
    async execute(args, exec) {
      const report = await lintFiles({
        files: args.files,
        ...args.rules === undefined ? {} : { rules: args.rules },
        ...args.noInfo === undefined ? {} : { noInfo: args.noInfo },
      })
      return { ...report, writingRules: await loadLintWritingRules(exec.signal) }
    },
  })
}
