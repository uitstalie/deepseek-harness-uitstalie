import { expect, test, vi } from 'vitest'
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import Dafeiyu from '@deepseek-ai/dsh-dafeiyu'
import * as Store from '@deepseek-ai/dsh-store-atom'
import * as Refresh from '@deepseek-ai/dsh-refresh'
import * as Files from '../src/index.ts'

test('missing refresh fails explicitly', () => {
  expect(() => Files.apply(new Context())).toThrow('requires the refresh plugin')
})

test('workspace-file exposes isolated views, registers a read-only check and withdraws it on disposal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-views-'))
  const ctx = new Context()
  try {
    vi.stubEnv('DSH_HOME', join(root, 'home'))
    await mkdir(join(root, '.git'))
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(LocalFileSystem, { cwd: root })
    const id = SessionId('views')
    const row = { id: 'alpha', title: 'Alpha', sessionIds: [id], defaultEnvironmentId: root, role: 'super' }
    ctx.provide('workspaceRegistry', { list: () => [row], environments: { mainDirectory: () => root } } as never)
    await ctx.plugin(Store)
    await ctx.plugin(Dafeiyu)
    await ctx.plugin(Refresh)
    const fiber = await ctx.plugin(Files)
    const harness = await mountAgentLoopTestHarness(ctx)
    const agent = await harness.create(id, { role: 'super' }, { cwd: root })
    const ordinary = await harness.create(SessionId('ordinary'), { role: 'agent' }, { cwd: root })
    const signal = new AbortController().signal
    let n = 0
    async function execute(name: string, args: object) {
      const batch = await ctx.tools.execute({ agent, signal, calls: [
        { type: 'tool-call', id: ToolCallId(`views-${++n}`), name, arguments: JSON.stringify(args) },
      ] })
      return batch.results[0]!.result
    }
    await vi.waitFor(() => expect(ctx.tools.schemas(agent).map(t => t.name).sort()).toEqual(['read_inputs', 'refresh']))
    expect(ctx.tools.schemas(ordinary).some(tool => tool.name === 'read_inputs')).toBe(false)
    expect(ctx.workspaceFile.overview()).toEqual([{ id: 'alpha', title: 'Alpha', root, role: 'super', members: [id] }])
    expect(await ctx.workspaceFile.layout(agent.session)).toBe(join(root, '.dsh', 'projects'))
    expect(await ctx.workspaceFile.read(agent.session, 'state', signal)).toMatchObject({ exists: false })
    expect((await execute('read_inputs', { user_text: 'inspect', planned_action: 'read' })).isError).toBe(false)
    const args = { item: 'project_index' }
    expect((await execute('refresh', { ...args, help: true })).value).toMatchObject({ item: { owner: 'workspace-file', parameters: [] } })
    const result = await execute('refresh', args)
    expect(result.value, JSON.stringify(result.content)).toMatchObject({ status: 'needs_changes' })
    expect((await execute('refresh', { ...args, params: {} })).isError).toBe(true)
    await expect(stat(join(root, '.dsh'))).rejects.toMatchObject({ code: 'ENOENT' })
    await fiber.dispose()
    expect((await execute('refresh', args)).isError).toBe(true)
    expect(ctx.tools.get('read_inputs', agent)).toBeUndefined()
  } finally {
    vi.unstubAllEnvs()
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
