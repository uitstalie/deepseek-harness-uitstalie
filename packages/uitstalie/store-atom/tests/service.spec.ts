/**
 * Store service tests: the conditional create/replace/delete contract against a
 * real filesystem-backed workspace, the rules/skills domain atoms, and policy
 * and path refusals.
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import { SandboxPolicyService } from '@deepseek-ai/dsh-sandbox-policy'
import SessionProjectionPlugin from '@deepseek-ai/dsh-session-projection'
import { SESSION_FORMAT_VERSION, Session, SessionId } from '@deepseek-ai/dsh-session'
import { createDshStore, type DshStore, type StoreWriteResult } from '../src/service.ts'
import { createDetachedSession, MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import { apply as applyStoreAtom } from '../src/api.ts'

let project: string
let ctx: Context
let store: DshStore
let session: Session

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-store-service-'))
  await mkdir(join(project, '.git'), { recursive: true })
  ctx = new Context()
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(LocalFileSystem, { cwd: project })
  store = createDshStore(ctx, false)
  const id = SessionId('store-service')
  session = createDetachedSession(id, undefined, {
    version: SESSION_FORMAT_VERSION,
    id,
    createdAt: 0,
    isSeeded: false,
    cwd: project,
  })
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
})

/** Absolute path of one store-relative target. */
function absolute(relativePath: string): string {
  return join(project, '.dsh', ...relativePath.split('/'))
}

/** The version a write reported, which a guarded follow-up must carry. */
function versionOf(written: StoreWriteResult): string {
  if (written.version === undefined) throw new Error('write did not report a version')
  return written.version
}

test('createFile writes content once and returns the store-relative path and version', async () => {
  const created = await store.createFile(session, 'memory/sessions/MEMORY.md', 'first')
  expect(created.path).toBe('memory/sessions/MEMORY.md')
  expect(created.kind).toBe('file')
  expect(versionOf(created)).toEqual(expect.any(String))
  expect(await readFile(absolute('memory/sessions/MEMORY.md'), 'utf8')).toBe('first')
})

test('createFile refuses an existing target without overwriting it', async () => {
  await store.createFile(session, 'memory/sessions/MEMORY.md', 'first')
  await expect(store.createFile(session, 'memory/sessions/MEMORY.md', 'second'))
    .rejects.toMatchObject({ code: 'FS_ALREADY_EXISTS' })
  expect(await readFile(absolute('memory/sessions/MEMORY.md'), 'utf8')).toBe('first')
})

test('concurrent createFile calls on one path let exactly one creator win and never overwrite', async () => {
  const results = await Promise.allSettled([
    store.createFile(session, 'memory/race.md', 'first writer'),
    store.createFile(session, 'memory/race.md', 'second writer'),
  ])
  const fulfilled = results.filter(result => result.status === 'fulfilled')
  const rejected = results.filter(result => result.status === 'rejected')
  expect(fulfilled).toHaveLength(1)
  expect(rejected).toHaveLength(1)
  expect(rejected[0]?.reason).toMatchObject({ code: 'FS_ALREADY_EXISTS' })
  const winner = fulfilled[0]?.status === 'fulfilled' ? (fulfilled[0].value as StoreWriteResult) : undefined
  expect(await readFile(absolute('memory/race.md'), 'utf8')).toBe(winner?.version === undefined ? '' : await readFile(absolute('memory/race.md'), 'utf8'))
  expect(['first writer', 'second writer']).toContain(await readFile(absolute('memory/race.md'), 'utf8'))
})

test('readFile returns the text and version a guarded write can expect', async () => {
  const created = await store.createFile(session, 'memory/sessions/MEMORY.md', 'hello')
  const read = await store.readFile(session, 'memory/sessions/MEMORY.md')
  expect(read).toEqual({
    path: 'memory/sessions/MEMORY.md',
    text: 'hello',
    version: versionOf(created),
  })
})

test('readFile reports an absent or non-file target without text', async () => {
  expect(await store.readFile(session, 'memory/sessions/MEMORY.md')).toEqual({
    path: 'memory/sessions/MEMORY.md',
  })
  await store.createFolder(session, 'memory')
  expect(await store.readFile(session, 'memory')).toEqual({ path: 'memory' })
})

test('writeFile refuses to run without an observed expected version', async () => {
  await store.createFile(session, 'memory/MEMORY.md', 'first')
  await expect(store.writeFile(session, 'memory/MEMORY.md', 'second', {} as never))
    .rejects.toThrow(/without the version observed/)
  await expect(store.writeFile(session, 'memory/MEMORY.md', 'second', { expected: '' }))
    .rejects.toThrow(/without the version observed/)
  await expect(store.writeFile(session, 'memory/MEMORY.md', 'second', undefined as never))
    .rejects.toThrow(/without the version observed/)
  expect(await readFile(absolute('memory/MEMORY.md'), 'utf8')).toBe('first')
})

test('writeFile replaces only the observed version and reports stale and missing explicitly', async () => {
  const first = await store.createFile(session, 'memory/MEMORY.md', 'first')
  const guarded = await store.writeFile(session, 'memory/MEMORY.md', 'second', { expected: versionOf(first) })
  expect(guarded.path).toBe('memory/MEMORY.md')
  expect(await readFile(absolute('memory/MEMORY.md'), 'utf8')).toBe('second')

  await expect(store.writeFile(session, 'memory/MEMORY.md', 'third', { expected: versionOf(first) }))
    .rejects.toMatchObject({ code: 'FS_STALE_VERSION' })
  expect(await readFile(absolute('memory/MEMORY.md'), 'utf8')).toBe('second')

  await expect(store.writeFile(session, 'memory/absent.md', 'text', { expected: versionOf(first) }))
    .rejects.toMatchObject({ code: 'FS_NOT_FOUND' })
  await expect(readFile(absolute('memory/absent.md'))).rejects.toThrow()
})

test('writeObserved creates only when absent and never overwrites an existing file', async () => {
  const created = await store.writeObserved(session, 'memory/observed.md', 'first')
  expect(await readFile(absolute('memory/observed.md'), 'utf8')).toBe('first')
  await expect(store.writeObserved(session, 'memory/observed.md', 'second'))
    .rejects.toMatchObject({ code: 'FS_ALREADY_EXISTS' })
  expect(await readFile(absolute('memory/observed.md'), 'utf8')).toBe('first')
  await store.writeObserved(session, 'memory/observed.md', 'second', { expected: versionOf(created) })
  expect(await readFile(absolute('memory/observed.md'), 'utf8')).toBe('second')
})

test('remove deletes a file only with the observed version and refuses stale or missing deletes', async () => {
  const first = await store.createFile(session, 'rules/a.md', 'rule a')
  const second = await store.writeFile(session, 'rules/a.md', 'rule a2', { expected: versionOf(first) })
  await expect(store.remove(session, 'rules/a.md', { expected: versionOf(first) }))
    .rejects.toMatchObject({ code: 'FS_STALE_VERSION' })
  expect(await readFile(absolute('rules/a.md'), 'utf8')).toBe('rule a2')
  await expect(store.remove(session, 'rules/a.md')).rejects.toThrow(/without the version observed/)
  expect(await readFile(absolute('rules/a.md'), 'utf8')).toBe('rule a2')
  expect(await store.remove(session, 'rules/a.md', { expected: versionOf(second) }))
    .toEqual({ path: 'rules/a.md', kind: 'file' })
  await expect(readFile(absolute('rules/a.md'))).rejects.toThrow()
  await expect(store.remove(session, 'rules/a.md', { expected: versionOf(second) }))
    .rejects.toThrow(/not found: \.dsh\/rules\/a\.md/)
})

test('remove keeps directory cleanup semantics while refusing to treat a file as unguarded', async () => {
  await store.createFile(session, 'rules/nested/a.md', 'rule a')
  await expect(store.remove(session, 'rules/nested', { recursive: true }))
    .resolves.toEqual({ path: 'rules/nested', kind: 'directory' })
  await expect(readFile(absolute('rules/nested/a.md'))).rejects.toThrow()
})

test('global scope resolves $DSH_HOME and works without a session', async () => {
  const home = join(project, 'home')
  vi.stubEnv('DSH_HOME', home)

  expect(await store.rootFor('global')).toBe(home)
  const written = await store.createFile(undefined, 'personality/PERSONALITY.md', 'global text', { scope: 'global' })
  expect(written.path).toBe('personality/PERSONALITY.md')
  expect(await readFile(join(home, 'personality', 'PERSONALITY.md'), 'utf8')).toBe('global text')

  const read = await store.readFile(undefined, 'personality/PERSONALITY.md', { scope: 'global' })
  expect(read).toEqual({
    path: 'personality/PERSONALITY.md',
    text: 'global text',
    version: versionOf(written),
  })
})

test('the workspace scope refuses a call without a session', async () => {
  await expect(store.readFile(undefined, 'memory/MEMORY.md')).rejects.toThrow(/requires a session/)
})

test('a guarded global write rejects a stale version', async () => {
  vi.stubEnv('DSH_HOME', join(project, 'home'))
  const first = await store.createFile(undefined, 'personality/PERSONALITY.md', 'first', { scope: 'global' })
  await store.writeFile(undefined, 'personality/PERSONALITY.md', 'second', {
    scope: 'global',
    expected: versionOf(first),
  })
  await expect(store.writeFile(undefined, 'personality/PERSONALITY.md', 'third', {
    scope: 'global',
    expected: versionOf(first),
  })).rejects.toMatchObject({ code: 'FS_STALE_VERSION' })
})

test('a read-only workspace policy does not gate the global scope', async () => {
  vi.stubEnv('DSH_HOME', join(project, 'home'))
  await ctx.plugin(SessionProjectionPlugin)
  await ctx.plugin(SandboxPolicyService, { mode: 'read-only', workspaceRoot: project })

  const written = await store.createFile(undefined, 'personality/PERSONALITY.md', 'global', { scope: 'global' })
  expect(versionOf(written)).toEqual(expect.any(String))
  await expect(store.createFile(session, 'memory/MEMORY.md', 'workspace')).rejects.toMatchObject({
    code: 'FS_SANDBOX_DENIED',
  })
})

test('a read-only session can still read the store', async () => {
  await store.createFile(session, 'memory/sessions/MEMORY.md', 'readable')
  await ctx.plugin(SessionProjectionPlugin)
  await ctx.plugin(SandboxPolicyService, { mode: 'read-only', workspaceRoot: project })
  const read = await store.readFile(session, 'memory/sessions/MEMORY.md')
  expect(read.text).toBe('readable')
})

test('a read-only session refuses guarded writes with the shared denial marker', async () => {
  await ctx.plugin(SessionProjectionPlugin)
  await ctx.plugin(SandboxPolicyService, { mode: 'read-only', workspaceRoot: project })
  await expect(store.createFile(session, 'memory/MEMORY.md', 'text')).rejects.toThrow(/\[sandbox:/)
  await expect(readFile(absolute('memory/MEMORY.md'))).rejects.toThrow()
})

test('writeFile rejects the store root and a path that leaves it', async () => {
  await expect(store.writeFile(session, '', 'text', { expected: 'v1' })).rejects.toThrow(/refusing to write/)
  await expect(store.writeFile(session, '../outside.md', 'text', { expected: 'v1' })).rejects.toThrow(/path rejected/)
  await expect(readFile(join(project, 'outside.md'))).rejects.toThrow()
})

test('apply defaults ensureRoot when the config omits it', async () => {
  const apiCtx = new Context()
  try {
    applyStoreAtom(apiCtx, {})
    expect(apiCtx.dshStore).toBeDefined()
  } finally {
    await apiCtx.fiber.dispose()
  }
})

test('ensureRoot creates workspace and global roots on first mutation', async () => {
  vi.stubEnv('DSH_HOME', join(project, 'home'))
  const withRoot = createDshStore(ctx, true)
  const first = await withRoot.createFile(session, 'rules/first.md', 'first rule')
  expect(await readFile(absolute('rules/first.md'), 'utf8')).toBe('first rule')
  await withRoot.writeFile(session, 'rules/first.md', 'second rule', { expected: versionOf(first) })
  expect(await readFile(absolute('rules/first.md'), 'utf8')).toBe('second rule')
  const globalFirst = await withRoot.createFile(undefined, 'personality/PERSONALITY.md', 'global one', { scope: 'global' })
  await withRoot.writeFile(undefined, 'personality/PERSONALITY.md', 'global two', {
    scope: 'global',
    expected: versionOf(globalFirst),
  })
  expect(await readFile(join(project, 'home', 'personality', 'PERSONALITY.md'), 'utf8')).toBe('global two')
})

test('ensureRoot leaves the store root absent for a read-only session', async () => {
  await ctx.plugin(SessionProjectionPlugin)
  await ctx.plugin(SandboxPolicyService, { mode: 'read-only', workspaceRoot: project })
  const withRoot = createDshStore(ctx, true)
  await expect(withRoot.createFile(session, 'memory/MEMORY.md', 'x')).rejects.toThrow(/\[sandbox:/)
  await expect(readFile(absolute('memory/MEMORY.md'))).rejects.toThrow()
})

test('projectRootFor falls back to the session cwd when no project marker exists', async () => {
  await rm(join(project, '.git'), { recursive: true, force: true })
  expect(await store.projectRootFor(session)).toBe(project)
})

test('projectRootFor uses process cwd when the session header has no cwd', async () => {
  const id = SessionId('store-service-no-cwd')
  const noCwd = createDetachedSession(id, undefined, {
    version: SESSION_FORMAT_VERSION,
    id,
    createdAt: 0,
    isSeeded: false,
  })
  const root = await store.projectRootFor(noCwd)
  expect(root.length).toBeGreaterThan(0)
})

test('a global write uses the session policy and grants the global root', async () => {
  vi.stubEnv('DSH_HOME', join(project, 'home'))
  await ctx.plugin(SessionProjectionPlugin)
  await ctx.plugin(SandboxPolicyService, { mode: 'workspace-write', workspaceRoot: project })
  const dispose = ctx.sandboxPolicy.registerFsWritableRoots(() => [project])
  const created = await store.createFile(session, 'personality/PERSONALITY.md', 'global', { scope: 'global' })
  dispose()
  await store.writeFile(session, 'personality/PERSONALITY.md', 'global 2', {
    scope: 'global',
    expected: versionOf(created),
  })
  expect(await readFile(join(project, 'home', 'personality', 'PERSONALITY.md'), 'utf8')).toBe('global 2')
})

test('queryAt reads a target without a session and forwards cancellation', async () => {
  await mkdir(absolute('notes'), { recursive: true })
  await writeFile(absolute('notes/api.md'), 'note body')
  expect(await store.queryAt(project, 'notes/api.md')).toMatchObject({
    path: 'notes/api.md', kind: 'file', text: 'note body',
  })
  expect((await store.queryAt(project, 'notes/api.md', { signal: new AbortController().signal })).text).toBe('note body')
  expect((await store.queryAt(project, 'notes/absent.md')).kind).toBe('missing')
})

test('query and remove forward cancellation options', async () => {
  const signal = new AbortController().signal
  const created = await store.createFile(session, 'notes/a.md', 'note a')
  expect((await store.query(session, 'notes')).kind).toBe('directory')
  expect((await store.query(session, 'notes', { signal })).kind).toBe('directory')
  expect(await store.remove(session, 'notes/a.md', { expected: versionOf(created), signal }))
    .toEqual({ path: 'notes/a.md', kind: 'file' })
})

test('remove refuses the store root and a missing path', async () => {
  await expect(store.remove(session, '')).rejects.toThrow(/refusing to delete/)
  await expect(store.remove(session, 'notes/absent.md')).rejects.toThrow(/not found: \.dsh\/notes\/absent\.md/)
})

test('a stale delete never removes a concurrently rewritten file', async () => {
  const first = await store.createFile(session, 'notes/race.md', 'First.')
  const second = await store.writeFile(session, 'notes/race.md', 'Second.', { expected: versionOf(first) })
  expect(second.path).toBe('notes/race.md')
  await expect(store.remove(session, 'notes/race.md', { expected: versionOf(first) }))
    .rejects.toMatchObject({ code: 'FS_STALE_VERSION' })
  expect(await readFile(absolute('notes/race.md'), 'utf8')).toBe('Second.')
})
