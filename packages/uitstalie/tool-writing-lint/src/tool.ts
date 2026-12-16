/**
 * Model-facing `writing_lint` tool: run the bundled word/sentence checks over files.
 * @module @deepseek-ai/dsh-tool-writing-lint/tool
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { lintFiles } from './lint.ts'

/** Model-facing tool name. */
export const WRITING_LINT_TOOL_NAME = 'writing_lint'

/** Render one report as a compact human summary. */
function renderSummary(report: Awaited<ReturnType<typeof lintFiles>>): string {
  const lines = [`writing_lint: ${String(report.totalErrors)} error(s) in ${String(report.results.length)} file(s)`]
  for (const result of report.results) {
    lines.push(`${result.file} [${result.type}] error=${String(result.counts.error)} warn=${String(result.counts.warn)} info=${String(result.counts.info)}`)
    for (const hit of result.hits.filter(item => item.severity !== 'info').slice(0, 20)) {
      lines.push(`  ${hit.severity === 'error' ? 'E' : 'W'} ${String(hit.line)} ${hit.check} ${hit.message}`)
    }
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
      + 'explicitly instead of being read as text. A report with errors still returns normally. Dialogue replies are not linted.',
    parameters: {
      files: {
        type: 'array',
        items: { type: 'string' },
        required: true,
        description: 'Files to check, as paths the process can read.',
      },
      rules: {
        type: 'string',
        description: 'Optional rules.yaml path; defaults to the rule set bundled with the tool.',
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
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderSummary(value) }],
    },
    async execute(args) {
      return lintFiles({
        files: args.files,
        ...args.rules === undefined ? {} : { rules: args.rules },
        ...args.noInfo === undefined ? {} : { noInfo: args.noInfo },
      })
    },
  })
}
