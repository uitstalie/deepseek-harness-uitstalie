import { Context } from '@deepseek-ai/cordis'
import { LocalSubprocessRuntime } from '@deepseek-ai/dsh-subprocess-local'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

let ctx: Context | undefined
let scratch: string | undefined

afterEach(async () => {
  await ctx?.fiber.dispose()
  if (scratch !== undefined) await rm(scratch, { recursive: true, force: true })
  ctx = undefined
  scratch = undefined
})

describe.skipIf(process.platform !== 'win32')('managed Windows ACL control pipe', () => {
  // The ACL backend is retired (`AclSandbox` is unavailable); the runner must report that contract to stderr
  // and exit 127 instead of silently spawning the child unrestricted.
  it.each(['read-only', 'workspace-write'])('reports the retired backend in %s mode instead of spawning the child', async (mode) => {
    scratch = await mkdtemp(join(tmpdir(), 'dsh-acl-console-'))
    const workspace = join(scratch, 'workspace')
    const temp = join(scratch, 'temp')
    await mkdir(workspace)
    await mkdir(temp)
    ctx = new Context()
    await ctx.plugin(LocalSubprocessRuntime)
    const runner = fileURLToPath(new URL('../src/runner.ts', import.meta.url))
    const fixture = fileURLToPath(new URL('../../../subprocess/win32-process/tests/fixtures/console-state.ts', import.meta.url))
    const handle = ctx.subprocess.spawn({
      argv: [process.execPath, '--import', 'tsx/esm', runner,
        '--workspace', workspace, '--temp', temp, '--mode', mode, '--', process.execPath, fixture],
      cwd: process.cwd(),
      stdio: { stdin: 'ignore', stdout: { maxBytes: 1024 }, stderr: { maxBytes: 4096 } },
      graceMs: 1000,
    })
    try {
      expect(await handle.done).toEqual({ exitCode: 127, signal: null })
      expect(handle.collected.stderr?.readFrom(0).text).toContain('Windows ACL sandboxing is disabled')
      expect(handle.collected.stdout?.readFrom(0).text).toBe('')
    } finally {
      handle.terminate()
      await handle.waitForExit()
    }
  })
})
