/**
 * Run serial browser owners before one bounded snapshot pool of the other projects
 * (scripts/web-snapshot-projects.ts).
 * `DSH_WEB_SNAPSHOT_SHARD=<index>/<count>` runs one weighted shard of the pool
 * (scripts/web-snapshot-sequencer.ts), and `serial` runs the serial files alone, so a
 * failing serial file cannot keep a pool shard from running its share.
 *
 * Each run then compares what Vitest collected for this lane with what it executed.
 * A lane that stops early — a serial failure skipping the pool, a shard aborting
 * mid-run — leaves specs that never ran, and the missing set fails the lane instead
 * of leaving them silently unexecuted.
 */
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { pnpmInvocation } from './pnpm-invocation.ts'
import {
  WEB_SNAPSHOT_POOL_PROJECTS,
  WEB_SNAPSHOT_SERIAL_FILES,
  WEB_SNAPSHOT_SERIAL_PROJECT,
  missingWebSnapshotSpecs,
  resolveWebSnapshotLane,
} from './web-snapshot-projects.ts'

const workerRaw = process.env.DSH_WEB_SNAPSHOT_WORKERS
const workers = Number.parseInt(workerRaw ?? '', 10)
if (!Number.isSafeInteger(workers) || workers < 1 || String(workers) !== workerRaw) {
  throw new Error(`DSH_WEB_SNAPSHOT_WORKERS must be a positive integer, got ${JSON.stringify(workerRaw)}.`)
}
const lane = resolveWebSnapshotLane(process.env.DSH_WEB_SNAPSHOT_SHARD)
const invocation = pnpmInvocation(['exec', 'vitest', 'run', '--config', 'vitest.web.config.ts'])
const listInvocation = pnpmInvocation(['exec', 'vitest', 'list', '--config', 'vitest.web.config.ts'])
const shardArgs = lane.mode === 'pool' ? [`--shard=${String(lane.shard.index)}/${String(lane.shard.count)}`] : []
const reportDirectory = await mkdtemp(join(tmpdir(), 'dsh-web-snapshot-report-'))
const runDirectory = process.cwd()
const executed: string[] = []
let reportCount = 0

const expected = await collectExpected()
let status = await runSerialFiles(lane.mode !== 'pool')
if (status === 0 && lane.mode !== 'serial') status = await runPool()
reportMissing()
await rm(reportDirectory, { recursive: true, force: true })
process.exitCode = status

/**
 * Specs this lane owns, one entry per executed module: `vitest list` reports the
 * same project and shard selection the run uses.
 */
async function collectExpected(): Promise<string[]> {
  const files: string[] = []
  if (lane.mode !== 'pool') files.push(...await listModules([`--project=${WEB_SNAPSHOT_SERIAL_PROJECT}`]))
  if (lane.mode !== 'serial') {
    files.push(...await listModules([...WEB_SNAPSHOT_POOL_PROJECTS.map(project => `--project=${project}`), ...shardArgs]))
  }
  return files
}

/** One repository-relative file per collected module, so a sliced file counts once per slice. */
async function listModules(selection: readonly string[]): Promise<string[]> {
  const { status: listStatus, stdout } = await capture(listInvocation.command, [...listInvocation.args, ...selection])
  if (listStatus !== 0) throw new Error(`web snapshots: collecting this lane's specs failed with ${String(listStatus)}.`)
  const modules = new Map<string, string>()
  for (const line of stdout.split('\n')) {
    const match = /^\[([^\]]+)\] (\S+) > /.exec(line)
    if (match !== null) modules.set(`${match[1]}\u0000${match[2]}`, match[2] ?? '')
  }
  if (modules.size === 0) throw new Error('web snapshots: this lane collected no specs.')
  return [...modules.values()]
}

async function runSerialFiles(ownsSerialFiles: boolean): Promise<number> {
  if (!ownsSerialFiles) return 0
  for (const file of WEB_SNAPSHOT_SERIAL_FILES) {
    const status = await runReported([`--project=${WEB_SNAPSHOT_SERIAL_PROJECT}`, file])
    if (status !== 0) return status
  }
  return 0
}

function runPool(): Promise<number> {
  return runReported([
    ...WEB_SNAPSHOT_POOL_PROJECTS.map(project => `--project=${project}`),
    '--fileParallelism',
    `--maxWorkers=${String(workers)}`,
    ...shardArgs,
  ])
}

/** Run one Vitest invocation and record the modules it executed. */
async function runReported(selection: readonly string[]): Promise<number> {
  reportCount += 1
  const reportPath = join(reportDirectory, `report-${String(reportCount)}.json`)
  const status = await run(invocation.command, [...invocation.args, ...selection, '--reporter=default', '--reporter=json', `--outputFile.json=${reportPath}`])
  executed.push(...await readExecuted(reportPath))
  return status
}

/** Modules the JSON report lists; a report Vitest never wrote records nothing. */
async function readExecuted(reportPath: string): Promise<string[]> {
  let content: string
  try {
    content = await readFile(reportPath, 'utf8')
  } catch (error) {
    // A run that died before Vitest wrote its report executed nothing this
    // lane can account for, which the missing report makes visible.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const report: unknown = JSON.parse(content)
  if (report === null || typeof report !== 'object' || !('testResults' in report) || !Array.isArray(report.testResults)) {
    throw new Error(`web snapshots: ${reportPath} is not a Vitest JSON report.`)
  }
  return report.testResults.map((result: unknown) => {
    if (result === null || typeof result !== 'object' || !('name' in result) || typeof result.name !== 'string') {
      throw new Error(`web snapshots: ${reportPath} has a test result without a file name.`)
    }
    return relative(runDirectory, result.name)
  })
}

/** Fail the lane, naming them, when specs this lane owns never ran. */
function reportMissing(): void {
  const missing = missingWebSnapshotSpecs(expected, executed)
  if (missing.length === 0) {
    console.log(`web snapshots: ran all ${String(expected.length)} specs this lane owns`)
    return
  }
  console.error(`web snapshots: ${String(expected.length - missing.length)} of ${String(expected.length)} specs ran; never executed:`)
  for (const file of missing) console.error(`  ${file}`)
  status = status === 0 ? 1 : status
}

function capture(command: string, args: string[]): Promise<{ status: number; stdout: string }> {
  return new Promise((resolveCapture, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'] })
    let stdout = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => { stdout += chunk })
    child.once('error', reject)
    child.once('exit', (exitCode, signalCode) => {
      if (signalCode !== null) {
        console.error(`web snapshots terminated by ${signalCode}`)
        resolveCapture({ status: 1, stdout })
        return
      }
      resolveCapture({ status: exitCode ?? 1, stdout })
    })
  })
}

function run(command: string, args: string[]): Promise<number> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { stdio: 'inherit' })
    child.once('error', reject)
    child.once('exit', (exitCode, signalCode) => {
      if (signalCode !== null) {
        console.error(`web snapshots terminated by ${signalCode}`)
        resolveRun(1)
        return
      }
      resolveRun(exitCode ?? 1)
    })
  })
}
