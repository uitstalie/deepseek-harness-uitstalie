/**
 * A decision-segment index that does not parse or does not describe this
 * build's unit: the reader reports corruption instead of treating the workspace
 * as never segmented, because the latter would re-read rows the index says moved.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { DECISION_SEGMENTS_UNIT, readDecisionSegmentsIndex } from '../src/decision-archive.ts'
import { decisionSegmentsIndexPath } from '../src/store.ts'
import { mountWorkspaceTools, registerWorkspace } from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'

let mounted: WorkspaceToolsHarness
let home: string
let project: string
let workspace: TestWorkspace

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-decision-archive-edges-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-decision-archive-edges-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  mounted = await mountWorkspaceTools(new Context(), home)
  workspace = await registerWorkspace(mounted.registry, project, 'decision-archive-edges')
})

afterEach(async () => {
  await mounted.ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/** Write raw text at the workspace's segment index path. */
async function writeIndex(text: string): Promise<void> {
  await mounted.ctx.dshStore.writeObserved(
    undefined, decisionSegmentsIndexPath(String(workspace.id)), text, { scope: 'global' },
  )
}

test('a workspace that never segmented has no index', async () => {
  expect(await readDecisionSegmentsIndex(mounted.ctx, String(workspace.id))).toBeUndefined()
})

test('an index that is not JSON is reported as corruption', async () => {
  await writeIndex('{ not json')

  await expect(readDecisionSegmentsIndex(mounted.ctx, String(workspace.id))).rejects.toMatchObject({
    code: 'WORKSPACE_RECORD_CORRUPT',
    message: expect.stringContaining('is not valid JSON') as string,
  })
})

test('an index written by another unit is reported as corruption', async () => {
  await writeIndex(JSON.stringify({ unit: { name: 'other-unit', version: 1 }, segments: [] }))

  await expect(readDecisionSegmentsIndex(mounted.ctx, String(workspace.id))).rejects.toMatchObject({
    code: 'WORKSPACE_RECORD_CORRUPT',
    message: expect.stringContaining(
      `is not a ${DECISION_SEGMENTS_UNIT.name} v${String(DECISION_SEGMENTS_UNIT.version)} index`,
    ) as string,
  })
})

test('an index of the same unit with no segment list is reported as corruption', async () => {
  await writeIndex(JSON.stringify({ unit: { ...DECISION_SEGMENTS_UNIT }, segments: 'none' }))

  await expect(readDecisionSegmentsIndex(mounted.ctx, String(workspace.id))).rejects.toMatchObject({
    code: 'WORKSPACE_RECORD_CORRUPT',
  })
})
