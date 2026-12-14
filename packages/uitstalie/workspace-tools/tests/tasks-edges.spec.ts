/**
 * Edge cases of `workspace_tasks`: the refusals a create, an update, and a
 * receipt answer, the card and coverage checks a dispatch runs, the `done`
 * gate, cross-workspace authorization, the projections `get` and `list`
 * return, and the ledger read.
 *
 * The composition specs cover the ordinary lifecycle; these cases pin the
 * branches a refusal, a replayed request, a seeded record, or a projection
 * reaches.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { TaskRecord } from '../src/records.ts'
import { intentIndexPath, intentVersionPath } from '../src/intent-store.ts'
import { readCaseCard } from '../src/state.ts'
import { cancelDispatchTask } from '../src/tasks.ts'
import {
  callTool,
  createRoot,
  mountWorkspaceTools,
  objectValue,
  registerWorkspace,
  seedRecord,
  textOf,
  valueOf,
} from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'

const AT = '2026-12-14T00:00:00.000Z'

const RAW = 'Add a small helper. Keep the build green. Do not touch the README. Return a patch.'

/** A traceable card: every point is copied from the user's words. */
const ITEMS = {
  goal: [{ text: 'Add a small helper', source: 'user-verbatim' as const }],
  acceptance: [{ text: 'Keep the build green', source: 'user-verbatim' as const }],
  boundaries: [{ text: 'Do not touch the README', source: 'user-verbatim' as const }],
  outputForm: [{ text: 'Return a patch', source: 'user-verbatim' as const }],
}

/** The card an inference alone proposes. */
const INFERRED = {
  goal: [{ text: 'Add a small helper', source: 'inference' as const, reason: 'the change is a helper' }],
}

/** Task brief covering every point of {@link ITEMS}. */
const BRIEF = {
  goal: 'Add a small helper',
  acceptance: ['Keep the build green'],
  boundaries: ['Do not touch the README'],
  outputForm: ['Return a patch'],
}

/** One coverage mapping per point of {@link ITEMS}. */
const COVERAGE = [
  { point: 'goal[0]', brief: 'Add a small helper' },
  { point: 'acceptance[0]', brief: 'Keep the build green' },
  { point: 'boundaries[0]', brief: 'Do not touch the README' },
  { point: 'outputForm[0]', brief: 'Return a patch' },
]

/** An alignment that satisfies every non-goal point of {@link ITEMS}. */
const ALIGNED = {
  acceptance: [{ point: 'acceptance[0]', status: 'satisfied', evidence: 'the suite is green' }],
  boundaries: [{ point: 'boundaries[0]', status: 'respected', evidence: 'the README is untouched' }],
  outputForm: [{ point: 'outputForm[0]', status: 'matched', evidence: 'the patch is attached' }],
}

let contexts: Context[]
let mounted: WorkspaceToolsHarness
let home: string
let project: string
let other: string
let workspace: TestWorkspace
let elsewhere: TestWorkspace
let caller: Agent
let superAgent: Agent

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-tasks-edges-'))
  other = await mkdtemp(join(tmpdir(), 'dsh-tasks-edges-other-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-tasks-edges-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  await mkdir(join(other, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspace = await registerWorkspace(mounted.registry, project, 'tasks-edges')
  elsewhere = await registerWorkspace(mounted.registry, other, 'tasks-edges-other')
  caller = await createRoot(mounted, 'tasks-edges-caller', project)
  superAgent = await createRoot(mounted, 'tasks-edges-super', project, 'super')
  await workspace.attachSession(caller.session.id)
  await workspace.attachSession(superAgent.session.id)
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(other, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/**
 * Call the tasks tool as one agent.
 * @param agent - calling agent.
 * @param args - tool arguments.
 * @returns the tool result.
 */
async function tasks(agent: Agent, args: Record<string, unknown>) {
  return await callTool(mounted.ctx, agent, 'workspace_tasks', args)
}

/**
 * Call the intents tool as one agent.
 * @param agent - calling agent.
 * @param args - tool arguments.
 * @returns the tool result.
 */
async function intents(agent: Agent, args: Record<string, unknown>) {
  return await callTool(mounted.ctx, agent, 'workspace_intents', args)
}

/**
 * Create one card through the tool and return its identity.
 * @param requestId - idempotency key.
 * @param rawUserText - the user's words; the card id derives from this text, so a second card needs different words.
 * @param items - card items; defaults to {@link ITEMS}.
 * @returns the new card id.
 */
async function createCard(
  requestId: string,
  rawUserText: string = RAW,
  items: Record<string, unknown> = ITEMS,
): Promise<string> {
  const result = await intents(caller, { action: 'create', requestId, rawUserText, items })
  expect(result.isError, textOf(result)).toBe(false)
  return objectValue<{ intent: { intentId: string } }>(valueOf(result)).intent.intentId
}

/**
 * Create one task against an active card, covering every point.
 * @param intentId - card identity.
 * @param requestId - idempotency key.
 * @param extra - additional create arguments.
 * @returns the new task id.
 */
async function cardedTask(intentId: string, requestId: string, extra: Record<string, unknown> = {}): Promise<string> {
  const result = await tasks(caller, {
    action: 'create',
    workspace: String(workspace.id),
    requestId,
    intentId,
    intentVersion: 1,
    ...BRIEF,
    coverage: COVERAGE,
    ...extra,
  })
  expect(result.isError, textOf(result)).toBe(false)
  return objectValue<{ taskId: string }>(valueOf(result)).taskId
}

/**
 * Build one durable task record.
 * @param taskId - task identity.
 * @param overrides - fields the case varies.
 * @returns a complete record.
 */
function taskRecord(taskId: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    taskId,
    workspaceId: String(workspace.id),
    title: taskId,
    goal: `goal of ${taskId}`,
    acceptance: [],
    boundaries: [],
    status: 'in_progress',
    createdAt: AT,
    updatedAt: AT,
    requestId: `request-${taskId}`,
    receipts: [],
    artifactIds: [],
    ...overrides,
  }
}

/**
 * Write one task record as the workspace store holds it.
 * @param taskId - task identity.
 * @param overrides - fields the case varies.
 * @returns the written record.
 */
async function seedTask(taskId: string, overrides: Partial<TaskRecord> = {}): Promise<TaskRecord> {
  const record = taskRecord(taskId, overrides)
  await seedRecord(mounted, `workspaces/${String(workspace.id)}/tasks/${taskId}.json`, record)
  return record
}

/**
 * Move one carded task into `in_progress`, the state a `done` receipt leaves.
 * @param taskId - task identity.
 */
async function start(taskId: string): Promise<void> {
  const started = await tasks(caller, {
    action: 'update', workspace: String(workspace.id), taskId, status: 'in_progress',
  })
  expect(started.isError, textOf(started)).toBe(false)
}

/**
 * Cite the task's current state card.
 * @param taskId - task identity.
 * @returns the version and hash a `done` receipt must carry.
 */
async function stateOf(taskId: string): Promise<{ version: number; hash: string }> {
  const card = await readCaseCard(mounted.ctx, String(workspace.id), taskId)
  if (card === undefined) throw new Error(`task ${taskId} has no state card`)
  return { version: card.parsed.version, hash: card.parsed.bodyHash }
}

test('create names the field it lacks, records a note, and replays a repeated request', async () => {
  const noGoal = await tasks(caller, {
    action: 'create', workspace: String(workspace.id), requestId: 'create-no-goal',
  })
  expect(noGoal.isError).toBe(true)
  expect(textOf(noGoal)).toContain('requires goal')

  // Without a named workspace the call keeps the caller's, so the refusal names the field rather than the scope.
  const noWorkspace = await tasks(caller, {
    action: 'create', requestId: 'create-no-workspace', goal: 'A goal without a workspace',
  })
  expect(noWorkspace.isError).toBe(true)
  expect(textOf(noWorkspace)).toContain('requires workspace')

  const created = await tasks(caller, {
    action: 'create',
    workspace: String(workspace.id),
    requestId: 'create-replay',
    goal: 'Replay one create',
    note: 'the first note',
  })
  expect(created.isError, textOf(created)).toBe(false)
  const taskId = objectValue<{ taskId: string }>(valueOf(created)).taskId
  const read = await tasks(caller, { action: 'get', workspace: String(workspace.id), taskId })
  expect(objectValue<{ task: { note?: string } }>(valueOf(read)).task.note).toBe('the first note')

  const replay = await tasks(caller, {
    action: 'create', workspace: String(workspace.id), requestId: 'create-replay', goal: 'Replay one create',
  })
  expect(replay.isError, textOf(replay)).toBe(false)
  expect(valueOf(replay)).toMatchObject({ taskId, replayed: true })
  expect(textOf(replay)).toContain('replayed')

  const noId = await tasks(caller, { action: 'get', workspace: String(workspace.id) })
  expect(noId.isError).toBe(true)
  expect(textOf(noId)).toContain('requires taskId')
})

test('a cross-workspace create is refused without the super agent', async () => {
  const denied = await tasks(caller, {
    action: 'create', workspace: String(elsewhere.id), goal: 'Work in another workspace', requestId: 'cross-create',
  })
  expect(denied.isError).toBe(true)
  expect(textOf(denied)).toContain('requires an agent in the task\'s workspace')

  // The same call succeeds for the super agent, which is authorized to cross.
  const allowed = await tasks(superAgent, {
    action: 'create', workspace: String(elsewhere.id), goal: 'Work in another workspace', requestId: 'cross-create',
  })
  expect(allowed.isError, textOf(allowed)).toBe(false)
  expect(valueOf(allowed)).toMatchObject({ workspace: String(elsewhere.id) })
})

test('coverage names points the card does not hold, or leaves a point uncovered', async () => {
  const card = await createCard('card-coverage-unknown')

  const oneUnknown = await tasks(caller, {
    action: 'create',
    workspace: String(workspace.id),
    requestId: 'task-one-unknown',
    intentId: card,
    intentVersion: 1,
    ...BRIEF,
    coverage: [{ point: 'goal[9]', brief: 'Add a small helper' }],
  })
  expect(oneUnknown.isError).toBe(true)
  expect(textOf(oneUnknown)).toContain('coverage names card point "goal[9]" that')

  const twoUnknown = await tasks(caller, {
    action: 'create',
    workspace: String(workspace.id),
    requestId: 'task-two-unknown',
    intentId: card,
    intentVersion: 1,
    ...BRIEF,
    coverage: [{ point: 'goal[9]', brief: 'Add a small helper' }, { point: 'acceptance[9]', brief: 'Keep the build green' }],
  })
  expect(twoUnknown.isError).toBe(true)
  expect(textOf(twoUnknown)).toContain('coverage names card points "goal[9]", "acceptance[9]" that')

  // A single uncovered point names it in the singular.
  const narrow = await createCard(
    'card-coverage-missing',
    'Keep the build green. Do not touch the README.',
    {
      acceptance: ITEMS.acceptance,
      boundaries: ITEMS.boundaries,
    },
  )
  const missing = await tasks(caller, {
    action: 'create',
    workspace: String(workspace.id),
    requestId: 'task-one-missing',
    intentId: narrow,
    intentVersion: 1,
    goal: 'Cover only the acceptance point',
    acceptance: ['Keep the build green'],
    boundaries: ['Do not touch the README'],
    coverage: [{ point: 'acceptance[0]', brief: 'Keep the build green' }],
  })
  expect(missing.isError).toBe(true)
  expect(textOf(missing)).toContain('does not cover card point: boundaries[0]')

  // Two uncovered points are named in the plural.
  const uncovered = await tasks(caller, {
    action: 'create',
    workspace: String(workspace.id),
    requestId: 'task-two-missing',
    intentId: narrow,
    intentVersion: 1,
    goal: 'Cover nothing of the card',
    acceptance: ['Keep the build green'],
    boundaries: ['Do not touch the README'],
    coverage: [],
  })
  expect(uncovered.isError).toBe(true)
  expect(textOf(uncovered)).toContain('does not cover card points:')
})

test('create and cancel write a readable task without a state-card version claim', async () => {
  const created = await tasks(caller, {
    action: 'create', workspace: String(workspace.id), requestId: 'cancel-me', goal: 'A task nobody starts',
  })
  expect(created.isError, textOf(created)).toBe(false)
  const taskId = objectValue<{ taskId: string }>(valueOf(created)).taskId

  const cancelled = await cancelDispatchTask(
    mounted.ctx,
    { workspaceId: String(workspace.id), taskId, reason: 'no runner claimed it' },
    new AbortController().signal,
    caller.session,
  )
  expect(cancelled).toBe(true)
  const read = await tasks(caller, { action: 'get', workspace: String(workspace.id), taskId })
  expect(objectValue<{ task: { status: string; note?: string } }>(valueOf(read)).task)
    .toMatchObject({ status: 'cancelled', note: 'dispatch did not start: no runner claimed it' })
})

test('dispatch refuses a missing card version, a stale card, an unconfirmed card, and a corrupt index', async () => {
  const card = await createCard('card-dispatch')

  const noVersion = await tasks(caller, {
    action: 'create',
    workspace: String(workspace.id),
    requestId: 'task-no-version',
    intentId: card,
    intentVersion: 99,
    ...BRIEF,
    coverage: COVERAGE,
  })
  expect(noVersion.isError).toBe(true)
  expect(textOf(noVersion)).toContain('has no version 99')

  // A correction proposed from an inference clears the active version, so v1 is stale with no successor to name.
  const corrected = await intents(caller, {
    action: 'correct', intentId: card, requestId: 'correct-proposed', reason: 'reword as an inference', items: INFERRED,
  })
  expect(corrected.isError, textOf(corrected)).toBe(false)
  const stale = await tasks(caller, {
    action: 'create',
    workspace: String(workspace.id),
    requestId: 'task-stale',
    intentId: card,
    intentVersion: 1,
    ...BRIEF,
    coverage: COVERAGE,
  })
  expect(stale.isError).toBe(true)
  expect(textOf(stale)).toContain('is stale; the latest active version is none')

  // A proposed version stored without an inference item carries no confirmation request to name.
  const seededId = 'intent-seeded-proposed'
  await seedRecord(mounted, intentIndexPath(String(workspace.id), seededId), {
    intentId: seededId,
    workspaceId: String(workspace.id),
    createdAt: AT,
    latestVersion: 1,
    versions: [{ version: 1, status: 'proposed', createdAt: AT, author: 'user', requestId: 'r1' }],
  })
  await seedRecord(mounted, intentVersionPath(String(workspace.id), seededId, 1), {
    intentId: seededId,
    workspaceId: String(workspace.id),
    version: 1,
    status: 'proposed',
    rawUserText: 'Add a small helper',
    items: {
      goal: [{ text: 'Add a small helper', source: 'user-verbatim' }],
      acceptance: [],
      boundaries: [],
      outputForm: [],
    },
    createdAt: AT,
    author: 'user',
    requestId: 'r1',
  })
  const unconfirmed = await tasks(caller, {
    action: 'create',
    workspace: String(workspace.id),
    requestId: 'task-unconfirmed',
    intentId: seededId,
    intentVersion: 1,
    goal: 'Add a small helper',
    coverage: [{ point: 'goal[0]', brief: 'Add a small helper' }],
  })
  expect(unconfirmed.isError).toBe(true)
  expect(textOf(unconfirmed)).toContain('is proposed and not confirmed')
  expect(textOf(unconfirmed)).not.toContain('confirmation request')

  // An index whose version file is gone is corrupt, not absent.
  const corruptId = 'intent-seeded-corrupt'
  await seedRecord(mounted, intentIndexPath(String(workspace.id), corruptId), {
    intentId: corruptId,
    workspaceId: String(workspace.id),
    createdAt: AT,
    latestVersion: 1,
    latestActiveVersion: 1,
    versions: [{ version: 1, status: 'active', createdAt: AT, author: 'user', requestId: 'r1' }],
  })
  const corrupt = await tasks(caller, {
    action: 'create',
    workspace: String(workspace.id),
    requestId: 'task-corrupt',
    intentId: corruptId,
    intentVersion: 1,
    goal: 'Add a small helper',
    coverage: [{ point: 'goal[0]', brief: 'Add a small helper' }],
  })
  expect(corrupt.isError).toBe(true)
  expect(textOf(corrupt)).toContain('has no stored version')
})

test('update refuses an empty change or a forbidden transition and replays a request', async () => {
  const created = await tasks(caller, {
    action: 'create', workspace: String(workspace.id), requestId: 'update-me', goal: 'Update this task',
  })
  const taskId = objectValue<{ taskId: string }>(valueOf(created)).taskId

  const empty = await tasks(caller, { action: 'update', workspace: String(workspace.id), taskId })
  expect(empty.isError).toBe(true)
  expect(textOf(empty)).toContain('requires status, assignee, or note')

  const missing = await tasks(caller, {
    action: 'update', workspace: String(workspace.id), taskId: 'task-missing', status: 'in_progress',
  })
  expect(missing.isError).toBe(true)
  expect(textOf(missing)).toContain('holds no task')

  const skip = await tasks(caller, {
    action: 'update', workspace: String(workspace.id), taskId, status: 'waiting_review',
  })
  expect(skip.isError).toBe(true)
  expect(textOf(skip)).toContain('cannot move from pending to waiting_review')

  // An assignee and a note move no state, and a repeated request replays its first answer.
  const assigned = await tasks(caller, {
    action: 'update',
    workspace: String(workspace.id),
    taskId,
    assignee: 'agent:reader',
    note: 'picked up',
    requestId: 'update-request',
  })
  expect(assigned.isError, textOf(assigned)).toBe(false)
  expect(valueOf(assigned)).toMatchObject({ status: 'pending' })

  const replayed = await tasks(caller, {
    action: 'update',
    workspace: String(workspace.id),
    taskId,
    assignee: 'agent:reader',
    note: 'picked up',
    requestId: 'update-request',
  })
  expect(replayed.isError, textOf(replayed)).toBe(false)
  expect(valueOf(replayed)).toMatchObject({ replayed: true, status: 'pending' })

  // A task written without a dispatching Session replays without inventing one.
  await seedTask('task-unowned', { status: 'in_progress' })
  const first = await tasks(caller, {
    action: 'update', workspace: String(workspace.id), taskId: 'task-unowned', note: 'a note', requestId: 'update-unowned',
  })
  expect(first.isError, textOf(first)).toBe(false)
  expect(objectValue<{ dispatcherSessionId?: string }>(valueOf(first)).dispatcherSessionId).toBeUndefined()
  const second = await tasks(caller, {
    action: 'update', workspace: String(workspace.id), taskId: 'task-unowned', note: 'a note', requestId: 'update-unowned',
  })
  expect(valueOf(second)).toMatchObject({ replayed: true, status: 'in_progress' })
})

test('receipt requires a status and a task, and replays a repeated request', async () => {
  const created = await tasks(caller, {
    action: 'create', workspace: String(workspace.id), requestId: 'receipt-me', goal: 'Receipt this task',
  })
  const taskId = objectValue<{ taskId: string }>(valueOf(created)).taskId

  const noId = await tasks(caller, { action: 'receipt', workspace: String(workspace.id), status: 'in_progress' })
  expect(noId.isError).toBe(true)
  expect(textOf(noId)).toContain('requires taskId')

  const noStatus = await tasks(caller, { action: 'receipt', workspace: String(workspace.id), taskId })
  expect(noStatus.isError).toBe(true)
  expect(textOf(noStatus)).toContain('requires status')

  const missing = await tasks(caller, {
    action: 'receipt', workspace: String(workspace.id), taskId: 'task-missing', status: 'in_progress',
  })
  expect(missing.isError).toBe(true)
  expect(textOf(missing)).toContain('holds no task')

  const first = await tasks(caller, {
    action: 'receipt', workspace: String(workspace.id), taskId, status: 'in_progress', requestId: 'receipt-request',
  })
  expect(first.isError, textOf(first)).toBe(false)
  const replayed = await tasks(caller, {
    action: 'receipt', workspace: String(workspace.id), taskId, status: 'in_progress', requestId: 'receipt-request',
  })
  expect(replayed.isError, textOf(replayed)).toBe(false)
  expect(valueOf(replayed)).toMatchObject({ replayed: true, status: 'in_progress' })

  // A receipt on a task written without a dispatching Session replays without inventing one.
  await seedTask('task-unowned', { status: 'in_progress' })
  const seededFirst = await tasks(caller, {
    action: 'receipt', workspace: String(workspace.id), taskId: 'task-unowned', status: 'in_progress', requestId: 'receipt-unowned',
  })
  expect(seededFirst.isError, textOf(seededFirst)).toBe(false)
  const seededReplay = await tasks(caller, {
    action: 'receipt', workspace: String(workspace.id), taskId: 'task-unowned', status: 'in_progress', requestId: 'receipt-unowned',
  })
  expect(valueOf(seededReplay)).toMatchObject({ replayed: true, status: 'in_progress' })
  expect(objectValue<{ dispatcherSessionId?: string }>(valueOf(seededReplay)).dispatcherSessionId).toBeUndefined()
})

test('a done receipt refuses an alignment for another card or for points the card does not hold', async () => {
  const card = await createCard('card-gate')
  const taskId = await cardedTask(card, 'task-gate')
  await start(taskId)

  const otherCard = await tasks(caller, {
    action: 'receipt',
    workspace: String(workspace.id),
    taskId,
    status: 'done',
    alignment: { intentId: 'intent-other', intentVersion: 1, ...ALIGNED },
  })
  expect(otherCard.isError).toBe(true)
  expect(textOf(otherCard)).toContain('alignment checks intent-other v1, but task')

  const oneUnknown = await tasks(caller, {
    action: 'receipt',
    workspace: String(workspace.id),
    taskId,
    status: 'done',
    alignment: {
      acceptance: [{ point: 'goal[0]', status: 'satisfied', evidence: 'counted as acceptance' }],
      boundaries: ALIGNED.boundaries,
      outputForm: ALIGNED.outputForm,
    },
  })
  expect(oneUnknown.isError).toBe(true)
  expect(textOf(oneUnknown)).toContain('alignment names card point "goal[0]" that')

  const twoUnknown = await tasks(caller, {
    action: 'receipt',
    workspace: String(workspace.id),
    taskId,
    status: 'done',
    alignment: {
      acceptance: [
        { point: 'goal[0]', status: 'satisfied', evidence: 'counted as acceptance' },
        { point: 'goal[1]', status: 'satisfied', evidence: 'also counted as acceptance' },
      ],
      boundaries: ALIGNED.boundaries,
      outputForm: ALIGNED.outputForm,
    },
  })
  expect(twoUnknown.isError).toBe(true)
  expect(textOf(twoUnknown)).toContain('alignment names card points "goal[0]", "goal[1]" that')

  // One unchecked point is named in the singular.
  const twoPoint = await createCard(
    'card-gate-two-points',
    'Keep the build green. Do not touch the README.',
    {
      acceptance: ITEMS.acceptance,
      boundaries: ITEMS.boundaries,
    },
  )
  const twoPointTask = objectValue<{ taskId: string }>(valueOf(await tasks(caller, {
    action: 'create',
    workspace: String(workspace.id),
    requestId: 'task-gate-two-points',
    intentId: twoPoint,
    intentVersion: 1,
    goal: 'Keep the build green',
    acceptance: ['Keep the build green'],
    boundaries: ['Do not touch the README'],
    coverage: [
      { point: 'acceptance[0]', brief: 'Keep the build green' },
      { point: 'boundaries[0]', brief: 'Do not touch the README' },
    ],
  }))).taskId
  await start(twoPointTask)
  const incomplete = await tasks(caller, {
    action: 'receipt',
    workspace: String(workspace.id),
    taskId: twoPointTask,
    status: 'done',
    alignment: { acceptance: ALIGNED.acceptance },
  })
  expect(incomplete.isError).toBe(true)
  expect(textOf(incomplete)).toContain('alignment leaves card point boundaries[0] unchecked')

  // Two or more unchecked points are named in the plural.
  const bare = await tasks(caller, {
    action: 'receipt', workspace: String(workspace.id), taskId, status: 'done', alignment: {},
  })
  expect(bare.isError).toBe(true)
  expect(textOf(bare)).toContain('alignment leaves card points acceptance[0], boundaries[0], outputForm[0] unchecked')
})

test('an alignment on a task with no card is refused', async () => {
  await seedTask('task-cardless', { status: 'in_progress' })
  const refused = await tasks(caller, {
    action: 'receipt',
    workspace: String(workspace.id),
    taskId: 'task-cardless',
    status: 'done',
    alignment: ALIGNED,
  })
  expect(refused.isError).toBe(true)
  expect(textOf(refused)).toContain('has no intent card, so an alignment cannot be checked')
})

test('an unmatched output form is recorded without blocking done', async () => {
  const card = await createCard('card-output-form')
  const taskId = await cardedTask(card, 'task-output-form')
  await start(taskId)

  const closed = await tasks(caller, {
    action: 'receipt',
    workspace: String(workspace.id),
    taskId,
    status: 'done',
    stateVersion: await stateOf(taskId),
    alignment: {
      ...ALIGNED,
      outputForm: [{ point: 'outputForm[0]', status: 'not_matched', evidence: 'the patch is still a draft' }],
    },
  })
  expect(closed.isError, textOf(closed)).toBe(false)
  const value = objectValue<{
    status: string
    receipt: { alignment: { outputForm: { point: string; status: string }[] } }
  }>(valueOf(closed))
  expect(value.status).toBe('done')
  expect(value.receipt.alignment.outputForm).toEqual([
    { point: 'outputForm[0]', status: 'not_matched', evidence: 'the patch is still a draft' },
  ])
  // The rendered receipt names the recorded output-form status.
  expect(textOf(closed)).toContain('output form outputForm[0] not_matched')
})

test('a done receipt without its own alignment reuses the latest recorded one', async () => {
  const card = await createCard('card-latest-alignment')
  const taskId = await cardedTask(card, 'task-latest-alignment')

  const progress = await tasks(caller, {
    action: 'receipt', workspace: String(workspace.id), taskId, status: 'in_progress', alignment: ALIGNED,
  })
  expect(progress.isError, textOf(progress)).toBe(false)

  const closed = await tasks(caller, {
    action: 'receipt', workspace: String(workspace.id), taskId, status: 'done', stateVersion: await stateOf(taskId),
  })
  expect(closed.isError, textOf(closed)).toBe(false)
  expect(objectValue<{ status: string }>(valueOf(closed)).status).toBe('done')
})

test('a cross-workspace mutation and a missing task id are refused', async () => {
  const created = await tasks(superAgent, {
    action: 'create', workspace: String(elsewhere.id), goal: 'Another workspace task', requestId: 'cross-mutation',
  })
  expect(created.isError, textOf(created)).toBe(false)
  const taskId = objectValue<{ taskId: string }>(valueOf(created)).taskId

  const deniedUpdate = await tasks(caller, {
    action: 'update', workspace: String(elsewhere.id), taskId, note: 'not mine',
  })
  expect(deniedUpdate.isError).toBe(true)
  expect(textOf(deniedUpdate)).toContain('from another workspace requires the super agent')

  const deniedReceipt = await tasks(caller, {
    action: 'receipt', workspace: String(elsewhere.id), taskId, status: 'in_progress',
  })
  expect(deniedReceipt.isError).toBe(true)
  expect(textOf(deniedReceipt)).toContain('from another workspace requires the super agent')

  const noId = await tasks(caller, { action: 'update', workspace: String(workspace.id), status: 'in_progress' })
  expect(noId.isError).toBe(true)
  expect(textOf(noId)).toContain('requires taskId')
})

test('list applies both filters, projects the optional fields, and pages with a cursor', async () => {
  await seedTask('task-full', {
    assignee: 'agent:reader',
    targetSessionId: String(caller.session.id),
    receipts: [{ receiptId: 'receipt-full', at: AT, status: 'in_progress' }],
  })
  for (const requestId of ['list-one', 'list-two']) {
    const created = await tasks(caller, {
      action: 'create', workspace: String(workspace.id), requestId, goal: `Task ${requestId}`,
    })
    expect(created.isError, textOf(created)).toBe(false)
  }

  const filtered = await tasks(caller, {
    action: 'list', workspace: String(workspace.id), status: 'in_progress', assignee: 'agent:reader',
  })
  expect(filtered.isError, textOf(filtered)).toBe(false)
  const items = objectValue<{
    items: { taskId: string; assignee?: string; targetSessionId?: string; dispatcherSessionId?: string; latestReceiptAt?: string }[]
  }>(valueOf(filtered)).items
  expect(items).toEqual([{
    taskId: 'task-full',
    title: 'task-full',
    status: 'in_progress',
    assignee: 'agent:reader',
    targetSessionId: String(caller.session.id),
    updatedAt: AT,
    latestReceiptAt: AT,
  }])
  expect(textOf(filtered)).toContain('agent:reader')
  expect(textOf(filtered)).toContain(`session ${String(caller.session.id)}`)

  const firstPage = await tasks(caller, { action: 'list', workspace: String(workspace.id), limit: 1 })
  expect(firstPage.isError, textOf(firstPage)).toBe(false)
  const page = valueOf(firstPage) as { items?: unknown[]; nextCursor?: string }
  expect(page.items).toHaveLength(1)
  expect(page.nextCursor).toBe('1')
  expect(textOf(firstPage)).toContain('more tasks: pass cursor 1')
})

test('get projects coverage notes, a non-coverage reason, and budget usage', async () => {
  const card = await createCard('card-projection')
  const taskId = objectValue<{ taskId: string }>(valueOf(await tasks(caller, {
    action: 'create',
    workspace: String(workspace.id),
    requestId: 'task-projection',
    intentId: card,
    intentVersion: 1,
    ...BRIEF,
    coverage: [
      { point: 'goal[0]', brief: 'Add a small helper', note: 'mapped at dispatch' },
      { point: 'acceptance[0]', brief: 'Keep the build green' },
      { point: 'boundaries[0]', brief: 'Do not touch the README' },
    ],
    nonCoverage: [{ point: 'outputForm[0]', reason: 'the patch rides with the review' }],
  }))).taskId

  const read = await tasks(caller, { action: 'get', workspace: String(workspace.id), taskId })
  expect(read.isError, textOf(read)).toBe(false)
  const view = objectValue<{
    task: {
      coverage: { point: string; brief: string; note?: string }[]
      nonCoverage: { point: string; reason: string }[]
    }
  }>(valueOf(read))
  expect(view.task.coverage).toHaveLength(3)
  expect(view.task.coverage[0]).toEqual({ point: 'goal[0]', brief: 'Add a small helper', note: 'mapped at dispatch' })
  expect(view.task.nonCoverage).toEqual([{ point: 'outputForm[0]', reason: 'the patch rides with the review' }])

  // A recorded consumption without a wall-clock start projects no start instant.
  await seedTask('task-budget', { budgetUsage: { rounds: 1, tokens: 2 } })
  const budget = await tasks(caller, { action: 'get', workspace: String(workspace.id), taskId: 'task-budget' })
  expect(valueOf(budget)).toMatchObject({ task: { budgetUsage: { rounds: 1, tokens: 2 } } })
  expect(objectValue<{ task: { budgetUsage: { wallClockStart?: string } } }>(valueOf(budget)).task.budgetUsage.wallClockStart)
    .toBeUndefined()
})

test('get resolves the target session title and survives an unreadable one', async () => {
  const titled = await createRoot(mounted, 'tasks-edges-titled', project)
  await workspace.attachSession(titled.session.id)
  titled.session.append('session/title', { title: 'Titled target', messageSeqs: [], source: { kind: 'user' } })

  const created = await tasks(caller, {
    action: 'create',
    workspace: String(workspace.id),
    requestId: 'task-titled',
    goal: 'Hand work to the titled session',
    targetSessionId: String(titled.session.id),
  })
  expect(created.isError, textOf(created)).toBe(false)
  const taskId = objectValue<{ taskId: string }>(valueOf(created)).taskId
  const read = await tasks(caller, { action: 'get', workspace: String(workspace.id), taskId })
  expect(valueOf(read)).toMatchObject({
    targetSession: { sessionId: String(titled.session.id), title: 'Titled target' },
  })

  // A target session that cannot be read keeps its id and reports no title.
  await seedTask('task-gone-session', { targetSessionId: 'session-gone' })
  const gone = await tasks(caller, { action: 'get', workspace: String(workspace.id), taskId: 'task-gone-session' })
  expect(gone.isError, textOf(gone)).toBe(false)
  expect(valueOf(gone)).toMatchObject({ targetSession: { sessionId: 'session-gone' } })
  expect(objectValue<{ targetSession: { title?: string } }>(valueOf(gone)).targetSession.title).toBeUndefined()
})

test('get reports the artifacts a task still holds and drops the ids that are gone', async () => {
  const reference = {
    artifactId: 'artifact-1',
    workspaceId: String(workspace.id),
    path: 'reports/report.md',
    sha256: 'a'.repeat(64),
    size: 9,
    version: 1,
    kind: 'report',
    sessionId: String(caller.session.id),
    createdAt: AT,
  }
  await seedRecord(mounted, `workspaces/${String(workspace.id)}/artifacts/artifact-1.json`, {
    artifactId: 'artifact-1',
    workspaceId: String(workspace.id),
    versions: [reference],
  })
  await seedTask('task-artifacts', { artifactIds: ['artifact-1', 'artifact-missing'] })

  const read = await tasks(caller, { action: 'get', workspace: String(workspace.id), taskId: 'task-artifacts' })
  expect(read.isError, textOf(read)).toBe(false)
  expect(objectValue<{ artifacts: { artifactId: string; path: string }[] }>(valueOf(read)).artifacts)
    .toEqual([expect.objectContaining({ artifactId: 'artifact-1', path: 'reports/report.md' })])
  expect(textOf(read)).toContain('artifact-1 v1 reports/report.md')
})

test('decisions read the resident set and honour the dispatcher, kind, and limit filters', async () => {
  await seedTask('task-closed', { status: 'done' })
  const rows = [
    {
      id: 'decision-live',
      at: AT,
      request: 'ship it',
      judgment: 'approved',
      target: String(workspace.id),
      result: 'pending',
      pointer: { sessionId: 'session-target', taskId: 'task-closed' },
      dispatcherSessionId: 'session-dispatcher',
      dispatcherTurn: 4,
    },
    {
      id: 'decision-plain',
      at: AT,
      request: 'record a judgment',
      judgment: 'noted',
      target: String(workspace.id),
      result: 'recorded',
    },
  ]
  await mounted.ctx.dshStore.writeFile(
    undefined,
    `workspaces/${String(workspace.id)}/decisions/log.jsonl`,
    rows.map(row => JSON.stringify(row)).join('\n') + '\n',
    { scope: 'global' },
  )

  const resident = await tasks(caller, { action: 'decisions', workspace: String(workspace.id) })
  expect(resident.isError, textOf(resident)).toBe(false)
  const residentValue = objectValue<{ resident: { id: string }[]; policy?: { residentClosedRows: number } }>(valueOf(resident))
  expect(residentValue.resident.map(row => row.id)).toContain('decision-live')
  expect(residentValue.policy?.residentClosedRows).toBeGreaterThan(0)
  expect(textOf(resident)).toContain('closed rows kept:')

  const filtered = await tasks(caller, {
    action: 'decisions',
    workspace: String(workspace.id),
    dispatcherSessionId: 'session-dispatcher',
    turn: 4,
    kind: 'dispatch',
  })
  expect(filtered.isError, textOf(filtered)).toBe(false)

  const searched = await tasks(caller, {
    action: 'decisions', workspace: String(workspace.id), query: 'ship', limit: 1,
  })
  expect(searched.isError, textOf(searched)).toBe(false)
  expect(objectValue<{ matches: { id: string }[] }>(valueOf(searched)).matches.map(row => row.id))
    .toEqual(['decision-live'])
  expect(textOf(searched)).toContain('archived decision(s)')
})
