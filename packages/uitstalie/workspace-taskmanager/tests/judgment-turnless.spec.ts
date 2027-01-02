/**
 * `workspace_judgment` from a Session with no open turn: the row is still
 * written, it just carries no dispatcher turn, and the rendered result omits it.
 */
import { afterEach, beforeEach, expect, it } from 'vitest'
import { mkdir, readFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { callTool, createRoot, mountWorkspaceTools, objectValue, registerWorkspace, textOf, valueOf } from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'
import type { DecisionRecord } from '../src/records.ts'
import { decisionLogPath } from '../src/store.ts'

let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace
let caller: Agent

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-judgment-turnless-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-judgment-turnless-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  mounted = await mountWorkspaceTools(new Context(), home)
  workspace = await registerWorkspace(mounted.registry, project, 'judgment-turnless')
  caller = await createRoot(mounted, 'turnless-root', project, 'super')
  await workspace.attachSession(caller.session.id)
})

afterEach(async () => {
  await mounted.ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

it('records the judgment without a turn and renders the result without one', async () => {
  const recorded = await callTool(mounted.ctx, caller, 'workspace_judgment', {
    workspace: String(workspace.id),
    question: 'record this before opening a turn',
    conclusion: 'record it',
    reason: 'the decision was made while reading the request',
  })

  expect(recorded.isError, textOf(recorded)).toBe(false)
  const value = objectValue<{ id: string; at: string; turn?: number }>(valueOf(recorded))
  expect(value).not.toHaveProperty('turn')
  expect(textOf(recorded)).not.toContain(' at turn ')
  expect(textOf(recorded)).toContain(`judgment ${value.id} recorded in ${String(workspace.id)}`)
  expect(textOf(recorded)).toContain(`(${value.at})`)

  const ledger = await readFile(join(home, ...decisionLogPath(String(workspace.id)).split('/')), 'utf8')
  const [row] = ledger.split('\n').filter(line => line.trim() !== '').map(line => JSON.parse(line) as DecisionRecord)
  expect(row).toMatchObject({ kind: 'judgment', judgment: 'noted', dispatcherSessionId: String(caller.session.id) })
  expect(row?.dispatcherTurn).toBeUndefined()
})
