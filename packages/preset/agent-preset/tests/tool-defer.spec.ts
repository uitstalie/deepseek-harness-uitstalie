import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createScope } from '@deepseek-ai/dsh-scope'
import type { Scope } from '@deepseek-ai/dsh-scope'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { afterEach, describe, expect, it } from 'vitest'
import * as toolDefer from '../src/tool-defer.ts'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

/** Mount the minimum services a scoped tool deferral needs. */
async function mount(): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  return ctx
}

/** One placeholder tool definition with no parameters. */
function tool(name: string): ToolDefinition {
  return {
    lease: 'write',
    name,
    description: `tool ${name}`,
    parameters: { type: 'object', properties: {} },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value as string }],
    },
    execute: (): Promise<string> => Promise.resolve(`ran:${name}`),
  }
}

/** Mint a preset-sized scope whose key stands in for an Agent. */
async function mintScope(ctx: Context, name: string): Promise<{ scope: Scope; agent: Agent }> {
  const agent = { id: name } as Agent
  let scope!: Scope
  await ctx.plugin(Object.assign((inner: Context) => { scope = createScope(inner, agent) },
    { inject: ['tools', 'systemPrompt'] }))
  return { scope, agent }
}

describe('agent-preset tool-defer', () => {
  it('marks only the named tools deferred in the preset scope', async () => {
    const ctx = await mount()
    for (const name of ['read', 'schedule_create', 'plugin_manager']) ctx.tools.register(tool(name))
    const { scope, agent } = await mintScope(ctx, 'cordis')
    await scope.ctx.plugin(toolDefer, { defer: ['schedule_create', 'plugin_manager'] })
    const schemas = ctx.tools.schemas(agent)
    expect(schemas.filter(schema => schema.deferLoading === true).map(schema => schema.name).sort())
      .toEqual(['plugin_manager', 'schedule_create'])
    expect(schemas.find(schema => schema.name === 'read')?.deferLoading).toBeUndefined()
    // Another scope still sees every definition immediate.
    expect(ctx.tools.schemas().some(schema => schema.deferLoading === true)).toBe(false)
  })

  it('does not change dispatch for a deferred tool', async () => {
    const ctx = await mount()
    ctx.tools.register(tool('schedule_create'))
    const { scope, agent } = await mintScope(ctx, 'cordis')
    await scope.ctx.plugin(toolDefer, { defer: ['schedule_create'] })
    const result = await ctx.tools.execute({
      calls: [{ type: 'tool-call', id: 'call-1' as never, name: 'schedule_create', arguments: '{}' }],
      signal: new AbortController().signal,
      agent,
    })
    expect(result.results[0]?.result).toMatchObject({ isError: false, value: 'ran:schedule_create' })
  })

  it('lifts the deferral when the plugin unloads', async () => {
    const ctx = await mount()
    ctx.tools.register(tool('schedule_create'))
    const { scope, agent } = await mintScope(ctx, 'cordis')
    await scope.ctx.plugin(toolDefer, { defer: ['schedule_create'] })
    expect(ctx.tools.schemas(agent)[0]?.deferLoading).toBe(true)
    await scope.dispose()
    expect(ctx.tools.schemas(agent)[0]?.deferLoading).toBeUndefined()
  })

  it('accepts a name no tool offers, leaving the others deferred', async () => {
    const ctx = await mount()
    ctx.tools.register(tool('read'))
    const { scope, agent } = await mintScope(ctx, 'cordis')
    await scope.ctx.plugin(toolDefer, { defer: ['count_tokens'] })
    expect(ctx.tools.schemas(agent)).toEqual([
      { name: 'read', description: 'tool read', parameters: { type: 'object', properties: {} } },
    ])
  })

  it('rejects an empty defer list', async () => {
    const ctx = await mount()
    const { scope } = await mintScope(ctx, 'cordis')
    await expect(scope.ctx.plugin(toolDefer, { defer: [] }))
      .rejects.toThrow('agent-preset tool-defer: `defer` must name at least one tool')
  })
})
