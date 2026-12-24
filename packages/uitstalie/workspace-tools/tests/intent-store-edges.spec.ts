/**
 * `updateIntentIndex` against a card that is absent, a write that keeps losing
 * the version race, and a write that failed for an unrelated reason.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { IntentIndex, IntentVersionRecord } from '../src/records.ts'
import { mountWorkspaceTools, registerWorkspace } from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'
import {
  intentsDirectory,
  listIntentIndexes,
  readIntentIndex,
  readIntentVersion,
  updateIntentIndex,
  writeIntentIndex,
  writeIntentVersion,
} from '../src/intent-store.ts'

let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-intent-store-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-intent-store-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  mounted = await mountWorkspaceTools(new Context(), home)
  workspace = await registerWorkspace(mounted.registry, project, 'intent-store')
})

afterEach(async () => {
  await mounted.ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/** One readable card index. */
function index(intentId = 'intent-1'): IntentIndex {
  return {
    intentId,
    workspaceId: String(workspace.id),
    createdAt: '2026-12-14T00:00:00.000Z',
    latestVersion: 1,
    versions: [{
      version: 1,
      status: 'active',
      createdAt: '2026-12-14T00:00:00.000Z',
      author: 'user',
      requestId: 'request-1',
    }],
  }
}

/**
 * A context whose store writes fail the first `failures` times with `failure`.
 * @param failures - how many writes fail before the real store takes over.
 * @param failure - the value each failing write throws.
 * @returns a context usable by the intent store's own reads and writes.
 */
function contextWithFailingWrites(failures: number, failure: () => unknown): Context {
  const real = mounted.ctx.dshStore
  let failed = 0
  return {
    dshStore: {
      readFile: async (...args: Parameters<typeof real.readFile>) => await real.readFile(...args),
      writeObserved: async (...args: Parameters<typeof real.writeObserved>) => {
        if (failed < failures) {
          failed += 1
          throw failure()
        }
        return await real.writeObserved(...args)
      },
    },
  } as never
}

test('updating a card that was never written is refused', async () => {
  await expect(updateIntentIndex(
    mounted.ctx, workspace.id, 'no-such-intent', current => current,
  )).rejects.toMatchObject({
    code: 'WORKSPACE_RECORD_NOT_FOUND',
    message: expect.stringContaining('holds no intent card "no-such-intent"') as string,
  })
})

test('a write that keeps losing the version race is refused instead of overwriting', async () => {
  await writeIntentIndex(mounted.ctx, index())
  const racing = contextWithFailingWrites(3, () => Object.assign(new Error('stale'), { code: 'FS_STALE_VERSION' }))

  await expect(updateIntentIndex(
    racing, workspace.id, 'intent-1', current => ({ ...current, latestVersion: 2 }),
  )).rejects.toMatchObject({
    code: 'WORKSPACE_RECORD_CORRUPT',
    message: expect.stringContaining('kept changing while it was updated') as string,
  })
  // Nothing was written: the stored index still names version 1.
  expect((await readIntentIndex(mounted.ctx, workspace.id, 'intent-1'))?.index.latestVersion).toBe(1)
})

test('a stale write is retried against the re-read index', async () => {
  await writeIntentIndex(mounted.ctx, index())
  const racingOnce = contextWithFailingWrites(1, () => Object.assign(new Error('stale'), { code: 'FS_STALE_VERSION' }))

  const updated = await updateIntentIndex(
    racingOnce, workspace.id, 'intent-1', current => ({ ...current, latestVersion: 2 }),
  )

  expect(updated.latestVersion).toBe(2)
  expect((await readIntentIndex(mounted.ctx, workspace.id, 'intent-1'))?.index.latestVersion).toBe(2)
})

test('a write that failed for another reason is rethrown as it was', async () => {
  await writeIntentIndex(mounted.ctx, index())
  const broken = contextWithFailingWrites(1, () => new Error('the store is read-only'))

  await expect(updateIntentIndex(broken, workspace.id, 'intent-1', current => ({ ...current, latestVersion: 2 })))
    .rejects.toThrow('the store is read-only')
})

test('a non-Error write failure is not mistaken for a stale version', async () => {
  await writeIntentIndex(mounted.ctx, index())
  const broken = contextWithFailingWrites(1, () => 'disk full')

  await expect(updateIntentIndex(broken, workspace.id, 'intent-1', current => ({ ...current, latestVersion: 2 })))
    .rejects.toBe('disk full')
})

test('every card of a workspace is listed, and a stray file is skipped', async () => {
  await writeIntentIndex(mounted.ctx, index('intent-a'))
  await writeIntentIndex(mounted.ctx, index('intent-b'))
  await mounted.ctx.dshStore.writeObserved(
    undefined, `${intentsDirectory(String(workspace.id))}/stray.txt`, 'not a card\n', { scope: 'global' },
  )

  const listed = await listIntentIndexes(mounted.ctx, workspace.id)

  expect(listed.map(card => card.intentId).sort()).toEqual(['intent-a', 'intent-b'])
})

/** One immutable card version. */
function version(intentId = 'intent-1'): IntentVersionRecord {
  return {
    intentId,
    workspaceId: String(workspace.id),
    version: 1,
    status: 'active',
    rawUserText: 'do the thing',
    items: {
      goal: [{ text: 'do the thing', source: 'user-verbatim' }],
      acceptance: [],
      boundaries: [],
      outputForm: [],
    },
    createdAt: '2026-12-14T00:00:00.000Z',
    author: 'user',
    requestId: 'request-1',
  }
}

test('an immutable card version round-trips through the store', async () => {
  await writeIntentVersion(mounted.ctx, version())

  const read = await readIntentVersion(mounted.ctx, workspace.id, 'intent-1', 1)
  expect(read?.record).toMatchObject({ intentId: 'intent-1', version: 1, author: 'user' })
  expect(read?.version).toBeDefined()
})

test('reading a version that was never written is absent, not an error', async () => {
  expect(await readIntentVersion(mounted.ctx, workspace.id, 'intent-1', 9)).toBeUndefined()
})

test('a directory under the cards root without an index is skipped', async () => {
  await mounted.ctx.dshStore.writeObserved(
    undefined, `${intentsDirectory(String(workspace.id))}/empty-card/marker.txt`, 'x\n', { scope: 'global' },
  )

  expect(await listIntentIndexes(mounted.ctx, workspace.id)).toEqual([])
})

/**
 * A store that reports no per-file version: the reads and writes keep working
 * and the version guard is simply omitted.
 * @returns a context whose only difference is the missing version stamps.
 */
function contextWithoutVersions(): Context {
  const real = mounted.ctx.dshStore
  return {
    dshStore: {
      readFile: async (...args: Parameters<typeof real.readFile>) => {
        const read = await real.readFile(...args)
        return { text: read.text }
      },
      writeObserved: async () => ({ }),
    },
  } as never
}

test('a store that reports no version still reads and writes the card', async () => {
  await writeIntentIndex(mounted.ctx, index())
  await writeIntentVersion(mounted.ctx, version())
  const versionless = contextWithoutVersions()

  expect((await readIntentIndex(versionless, workspace.id, 'intent-1'))?.version).toBeUndefined()
  expect((await readIntentVersion(versionless, workspace.id, 'intent-1', 1))?.version).toBeUndefined()
  expect(await writeIntentVersion(versionless, version())).toEqual({})
  expect((await updateIntentIndex(
    versionless, workspace.id, 'intent-1', current => ({ ...current, latestVersion: 2 }),
  )).latestVersion).toBe(2)
})
