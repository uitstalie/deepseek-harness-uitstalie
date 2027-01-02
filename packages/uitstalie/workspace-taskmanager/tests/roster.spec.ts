/**
 * Session roster reconciliation: the two facts the session store and the
 * workspace registry cannot express — who created a Session and who archived
 * it — and the reads that keep them current with UI-driven changes.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { SessionRosterEntry } from '../src/records.ts'
import {
  actorOf,
  noteRosterArchive,
  noteRosterFork,
  noteRosterStart,
  reconcileRoster,
} from '../src/roster.ts'
import { listRoster, writeRoster } from '../src/store.ts'
import { mountWorkspaceTools, registerWorkspace } from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'

let mounted: WorkspaceToolsHarness
let project: string
let home: string
let workspace: TestWorkspace

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-roster-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-roster-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  const ctx = new Context()
  mounted = await mountWorkspaceTools(ctx, home)
  workspace = await registerWorkspace(mounted.registry, project, 'roster')
})

afterEach(async () => {
  await mounted.ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/** Persist one hand-written roster entry, as an earlier host version would have. */
async function seed(entry: SessionRosterEntry): Promise<void> {
  await writeRoster(mounted.ctx, workspace.id, entry)
}

test('an action is owned by the person or by the calling Session', () => {
  expect(actorOf(undefined)).toBe('user')
  expect(actorOf('session-1')).toBe('agent:session-1')
})

test('a Session the tool never recorded is reconciled as person-created', async () => {
  const entries = await reconcileRoster(
    mounted.ctx, workspace, new Map([['created-in-ui', '2026-12-14T08:00:00.000Z']]), new Set(), undefined,
  )

  expect(entries.get('created-in-ui')).toMatchObject({
    sessionId: 'created-in-ui',
    workspaceId: String(workspace.id),
    createdBy: 'user',
    createdAt: '2026-12-14T08:00:00.000Z',
  })
  expect(entries.get('created-in-ui')?.archivedBy).toBeUndefined()
  expect(await listRoster(mounted.ctx, workspace.id)).toMatchObject([
    { sessionId: 'created-in-ui', createdBy: 'user' },
  ])
})

test('a Session archived in the UI gets the person as its archiver', async () => {
  const entries = await reconcileRoster(
    mounted.ctx, workspace, new Map([['archived-in-ui', '2026-12-14T08:00:00.000Z']]), new Set(['archived-in-ui']), undefined,
  )

  expect(entries.get('archived-in-ui')).toMatchObject({ createdBy: 'user', archivedBy: 'user' })
  expect(entries.get('archived-in-ui')?.archivedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
})

test('a tool-created entry is left alone', async () => {
  const created: SessionRosterEntry = {
    sessionId: 'tool-created',
    workspaceId: String(workspace.id),
    createdBy: 'agent:super-session',
    createdAt: '2026-12-14T07:00:00.000Z',
    observedAt: '2026-12-14T07:00:01.000Z',
  }
  await seed(created)

  const entries = await reconcileRoster(
    mounted.ctx, workspace, new Map([['tool-created', '2026-12-14T07:00:00.000Z']]), new Set(), undefined,
  )

  expect(entries.get('tool-created')).toEqual(created)
})

test('an unarchive in the UI clears the stamp and keeps the creation facts', async () => {
  const archived: SessionRosterEntry = {
    sessionId: 'unarchived-in-ui',
    workspaceId: String(workspace.id),
    createdBy: 'agent:forker',
    createdAt: '2026-12-14T06:00:00.000Z',
    forkedFrom: 'parent-session',
    archivedBy: 'agent:archiver',
    archivedAt: '2026-12-14T07:00:00.000Z',
    observedAt: '2026-12-14T07:00:01.000Z',
  }
  await seed(archived)

  const entries = await reconcileRoster(
    mounted.ctx, workspace, new Map([['unarchived-in-ui', '2026-12-14T06:00:00.000Z']]), new Set(), undefined,
  )

  const reconciled = entries.get('unarchived-in-ui')
  expect(reconciled).toMatchObject({
    createdBy: 'agent:forker',
    createdAt: '2026-12-14T06:00:00.000Z',
    forkedFrom: 'parent-session',
  })
  expect(reconciled?.archivedBy).toBeUndefined()
  expect(reconciled?.archivedAt).toBeUndefined()
  expect(reconciled?.observedAt).not.toBe(archived.observedAt)
})

test('clearing an unarchive keeps a sparse entry sparse', async () => {
  await seed({
    sessionId: 'sparse',
    workspaceId: String(workspace.id),
    archivedAt: '2026-12-14T07:00:00.000Z',
    observedAt: '2026-12-14T07:00:01.000Z',
  })

  const entries = await reconcileRoster(mounted.ctx, workspace, new Map([['sparse', 'ignored']]), new Set(), undefined)

  const reconciled = entries.get('sparse')
  expect(reconciled).toMatchObject({ sessionId: 'sparse', workspaceId: String(workspace.id) })
  expect(Object.keys(reconciled ?? {}).sort()).toEqual(['observedAt', 'sessionId', 'workspaceId'])
  expect(reconciled?.observedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
})

test('an archived Session without a stamp gets the person as its archiver', async () => {
  await seed({
    sessionId: 'stampless-archive',
    workspaceId: String(workspace.id),
    archivedBy: 'agent:earlier-host',
    observedAt: '2026-12-14T07:00:01.000Z',
  })

  const entries = await reconcileRoster(
    mounted.ctx, workspace, new Map([['stampless-archive', 'ignored']]), new Set(['stampless-archive']), undefined,
  )

  expect(entries.get('stampless-archive')).toMatchObject({ archivedBy: 'user' })
  expect(entries.get('stampless-archive')?.archivedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
})

test('a stamped archive is left alone', async () => {
  const stamped: SessionRosterEntry = {
    sessionId: 'stamped',
    workspaceId: String(workspace.id),
    createdBy: 'user',
    archivedBy: 'agent:archiver',
    archivedAt: '2026-12-14T07:00:00.000Z',
    observedAt: '2026-12-14T07:00:01.000Z',
  }
  await seed(stamped)

  const entries = await reconcileRoster(
    mounted.ctx, workspace, new Map([['stamped', 'ignored']]), new Set(['stamped']), undefined,
  )

  expect(entries.get('stamped')).toEqual(stamped)
})

test('noteRosterStart records a new tool-created Session', async () => {
  await noteRosterStart(mounted.ctx, workspace, 'new-session', 'agent:super-session', '2026-12-14T08:00:00.000Z')

  expect(await listRoster(mounted.ctx, workspace.id)).toMatchObject([{
    sessionId: 'new-session',
    workspaceId: String(workspace.id),
    createdBy: 'agent:super-session',
    createdAt: '2026-12-14T08:00:00.000Z',
  }])
})

test('noteRosterStart keeps the first creation instant and takes the latest creator', async () => {
  await seed({
    sessionId: 'existing-session',
    workspaceId: String(workspace.id),
    createdBy: 'agent:first',
    createdAt: '2026-12-14T07:00:00.000Z',
    observedAt: '2026-12-14T07:00:01.000Z',
  })

  await noteRosterStart(mounted.ctx, workspace, 'existing-session', 'agent:second', '2026-12-14T09:00:00.000Z')

  expect(await listRoster(mounted.ctx, workspace.id)).toMatchObject([{
    sessionId: 'existing-session',
    createdBy: 'agent:second',
    createdAt: '2026-12-14T07:00:00.000Z',
  }])
})

test('noteRosterArchive stamps a new archive with the acting Session', async () => {
  await noteRosterArchive(mounted.ctx, workspace, 'archived-session', 'agent:archiver')

  const entries = await listRoster(mounted.ctx, workspace.id)
  expect(entries).toHaveLength(1)
  expect(entries[0]).toMatchObject({ sessionId: 'archived-session', archivedBy: 'agent:archiver' })
  expect(entries[0]?.archivedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
})

test('noteRosterArchive keeps the first archive instant', async () => {
  await seed({
    sessionId: 'archived-twice',
    workspaceId: String(workspace.id),
    archivedBy: 'agent:first',
    archivedAt: '2026-12-14T07:00:00.000Z',
    observedAt: '2026-12-14T07:00:01.000Z',
  })

  await noteRosterArchive(mounted.ctx, workspace, 'archived-twice', 'agent:second')

  expect(await listRoster(mounted.ctx, workspace.id)).toMatchObject([{
    sessionId: 'archived-twice',
    archivedBy: 'agent:second',
    archivedAt: '2026-12-14T07:00:00.000Z',
  }])
})

test('noteRosterFork records the branch parent', async () => {
  await noteRosterFork(
    mounted.ctx, workspace, 'forked-session', 'parent-session', 'agent:forker', '2026-12-14T08:00:00.000Z',
  )

  expect(await listRoster(mounted.ctx, workspace.id)).toMatchObject([{
    sessionId: 'forked-session',
    createdBy: 'agent:forker',
    createdAt: '2026-12-14T08:00:00.000Z',
    forkedFrom: 'parent-session',
  }])
})

test('noteRosterFork keeps the creation instant of an existing Session', async () => {
  await seed({
    sessionId: 'forked-later',
    workspaceId: String(workspace.id),
    createdBy: 'agent:creator',
    createdAt: '2026-12-14T07:00:00.000Z',
    observedAt: '2026-12-14T07:00:01.000Z',
  })

  await noteRosterFork(
    mounted.ctx, workspace, 'forked-later', 'parent-session', 'agent:forker', '2026-12-14T09:00:00.000Z',
  )

  expect(await listRoster(mounted.ctx, workspace.id)).toMatchObject([{
    sessionId: 'forked-later',
    createdBy: 'agent:forker',
    createdAt: '2026-12-14T07:00:00.000Z',
    forkedFrom: 'parent-session',
  }])
})
