/**
 * CLI entry that records the durations every coverage shard uploaded, whatever
 * the threshold report says about them. A shard whose tests fail still writes
 * and uploads its measured timings, so one red shard no longer empties the
 * history the next run weights by; the threshold verdict stays with
 * `test:coverage:merge-shards`.
 */
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { collectPartitionDurations, forwardedCoverageArgs, writeFileDurations } from './coverage-partitions.ts'

const [inputDirectory, ...extra] = forwardedCoverageArgs(process.argv.slice(2))
if (inputDirectory === undefined || extra.length > 0) {
  throw new Error('usage: pnpm run test:coverage:collect-times <shard-output-directory>')
}
const root = resolve(import.meta.dirname, '..')
const shardDirectory = resolve(inputDirectory)
const reportPaths = readdirSync(shardDirectory, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => join(shardDirectory, entry.name, 'times.json'))

const durations = collectPartitionDurations(reportPaths)
if (durations.size === 0) {
  // Both lanes fail on their own when a shard reports nothing; this step only
  // records data, so it says what it found instead of inventing a verdict.
  console.log(`coverage times: no readable shard durations across ${String(reportPaths.length)} shard output(s)`)
} else {
  writeFileDurations(root, durations)
  console.log(`coverage times: recorded ${String(durations.size)} files from ${String(reportPaths.length)} shard output(s)`)
}
