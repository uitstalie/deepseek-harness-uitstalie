/**
 * The refusal and rendering the composition spec does not reach: a call without
 * an owning Session must fail before the ledger sees it, and the rendered row
 * names the dispatcher turn only when the record carries one.
 */
import type { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'

const resolveWorkspace = vi.fn(async () => ({ workspace: { id: 'workspace-1' } }))
const recordJudgment = vi.fn(async () => ({ id: 'judgment-1', at: '2026-12-14T00:00:00.000Z' }))

vi.mock('../src/scope.ts', () => ({ resolveWorkspace }))
vi.mock('../src/ledger.ts', () => ({ recordJudgment }))

const { workspaceJudgmentTool } = await import('../src/judgment.ts')

const args = {
  workspace: 'workspace-1',
  question: 'Which surface owns the retry?',
  conclusion: 'The provider owns it',
  reason: 'The provider is the only caller that sees the transport error.',
}

describe('workspace_judgment edges', () => {
  it('refuses a call with no owning Session before the ledger', async () => {
    const tool = workspaceJudgmentTool({} as Context)

    await expect(tool.execute(args, { agent: undefined } as never)).rejects.toThrow('workspace_judgment requires a caller Session')
    expect(recordJudgment).not.toHaveBeenCalled()
  })

  it('renders the dispatcher turn only when the record names one', () => {
    const tool = workspaceJudgmentTool({} as Context)
    const row = { workspace: 'workspace-1', id: 'judgment-1', at: '2026-12-14T00:00:00.000Z' }

    expect(tool.output.render(args, row)).toEqual([
      { type: 'text', text: 'judgment judgment-1 recorded in workspace-1 (2026-12-14T00:00:00.000Z)' },
    ])
    expect(tool.output.render(args, { ...row, turn: 4 })).toEqual([
      { type: 'text', text: 'judgment judgment-1 recorded in workspace-1 at turn 4 (2026-12-14T00:00:00.000Z)' },
    ])
  })

  it('carries the dispatcher turn when the recorded row names one', async () => {
    recordJudgment.mockResolvedValueOnce({ id: 'judgment-2', at: '2026-12-14T01:00:00.000Z', dispatcherTurn: 4 } as never)
    const tool = workspaceJudgmentTool({} as Context)

    await expect(tool.execute(args, { agent: { session: {} as never }, signal: undefined } as never)).resolves.toEqual({
      workspace: 'workspace-1',
      id: 'judgment-2',
      at: '2026-12-14T01:00:00.000Z',
      turn: 4,
    })
  })
})
