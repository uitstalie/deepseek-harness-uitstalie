/**
 * Run serial browser owners before one bounded snapshot pool of the other projects
 * (scripts/web-snapshot-projects.ts).
 * `DSH_WEB_SNAPSHOT_SHARD=<index>/<count>` runs one weighted shard of the pool
 * (scripts/web-snapshot-sequencer.ts), and `serial` runs the serial files alone, so a
 * failing serial file cannot keep a pool shard from running its share.
 */
import { spawn } from 'node:child_process'
import { pnpmInvocation } from './pnpm-invocation.ts'
import {
  WEB_SNAPSHOT_POOL_PROJECTS,
  WEB_SNAPSHOT_SERIAL_FILES,
  WEB_SNAPSHOT_SERIAL_PROJECT,
  resolveWebSnapshotLane,
} from './web-snapshot-projects.ts'

const workerRaw = process.env.DSH_WEB_SNAPSHOT_WORKERS
const workers = Number.parseInt(workerRaw ?? '', 10)
if (!Number.isSafeInteger(workers) || workers < 1 || String(workers) !== workerRaw) {
  throw new Error(`DSH_WEB_SNAPSHOT_WORKERS must be a positive integer, got ${JSON.stringify(workerRaw)}.`)
}
const lane = resolveWebSnapshotLane(process.env.DSH_WEB_SNAPSHOT_SHARD)
const invocation = pnpmInvocation(['exec', 'vitest', 'run', '--config', 'vitest.web.config.ts'])
const shardArgs = lane.mode === 'pool' ? [`--shard=${String(lane.shard.index)}/${String(lane.shard.count)}`] : []
let status = await runSerialFiles(lane.mode !== 'pool')
if (status === 0 && lane.mode !== 'serial') status = await runPool()
process.exitCode = status

async function runSerialFiles(ownsSerialFiles: boolean): Promise<number> {
  if (!ownsSerialFiles) return 0
  for (const file of WEB_SNAPSHOT_SERIAL_FILES) {
    const status = await run(invocation.command, [...invocation.args, `--project=${WEB_SNAPSHOT_SERIAL_PROJECT}`, file])
    if (status !== 0) return status
  }
  return 0
}

function runPool(): Promise<number> {
  return run(invocation.command, [
    ...invocation.args,
    ...WEB_SNAPSHOT_POOL_PROJECTS.map(project => `--project=${project}`),
    '--fileParallelism',
    `--maxWorkers=${String(workers)}`,
    ...shardArgs,
  ])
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
