/**
 * Remote surface tests: the workspace-ownership check that guards every read,
 * the display-path mapping the sidebar consumes, and the read-only listing and
 * reading methods.
 */
import { expect, test } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import * as StoreAtom from '@deepseek-ai/dsh-store-atom'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { storeRelativePath, storeRootOfWorkspace, workspaceRootOf } from '../src/api.ts'
import StoreRulesRemote from '../src/remote.ts'

test('refuses a workspace identity the host does not know', () => {
  try {
    storeRootOfWorkspace(undefined, 'unknown-id')
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(RemoteError)
    expect((error as RemoteError).code).toBe('store/unknown-workspace')
    return
  }
  throw new Error('expected an unknown workspace identity to be refused')
})

test('resolves the store directory of a known workspace', () => {
  const alpha = resolve('/work/alpha')
  expect(workspaceRootOf(alpha, 'alpha-id')).toBe(alpha)
  expect(storeRootOfWorkspace(alpha, 'alpha-id')).toBe(join(alpha, '.dsh'))
})

test('strips the store prefix from a loader display path', () => {
  expect(storeRelativePath('.dsh/rules/api.md')).toBe('rules/api.md')
  expect(storeRelativePath('rules/api.md')).toBe('rules/api.md')
})

test('lists retained rules and reads one rule of a known workspace', async () => {
  const project = await mkdtemp(join(tmpdir(), 'store-remote-'))
  const ctx = new Context()
  try {
    await mkdir(join(project, '.dsh', 'rules'), { recursive: true })
    await writeFile(join(project, '.dsh', 'rules', 'api.md'), 'Rule text.\n')
    await ctx.plugin(LocalFileSystem, { cwd: project })
    await ctx.plugin(StoreAtom, {})
    ctx.provide('workspaceRegistry', {
      get: () => ({ path: project, defaultEnvironmentId: project }),
      environments: { mainDirectory: () => project },
    } as never)
    await ctx.plugin(StoreRulesRemote)
    const remote = ctx.get('dshStoreRules') as StoreRulesRemote
    const signal = new AbortController().signal

    expect(await remote.listRules('ws-known', signal)).toEqual({
      root: '.dsh',
      entries: [{ path: 'rules/api.md', size: 11 }],
    })
    expect(await remote.readRule('ws-known', 'rules/api.md', signal)).toEqual({
      path: 'rules/api.md',
      text: 'Rule text.\n',
    })
    await expect(remote.readRule('ws-known', 'skills/review.md', signal))
      .rejects.toMatchObject({ code: 'store/invalid-rule-path' })
    await expect(remote.readRule('ws-known', 'rules/absent.md', signal))
      .rejects.toMatchObject({ code: 'store/not-found' })
  } finally {
    await ctx.fiber.dispose()
    await rm(project, { recursive: true, force: true })
  }
})
