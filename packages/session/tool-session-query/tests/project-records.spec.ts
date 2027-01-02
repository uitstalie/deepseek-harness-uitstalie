/** Read-only workspace project record matching for `session_search`. */
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { FsError } from '@deepseek-ai/dsh-fs'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import { searchProjectRecords } from '../src/project-records.ts'

const signal = new AbortController().signal

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-records-'))
  onTestFinished(async () => { await rm(root, { recursive: true, force: true }) })
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.use(LocalFileSystem, { cwd: root })
  await mkdir(join(root, '.git'))
  return { ctx, root, records: join(root, '.dsh', 'projects') }
}

test('omits the optional section without a filesystem provider', async () => {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  expect(await searchProjectRecords(ctx, '/work', 'q', signal)).toBeUndefined()
})

test('searches the nearest Git project and stops at twenty matches', async () => {
  const { ctx, root, records } = await workspace()
  const nested = join(root, 'pkg')
  await mkdir(nested)
  await mkdir(records, { recursive: true })
  await writeFile(join(records, 'terms.md'), Array.from({ length: 25 }, (_, index) => `needle line ${index}`).join('\n'))
  const result = await searchProjectRecords(ctx, nested, 'NEEDLE', signal)
  expect(result).toContain('Workspace project record matches:')
  expect(result).toContain('- .dsh/projects/terms.md:20: needle line 19')
  expect(result).not.toContain('needle line 20')
  expect(result).toContain('Record match cap reached')
  expect(result).not.toContain('decisions.md')
})

test('outside Git, checks only the session directory and creates nothing', async () => {
  const { ctx, root, records } = await workspace()
  const nested = join(root, 'pkg')
  await mkdir(nested)
  await mkdir(records, { recursive: true })
  await writeFile(join(records, 'terms.md'), 'needle')
  const lstat = ctx.fs.lstat.bind(ctx.fs)
  vi.spyOn(ctx.fs, 'lstat').mockImplementation(async (path, opts, abort) =>
    path === '.git' ? undefined : await lstat(path, opts, abort))
  const result = await searchProjectRecords(ctx, nested, 'needle', signal)
  expect(result).toContain('None found.')
  expect(result).toContain('Not recorded (absent): .dsh/projects/terms.md')
  expect(await readdir(nested)).toEqual([])
})

test('distinguishes read failures and non-files from missing documents without exposing diagnostics', async () => {
  const { ctx, root, records } = await workspace()
  await mkdir(join(records, 'decisions.md'), { recursive: true })
  await writeFile(join(records, 'terms.md'), 'needle')
  await writeFile(join(records, 'state.md'), 'other\n')
  vi.spyOn(ctx.fs, 'readText').mockRejectedValueOnce(new FsError('private diagnostic', 'FS_PERMISSION_DENIED'))
  const result = await searchProjectRecords(ctx, root, 'needle', signal)
  expect(result).toContain('Not recorded (absent): .dsh/projects/outputs.md.')
  expect(result).toContain('Not searched (unreadable): .dsh/projects/terms.md: FS_PERMISSION_DENIED')
  expect(result).toContain('.dsh/projects/decisions.md: FS_NOT_REGULAR_FILE')
  expect(result).not.toContain('private diagnostic')
  expect(result).not.toContain('None found.')
})

test('does not follow a linked record directory or read from it', async () => {
  const { ctx, root, records } = await workspace()
  await mkdir(join(root, '.dsh'))
  await symlink(root, records, 'junction')
  const read = vi.spyOn(ctx.fs, 'readText')
  const result = await searchProjectRecords(ctx, root, 'needle', signal)
  expect(result).toContain('Not searched (unreadable): .dsh/projects: FS_NOT_DIRECTORY')
  expect(result).not.toContain('absent')
  expect(read).not.toHaveBeenCalled()
})

test('checks the resolved file before reading and keeps later matches after a refused target', async () => {
  const { ctx, root, records } = await workspace()
  await mkdir(records, { recursive: true })
  await writeFile(join(records, 'terms.md'), 'needle')
  await writeFile(join(records, 'state.md'), `\nneedle ${'x'.repeat(250)}`)
  const resolve = ctx.fs.resolve.bind(ctx.fs)
  const outside = await resolve(join(root, 'other.md'))
  vi.spyOn(ctx.fs, 'resolve').mockImplementation(async (path, opts) => path === 'terms.md' ? outside : await resolve(path, opts))
  const read = vi.spyOn(ctx.fs, 'readText')
  const result = await searchProjectRecords(ctx, root, 'needle', signal)
  expect(result).toContain('.dsh/projects/terms.md: FS_INVALID_ARGUMENT')
  expect(result).toContain(`- .dsh/projects/state.md:2: needle ${'x'.repeat(193)}\n`)
  expect(read).not.toHaveBeenCalledWith(outside, signal)
})

test('reports failed discovery rather than searching a different root', async () => {
  const { ctx, root } = await workspace()
  vi.spyOn(ctx.fs, 'lstat').mockRejectedValueOnce(new Error('private diagnostic'))
  const result = await searchProjectRecords(ctx, root, 'needle', signal)
  expect(result).toContain('Not searched (unreadable): .dsh/projects: SESSION_QUERY_TOOL_FAILED')
  expect(result).not.toContain('private diagnostic')
  expect(result).not.toContain('absent')
  expect(await searchProjectRecords(ctx, '.', 'needle', signal)).toContain('FS_INVALID_ARGUMENT')
  expect(await searchProjectRecords(ctx, join(root, 'missing'), 'needle', signal)).toContain('FS_NOT_DIRECTORY')
})

test('propagates cancellation during a record read', async () => {
  const { ctx, root, records } = await workspace()
  await mkdir(records, { recursive: true })
  await writeFile(join(records, 'terms.md'), 'needle')
  const controller = new AbortController()
  const reason = new Error('cancelled')
  vi.spyOn(ctx.fs, 'readText').mockImplementationOnce(async () => {
    controller.abort(reason)
    throw new FsError('read interrupted', 'FS_ABORTED')
  })
  await expect(searchProjectRecords(ctx, root, 'needle', controller.signal)).rejects.toBe(reason)
})
