/**
 * Prove every file under `apps/web/tests` belongs to exactly one TypeScript
 * program.
 *
 * `apps/web/tsconfig.json` excludes the Host-plane tests it cannot hold and
 * `tsconfig.host.json` enumerates the files that take their place. The two
 * lists are maintained by hand, so a file can fall out of both — it then never
 * reaches `typecheck` and its errors ship unnoticed. This gate reconciles the
 * two programs against the directory and fails for a file in neither and for a
 * Host entry that names no file.
 */

import { existsSync, globSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import ts from 'typescript'

/** Files that belong to neither program, or a missing Host entry. */
export interface ProgramCoverage {
  /** Files under the checked directory that no program includes. */
  readonly missing: readonly string[]
  /** Literal Host include entries that name no file. */
  readonly staleHostEntries: readonly string[]
}

/** The programs and the directory reconciled against them. */
export interface ProgramCoverageInput {
  readonly candidates: readonly string[]
  readonly hostFiles: readonly string[]
  readonly clientFiles: readonly string[]
  readonly hostInclude: readonly string[]
  readonly exists: (path: string) => boolean
}

/**
 * Classify the candidates against the two programs.
 * @param input - Candidates, both programs' file sets, and the Host include list.
 * @returns The violations, each sorted.
 */
export function classifyProgramCoverage(input: ProgramCoverageInput): ProgramCoverage {
  const host = new Set(input.hostFiles)
  const client = new Set(input.clientFiles)
  const missing = input.candidates.filter(file => !host.has(file) && !client.has(file)).sort()
  const staleHostEntries = input.hostInclude
    .filter(entry => !entry.includes('*') && !entry.includes('?') && !input.exists(entry))
    .sort()
  return { missing, staleHostEntries }
}

/**
 * Read one TypeScript program's file list.
 * @param configPath - Absolute configuration path.
 * @param root - Repository root the returned paths are relative to.
 * @returns Repository-relative file paths with forward slashes.
 * @throws If the configuration cannot be read or parsed.
 */
export function programFiles(configPath: string, root: string): string[] {
  const read = ts.readConfigFile(configPath, file => ts.sys.readFile(file))
  if (read.error !== undefined) throw new Error(ts.flattenDiagnosticMessageText(read.error.messageText, '\n'))
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(configPath))
  const failure = parsed.errors.find(diagnostic => diagnostic.category === ts.DiagnosticCategory.Error)
  if (failure !== undefined) throw new Error(ts.flattenDiagnosticMessageText(failure.messageText, '\n'))
  return parsed.fileNames.map(file => relative(root, file).split(sep).join('/')).sort()
}

/**
 * Read the literal `include` entries of a configuration.
 * @param configPath - Absolute configuration path.
 * @returns The entries as written.
 * @throws If the configuration cannot be read.
 */
export function literalIncludes(configPath: string): string[] {
  const read = ts.readConfigFile(configPath, file => ts.sys.readFile(file))
  if (read.error !== undefined) throw new Error(ts.flattenDiagnosticMessageText(read.error.messageText, '\n'))
  const config = read.config as { readonly include?: readonly unknown[] }
  const include = config.include
  return Array.isArray(include) ? include.filter((entry): entry is string => typeof entry === 'string') : []
}

/**
 * Reconcile the repository's Web test directory against the Host and Client programs.
 * @param root - Repository root.
 * @returns The violations.
 */
export function repositoryProgramCoverage(root: string): ProgramCoverage {
  const hostConfig = resolve(root, 'tsconfig.host.json')
  return classifyProgramCoverage({
    candidates: globSync('apps/web/tests/**/*.ts', { cwd: root })
      .map(path => path.split(sep).join('/'))
      .sort(),
    hostFiles: programFiles(hostConfig, root),
    clientFiles: programFiles(resolve(root, 'apps/web/tsconfig.json'), root),
    hostInclude: literalIncludes(hostConfig),
    exists: path => existsSync(resolve(root, path)),
  })
}

/**
 * Print one reconciliation result and return the gate's exit code.
 * @param coverage - The violations.
 * @returns 1 when any violation exists.
 */
export function reportProgramCoverage(coverage: ProgramCoverage): number {
  const lines: string[] = []
  if (coverage.missing.length > 0) {
    lines.push(`verify-tsconfig-programs: ${String(coverage.missing.length)} file(s) belong to no TypeScript program:`
      + ` ${coverage.missing.join(', ')}`)
  }
  if (coverage.staleHostEntries.length > 0) {
    lines.push(`verify-tsconfig-programs: tsconfig.host.json includes ${String(coverage.staleHostEntries.length)}`
      + ` missing file(s): ${coverage.staleHostEntries.join(', ')}`)
  }
  for (const line of lines) console.error(line)
  if (lines.length > 0) return 1
  console.log('verify-tsconfig-programs: apps/web/tests files each belong to exactly one program.')
  return 0
}

if (process.argv[1] !== undefined && import.meta.filename === resolve(process.argv[1])) {
  process.exitCode = reportProgramCoverage(repositoryProgramCoverage(resolve(import.meta.dirname, '..')))
}
