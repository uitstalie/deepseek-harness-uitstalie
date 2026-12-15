/**
 * Run the bundled `lint-text` checker and translate its JSON report.
 *
 * The checker ships as an asset (`assets/lint-text.mjs` + `assets/rules.yaml`) and is
 * executed with the current Node binary, so this package keeps the zero-dependency,
 * rules-driven implementation instead of restating any rule.
 * @module @deepseek-ai/dsh-tool-writing-lint/lint
 */

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'

const run = promisify(execFile)

/** Bundled checker script. */
export const LINT_SCRIPT_PATH = fileURLToPath(new URL('../assets/lint-text.mjs', import.meta.url))
/** Bundled default rule set. */
export const DEFAULT_RULES_PATH = fileURLToPath(new URL('../assets/rules.yaml', import.meta.url))

/** One file's verdict. */
export interface LintFileResult {
  readonly file: string
  readonly type: string
  readonly counts: { error: number; warn: number; info: number }
  readonly hits: {
    readonly line: number
    readonly severity: string
    readonly check: string
    readonly message: string
  }[]
}

/** Aggregate verdict across the requested files. */
export interface LintReport {
  readonly totalErrors: number
  readonly results: LintFileResult[]
}

/** Accepted options for one lint pass. */
export interface LintOptions {
  readonly files: readonly string[]
  /** Alternative `rules.yaml`; defaults to the bundled rule set. */
  readonly rules?: string
  /** Drop `info` hits from the report. */
  readonly noInfo?: boolean
}

/**
 * Validate one lint request before spawning the checker.
 * @param options - untrusted tool arguments.
 * @returns absolute paths that passed validation.
 */
function validate(options: LintOptions): { files: string[]; rules: string } {
  if (!Array.isArray(options.files) || options.files.length === 0) {
    throw new ToolArgsError(['files must name at least one file'])
  }
  const files: string[] = []
  for (const [index, file] of options.files.entries()) {
    if (typeof file !== 'string' || file.trim().length === 0) {
      throw new ToolArgsError([`files[${String(index)}] must be a non-empty path`])
    }
    if (!existsSync(file)) throw new ToolArgsError([`files[${String(index)}] does not exist: ${file}`])
    files.push(file)
  }
  const rules = options.rules ?? DEFAULT_RULES_PATH
  if (!existsSync(rules)) throw new ToolArgsError([`rules does not exist: ${rules}`])
  return { files, rules }
}

/**
 * Lint the requested files with the bundled checker.
 * A report with errors still resolves; only invalid arguments or an unreadable
 * rule set reject.
 * @param options - files, optional rules override, and info suppression.
 * @returns parsed checker report.
 * @throws ToolArgsError for invalid arguments; Error when the checker cannot run or rejects its rules.
 */
export async function lintFiles(options: LintOptions): Promise<LintReport> {
  const { files, rules } = validate(options)
  const args = [LINT_SCRIPT_PATH, ...files, '--rules', rules, '--json', ...options.noInfo === true ? ['--no-info'] : []]
  let stdout: string
  try {
    const result = await run(process.execPath, args, { maxBuffer: 64 * 1024 * 1024 })
    stdout = result.stdout
  } catch (error) {
    const failed = error as { code?: number | string; stdout?: string; stderr?: string }
    if (failed.code === 1 && typeof failed.stdout === 'string') stdout = failed.stdout
    else {
      throw /* plain-error: legacy */ new Error(`writing_lint: checker failed (${String(failed.code ?? 'unknown')}): ${(failed.stderr ?? '').trim() || 'no diagnostics'}`)
    }
  }
  let parsed: unknown
  try { parsed = JSON.parse(stdout) } catch { throw /* plain-error: legacy */ new Error('writing_lint: checker produced invalid JSON') }
  const report = parsed as Partial<LintReport> & { totalErrors?: unknown; results?: unknown }
  if (typeof report.totalErrors !== 'number' || !Array.isArray(report.results)) {
    throw /* plain-error: legacy */ new Error('writing_lint: checker report is missing totalErrors or results')
  }
  return { totalErrors: report.totalErrors, results: report.results }
}
