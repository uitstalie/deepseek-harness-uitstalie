/**
 * Read-only delivery facts: missing and failing providers read `unknown`, the
 * built-in git provider reads a temporary repository without ever reporting
 * `clean`, and a known fake provider flows through the overview.
 */
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import {
  callTool,
  createRoot,
  mountWorkspaceTools,
  objectValue,
  registerWorkspace,
  textOf,
  valueOf,
} from './harness.ts'
import type { WorkspaceToolsHarness } from './harness.ts'
import {
  createDeliveryFactsService,
  createGitDeliveryFactsProvider,
  resolveDeliveryFacts,
  unknownDeliveryFacts,
} from '../src/delivery-facts.ts'
import type { DeliveryFacts } from '../src/delivery-facts.ts'

let tempDirs: string[]

function git(root: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', root, ...args], { encoding: 'utf8' }, (error, stdout) => {
      if (error !== null) reject(error)
      else resolve(stdout)
    })
  })
}

beforeEach(() => {
  tempDirs = []
})

afterEach(async () => {
  for (const directory of tempDirs.splice(0)) await rm(directory, { recursive: true, force: true })
})

test('no provider, an empty registry, and a throwing provider all read unknown, never clean', async () => {
  const bare = new Context()
  const missing = await resolveDeliveryFacts(bare, '/tmp/not-read')
  expect(missing.status).toBe('unknown')
  expect(missing.branch).toBe('unknown')
  expect(missing.dirty).toBe('unknown')
  expect(Object.values(missing)).not.toContain('clean')

  const empty = createDeliveryFactsService()
  const none = await empty.read('/tmp/not-read')
  expect(none).toMatchObject({
    status: 'unknown', provider: 'none', branch: 'unknown', head: 'unknown',
    ahead: 'unknown', behind: 'unknown', dirty: 'unknown', untracked: 'unknown',
  })

  empty.register({
    id: 'broken',
    async read() {
      throw new Error('provider exploded')
    },
  })
  const failed = await empty.read('/tmp/not-read')
  expect(failed.status).toBe('unknown')
  expect(failed.provider).toBe('broken')
  expect(failed.reason).toContain('provider exploded')
  expect(Object.values(failed)).not.toContain('clean')
})

test('the git provider reads a temporary repository and keeps non-git and command failures unknown', async () => {
  const repo = await mkdtemp(join(tmpdir(), 'dsh-git-facts-'))
  tempDirs.push(repo)
  await git(repo, ['init', '-q'])
  await writeFile(join(repo, 'tracked.txt'), 'one\n', 'utf8')
  await git(repo, ['add', 'tracked.txt'])
  await git(repo, ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', 'commit', '-q', '-m', 'init'])

  const provider = createGitDeliveryFactsProvider()
  const clean = await provider.read(repo)
  expect(clean.status).toBe('known')
  expect(clean.provider).toBe('git')
  expect(clean.branch).not.toBe('unknown')
  expect(clean.head).toMatch(/^[0-9a-f]{40}$/u)
  expect(clean.ahead).toBe('unknown')
  expect(clean.behind).toBe('unknown')
  expect(clean.dirty).toBe(0)
  expect(clean.untracked).toBe(0)
  expect(Object.values(clean)).not.toContain('clean')

  await writeFile(join(repo, 'tracked.txt'), 'two\n', 'utf8')
  await writeFile(join(repo, 'untracked.txt'), 'new\n', 'utf8')
  const dirty = await provider.read(repo)
  expect(dirty.status).toBe('known')
  expect(dirty.dirty).toBe(1)
  expect(dirty.untracked).toBe(1)

  const plain = await mkdtemp(join(tmpdir(), 'dsh-git-facts-plain-'))
  tempDirs.push(plain)
  const notGit = await provider.read(plain)
  expect(notGit).toMatchObject({
    status: 'unknown', provider: 'git', branch: 'unknown', head: 'unknown',
    ahead: 'unknown', behind: 'unknown', dirty: 'unknown', untracked: 'unknown',
  })
  expect(Object.values(notGit)).not.toContain('clean')

  const broken = createGitDeliveryFactsProvider({ gitPath: '/definitely/missing/git' })
  const failed = await broken.read(repo)
  expect(failed.status).toBe('unknown')
  expect(failed.dirty).toBe('unknown')
})

test('a known fake provider flows through the overview and a failing one does not fail it', async () => {
  const project = await mkdtemp(join(tmpdir(), 'dsh-facts-overview-'))
  const home = await mkdtemp(join(tmpdir(), 'dsh-facts-home-'))
  tempDirs.push(project, home)
  await mkdir(join(project, '.git'), { recursive: true })
  const ctx = new Context()
  const mounted: WorkspaceToolsHarness = await mountWorkspaceTools(ctx, home)
  try {
    const workspace = await registerWorkspace(mounted.registry, project, 'facts')
    const agent = await createRoot(mounted, 'facts-super', project, 'super')
    await workspace.attachSession(agent.session.id)
    const service = mounted.ctx.get('workspaceDeliveryFacts')
    expect(service).toBeDefined()
    const disposeFake = service!.register({
      id: 'fake',
      async read(): Promise<DeliveryFacts> {
        return {
          status: 'known',
          provider: 'fake',
          branch: 'main',
          head: '0123456789abcdef',
          ahead: 2,
          behind: 1,
          dirty: 3,
          untracked: 4,
        }
      },
    })
    const known = await callTool(mounted.ctx, agent, 'workspace_overview', {})
    expect(known.isError, textOf(known)).toBe(false)
    const value = objectValue<{ workspaces: { deliveryFacts: Record<string, unknown> }[] }>(valueOf(known))
    expect(value.workspaces[0]?.deliveryFacts).toEqual({
      status: 'known',
      provider: 'fake',
      branch: 'main',
      head: '0123456789abcdef',
      ahead: 2,
      behind: 1,
      dirty: 3,
      untracked: 4,
    })
    disposeFake()

    service!.register({
      id: 'broken',
      async read() {
        throw new Error('facts exploded')
      },
    })
    const failed = await callTool(mounted.ctx, agent, 'workspace_overview', {})
    expect(failed.isError, textOf(failed)).toBe(false)
    const failedValue = objectValue<{ workspaces: { deliveryFacts: Record<string, unknown> }[] }>(valueOf(failed))
    expect(failedValue.workspaces[0]?.deliveryFacts.status).toBe('unknown')
    expect(failedValue.workspaces[0]?.deliveryFacts.branch).toBe('unknown')
    expect(Object.values(failedValue.workspaces[0]?.deliveryFacts ?? {})).not.toContain('clean')
  } finally {
    await ctx.fiber.dispose()
  }
  expect(unknownDeliveryFacts('x', 'reason').status).toBe('unknown')
})
