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
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import { documentInput, extractDocumentText, isExtractable, SUPPORTED_FORMAT_LIST, type DocumentInput } from './extract.ts'
import { readWritingRulesFromHome, splitWritingRules, writingRulesPath } from './writing-rules.ts'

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
  /** Complete `prompt_only` entries of the rules file the checker loaded, in file order. */
  readonly promptOnly: string[]
}

/** One enabled writing rule beyond the resident prompt core. */
export interface LintWritingRule {
  readonly id: string
  readonly text: string
}

/** The on-demand writing-rule block carried by one lint report. */
export interface LintWritingRules {
  /** `ok` when the file was read (or absent); `unavailable` when it exists but cannot be read. */
  readonly status: 'ok' | 'unavailable'
  /** Enabled rules kept resident in the system prompt. */
  readonly residentCount: number
  /** Enabled rules beyond the resident core, in section order. */
  readonly onDemand: LintWritingRule[]
  /** Explicit failure detail when {@link status} is `unavailable`. */
  readonly error?: string
}

/** A lint report plus the user's on-demand writing rules. */
export interface LintToolReport extends LintReport {
  readonly writingRules: LintWritingRules
}

/**
 * Read the user's `WRITING_RULES.yaml` into the report's on-demand block.
 *
 * The bundled reader owns the file location, parsing, ordering, and resident
 * limit, so the tool does not require the personality plugin. Absence is the
 * empty document; a present but unreadable file is reported explicitly
 * instead of being silently ignored or replaced with defaults.
 * @param signal - cancellation for the file read.
 * @returns the on-demand rule block; never rejects for a file failure.
 */
export async function loadLintWritingRules(signal?: AbortSignal): Promise<LintWritingRules> {
  try {
    const read = await readWritingRulesFromHome(signal)
    const layers = splitWritingRules(read.document)
    return {
      status: 'ok',
      residentCount: layers.resident.length,
      onDemand: layers.onDemand.map(rule => ({ id: rule.id, text: rule.text })),
    }
  } catch (error: unknown) {
    return {
      status: 'unavailable',
      residentCount: 0,
      onDemand: [],
      error: `${writingRulesPath()} exists but could not be read (${String(error)}).`,
    }
  }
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
 * @returns validated document inputs and the rule set path.
 */
function validate(options: LintOptions): { files: DocumentInput[]; rules: string } {
  if (!Array.isArray(options.files) || options.files.length === 0) {
    throw new ToolArgsError(['files must name at least one file'])
  }
  const files: DocumentInput[] = []
  for (const [index, file] of options.files.entries()) {
    if (typeof file !== 'string' || file.trim().length === 0) {
      throw new ToolArgsError([`files[${String(index)}] must be a non-empty path`])
    }
    if (!existsSync(file)) throw new ToolArgsError([`files[${String(index)}] does not exist: ${file}`])
    const input = documentInput(file)
    if (input === undefined) {
      throw new ToolArgsError([
        `files[${String(index)}] has an unsupported format: ${file} (supported: ${SUPPORTED_FORMAT_LIST}); `
        + 'convert legacy .doc, .pdf, or other formats to a supported format first',
      ])
    }
    files.push(input)
  }
  const rules = options.rules ?? DEFAULT_RULES_PATH
  if (!existsSync(rules)) throw new ToolArgsError([`rules does not exist: ${rules}`])
  return { files, rules }
}

/**
 * Lint the requested files with the bundled checker.
 * A report with errors still resolves; invalid arguments, unsupported formats,
 * unreadable OOXML documents, or an unreadable rule set reject.
 * @param options - files, optional rules override, and info suppression.
 * @returns parsed checker report.
 * @throws ToolArgsError for invalid arguments or unsupported formats; DocumentExtractionError for an unreadable document;
 *   Error when the checker cannot run or rejects its rules.
 */
export async function lintFiles(options: LintOptions): Promise<LintReport> {
  const { files, rules } = validate(options)
  const extracted = await Promise.all(files.map(async file =>
    isExtractable(file.format) ? extractDocumentText(file.path, file.format) : undefined))
  if (extracted.every(text => text === undefined)) {
    return runChecker(files.map(file => file.path), files, rules, options.noInfo)
  }
  const directory = await mkdtemp(join(tmpdir(), 'writing-lint-'))
  try {
    const checkerPaths = await Promise.all(files.map(async (file, index) => {
      const text = extracted[index]
      if (text === undefined) return file.path
      const target = join(directory, `${String(index)}.txt`)
      await writeFile(target, text, 'utf8')
      return target
    }))
    return await runChecker(checkerPaths, files, rules, options.noInfo)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

/**
 * Run the bundled checker over prepared paths and restore the original file names.
 * @param checkerPaths - original files or temporary extracted text files, in input order.
 * @param inputs - validated inputs whose paths map checker results back to the caller's files.
 * @param rules - rule set path passed to the checker.
 * @param noInfo - whether to drop info hits.
 * @returns parsed checker report with original file paths.
 */
async function runChecker(
  checkerPaths: readonly string[],
  inputs: readonly DocumentInput[],
  rules: string,
  noInfo: boolean | undefined,
): Promise<LintReport> {
  const args = [LINT_SCRIPT_PATH, ...checkerPaths, '--rules', rules, '--json', ...noInfo === true ? ['--no-info'] : []]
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
  if (!isPromptOnlyList(report.promptOnly)) {
    throw /* plain-error: legacy */ new Error('writing_lint: checker report is missing valid promptOnly rule texts')
  }
  if (report.results.length !== inputs.length) {
    throw /* plain-error: legacy */ new Error(`writing_lint: checker returned ${String(report.results.length)} result(s) for ${String(inputs.length)} file(s)`)
  }
  const results = report.results.map((result, index) => ({
    ...result,
    file: (inputs[index] as DocumentInput).path,
  }))
  return { totalErrors: report.totalErrors, results, promptOnly: report.promptOnly }
}

/** Check that one parsed checker field is a list of non-empty rule texts. */
function isPromptOnlyList(value: unknown): value is string[] {
  if (!Array.isArray(value)) return false
  return value.every((rule: unknown) => typeof rule === 'string' && rule.trim().length > 0)
}
