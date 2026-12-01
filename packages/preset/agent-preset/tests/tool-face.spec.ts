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
import * as toolFace from '../src/tool-face.ts'

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

/** Mount the minimum services a scoped tool face needs. */
async function mount(): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  return ctx
}

/** One placeholder tool definition with no parameters. */
function tool(name: string): ToolDefinition {
  return {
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

describe('agent-preset tool-face', () => {
  it('hides every inherited tool outside the allow list', async () => {
    const ctx = await mount()
    for (const name of ['read', 'write', 'pwsh']) ctx.tools.register(tool(name))
    const { scope, agent } = await mintScope(ctx, 'reviewer')
    await scope.ctx.plugin(toolFace, { allow: ['read'] })
    expect(ctx.tools.getAll(agent).map(entry => entry.name)).toEqual(['read'])
  })

  it('leaves the preset own registrations visible even when unlisted', async () => {
    const ctx = await mount()
    ctx.tools.register(tool('inherited'))
    const { scope, agent } = await mintScope(ctx, 'reviewer')
    await scope.ctx.plugin(toolFace, { allow: ['inherited'] })
    scope.ctx.tools.register(tool('own'))
    expect(ctx.tools.getAll(agent).map(entry => entry.name).sort()).toEqual(['inherited', 'own'])
  })

  it('denies an inherited tool registered after the filter', async () => {
    const ctx = await mount()
    ctx.tools.register(tool('read'))
    const { scope, agent } = await mintScope(ctx, 'reviewer')
    await scope.ctx.plugin(toolFace, { allow: ['read'] })
    ctx.tools.register(tool('late'))
    expect(ctx.tools.getAll(agent).map(entry => entry.name)).toEqual(['read'])
  })

  it('keeps the always-visible tools when the allow list omits them', async () => {
    const ctx = await mount()
    for (const name of ['read', 'write', 'writing_lint']) ctx.tools.register(tool(name))
    const { scope, agent } = await mintScope(ctx, 'reviewer')
    await scope.ctx.plugin(toolFace, { allow: ['read'] })
    expect(ctx.tools.getAll(agent).map(entry => entry.name).sort()).toEqual(['read', 'writing_lint'])
  })

  it('rejects an empty allow list', async () => {
    const ctx = await mount()
    const { scope } = await mintScope(ctx, 'reviewer')
    await expect(scope.ctx.plugin(toolFace, { allow: [] }))
      .rejects.toThrow('agent-preset tool-face: `allow` must name at least one tool')
  })
})
