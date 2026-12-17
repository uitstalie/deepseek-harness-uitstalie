/**
 * Store service tests: the version-guarded `writeFile` primitive against a real
 * filesystem-backed workspace, plus its policy and path refusals.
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
  // A `.git` marker makes the fixture look like a checkout, so project-root
  // discovery resolves to the fixture rather than to the temp directory above it.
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
  if (written.version === undefined) throw new Error('writeFile did not report a version')
  return written.version
}

test('writeFile writes content and returns the store-relative path', async () => {
  const signal = new AbortController().signal
  const written = await store.writeFile(session, 'memory/sessions/MEMORY.md', 'first', { signal })
  expect(written.path).toBe('memory/sessions/MEMORY.md')
  expect(versionOf(written)).toEqual(expect.any(String))
  expect(await readFile(absolute('memory/sessions/MEMORY.md'), 'utf8')).toBe('first')
})

test('readFile returns the text and version a guarded write can expect', async () => {
  const written = await store.writeFile(session, 'memory/sessions/MEMORY.md', 'hello')
  const read = await store.readFile(session, 'memory/sessions/MEMORY.md')
  expect(read).toEqual({
    path: 'memory/sessions/MEMORY.md',
    text: 'hello',
    version: versionOf(written),
  })
})

test('readFile reports an absent or non-file target without text', async () => {
  expect(await store.readFile(session, 'memory/sessions/MEMORY.md')).toEqual({
    path: 'memory/sessions/MEMORY.md',
  })
  await store.createFolder(session, 'memory')
  expect(await store.readFile(session, 'memory')).toEqual({ path: 'memory' })
})

test('global scope resolves $DSH_HOME and works without a session', async () => {
  const home = join(project, 'home')
  vi.stubEnv('DSH_HOME', home)

  expect(await store.rootFor('global')).toBe(home)
  const written = await store.writeFile(undefined, 'personality/PERSONALITY.md', 'global text', { scope: 'global' })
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
  const first = await store.writeFile(undefined, 'personality/PERSONALITY.md', 'first', { scope: 'global' })
  await store.writeFile(undefined, 'personality/PERSONALITY.md', 'second', {
    scope: 'global',
    expected: versionOf(first),
  })
  await expect(store.writeFile(undefined, 'personality/PERSONALITY.md', 'third', {
    scope: 'global',
    expected: versionOf(first),
  })).rejects.toThrow(/changed since it was read/u)
})

test('a read-only workspace policy does not gate the global scope', async () => {
  vi.stubEnv('DSH_HOME', join(project, 'home'))
  await ctx.plugin(SessionProjectionPlugin)
  await ctx.plugin(SandboxPolicyService, { mode: 'read-only', workspaceRoot: project })

  const written = await store.writeFile(undefined, 'personality/PERSONALITY.md', 'global', { scope: 'global' })
  expect(versionOf(written)).toEqual(expect.any(String))
  await expect(store.writeFile(session, 'memory/MEMORY.md', 'workspace')).rejects.toMatchObject({
    code: 'FS_SANDBOX_DENIED',
  })
})

test('a read-only session can still read the store', async () => {
  await store.writeFile(session, 'memory/sessions/MEMORY.md', 'readable')
  await ctx.plugin(SessionProjectionPlugin)
  await ctx.plugin(SandboxPolicyService, { mode: 'read-only', workspaceRoot: project })
  const read = await store.readFile(session, 'memory/sessions/MEMORY.md')
  expect(read.text).toBe('readable')
})

test('a guarded write accepts the observed version and rejects a stale one', async () => {  const first = await store.writeFile(session, 'memory/MEMORY.md', 'first')
  const guarded = await store.writeFile(session, 'memory/MEMORY.md', 'second', { expected: versionOf(first) })
  expect(guarded.path).toBe('memory/MEMORY.md')
  expect(await readFile(absolute('memory/MEMORY.md'), 'utf8')).toBe('second')

  await expect(
    store.writeFile(session, 'memory/MEMORY.md', 'third', { expected: versionOf(first) }),
  ).rejects.toThrow()
  expect(await readFile(absolute('memory/MEMORY.md'), 'utf8')).toBe('second')
})

test('a read-only session refuses the write with the shared denial marker', async () => {
  await ctx.plugin(SessionProjectionPlugin)
  await ctx.plugin(SandboxPolicyService, { mode: 'read-only', workspaceRoot: project })
  await expect(store.writeFile(session, 'memory/MEMORY.md', 'text')).rejects.toThrow(/\[sandbox:/)
  await expect(readFile(absolute('memory/MEMORY.md'))).rejects.toThrow()
})

test('writeFile rejects the store root and a path that leaves it', async () => {
  await expect(store.writeFile(session, '', 'text')).rejects.toThrow(/refusing to write/)
  await expect(store.writeFile(session, '../outside.md', 'text')).rejects.toThrow(/path rejected/)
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
  await withRoot.createFile(session, 'rules/first.md', 'first rule')
  expect(await readFile(absolute('rules/first.md'), 'utf8')).toBe('first rule')
  await withRoot.writeFile(session, 'rules/first.md', 'second rule')
  expect(await readFile(absolute('rules/first.md'), 'utf8')).toBe('second rule')
  await withRoot.createFile(undefined, 'personality/PERSONALITY.md', 'global one', { scope: 'global' })
  await withRoot.writeFile(undefined, 'personality/PERSONALITY.md', 'global two', { scope: 'global' })
  expect(await readFile(join(project, 'home', 'personality', 'PERSONALITY.md'), 'utf8')).toBe('global two')
})

test('ensureRoot leaves the store root absent for a read-only session', async () => {
  await ctx.plugin(SessionProjectionPlugin)
  await ctx.plugin(SandboxPolicyService, { mode: 'read-only', workspaceRoot: project })
  const withRoot = createDshStore(ctx, true)
  await expect(withRoot.writeFile(session, 'memory/MEMORY.md', 'x')).rejects.toThrow(/\[sandbox:/)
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
  await store.writeFile(session, 'personality/PERSONALITY.md', 'global', { scope: 'global' })
  dispose()
  await store.writeFile(session, 'personality/PERSONALITY.md', 'global 2', { scope: 'global' })
  expect(await readFile(join(project, 'home', 'personality', 'PERSONALITY.md'), 'utf8')).toBe('global 2')
})

test('queryAt reads a target without a session and forwards cancellation', async () => {
  await mkdir(absolute('rules'), { recursive: true })
  await writeFile(absolute('rules/api.md'), 'rule body')
  expect(await store.queryAt(project, 'rules/api.md')).toMatchObject({
    path: 'rules/api.md', kind: 'file', text: 'rule body',
  })
  expect((await store.queryAt(project, 'rules/api.md', { signal: new AbortController().signal })).text).toBe('rule body')
  expect((await store.queryAt(project, 'rules/absent.md')).kind).toBe('missing')
})

test('scanRules forwards its byte cap and optional cancellation', async () => {
  await mkdir(absolute('rules'), { recursive: true })
  await writeFile(absolute('rules/a.md'), 'rule a')
  const plain = await store.scanRules(project, { maxSourceBytes: 1024 })
  expect(plain.files.map(file => file.displayPath)).toEqual(['.dsh/rules/a.md'])
  const withSignal = await store.scanRules(project, {
    maxSourceBytes: 1024,
    signal: new AbortController().signal,
  })
  expect(withSignal.files.map(file => file.displayPath)).toEqual(['.dsh/rules/a.md'])
})

test('query and remove forward cancellation options', async () => {
  const signal = new AbortController().signal
  await store.createFile(session, 'rules/a.md', 'rule a')
  expect((await store.query(session, 'rules')).kind).toBe('directory')
  expect((await store.query(session, 'rules', { signal })).kind).toBe('directory')
  expect(await store.remove(session, 'rules/a.md', { signal })).toEqual({ path: 'rules/a.md', kind: 'file' })
})

test('remove refuses the store root and a missing path', async () => {
  await expect(store.remove(session, '')).rejects.toThrow(/refusing to delete/)
  await expect(store.remove(session, 'rules/absent.md')).rejects.toThrow(/not found: \.dsh\/rules\/absent\.md/)
})
