/**
 * Run the coverage-exempt heavy suites on their own runner and prove they ran.
 *
 * The suites are uninstrumented, so they carry no coverage blobs; this lane owns
 * the runner and the whole worker budget. Like the browser lanes, it lists the
 * specs its filters select, records what the run executed from Vitest's JSON
 * report, and fails with the missing set when the two disagree — an early stop
 * must not look like a smaller green result. It also writes the per-file
 * durations the coverage report merges into its weight history.
 */
import { spawn } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { coverageExemptHeavySuites } from './coverage-exempt.ts'
import { pnpmInvocation } from './pnpm-invocation.ts'
import { missingSpecs } from './spec-shortfall.ts'

const workerArg = process.env.DSH_COVERAGE_MAX_WORKERS
const workers = Number.parseInt(workerArg ?? '', 10)
if (!Number.isSafeInteger(workers) || workers < 1 || String(workers) !== workerArg) {
  throw new Error(`DSH_COVERAGE_MAX_WORKERS must be a positive integer, got ${JSON.stringify(workerArg)}.`)
}

const filters = coverageExemptHeavySuites.map(suite => suite.filter)
const runDirectory = process.cwd()
// Reports live beside the durations this lane uploads: a repository-relative
// path survives every host's temp-directory spelling.
const outputDirectory = join(runDirectory, 'coverage', 'exempt')
await mkdir(outputDirectory, { recursive: true })
const listInvocation = pnpmInvocation(['exec', 'vitest', 'list', '--config', 'vitest.config.ts', ...filters])
const runInvocation = pnpmInvocation([
  'exec', 'vitest', 'run', '--config', 'vitest.config.ts', ...filters,
  `--maxWorkers=${String(workers)}`, '--reporter=default', '--reporter=json',
])

const listedPath = join(outputDirectory, 'listed.json')
const reportPath = join(outputDirectory, 'report.json')
const listed = await capture(listInvocation.command, [...listInvocation.args, `--json=${listedPath}`])
if (listed !== 0) throw new Error(`coverage exempt: collecting the roster's specs failed with ${String(listed)}.`)
const expected = moduleFiles(await readFile(listedPath, 'utf8'), 'listing')
const status = await run(runInvocation.command, [...runInvocation.args, `--outputFile.json=${reportPath}`])
const executed = await executedModules(reportPath)
const missing = missingSpecs(expected, executed)
if (missing.length === 0) {
  console.log(`coverage exempt: ran all ${String(expected.length)} specs the roster selects`)
} else {
  console.error(`coverage exempt: ${String(expected.length - missing.length)} of ${String(expected.length)} specs ran; never executed:`)
  for (const file of missing) console.error(`  ${file}`)
}
await writeDurations(executed, reportPath)
process.exitCode = missing.length === 0 ? status : 1

/** One repository-relative file per collected spec, so a file in two projects counts twice. */
function moduleFiles(payload: string, what: string): string[] {
  const parsed: unknown = JSON.parse(payload)
  if (!Array.isArray(parsed)) throw new Error(`coverage exempt: the ${what} is not a JSON array.`)
  const modules = new Map<string, string>()
  for (const value of parsed) {
    const entry: unknown = value
    if (entry === null || typeof entry !== 'object' || !('file' in entry) || typeof entry.file !== 'string') {
      throw new Error(`coverage exempt: the ${what} has an entry without a file.`)
    }
    const file = relative(runDirectory, entry.file).split('\\').join('/')
    modules.set(file, file)
  }
  return [...modules.values()]
}

/** Modules the JSON report lists; a report Vitest never wrote records nothing. */
async function executedModules(path: string): Promise<string[]> {
  try {
    return filesOfReport(await readFile(path, 'utf8'), path)
  } catch (error) {
    // A run that died before Vitest wrote its report executed nothing this lane
    // can account for, which the missing report makes visible.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      console.error(`coverage exempt: ${path} was never written`)
      return []
    }
    throw error
  }
}

/** One repository-relative file per executed module. */
function filesOfReport(payload: string, path: string): string[] {
  const parsed: unknown = JSON.parse(payload)
  if (parsed === null || typeof parsed !== 'object' || !('testResults' in parsed) || !Array.isArray(parsed.testResults)) {
    throw new Error(`coverage exempt: ${path} is not a Vitest JSON report.`)
  }
  return parsed.testResults.map((result: unknown) => {
    if (result === null || typeof result !== 'object' || !('name' in result) || typeof result.name !== 'string') {
      throw new Error(`coverage exempt: ${path} has a test result without a file name.`)
    }
    // Vitest reports forward slashes on every host while `relative` keeps the
    // host's separators; the listing side is normalized the same way.
    return relative(runDirectory, result.name).split('\\').join('/')
  })
}

/** Write the per-file durations the coverage report merges into its history. */
async function writeDurations(files: readonly string[], path: string): Promise<void> {
  if (files.length === 0) return
  const payload: unknown = JSON.parse(await readFile(path, 'utf8'))
  const elapsed = new Map<string, number>()
  if (payload !== null && typeof payload === 'object' && 'testResults' in payload && Array.isArray(payload.testResults)) {
    for (const result of payload.testResults as unknown[]) {
      if (result === null || typeof result !== 'object' || !('name' in result)) continue
      const record = result as { name: string; startTime?: number; endTime?: number }
      const duration = typeof record.endTime === 'number' && typeof record.startTime === 'number'
        ? Math.max(0, record.endTime - record.startTime)
        : 0
      elapsed.set(relative(runDirectory, record.name), duration)
    }
  }
  const durations = files.map(file => ({ file, duration: elapsed.get(file) ?? 0 }))
  const directory = join(runDirectory, 'coverage', 'exempt')
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'times.json'), `${JSON.stringify(durations)}\n`)
}

function capture(command: string, args: string[]): Promise<number> {
  return new Promise((resolveCapture, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'inherit', 'inherit'] })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (signal !== null) {
        console.error(`coverage exempt terminated by ${signal}`)
        resolveCapture(1)
        return
      }
      resolveCapture(code ?? 1)
    })
  })
}

function run(command: string, args: string[]): Promise<number> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { stdio: 'inherit' })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (signal !== null) {
        console.error(`coverage exempt terminated by ${signal}`)
        resolveRun(1)
        return
      }
      resolveRun(code ?? 1)
    })
  })
}
