/**
 * State-card parsing, staleness, and the workspace index: the header/body split,
 * every milestone section form, which cards the index keeps, and how it orders
 * and renders them.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { StateVersion } from '../src/records.ts'
import {
  cardHash,
  caseCardText,
  isStateStale,
  parseCaseCard,
  readCaseCard,
  readCaseVersion,
  refreshWorkspaceIndex,
  writeCaseState,
} from '../src/state.ts'
import type { CaseCard } from '../src/state.ts'
import { caseStatePath, readStateText, workspaceStatePath, writeStateText } from '../src/store.ts'
import { mountWorkspaceTools, registerWorkspace } from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'

let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-state-edges-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-state-edges-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  mounted = await mountWorkspaceTools(new Context(), home)
  workspace = await registerWorkspace(mounted.registry, project, 'state-edges')
})

afterEach(async () => {
  await mounted.ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/** One complete card; milestone sections are absent unless given. */
function card(overrides: Partial<CaseCard> = {}): CaseCard {
  return {
    taskId: 'task-1',
    request: 'do the work',
    judgment: 'approved',
    target: 'new',
    status: 'pending',
    next: 'start',
    decisions: [],
    updatedAt: '2026-12-14T00:00:00.000Z',
    ...overrides,
  }
}

test('a state version is stale only when a recorded pair disagrees with the card', () => {
  const recorded: StateVersion = { version: 2, hash: 'aaaaaaaaaaaa' }

  expect(isStateStale(undefined, undefined)).toBe(false)
  expect(isStateStale(undefined, recorded)).toBe(false)
  expect(isStateStale(recorded, undefined)).toBe(true)
  expect(isStateStale(recorded, { version: 3, hash: 'aaaaaaaaaaaa' })).toBe(true)
  expect(isStateStale(recorded, { version: 2, hash: 'bbbbbbbbbbbb' })).toBe(true)
  expect(isStateStale(recorded, recorded)).toBe(false)
})

test('a file with no header line cannot be parsed', () => {
  expect(parseCaseCard('no newline at all')).toBeUndefined()
  expect(parseCaseCard('<!-- not a state header -->\n\n# Case task-1')).toBeUndefined()
})

test('a body written without the blank separator still parses', () => {
  const parsed = parseCaseCard([
    '<!-- state version: 7 hash: abcdefabcdef -->',
    '# Case task-2',
    '- request: do it',
    '- open: -',
    '- decisions: d1, d2',
  ].join('\n'))

  expect(parsed).toMatchObject({
    version: 7,
    hash: 'abcdefabcdef',
    card: { taskId: 'task-2', request: 'do it', decisions: ['d1', 'd2'] },
  })
  expect(parsed?.card.open).toBeUndefined()
})

test('milestone sections drop blanks and an all-blank section is absent', () => {
  const parsed = parseCaseCard([
    '<!-- state version: 2 hash: 000000000000 -->',
    '',
    '- failed: first; ; second',
    '- files: ;',
    '- decisions: ',
  ].join('\n'))

  expect(parsed?.card.failed).toEqual(['first', 'second'])
  expect(parsed?.card.files).toBeUndefined()
  expect(parsed?.card.decisions).toEqual([])
  // The header hash is kept beside the hash recomputed from the body.
  expect(parsed?.hash).toBe('000000000000')
  expect(parsed?.bodyHash).toBe(cardHash('- failed: first; ; second\n- files: ;\n- decisions: '))
})

test('a body edited without its header keeps the header hash but moves the body hash', () => {
  const original = caseCardText(card(), 1)
  const edited = original.replace('do the work', 'do the other work')

  const parsed = parseCaseCard(edited)
  expect(parsed?.hash).toBe(parseCaseCard(original)?.hash)
  expect(parsed?.bodyHash).not.toBe(parseCaseCard(original)?.bodyHash)
  expect(isStateStale(
    { version: parsed?.version ?? 0, hash: parsed?.hash ?? '' },
    { version: parsed?.version ?? 0, hash: parsed?.bodyHash ?? '' },
  )).toBe(true)
})

test('a card file that cannot be parsed reads as no card at all', async () => {
  await writeStateText(mounted.ctx, caseStatePath(String(workspace.id), 'broken-task'), '<!-- broken -->\n', { signal: undefined })

  expect(await readCaseCard(mounted.ctx, String(workspace.id), 'broken-task')).toBeUndefined()
  expect(await readCaseVersion(mounted.ctx, String(workspace.id), 'broken-task')).toBeUndefined()
})

test('a card written before decisions existed parses with no decisions', () => {
  const parsed = parseCaseCard('<!-- state version: 3 hash: aaaaaaaaaaaa -->\n\n# Case old\n- request: r\n')

  expect(parsed?.card.decisions).toEqual([])
  expect(parsed?.card.judgment).toBe('approved')
  expect(parsed?.card.status).toBe('pending')
})

test('a card without a next step and without decisions renders and parses as absent', async () => {
  const written = await writeCaseState(mounted.ctx, String(workspace.id), card({ taskId: 'bare-card', next: '' }))
  expect(written.version).toBe(1)

  const read = await readCaseCard(mounted.ctx, String(workspace.id), 'bare-card')
  expect(read?.text).toContain('- next: -\n')
  expect(read?.parsed.card.next).toBe('-')
  expect(read?.parsed.card.decisions).toEqual([])
})

test('the index lists open cards newest first, then by task id, and drops closed ones', async () => {
  const at = (time: string): string => time
  await writeCaseState(mounted.ctx, String(workspace.id), card({
    taskId: 'task-b', status: 'in_progress', updatedAt: at('2026-12-14T02:00:00.000Z'), decisions: ['d1', 'd2'],
  }))
  await writeCaseState(mounted.ctx, String(workspace.id), card({
    taskId: 'task-a', status: 'in_progress', updatedAt: at('2026-12-14T02:00:00.000Z'),
  }))
  await writeCaseState(mounted.ctx, String(workspace.id), card({
    taskId: 'task-new', status: 'blocked', updatedAt: at('2026-12-14T05:00:00.000Z'), next: 'unblock | wait',
  }))
  await writeCaseState(mounted.ctx, String(workspace.id), card({
    taskId: 'task-done', status: 'done', updatedAt: at('2026-12-14T06:00:00.000Z'),
  }))
  await writeCaseState(mounted.ctx, String(workspace.id), card({
    taskId: 'task-cancelled', status: 'cancelled', updatedAt: at('2026-12-14T07:00:00.000Z'),
  }))

  const stored = await readStateText(mounted.ctx, workspaceStatePath(String(workspace.id)), undefined)
  const text = stored?.text ?? ''
  const rows = text.split('\n').filter(line => line.startsWith('| `'))

  expect(rows).toHaveLength(3)
  expect(rows[0]).toContain('`task-new`')
  expect(rows[0]).toContain('unblock \\| wait')
  expect(rows[1]).toContain('`task-a`')
  expect(rows[2]).toContain('`task-b`')
  expect(rows[2]).toContain('`d1`, `d2`')
  expect(text).not.toContain('task-done')
  expect(text).not.toContain('task-cancelled')
})

test('an index with no open card says so instead of listing nothing', async () => {
  await writeCaseState(mounted.ctx, String(workspace.id), card({ taskId: 'closed', status: 'done' }))

  const stored = await readStateText(mounted.ctx, workspaceStatePath(String(workspace.id)), undefined)
  expect(stored?.text).toContain('| - | - | - | - | - |')
  expect(stored?.text).not.toContain('`closed`')
})

test('a card file that does not parse is left out of the index', async () => {
  await writeCaseState(mounted.ctx, String(workspace.id), card({ taskId: 'good-task' }))
  await writeStateText(mounted.ctx, caseStatePath(String(workspace.id), 'garbage'), 'not a card\n', { signal: undefined })

  await refreshWorkspaceIndex(mounted.ctx, String(workspace.id))

  const stored = await readStateText(mounted.ctx, workspaceStatePath(String(workspace.id)), undefined)
  expect(stored?.text).toContain('`good-task`')
  expect(stored?.text).not.toContain('garbage')
})
