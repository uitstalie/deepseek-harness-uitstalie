/**
 * Edge cases of `workspace_intents`: refused reads and writes, the state rules
 * a correction and a confirmation enforce, task-type attribution, and metrics
 * on a workspace with nothing to measure.
 *
 * The composition spec (`intents.spec.ts`) covers the card lifecycle; these
 * cases pin the refusals and the records that predate a field.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { intentIndexPath, intentVersionPath, readIntentIndex } from '../src/intent-store.ts'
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

let project: string
let home: string
let mounted: WorkspaceToolsHarness
let workspace: TestWorkspace
let caller: Agent

/** One card item as the caller supplies it. */
interface ItemInput {
  readonly text: string
  readonly source: 'user-verbatim' | 'user-anchor' | 'inference'
  readonly anchor?: { readonly path: string; readonly heading?: string }
  readonly reason?: string
}

/** Items grouped by card part; every part is optional for the caller. */
type ItemsInput = Partial<Record<'goal' | 'acceptance' | 'boundaries' | 'outputForm', readonly ItemInput[]>>

const RAW = 'Add a small helper. Keep the build green. Do not touch the README. Return a patch.'
const TRACEABLE: ItemsInput = {
  goal: [{ text: 'Add a small helper', source: 'user-verbatim' }],
  acceptance: [{ text: 'Keep the build green', source: 'user-verbatim' }],
  boundaries: [{ text: 'Do not touch the README', source: 'user-anchor', anchor: { path: 'docs/subsystems/workspace.md', heading: 'Scope' } }],
  outputForm: [{ text: 'Return a patch', source: 'user-verbatim' }],
}
const INFERRED: ItemsInput = {
  goal: [{ text: 'Add a small helper', source: 'inference', reason: 'the change is a helper' }],
}

/** Task brief that covers every traceable point, with its mapping. */
const BRIEF = {
  goal: 'Add a small helper',
  acceptance: ['Keep the build green'],
  boundaries: ['Do not touch the README'],
  outputForm: ['Return a patch'],
}
const COVERAGE = [
  { point: 'goal[0]', brief: 'Add a small helper' },
  { point: 'acceptance[0]', brief: 'Keep the build green' },
  { point: 'boundaries[0]', brief: 'Do not touch the README' },
  { point: 'outputForm[0]', brief: 'Return a patch' },
]

/** A fixed instant for seeded records. */
const AT = '2026-12-14T00:00:00.000Z'

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-intents-edges-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-intents-edges-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  mounted = await mountWorkspaceTools(new Context(), home)
  workspace = await registerWorkspace(mounted.registry, project, 'intents-edges')
  caller = await createRoot(mounted, 'intents-edges-caller', project)
  await workspace.attachSession(caller.session.id)
})

afterEach(async () => {
  await mounted.ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/**
 * Call the intents tool as the workspace caller.
 * @param args - tool arguments.
 * @returns the tool result.
 */
async function intents(args: Record<string, unknown>) {
  return await callTool(mounted.ctx, caller, 'workspace_intents', args)
}

/**
 * Read one successful card view.
 * @param result - tool result.
 * @returns the card view value.
 */
function cardOf(result: Awaited<ReturnType<typeof intents>>): Record<string, unknown> {
  return objectValue<{ intent: Record<string, unknown> }>(valueOf(result)).intent
}

/**
 * Create one card through the tool.
 * @param requestId - idempotency key.
 * @param extra - additional create arguments.
 * @returns the card view.
 */
async function createCard(requestId: string, extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const result = await intents({ action: 'create', requestId, rawUserText: RAW, items: TRACEABLE, ...extra })
  expect(result.isError, textOf(result)).toBe(false)
  return cardOf(result)
}

test('create requires the user words, items, and a non-empty text', async () => {
  const noText = await intents({ action: 'create', items: TRACEABLE })
  expect(noText.isError).toBe(true)
  expect(textOf(noText)).toContain('requires rawUserText')

  const emptyText = await intents({ action: 'create', rawUserText: '   ', items: TRACEABLE })
  expect(emptyText.isError).toBe(true)
  expect(textOf(emptyText)).toContain('requires rawUserText')

  const noItems = await intents({ action: 'create', rawUserText: RAW })
  expect(noItems.isError).toBe(true)
  expect(textOf(noItems)).toContain('requires items')
})

test('create records the named source Session and turn, and fills absent item parts', async () => {
  // Without the named fields the caller's Session is recorded and the turn is read from its log.
  const defaulted = await createCard('card-default-source')
  expect(defaulted).toMatchObject({ sourceSessionId: String(caller.session.id) })
  expect(defaulted.sourceTurn).toBeUndefined()

  // A different request makes a different card, this time naming where the user asked.
  const result = await intents({
    action: 'create',
    requestId: 'card-source',
    rawUserText: 'Add a small helper, and keep the docs out of it.',
    items: { goal: [{ text: 'Add a small helper', source: 'user-verbatim' }] },
    sourceSessionId: 'session-where-the-user-asked',
    sourceTurn: 2,
  })
  expect(result.isError, textOf(result)).toBe(false)
  const card = cardOf(result)

  expect(card).toMatchObject({ sourceSessionId: 'session-where-the-user-asked', sourceTurn: 2 })
  expect(card.items).toEqual({
    goal: [{ point: 'goal[0]', text: 'Add a small helper', source: 'user-verbatim' }],
    acceptance: [],
    boundaries: [],
    outputForm: [],
  })

  // A card with no goal still normalizes every part to a list.
  const noGoal = await intents({
    action: 'create',
    requestId: 'card-no-goal',
    rawUserText: 'Keep the build green.',
    items: { acceptance: [{ text: 'Keep the build green', source: 'user-verbatim' }] },
  })
  expect(noGoal.isError, textOf(noGoal)).toBe(false)
  expect(cardOf(noGoal).items).toMatchObject({ goal: [], acceptance: [{ point: 'acceptance[0]' }] })
})

test('a read refuses an unknown card and an unknown version', async () => {
  const missing = await intents({ action: 'get', intentId: 'intent-missing' })
  expect(missing.isError).toBe(true)
  expect(textOf(missing)).toContain('holds no intent card')

  const card = await createCard('card-get')
  const noVersion = await intents({ action: 'get', intentId: String(card.intentId), version: 9 })
  expect(noVersion.isError).toBe(true)
  expect(textOf(noVersion)).toContain('holds no version 9')
})

test('confirm requires a positive version, an existing card, and a live version', async () => {
  const noVersion = await intents({ action: 'confirm', intentId: 'intent-any', decision: 'confirm' })
  expect(noVersion.isError).toBe(true)
  expect(textOf(noVersion)).toContain('requires a positive version')

  const zeroVersion = await intents({ action: 'confirm', intentId: 'intent-any', version: 0, decision: 'confirm' })
  expect(zeroVersion.isError).toBe(true)
  expect(textOf(zeroVersion)).toContain('requires a positive version')

  const missingCard = await intents({ action: 'confirm', intentId: 'intent-missing', version: 1, decision: 'confirm' })
  expect(missingCard.isError).toBe(true)
  expect(textOf(missingCard)).toContain('holds no intent card')

  const card = await createCard('card-confirm')
  const missingVersion = await intents({
    action: 'confirm', intentId: String(card.intentId), version: 9, decision: 'confirm',
  })
  expect(missingVersion.isError).toBe(true)
  expect(textOf(missingVersion)).toContain('holds no version 9')

  // A correction supersedes v1; confirming it now is stale rather than wrong.
  const corrected = await intents({
    action: 'correct', intentId: String(card.intentId), requestId: 'correct-confirm', reason: 'supersede', items: TRACEABLE,
  })
  expect(corrected.isError, textOf(corrected)).toBe(false)
  const stale = await intents({
    action: 'confirm', intentId: String(card.intentId), version: 1, decision: 'confirm',
  })
  expect(stale.isError).toBe(true)
  expect(textOf(stale)).toContain('is superseded')

  // An active version cannot be rejected, and the active answer carries the confirmation.
  const active = await intents({
    action: 'confirm', intentId: String(card.intentId), version: 2, decision: 'reject',
  })
  expect(active.isError).toBe(true)
  expect(textOf(active)).toContain('already active and cannot be rejected')
})

test('confirming a proposed version records the inference confirmation in the history', async () => {
  const proposed = await intents({ action: 'create', requestId: 'card-proposed', rawUserText: RAW, items: INFERRED })
  const card = cardOf(proposed)
  expect(card).toMatchObject({ status: 'proposed' })
  expect(card.confirmation).toBeDefined()

  const confirmed = await intents({
    action: 'confirm', intentId: String(card.intentId), version: 1, decision: 'confirm',
  })
  expect(confirmed.isError, textOf(confirmed)).toBe(false)
  const confirmedCard = cardOf(confirmed)
  expect(confirmedCard).toMatchObject({ status: 'active', latestActiveVersion: 1 })
  expect(confirmedCard.confirmedAt).toBeDefined()
  expect(confirmedCard.items).toMatchObject({
    goal: [{
      point: 'goal[0]',
      confirmedAt: expect.any(String) as string,
      confirmedBy: expect.any(String) as string,
    }],
  })

  const history = await intents({ action: 'history', intentId: String(card.intentId) })
  const versions = objectValue<{ versions: { confirmedAt?: string; confirmedBy?: string }[] }>(valueOf(history)).versions
  expect(versions[0]).toMatchObject({
    confirmedAt: expect.any(String) as string,
    confirmedBy: expect.any(String) as string,
  })
})

test('a correction requires a reason and items, is idempotent per requestId, and refuses a stale base', async () => {
  const card = await createCard('card-correct')

  const noReason = await intents({ action: 'correct', intentId: String(card.intentId), items: TRACEABLE })
  expect(noReason.isError).toBe(true)
  expect(textOf(noReason)).toContain('requires reason')

  const noItems = await intents({ action: 'correct', intentId: String(card.intentId), reason: 'no items' })
  expect(noItems.isError).toBe(true)
  expect(textOf(noItems)).toContain('requires items')

  const missingCard = await intents({
    action: 'correct', intentId: 'intent-missing', reason: 'nowhere', items: TRACEABLE,
  })
  expect(missingCard.isError).toBe(true)
  expect(textOf(missingCard)).toContain('holds no intent card')

  // No requestId generates one per call, and the first correction lands as v2.
  const first = await intents({ action: 'correct', intentId: String(card.intentId), reason: 'first', items: TRACEABLE })
  expect(first.isError, textOf(first)).toBe(false)
  expect(cardOf(first)).toMatchObject({ version: 2, supersedesVersion: 1 })

  // The same requestId returns the version it already appended.
  const replay = await intents({
    action: 'correct', intentId: String(card.intentId), requestId: 'correct-stale', reason: 'again', items: TRACEABLE,
  })
  expect(replay.isError, textOf(replay)).toBe(false)
  const replayVersion = cardOf(replay).version
  const repeated = await intents({
    action: 'correct', intentId: String(card.intentId), requestId: 'correct-stale', reason: 'again', items: TRACEABLE,
  })
  expect(cardOf(repeated).version).toBe(replayVersion)

  // Naming an older version as the base is stale, not a silent rebase.
  const stale = await intents({
    action: 'correct', intentId: String(card.intentId), version: 1, reason: 'old base', items: TRACEABLE,
  })
  expect(stale.isError).toBe(true)
  expect(textOf(stale)).toContain('is stale')
})

test('a correction takes its task type from the named type or the previous version', async () => {
  const card = await createCard('card-task-type')

  const explicit = await intents({
    action: 'correct',
    intentId: String(card.intentId),
    requestId: 'correct-explicit-type',
    reason: 'typed',
    taskType: 'test-verification',
    items: TRACEABLE,
  })
  expect(explicit.isError, textOf(explicit)).toBe(false)
  const typed = await intents({ action: 'history', intentId: String(card.intentId) })
  expect(objectValue<{ versions: { taskType?: string }[] }>(valueOf(typed)).versions[0])
    .toMatchObject({ taskType: 'test-verification' })

  // A correction with no type keeps the previous version's attribution.
  const inherited = await intents({
    action: 'correct',
    intentId: String(card.intentId),
    requestId: 'correct-inherit-type',
    reason: 'inherit',
    items: TRACEABLE,
  })
  expect(inherited.isError, textOf(inherited)).toBe(false)
  const history = await intents({ action: 'history', intentId: String(card.intentId) })
  expect(objectValue<{ versions: { taskType?: string }[] }>(valueOf(history)).versions[0])
    .toMatchObject({ taskType: 'test-verification' })
})

test('a correction named by taskId reads the type from that task', async () => {
  const card = await createCard('card-task-named')
  const created = await callTool(mounted.ctx, caller, 'workspace_tasks', {
    action: 'create',
    workspace: String(workspace.id),
    requestId: 'task-named',
    intentId: String(card.intentId),
    intentVersion: 1,
    taskType: 'migration-deployment',
    ...BRIEF,
    coverage: COVERAGE,
  })
  expect(created.isError, textOf(created)).toBe(false)
  const taskId = objectValue<{ taskId: string }>(valueOf(created)).taskId

  const corrected = await intents({
    action: 'correct',
    intentId: String(card.intentId),
    requestId: 'correct-task-named',
    reason: 'from the task',
    taskId,
    items: TRACEABLE,
  })
  expect(corrected.isError, textOf(corrected)).toBe(false)
  const history = await intents({ action: 'history', intentId: String(card.intentId) })
  expect(objectValue<{ versions: { taskType?: string }[] }>(valueOf(history)).versions[0])
    .toMatchObject({ taskType: 'migration-deployment' })
})

test('a correction with no recorded type finds the task that references the card', async () => {
  const card = await createCard('card-task-referenced')
  const created = await callTool(mounted.ctx, caller, 'workspace_tasks', {
    action: 'create',
    workspace: String(workspace.id),
    requestId: 'task-referenced',
    intentId: String(card.intentId),
    intentVersion: 1,
    taskType: 'design-document',
    ...BRIEF,
    coverage: COVERAGE,
  })
  expect(created.isError, textOf(created)).toBe(false)
  // A second task on the same card makes the newest-first sort compare them.
  const second = await callTool(mounted.ctx, caller, 'workspace_tasks', {
    action: 'create',
    workspace: String(workspace.id),
    requestId: 'task-referenced-2',
    intentId: String(card.intentId),
    intentVersion: 1,
    taskType: 'design-document',
    ...BRIEF,
    coverage: COVERAGE,
  })
  expect(second.isError, textOf(second)).toBe(false)

  const corrected = await intents({
    action: 'correct',
    intentId: String(card.intentId),
    requestId: 'correct-task-referenced',
    reason: 'attribute from the task that cites the card',
    items: TRACEABLE,
  })
  expect(corrected.isError, textOf(corrected)).toBe(false)
  const history = await intents({ action: 'history', intentId: String(card.intentId) })
  expect(objectValue<{ versions: { taskType?: string }[] }>(valueOf(history)).versions[0])
    .toMatchObject({ taskType: 'design-document' })
})

test('a correction that proposes an inference clears the latest active version', async () => {
  const card = await createCard('card-proposed-correction')
  expect(card).toMatchObject({ latestActiveVersion: 1 })

  const corrected = await intents({
    action: 'correct',
    intentId: String(card.intentId),
    requestId: 'correct-proposed',
    reason: 'reword as an inference',
    items: INFERRED,
  })

  const view = cardOf(corrected)
  expect(view).toMatchObject({ version: 2, status: 'proposed' })
  expect(view.latestActiveVersion).toBeUndefined()
  // The correction carries the source Session of the version it replaces.
  expect(view.sourceSessionId).toBe(String(caller.session.id))

  // Confirming the proposed correction supersedes v2's predecessor on the way.
  const confirmed = await intents({
    action: 'confirm', intentId: String(card.intentId), version: 2, decision: 'confirm',
  })
  expect(confirmed.isError, textOf(confirmed)).toBe(false)
  expect(cardOf(confirmed)).toMatchObject({ status: 'active', latestActiveVersion: 2 })
  const history = await intents({ action: 'history', intentId: String(card.intentId) })
  const versions = objectValue<{ versions: { version: number; status: string }[] }>(valueOf(history)).versions
  expect(versions.find(version => version.version === 1)?.status).toBe('superseded')
})

test('metrics on a workspace with nothing to measure renders no rates', async () => {
  const result = await intents({ action: 'metrics' })

  expect(result.isError, textOf(result)).toBe(false)
  const value = objectValue<{ metrics: { windows: { days: number }[]; byTaskType: unknown[] } }>(valueOf(result))
  expect(value.metrics.windows.map(window => window.days)).toEqual([7, 30])
  expect(value.metrics.byTaskType).toEqual([])
  const text = textOf(result)
  expect(text).toContain('deviation n/a')
  expect(text).toContain('recurrence n/a')
})

test('metrics attribute untyped corrections and tasks to "other"', async () => {
  const card = await createCard('card-metrics')
  // A correction that changes nothing records no changed-point fields.
  const corrected = await intents({
    action: 'correct',
    intentId: String(card.intentId),
    requestId: 'correct-unchanged',
    reason: 'no change at all',
    items: TRACEABLE,
  })
  expect(corrected.isError, textOf(corrected)).toBe(false)

  const result = await intents({ action: 'metrics' })

  expect(result.isError, textOf(result)).toBe(false)
  const value = objectValue<{
    metrics: { windows: { corrections: number; recurringCorrections: number }[]; byTaskType: { taskType: string }[] }
  }>(valueOf(result))
  expect(value.metrics.windows[0]?.corrections).toBe(1)
  expect(value.metrics.windows[0]?.recurringCorrections).toBe(0)
  expect(value.metrics.byTaskType.map(type => type.taskType)).toContain('other')

  // A task record written before task types existed is counted under "other".
  await seedRecord(mounted, `workspaces/${String(workspace.id)}/tasks/task-untyped.json`, {
    taskId: 'task-untyped',
    workspaceId: String(workspace.id),
    title: 'an untyped task',
    goal: 'an untyped task',
    acceptance: [],
    boundaries: [],
    outputForm: [],
    status: 'pending',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    requestId: 'task-untyped',
    receipts: [],
    artifactIds: [],
  })
  const withTask = await intents({ action: 'metrics' })
  expect(withTask.isError, textOf(withTask)).toBe(false)
  const typed = objectValue<{ metrics: { windows: { dispatchedTasks: number }[] } }>(valueOf(withTask))
  expect(typed.metrics.windows[0]?.dispatchedTasks).toBeGreaterThanOrEqual(1)
})

test('metrics read a correction summary written before changed-point refs existed', async () => {
  const intentId = 'intent-seeded-recurrence'
  await seedRecord(mounted, intentIndexPath(String(workspace.id), intentId), {
    intentId,
    workspaceId: String(workspace.id),
    createdAt: new Date(Date.now() - 1000).toISOString(),
    latestVersion: 2,
    versions: [
      { version: 1, status: 'superseded', createdAt: new Date(Date.now() - 1000).toISOString(), author: 'user', requestId: 'r1', correction: true, changedPoints: ['the same point'] },
      { version: 2, status: 'superseded', createdAt: new Date().toISOString(), author: 'user', requestId: 'r2', correction: true, changedPoints: ['the same point'] },
    ],
  })

  const result = await intents({ action: 'metrics' })

  expect(result.isError, textOf(result)).toBe(false)
  const value = objectValue<{ metrics: { windows: { corrections: number; recurringCorrections: number }[] } }>(valueOf(result))
  expect(value.metrics.windows[0]?.corrections).toBe(2)
  // The window normalizes both point fields to arrays before reading them, so a
  // summary that recorded only texts contributes no reference to recur on.
  expect(value.metrics.windows[0]?.recurringCorrections).toBe(0)
})

test('a version and a summary written before their later fields still read back', async () => {
  const card = await createCard('card-legacy')
  const intentId = String(card.intentId)

  // A version stored before the source Session was recorded.
  const versionPath = intentVersionPath(String(workspace.id), intentId, 1)
  const stored = await mounted.ctx.dshStore.readFile(undefined, versionPath, { scope: 'global' })
  const record = JSON.parse(stored.text ?? '{}') as Record<string, unknown>
  delete record.sourceSessionId
  record.sourceTurn = 1
  await seedRecord(mounted, versionPath, record)
  const legacy = await intents({ action: 'get', intentId })
  expect(cardOf(legacy).sourceSessionId).toBeUndefined()

  // A correction over that version keeps the turn it recorded and no Session.
  const corrected = await intents({
    action: 'correct', intentId, reason: 'keep the recorded turn', items: TRACEABLE,
  })
  expect(corrected.isError, textOf(corrected)).toBe(false)
  expect(cardOf(corrected)).toMatchObject({ sourceTurn: 1 })
  expect(cardOf(corrected).sourceSessionId).toBeUndefined()

  // A summary that records the confirmation instant before the confirmer.
  const indexPath = intentIndexPath(String(workspace.id), intentId)
  const index = (await readIntentIndex(mounted.ctx, String(workspace.id), intentId))?.index
  if (index === undefined) throw new Error('the card index is missing')
  await seedRecord(mounted, indexPath, {
    ...index,
    versions: index.versions.map(version => ({
      ...version,
      status: 'active',
      confirmedAt: AT,
      confirmedPoints: ['goal[0]'],
    })),
  })
  const confirmed = await intents({ action: 'get', intentId })
  expect(cardOf(confirmed).items).toMatchObject({
    goal: [{ point: 'goal[0]', confirmedAt: AT }],
  })
})

test('an index whose mutable state runs ahead of its version files is reported as corrupt', async () => {
  const intentId = 'intent-seeded-corrupt'
  await seedRecord(mounted, intentIndexPath(String(workspace.id), intentId), {
    intentId,
    workspaceId: String(workspace.id),
    createdAt: AT,
    latestVersion: 2,
    versions: [{ version: 1, status: 'proposed', createdAt: AT, author: 'user', requestId: 'r1' }],
  })

  const read = await intents({ action: 'get', intentId, version: 1 })
  expect(read.isError).toBe(true)
  expect(textOf(read)).toContain('has no stored version')

  const confirm = await intents({ action: 'confirm', intentId, version: 1, decision: 'confirm' })
  expect(confirm.isError).toBe(true)
  expect(textOf(confirm)).toContain('has no stored version')

  const correct = await intents({ action: 'correct', intentId, reason: 'rebuild', items: TRACEABLE })
  expect(correct.isError).toBe(true)
  expect(textOf(correct)).toContain('has no stored version')

  // A page past the end carries no version, and the render says so.
  const empty = await intents({ action: 'history', intentId, limit: 1, cursor: '1' })
  expect(empty.isError, textOf(empty)).toBe(false)
  expect(objectValue<{ versions: unknown[] }>(valueOf(empty)).versions).toEqual([])
  expect(textOf(empty)).toContain('No versions of intent card')
})

test('history refuses an unknown card', async () => {
  const result = await intents({ action: 'history', intentId: 'intent-missing' })
  expect(result.isError).toBe(true)
  expect(textOf(result)).toContain('holds no intent card')
})
