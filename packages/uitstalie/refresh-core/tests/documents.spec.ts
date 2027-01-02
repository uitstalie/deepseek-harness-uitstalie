/** Document operations through the local filesystem and the configured Harness home. */
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { createDetachedSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import { FsError } from '@deepseek-ai/dsh-fs'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import SandboxPolicyService from '@deepseek-ai/dsh-sandbox-policy'
import { SESSION_FORMAT_VERSION, SessionId } from '@deepseek-ai/dsh-session'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import * as SystemEnvironment from '@deepseek-ai/dsh-system-environment'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createVerifiedRefreshFile, localRefreshUser, readDocument, resolveSessionStorePolicy, writeDocument } from '../src/index.ts'

async function fixture(mode?: 'workspace-write' | 'read-only') {
  const root = await mkdtemp(join(tmpdir(), 'refresh-documents-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const project = join(root, 'project')
  const cwd = join(project, 'nested')
  const home = join(root, 'home')
  await mkdir(cwd, { recursive: true })
  await mkdir(join(project, '.git'))
  await mkdir(home)
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.use(LocalFileSystem, { cwd })
  await ctx.use(SystemEnvironment, { env: { DSH_HOME: home } })
  if (mode !== undefined) {
    await ctx.use(PersistedSessionDataService)
    await ctx.use(SessionProjectionRegistry)
    await ctx.use(SandboxPolicyService, { mode, workspaceRoot: cwd })
  }
  const id = SessionId('refresh-documents')
  const session = createDetachedSession(id, undefined, { id, version: SESSION_FORMAT_VERSION, createdAt: 0, isSeeded: false, cwd })
  return { ctx, session, project, cwd, home }
}

const path = 'memory/sessions/MEMORY.md'

it('binds candidates to the local account and environment home', async () => {
  const { ctx } = await fixture()
  const env = ctx.systemEnvironment
  expect(localRefreshUser(ctx)).toBe(`local:${env.username()}:${env.homeDir()}`)
})

it('refuses workspace writes without a recorded working directory', async () => {
  const { ctx } = await fixture()
  const id = SessionId('no-workspace')
  const missing = createDetachedSession(id, undefined, { id, version: SESSION_FORMAT_VERSION, createdAt: 0, isSeeded: false })
  await expect(writeDocument(ctx, missing, path, 'unknown')).rejects.toMatchObject({ code: 'SANDBOX_SESSION_CWD_MISSING' })
})

it('reads without creating .dsh and replaces only the observed project document', async () => {
  const { ctx, session, project } = await fixture()
  const root = join(project, '.dsh')
  expect(await readDocument(ctx, session, path)).toEqual({ path })
  expect(await ctx.fs.stat(await ctx.fs.resolve(root))).toBeUndefined()
  const created = await writeDocument(ctx, session, 'memory/./old/../sessions\\MEMORY.md', 'first')
  expect(created.path).toBe(path)
  expect(await readDocument(ctx, session, path)).toEqual({ ...created, text: 'first' })
  const next = await writeDocument(ctx, session, path, 'replacement', { expected: created.version })
  await expect(writeDocument(ctx, session, path, 'stale', { expected: created.version })).rejects.toMatchObject({ code: 'FS_STALE_VERSION' })
  expect(await readFile(join(root, path), 'utf8')).toBe('replacement')
  await unlink(join(root, path))
  await expect(writeDocument(ctx, session, path, 'lost', { expected: next.version })).rejects.toMatchObject({ code: 'FS_NOT_FOUND' })
  expect(await readDocument(ctx, session, path)).toEqual({ path })
})

it('uses the session directory without a project marker and never overwrites an archive', async () => {
  const { ctx, session, project, cwd } = await fixture()
  await rm(join(project, '.git'), { recursive: true })
  const options = { scope: 'workspace', session, failureCode: 'REFRESH_ARCHIVE_FAILED', label: 'archive' } as const
  const archive = 'refresh/archive/run/item/content.md'
  await createVerifiedRefreshFile(ctx, archive, 'first', options)
  await expect(createVerifiedRefreshFile(ctx, archive, 'second', options)).rejects.toMatchObject({
    code: 'REFRESH_ARCHIVE_FAILED', cause: { code: 'FS_ALREADY_EXISTS' },
  })
  expect(await readFile(join(cwd, '.dsh', archive), 'utf8')).toBe('first')
})

it('limits the additional filesystem grant to global writes and does not change session policy', async () => {
  const { ctx, home, session } = await fixture('workspace-write')
  const write = vi.spyOn(ctx.fs, 'writeText')
  const name = 'personality/PERSONALITY.md'
  const created = await writeDocument(ctx, undefined, name, 'global', { scope: 'global' })
  expect(write.mock.calls[0]?.[4]?.fsAdditionalWritableRoots).toEqual([await realpath(home)])
  expect(await readFile(join(home, name), 'utf8')).toBe('global')
  expect(await readDocument(ctx, undefined, name, { scope: 'global' })).toEqual({ ...created, text: 'global' })
  await writeDocument(ctx, session, path, 'workspace')
  expect(write.mock.calls[1]?.[4]).toEqual(resolveSessionStorePolicy(ctx, session))
  expect(write.mock.calls[1]?.[4]?.fsAdditionalWritableRoots).toBeUndefined()
})

it('denies read-only writes before even an unconfined backend receives them', async () => {
  const { ctx, session } = await fixture('read-only')
  const write = vi.spyOn(ctx.fs, 'writeText')
  await expect(writeDocument(ctx, session, path, 'denied')).rejects.toMatchObject({ code: 'FS_SANDBOX_DENIED' })
  await expect(writeDocument(ctx, undefined, path, 'denied', { scope: 'global' })).rejects.toMatchObject({ code: 'FS_SANDBOX_DENIED' })
  expect(write).not.toHaveBeenCalled()
})

it('distinguishes absent files from unusable paths and propagates cancellation', async () => {
  const { ctx, session, home } = await fixture()
  await expect(readDocument(ctx, undefined, path)).rejects.toMatchObject({ code: 'REFRESH_SESSION_UNAVAILABLE' })
  for (const name of ['.', '../file', '/file', 'C:\\file', '$HOME/file', 'NUL.txt', 'x'.repeat(241)]) {
    await expect(writeDocument(ctx, session, name, 'invalid')).rejects.toMatchObject({ code: 'FS_INVALID_ARGUMENT' })
  }
  await expect(writeDocument(ctx, session, path, 'bad', { expected: '' })).rejects.toMatchObject({ code: 'FS_INVALID_ARGUMENT' })
  await mkdir(join(home, 'memory'))
  await expect(readDocument(ctx, undefined, 'memory', { scope: 'global' })).rejects.toMatchObject({ code: 'FS_NOT_REGULAR_FILE' })
  await expect(readDocument(ctx, session, path, { signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'FS_ABORTED' })
})

it('rejects a workspace root or descendant linked outside the project', async () => {
  const { ctx, session, project, home } = await fixture()
  const root = join(project, '.dsh')
  await symlink(home, root, 'junction')
  await expect(readDocument(ctx, session, path)).rejects.toMatchObject({ code: 'FS_INVALID_ARGUMENT' })
  await unlink(root)
  await mkdir(root)
  await symlink(home, join(root, 'memory'), 'junction')
  await expect(writeDocument(ctx, session, path, 'outside')).rejects.toMatchObject({ code: 'FS_INVALID_ARGUMENT' })
})

it('does not report a removed file when the conflict probe fails', async () => {
  const { ctx } = await fixture()
  const denied = new FsError('metadata denied', 'FS_PERMISSION_DENIED')
  vi.spyOn(ctx.fs, 'stat').mockRejectedValueOnce(denied)
  await expect(writeDocument(ctx, undefined, path, 'stale', { scope: 'global', expected: 'missing' })).rejects.toBe(denied)
})
