/**
 * Cordis plugin exposing the `writing_lint` tool.
 * @module @deepseek-ai/dsh-tool-writing-lint
 */

import type { Context } from '@deepseek-ai/cordis'
import { writingLintTool } from './tool.ts'

export { DEFAULT_RULES_PATH, LINT_SCRIPT_PATH, lintFiles } from './lint.ts'
export type { LintFileResult, LintOptions, LintReport } from './lint.ts'
export { WRITING_LINT_TOOL_NAME, writingLintTool } from './tool.ts'

/** Cordis plugin name. */
export const name = 'tool-writing-lint'
/** Registers the tool on the calling context. */
export const inject = ['tools']

/**
 * Register the `writing_lint` tool for the selecting scope.
 * @param ctx - plugin context carrying the tool registry.
 */
export function apply(ctx: Context): void {
  ctx.tools.register(writingLintTool())
}
