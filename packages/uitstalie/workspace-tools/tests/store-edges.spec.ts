/**
 * Edge cases of the workspace store: the paths that build record locations,
 * the append-only decision ledger, the directory listings, and the versionless
 * store medium the helpers accept.
 *
 * These cases call the store helpers directly, because the branches live below
 * the tool surface: a torn ledger line, a path that is a file where a directory
 * is expected, a schema with no field set, and a medium that reports no
 * version are all reachable only by addressing the store itself.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type {
  ArtifactAccessRequest,
  ArtifactGrant,
  ArtifactRecord,
  DecisionRecord,
  MessageRecord,
  SessionRosterEntry,
  TaskRecord,
} from '../src/records.ts'
import {
  appendDecision,
  artifactPath,
  casesDirectory,
  decisionLogPath,
  decisionSegmentPath,
  listAccessRequests,
  listArtifacts,
  listCaseStatePaths,
  listMessages,
  listRoster,
  listTasks,
  messagePath,
  readAccessRequest,
  readArtifact,
  readDecisionLog,
  readGrant,
  readMessage,
  readRoster,
  readStateText,
  readTask,
  recordDispatchRelation,
  requestPath,
  safeRecordSegment,
  taskPath,
  tasksDirectory,
  updateDispatchReplyState,
  writeAccessRequest,
  writeArtifact,
  writeGrant,
  writeMessage,
  writeRoster,
  writeStateText,
  writeTask,
} from '../src/store.ts'
import { mountWorkspaceTools } from './harness.ts'
import type { WorkspaceToolsHarness } from './harness.ts'

const AT = '2026-12-14T00:00:00.000Z'
const WORKSPACE = 'ws-store-edges'

/**
 * Require the version stamp of a guarded write.
 * @param result - the write result.
 * @returns the write's version stamp.
 */
function versionOf(result: { readonly version?: string }): string {
  if (result.version === undefined) throw new Error('expected a versioned write')
  return result.version
}

let contexts: Context[]
let mounted: WorkspaceToolsHarness
let home: string
let project: string

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-store-edges-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-store-edges-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/**
 * Write one store file as the record writer leaves it.
 * @param path - store-relative path.
 * @param text - complete file text.
 */
async function seedText(path: string, text: string): Promise<void> {
  await mounted.ctx.dshStore.writeFile(undefined, path, text, { scope: 'global' })
}

/**
 * Build one decision row.
 * @param id - row identity.
 * @returns a complete row.
 */
function decisionRow(id: string): DecisionRecord {
  return { id, at: AT, request: `request ${id}`, judgment: 'approved', target: WORKSPACE, result: 'pending' }
}

/**
 * Build one dispatch task record.
 * @param taskId - task identity.
 * @param overrides - fields the case varies.
 * @returns a complete record.
 */
function taskRecord(taskId: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    taskId,
    workspaceId: WORKSPACE,
    title: taskId,
    goal: `goal of ${taskId}`,
    acceptance: [],
    boundaries: [],
    status: 'pending',
    createdAt: AT,
    updatedAt: AT,
    requestId: `request-${taskId}`,
    receipts: [],
    artifactIds: [],
    ...overrides,
  }
}

/**
 * Build one message record.
 * @param messageId - message identity.
 * @returns a complete record.
 */
function messageRecord(messageId: string): MessageRecord {
  return {
    messageId,
    workspaceId: WORKSPACE,
    targetSessionId: 'session-target',
    sourceSessionId: 'session-source',
    text: `text of ${messageId}`,
    kind: 'message',
    priority: 'normal',
    references: [],
    requestId: `request-${messageId}`,
    status: 'queued',
    createdAt: AT,
    receipts: [],
  }
}

/**
 * Build one artifact record holding a single version.
 * @param artifactId - artifact identity.
 * @returns a complete record.
 */
function artifactRecord(artifactId: string): ArtifactRecord {
  return {
    artifactId,
    workspaceId: WORKSPACE,
    versions: [{
      artifactId,
      workspaceId: WORKSPACE,
      path: `reports/${artifactId}.md`,
      sha256: 'a'.repeat(64),
      size: 4,
      version: 1,
      kind: 'report',
      sessionId: 'session-source',
      createdAt: AT,
    }],
  }
}

/** A minimal in-memory store medium that reports no version, as the type allows. */
class VersionlessStore {
  private readonly files = new Map<string, string>()

  /**
   * Read one stored file.
   * @param _session - unused policy context.
   * @param path - store-relative path.
   * @returns the text without a version.
   */
  async readFile(_session: Session | undefined, path: string): Promise<{ path: string; text?: string }> {
    const text = this.files.get(path)
    return text === undefined ? { path } : { path, text }
  }

  /**
   * Write one stored file.
   * @param _session - unused policy context.
   * @param path - store-relative path.
   * @param content - complete file text.
   * @returns the path without a version.
   */
  async writeFile(_session: Session | undefined, path: string, content: string): Promise<{ path: string }> {
    this.files.set(path, content)
    return { path }
  }

  /**
   * Answer a directory query.
   * @param _session - unused policy context.
   * @param path - store-relative path.
   * @returns a missing target.
   */
  async query(_session: Session | undefined, path: string): Promise<{ path: string; kind: 'missing'; entries: [] }> {
    return { path, kind: 'missing', entries: [] }
  }
}

/**
 * Build one context whose only service is a store medium.
 * @param store - the medium to mount.
 * @returns the context carrying it.
 */
function storeContext(store: unknown): Context {
  const ctx = new Context()
  ctx.provide('dshStore', store as never)
  return ctx
}

test('a decision segment path refuses a month that is not YYYY-MM', () => {
  expect(() => decisionSegmentPath(WORKSPACE, '2026-1')).toThrow('is not a YYYY-MM month')
  expect(decisionSegmentPath(WORKSPACE, '2026-12')).toMatch(/\/2026-12\.jsonl$/u)
})

test('a decision read skips a torn line and a root-level mismatch, and reports both', async () => {
  const row = decisionRow('decision-ok')
  await seedText(decisionLogPath(WORKSPACE), [JSON.stringify(row), '{not json', 'null'].join('\n'))

  const read = await readDecisionLog(mounted.ctx, WORKSPACE)
  expect(read.records.map(record => record.id)).toEqual(['decision-ok'])
  expect(read.skipped.map(entry => entry.line)).toEqual([2, 3])
  expect(read.skipped[0]?.reason).toContain('JSON')
  expect(read.skipped[1]?.reason).toContain('<root>')
  expect(read.absent).toBe(false)

  const missing = await readDecisionLog(mounted.ctx, 'ws-store-nothing')
  expect(missing.absent).toBe(true)
  expect(missing.records).toEqual([])
})

test('an append separates a log with no trailing newline and keeps the prior bytes', async () => {
  const first = decisionRow('decision-first')
  await seedText(decisionLogPath(WORKSPACE), JSON.stringify(first))

  const appended = await appendDecision(mounted.ctx, WORKSPACE, decisionRow('decision-second'), {})
  expect(appended.record.id).toBe('decision-second')

  const text = (await mounted.ctx.dshStore.readFile(undefined, decisionLogPath(WORKSPACE), { scope: 'global' })).text
  expect(text).toBe(`${JSON.stringify(first)}\n${JSON.stringify(decisionRow('decision-second'))}\n`)
})

test('an append retries a stale write and rethrows the refusal that persists', async () => {
  let attempts = 0
  const stale = Object.assign(new Error('the ledger moved'), { code: 'FS_STALE_VERSION' })
  const moving = storeContext({
    readFile: async () => ({}),
    writeFile: async () => {
      attempts += 1
      throw stale
    },
    query: async () => ({ kind: 'missing', entries: [] }),
  })
  // The last attempt rethrows the stale refusal, so the row is never silently dropped.
  await expect(appendDecision(moving, WORKSPACE, decisionRow('decision-lost'))).rejects.toThrow('the ledger moved')
  expect(attempts).toBe(3)

  const failing = storeContext({
    readFile: async () => ({}),
    writeFile: async () => { throw new Error('the disk is full') },
    query: async () => ({ kind: 'missing', entries: [] }),
  })
  await expect(appendDecision(failing, WORKSPACE, decisionRow('decision-lost'))).rejects.toThrow('the disk is full')
})

test('a state write guards the rewrite with the version it read', async () => {
  const path = 'probe/state.md'
  const first = await writeStateText(mounted.ctx, path, 'one\n')
  expect(first.version).toBeDefined()

  const second = await writeStateText(mounted.ctx, path, 'two\n', { expected: versionOf(first) })
  expect(second.version).toBeDefined()
  expect(second.version).not.toBe(first.version)

  await expect(writeStateText(mounted.ctx, path, 'three\n', { expected: versionOf(first) })).rejects.toThrow()
  expect(await readStateText(mounted.ctx, path)).toMatchObject({ text: 'two\n' })
})

test('a directory listing refuses a file path and skips entries that are not records', async () => {
  await seedText(tasksDirectory(WORKSPACE), 'not a directory')
  await expect(listTasks(mounted.ctx, WORKSPACE)).rejects.toThrow('is not a directory')
})

test('a record listing skips non-records and sorts ties by identity', async () => {
  await seedText(taskPath(WORKSPACE, 'task-b'), JSON.stringify(taskRecord('task-b')))
  await seedText(taskPath(WORKSPACE, 'task-a'), JSON.stringify(taskRecord('task-a')))
  await seedText(`${tasksDirectory(WORKSPACE)}/notes.txt`, 'not a record')
  await seedText(`${tasksDirectory(WORKSPACE)}/nested/extra.json`, JSON.stringify(taskRecord('task-nested')))

  const tasks = await listTasks(mounted.ctx, WORKSPACE)
  expect(tasks.map(task => task.taskId)).toEqual(['task-a', 'task-b'])

  await seedText(messagePath(WORKSPACE, 'message-b'), JSON.stringify(messageRecord('message-b')))
  await seedText(messagePath(WORKSPACE, 'message-a'), JSON.stringify(messageRecord('message-a')))
  expect((await listMessages(mounted.ctx, WORKSPACE)).map(message => message.messageId))
    .toEqual(['message-a', 'message-b'])

  await seedText(artifactPath(WORKSPACE, 'artifact-b'), JSON.stringify(artifactRecord('artifact-b')))
  await seedText(artifactPath(WORKSPACE, 'artifact-a'), JSON.stringify(artifactRecord('artifact-a')))
  expect((await listArtifacts(mounted.ctx, WORKSPACE)).map(record => record.artifactId))
    .toEqual(['artifact-a', 'artifact-b'])

  // Two requests at one instant tie on time and fall back to the request id.
  const request = (requestId: string, requestedAt: string): ArtifactAccessRequest => ({
    requestId,
    workspaceId: WORKSPACE,
    artifactId: 'artifact-a',
    version: 1,
    sha256: 'a'.repeat(64),
    requesterSessionId: 'session-requester',
    requestedAt,
    status: 'pending',
  })
  await seedText(requestPath(WORKSPACE, 'request-b'), JSON.stringify(request('request-b', AT)))
  await seedText(requestPath(WORKSPACE, 'request-a'), JSON.stringify(request('request-a', AT)))
  expect((await listAccessRequests(mounted.ctx, WORKSPACE)).map(row => row.requestId))
    .toEqual(['request-a', 'request-b'])
  await seedText(requestPath(WORKSPACE, 'request-c'), JSON.stringify(request('request-c', '2026-12-14T00:00:01.000Z')))
  expect((await listAccessRequests(mounted.ctx, WORKSPACE))[0]?.requestId).toBe('request-c')

})

test('a record read keeps an unknown field and refuses a non-object raw value', async () => {
  // A newer build's field is kept rather than rejected.
  await seedText(taskPath(WORKSPACE, 'task-extra'), JSON.stringify({ ...taskRecord('task-extra'), futureField: 1 }))
  const extra = await readTask(mounted.ctx, WORKSPACE, 'task-extra')
  expect(Object.keys(extra?.task ?? {})).toContain('futureField')

  // A record whose raw value is not an object still fails its schema.
  await seedText(taskPath(WORKSPACE, 'task-null'), 'null')
  await expect(readTask(mounted.ctx, WORKSPACE, 'task-null')).rejects.toThrow('does not match its record schema')
})

test('a record id that is not a path segment is refused', () => {
  expect(() => safeRecordSegment('..')).toThrow('invalid record id')
  expect(() => safeRecordSegment('')).toThrow('invalid record id')
  expect(safeRecordSegment('artifact/1')).toBe('artifact_1')
})

test('roster and access-request records round-trip with a version guard', async () => {
  const entry: SessionRosterEntry = { sessionId: 'session-roster', workspaceId: WORKSPACE, observedAt: AT }
  expect(await readRoster(mounted.ctx, WORKSPACE, entry.sessionId)).toBeUndefined()
  const wrote = await writeRoster(mounted.ctx, WORKSPACE, entry)
  expect(wrote.version).toBeDefined()
  expect((await readRoster(mounted.ctx, WORKSPACE, entry.sessionId))?.entry).toEqual(entry)
  const guarded = await writeRoster(mounted.ctx, WORKSPACE, { ...entry, archivedAt: AT }, { expected: versionOf(wrote) })
  expect(guarded.version).not.toBe(wrote.version)
  expect((await listRoster(mounted.ctx, WORKSPACE)).map(row => row.sessionId)).toEqual([entry.sessionId])

  const request: ArtifactAccessRequest = {
    requestId: 'request-1',
    workspaceId: WORKSPACE,
    artifactId: 'artifact-1',
    version: 1,
    sha256: 'a'.repeat(64),
    requesterSessionId: 'session-requester',
    requestedAt: AT,
    status: 'pending',
  }
  expect(await readAccessRequest(mounted.ctx, WORKSPACE, request.requestId)).toBeUndefined()
  const wroteRequest = await writeAccessRequest(mounted.ctx, WORKSPACE, request)
  expect((await readAccessRequest(mounted.ctx, WORKSPACE, request.requestId))?.request).toEqual(request)
  const guardedRequest = await writeAccessRequest(
    mounted.ctx, WORKSPACE, { ...request, status: 'granted' }, { expected: versionOf(wroteRequest) },
  )
  expect(guardedRequest.version).not.toBe(wroteRequest.version)
  expect((await listAccessRequests(mounted.ctx, WORKSPACE)).map(row => row.requestId)).toEqual([request.requestId])
})

test('a reply-state update merges into a recorded relation and answers nothing without one', async () => {
  expect(await updateDispatchReplyState(mounted.ctx, WORKSPACE, 'session-source', 'session-target', { replyRemindedAt: AT }))
    .toBeUndefined()

  const relation = await recordDispatchRelation(mounted.ctx, WORKSPACE, {
    sourceSessionId: 'session-source',
    targetSessionId: 'session-target',
    lastAction: 'message',
  })
  expect(relation.deliveries).toBe(1)

  const updated = await updateDispatchReplyState(mounted.ctx, WORKSPACE, 'session-source', 'session-target', {
    pendingReplyAt: AT,
    pendingReplyTurn: 2,
  })
  expect(updated).toMatchObject({ deliveries: 1, pendingReplyAt: AT, pendingReplyTurn: 2 })
})

test('a case-card listing keeps only the cards at the cases root', async () => {
  await seedText(`${casesDirectory(WORKSPACE)}/task-a.md`, '# card\n')
  await seedText(`${casesDirectory(WORKSPACE)}/notes.txt`, 'not a card')
  await seedText(`${casesDirectory(WORKSPACE)}/nested/task-b.md`, '# nested card\n')

  expect(await listCaseStatePaths(mounted.ctx, WORKSPACE)).toEqual([`${casesDirectory(WORKSPACE)}/task-a.md`])
})

test('records round-trip on a storage medium that reports no version', async () => {
  const store = new VersionlessStore()
  const ctx = storeContext(store)

  const task = taskRecord('task-versionless')
  expect(await writeTask(ctx, WORKSPACE, task)).toEqual({})
  expect(await readTask(ctx, WORKSPACE, task.taskId)).toEqual({ task })

  expect(await writeStateText(ctx, 'probe/state.md', 'card\n')).toEqual({})
  expect(await readStateText(ctx, 'probe/state.md')).toEqual({ text: 'card\n' })

  const message = messageRecord('message-versionless')
  expect(await writeMessage(ctx, WORKSPACE, message)).toEqual({})
  expect(await readMessage(ctx, WORKSPACE, message.messageId)).toEqual({ message })

  const artifact = artifactRecord('artifact-versionless')
  expect(await writeArtifact(ctx, WORKSPACE, artifact)).toEqual({})
  expect(await readArtifact(ctx, WORKSPACE, artifact.artifactId)).toEqual({ record: artifact })

  const entry: SessionRosterEntry = { sessionId: 'session-versionless', workspaceId: WORKSPACE, observedAt: AT }
  expect(await writeRoster(ctx, WORKSPACE, entry)).toEqual({})
  expect(await readRoster(ctx, WORKSPACE, entry.sessionId)).toEqual({ entry })

  const grant: ArtifactGrant = {
    artifactId: artifact.artifactId,
    workspaceId: WORKSPACE,
    version: 1,
    sha256: 'a'.repeat(64),
    status: 'granted',
    decidedBy: 'user',
    decidedAt: AT,
  }
  expect(await writeGrant(ctx, WORKSPACE, grant)).toEqual({})
  expect(await readGrant(ctx, WORKSPACE, grant.artifactId, grant.version)).toEqual({ grant })

  const request: ArtifactAccessRequest = {
    requestId: 'request-versionless',
    workspaceId: WORKSPACE,
    artifactId: artifact.artifactId,
    version: 1,
    sha256: 'a'.repeat(64),
    requesterSessionId: 'session-requester',
    requestedAt: AT,
    status: 'pending',
  }
  expect(await writeAccessRequest(ctx, WORKSPACE, request)).toEqual({})
  expect(await readAccessRequest(ctx, WORKSPACE, request.requestId)).toEqual({ request })

  // An append on this medium records the row without a version to carry.
  const appended = await appendDecision(ctx, WORKSPACE, decisionRow('decision-versionless'))
  expect(appended.record.id).toBe('decision-versionless')
  expect(appended.version).toBeUndefined()
})
