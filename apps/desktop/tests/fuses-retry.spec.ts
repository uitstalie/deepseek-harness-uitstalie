import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import {
  FUSES_ATTEMPTS_ENV,
  FUSES_RETRY_ATTEMPTS,
  FUSES_RETRY_DELAY_ENV,
  FUSES_RETRY_DELAY_MS,
  flipFusesWithRetry,
  fusesRetryPolicy,
} from '../scripts/fuses-retry.mjs'

const runNode = promisify(execFile)

describe('Electron fuse module linkage', () => {
  it('imports the module in a native Node process and constructs the harness fuse configuration', async () => {
    // A bundler interop such as Vite's resolves a missing named export to undefined, so this import has to run in
    // plain Node: an entry that stops exporting a value this module imports must fail here, not during packaging.
    const importUrl = new URL('../scripts/fuses-retry.mjs', import.meta.url).href
    const script = `const fuses = await import(${JSON.stringify(importUrl)});
const wire = fuses.HARNESS_FUSES;
console.log(JSON.stringify({ version: wire.version, runAsNode: wire[0] }));`
    const { stdout } = await runNode(process.execPath, ['--input-type=module', '-e', script], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
    })
    expect(JSON.parse(stdout)).toEqual({ version: '1', runAsNode: true })
  }, 60_000)
})

describe('Electron fuse retry policy', () => {
  it('keeps the reviewed retry policy by default', () => {
    expect(fusesRetryPolicy({})).toEqual({ attempts: FUSES_RETRY_ATTEMPTS, delayMs: FUSES_RETRY_DELAY_MS })
  })

  it('accepts a release runner override', () => {
    expect(fusesRetryPolicy({ [FUSES_ATTEMPTS_ENV]: '20', [FUSES_RETRY_DELAY_ENV]: '250' }))
      .toEqual({ attempts: 20, delayMs: 250 })
  })

  it('rejects a malformed override instead of using the reviewed default', () => {
    expect(() => fusesRetryPolicy({ [FUSES_ATTEMPTS_ENV]: '0' })).toThrow(/must be an integer >= 1/)
    expect(() => fusesRetryPolicy({ [FUSES_ATTEMPTS_ENV]: '12.5' })).toThrow(/must be an integer >= 1/)
    expect(() => fusesRetryPolicy({ [FUSES_RETRY_DELAY_ENV]: '-1' })).toThrow(/must be an integer >= 0/)
  })

  it('fails at once on a missing executable instead of spending every attempt', async () => {
    const attempts: number[] = []
    const missing = join(tmpdir(), `dsh-fuses-missing-${randomUUID()}.exe`)
    await expect(flipFusesWithRetry(missing, {
      attempts: FUSES_RETRY_ATTEMPTS, delayMs: 0, onRetry: (attempt) => { attempts.push(attempt) },
    })).rejects.toThrow(/failed after 1 attempt\(s\).*ENOENT/)
    expect(attempts).toEqual([1])
  }, 60_000)
})
