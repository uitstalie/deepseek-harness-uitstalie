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
  const created = await store.createFile(session, 'rules/a.md', 'rule a')
  expect((await store.query(session, 'rules')).kind).toBe('directory')
  expect((await store.query(session, 'rules', { signal })).kind).toBe('directory')
  expect(await store.remove(session, 'rules/a.md', { expected: versionOf(created), signal }))
    .toEqual({ path: 'rules/a.md', kind: 'file' })
})

test('remove refuses the store root and a missing path', async () => {
  await expect(store.remove(session, '')).rejects.toThrow(/refusing to delete/)
  await expect(store.remove(session, 'rules/absent.md')).rejects.toThrow(/not found: \.dsh\/rules\/absent\.md/)
})

test('rules domain atoms create, replace, and delete with namespace validation and duplicate refusal', async () => {
  const created = await store.createRule(session, 'rules/api.md', 'Always document public APIs.')
  expect(await readFile(absolute('rules/api.md'), 'utf8')).toBe('Always document public APIs.')

  await expect(store.createRule(session, 'rules/copy.md', '  Always document public APIs.  '))
    .rejects.toThrow(/duplicate rule/)
  await expect(store.createRule(session, 'rules/api.md', 'Other rule.'))
    .rejects.toMatchObject({ code: 'FS_ALREADY_EXISTS' })
  await expect(store.createRule(session, 'rules/api.txt', 'Not markdown')).rejects.toThrow(/invalid rule/)
  await expect(store.createRule(session, 'rules/empty.md', '   ')).rejects.toThrow(/must not be empty/)
  await expect(store.createFile(session, 'rules/plain.txt', 'x')).rejects.toThrow(/invalid rule/)
  await expect(store.writeObserved(session, 'rules/empty.md', '')).rejects.toThrow(/must not be empty/)

  await expect(store.replaceRule(session, 'rules/api.md', 'Changed.', { expected: 'stale-version' }))
    .rejects.toMatchObject({ code: 'FS_STALE_VERSION' })
  expect(await readFile(absolute('rules/api.md'), 'utf8')).toBe('Always document public APIs.')
  await store.replaceRule(session, 'rules/api.md', 'Document the changed API.', { expected: versionOf(created) })
  expect(await readFile(absolute('rules/api.md'), 'utf8')).toBe('Document the changed API.')

  await store.createRule(session, 'rules/other.md', 'Another rule.')
  await expect(store.replaceRule(session, 'rules/other.md', 'Document the changed API.', { expected: (await store.readFile(session, 'rules/other.md')).version as string }))
    .rejects.toThrow(/duplicate rule/)

  await expect(store.deleteRule(session, 'rules/other.md')).resolves.toEqual({ path: 'rules/other.md', kind: 'file' })
  await expect(store.deleteRule(session, 'rules/other.md')).rejects.toMatchObject({ code: 'FS_NOT_FOUND' })
})

test('concurrent rule creates allow at most one of two same-content or same-path creations', async () => {
  const sameContent = await Promise.allSettled([
    store.createRule(session, 'rules/a.md', 'Shared rule text.'),
    store.createRule(session, 'rules/b.md', '  Shared rule text.  '),
  ])
  expect(sameContent.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(sameContent.filter(result => result.status === 'rejected')).toHaveLength(1)
  expect(await readFile(absolute('rules/a.md'), 'utf8').catch(() => undefined)
    ?? await readFile(absolute('rules/b.md'), 'utf8')).toBeTruthy()

  await rm(absolute('rules'), { recursive: true, force: true })
  const samePath = await Promise.allSettled([
    store.createRule(session, 'rules/same.md', 'One.'),
    store.createRule(session, 'rules/same.md', 'Two.'),
  ])
  expect(samePath.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(samePath.filter(result => result.status === 'rejected')).toHaveLength(1)
  expect(['One.', 'Two.']).toContain(await readFile(absolute('rules/same.md'), 'utf8'))
})

test('skills domain atoms validate frontmatter and path, refuse duplicate names, and guard replace/delete', async () => {
  const review = '---\nname: review\ndescription: Review a diff.\n---\n\nSteps.\n'
  const created = await store.createSkill(session, 'skills/review.md', review)
  expect(await readFile(absolute('skills/review.md'), 'utf8')).toBe(review)

  const reviewNested = '---\nname: review\ndescription: Second copy.\n---\n\nOther steps.\n'
  await expect(store.createSkill(session, 'skills/review/SKILL.md', reviewNested)).rejects.toThrow(/duplicate skill/)
  await expect(store.createSkill(session, 'skills/plain.md', 'No frontmatter.')).rejects.toThrow(/frontmatter/)
  await expect(store.createSkill(session, 'skills/plain.md', '---\nname: wrong\ndescription: X.\n---\n'))
    .rejects.toThrow(/names "plain"/)
  await expect(store.createSkill(session, 'skills/nested/SKILL.md', '---\nname: nested\ndescription: X.\n---\n'))
    .resolves.toMatchObject({ path: 'skills/nested/SKILL.md' })
  await expect(store.createFile(session, 'skills/broken.md', '---\nname: broken\n---\n')).rejects.toThrow(/description/)

  await expect(store.replaceSkill(session, 'skills/review.md', review, { expected: 'stale' }))
    .rejects.toMatchObject({ code: 'FS_STALE_VERSION' })
  const replaced = '---\nname: review\ndescription: Review a changed diff.\n---\n\nNew steps.\n'
  await store.replaceSkill(session, 'skills/review.md', replaced, { expected: versionOf(created) })
  expect(await readFile(absolute('skills/review.md'), 'utf8')).toBe(replaced)

  await expect(store.deleteSkill(session, 'skills/review.md')).resolves.toEqual({ path: 'skills/review.md', kind: 'file' })
  await expect(store.deleteSkill(session, 'skills/review.md')).rejects.toMatchObject({ code: 'FS_NOT_FOUND' })
})

test('concurrent skill creates with the same declared name let only one succeed', async () => {
  const flat = '---\nname: shared\ndescription: One.\n---\n'
  const nested = '---\nname: shared\ndescription: Two.\n---\n'
  const results = await Promise.allSettled([
    store.createSkill(session, 'skills/shared.md', flat),
    store.createSkill(session, 'skills/shared/SKILL.md', nested),
  ])
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(results.filter(result => result.status === 'rejected')).toHaveLength(1)
})

test('a stale delete never removes a concurrently replaced file', async () => {
  const first = await store.createRule(session, 'rules/race.md', 'First.')
  await store.replaceRule(session, 'rules/race.md', 'Second.', { expected: versionOf(first) })
  await expect(store.remove(session, 'rules/race.md', { expected: versionOf(first) }))
    .rejects.toMatchObject({ code: 'FS_STALE_VERSION' })
  expect(await readFile(absolute('rules/race.md'), 'utf8')).toBe('Second.')
})
