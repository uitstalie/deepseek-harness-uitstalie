import { Context } from '@deepseek-ai/cordis'
import FeatureService from '@deepseek-ai/dsh-feature'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { bindScopeParent, createScope } from '@deepseek-ai/dsh-scope'
import type { Scope, ScopeKey } from '@deepseek-ai/dsh-scope'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as toolFace from '../src/tool-face.ts'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

/** Mount the minimum services a scoped tool face needs. */
async function mount(options: { alwaysVisibleTools?: boolean } = {}): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(FeatureService, { alwaysVisibleTools: options.alwaysVisibleTools ?? true })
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

/**
 * Mint the preset scope: the mount key the preset's rows register on. Its
 * Agents are child scopes below it, which is the topology `bindScopeParent`
 * records for a mounted session.
 */
async function mintPresetScope(ctx: Context): Promise<{ scope: Scope; key: ScopeKey }> {
  const key: ScopeKey = {}
  let scope!: Scope
  await ctx.plugin(Object.assign((inner: Context) => { scope = createScope(inner, key) },
    { inject: ['tools', 'systemPrompt'] }))
  return { scope, key }
}

/** Mint an Agent scope parented to the preset scope. */
async function mintAgent(ctx: Context, presetKey: ScopeKey, name: string): Promise<{ scope: Scope; agent: Agent }> {
  const agent = { id: name } as Agent
  bindScopeParent(agent, presetKey)
  let scope!: Scope
  await ctx.plugin(Object.assign((inner: Context) => { scope = createScope(inner, agent) },
    { inject: ['tools', 'systemPrompt'] }))
  return { scope, agent }
}

describe('agent-preset tool-face', () => {
  it('hides every inherited tool outside the allow list', async () => {
    const ctx = await mount()
    for (const name of ['read', 'write', 'pwsh']) ctx.tools.register(tool(name))
    const preset = await mintPresetScope(ctx)
    const { agent } = await mintAgent(ctx, preset.key, 'reviewer')
    await preset.scope.ctx.plugin(toolFace, { allow: ['read'] })
    expect(ctx.tools.getAll(agent).map(entry => entry.name)).toEqual(['read'])
  })

  it('denies a preset-scope registration outside the allow list', async () => {
    const ctx = await mount()
    ctx.tools.register(tool('inherited'))
    const preset = await mintPresetScope(ctx)
    const { agent } = await mintAgent(ctx, preset.key, 'reviewer')
    await preset.scope.ctx.plugin(toolFace, { allow: ['inherited'] })
    preset.scope.ctx.tools.register(tool('own'))
    // The allow list is the complete face: the preset's own rows register on
    // the preset scope, and its Agents see them as inherited tools.
    expect(ctx.tools.getAll(agent).map(entry => entry.name)).toEqual(['inherited'])
  })

  it('denies an inherited tool registered after the filter', async () => {
    const ctx = await mount()
    ctx.tools.register(tool('read'))
    const preset = await mintPresetScope(ctx)
    const { agent } = await mintAgent(ctx, preset.key, 'reviewer')
    await preset.scope.ctx.plugin(toolFace, { allow: ['read'] })
    ctx.tools.register(tool('late'))
    expect(ctx.tools.getAll(agent).map(entry => entry.name)).toEqual(['read'])
  })

  it('denies a preset-scope tool registered after the filter', async () => {
    const ctx = await mount()
    ctx.tools.register(tool('read'))
    const preset = await mintPresetScope(ctx)
    const { agent } = await mintAgent(ctx, preset.key, 'reviewer')
    await preset.scope.ctx.plugin(toolFace, { allow: ['read'] })
    preset.scope.ctx.tools.register(tool('late-own'))
    expect(ctx.tools.getAll(agent).map(entry => entry.name)).toEqual(['read'])
  })

  it('denies an agent-scope tool registered after the filter', async () => {
    const ctx = await mount()
    ctx.tools.register(tool('read'))
    const preset = await mintPresetScope(ctx)
    const { scope: agentScope, agent } = await mintAgent(ctx, preset.key, 'reviewer')
    await preset.scope.ctx.plugin(toolFace, { allow: ['read'] })
    agentScope.ctx.tools.register(tool('agent_probe'))
    expect(ctx.tools.getAll(agent).map(entry => entry.name)).toEqual(['read'])
    expect(ctx.tools.get('agent_probe', agent)).toBeUndefined()
  })

  it('keeps the always-visible tools when the allow list omits them', async () => {
    const ctx = await mount()
    for (const name of ['read', 'write', 'writing_lint']) ctx.tools.register(tool(name))
    const preset = await mintPresetScope(ctx)
    const { agent } = await mintAgent(ctx, preset.key, 'reviewer')
    await preset.scope.ctx.plugin(toolFace, { allow: ['read'] })
    expect(ctx.tools.getAll(agent).map(entry => entry.name).sort()).toEqual(['read', 'writing_lint'])
  })

  it('keeps the reply channel and the writing check on a reviewer-style face', async () => {
    const ctx = await mount()
    for (const name of [
      'glob', 'grep', 'read', 'read_image',
      'writing_lint', 'refresh', 'workspace_message', 'workspace_message_send', 'workspace_message_edit',
      'workspace_message_retract',
      'write', 'edit', 'apply_patch', 'pwsh', 'bash',
    ]) ctx.tools.register(tool(name))
    const preset = await mintPresetScope(ctx)
    const { agent } = await mintAgent(ctx, preset.key, 'reviewer')
    await preset.scope.ctx.plugin(toolFace, { allow: ['glob', 'grep', 'read', 'read_image'] })
    // The whole face, not just the allow list: the writing check and the reply
    // channel stay, every file writer and shell is denied.
    expect(ctx.tools.getAll(agent).map(entry => entry.name).sort()).toEqual([
      'glob', 'grep', 'read', 'read_image', 'refresh', 'workspace_message_edit', 'workspace_message_retract',
      'workspace_message_send', 'writing_lint',
    ])
  })

  it('activates an allowed projection whose own definition is deferred', async () => {
    const ctx = await mount()
    ctx.tools.register({ ...tool('workspace_sessions'), description: 'composite' })
    ctx.tools.register({ ...tool('workspace_sessions_get'), deferLoading: true })
    const preset = await mintPresetScope(ctx)
    const { agent } = await mintAgent(ctx, preset.key, 'commander')
    await preset.scope.ctx.plugin(toolFace, { allow: ['workspace_sessions_get'] })
    const visible = ctx.tools.schemas(agent)
    expect(visible.map(schema => schema.name)).toEqual(['workspace_sessions_get'])
    expect(visible.find(schema => schema.name === 'workspace_sessions_get')?.deferLoading).toBeUndefined()
    // The unscoped catalog still carries the definition's deferred marker.
    expect(ctx.tools.schemas().find(schema => schema.name === 'workspace_sessions_get')?.deferLoading).toBe(true)
    // An explicit scope deferral still wins over the face's activation.
    preset.scope.ctx.tools.defer(['workspace_sessions_get'])
    expect(ctx.tools.schemas(agent).find(schema => schema.name === 'workspace_sessions_get')?.deferLoading).toBe(true)
  })

  it('rejects an empty allow list', async () => {
    const ctx = await mount()
    const preset = await mintPresetScope(ctx)
    await expect(preset.scope.ctx.plugin(toolFace, { allow: [] }))
      .rejects.toThrow('agent-preset tool-face: `allow` must name at least one tool')
  })

  it('mounts when an optional bundle that owns an allowed name is not selected, naming it', async () => {
    const ctx = await mount()
    ctx.tools.register(tool('read'))
    const preset = await mintPresetScope(ctx)
    const warning = vi.spyOn(preset.scope.ctx.logger, 'warn').mockImplementation(() => {})
    await preset.scope.ctx.plugin(toolFace, { allow: ['read', 'session_event_read'] })

    // `allow` filters: the absent optional tool keeps nothing out, so the preset
    // stays available and the composition gap is reported where it is fixed.
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('session_event_read'))
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('@deepseek-ai/dsh-experimental-session-search'))
    warning.mockRestore()
  })

  it('leaves a missing name no optional bundle owns to the deployment', async () => {
    const ctx = await mount()
    ctx.tools.register(tool('read'))
    const preset = await mintPresetScope(ctx)
    const { agent } = await mintAgent(ctx, preset.key, 'actor')
    await preset.scope.ctx.plugin(toolFace, { allow: ['read', 'web_search'] })
    // A deployment without a web provider keeps mounting; the face is its allow
    // list either way.
    expect(ctx.tools.getAll(agent).map(entry => entry.name)).toEqual(['read'])
  })

  it('computes the whole face in one place', () => {
    expect([...toolFace.presetToolFace(['read'])].sort())
      .toEqual([
        'read', 'refresh', 'workspace_message_edit', 'workspace_message_retract', 'workspace_message_send', 'writing_lint',
      ].sort())
  })

  it('restores the allow-only face when feature.alwaysVisibleTools is disabled', async () => {
    const ctx = await mount({ alwaysVisibleTools: false })
    for (const name of ['read', 'writing_lint', 'refresh', 'workspace_message_send']) ctx.tools.register(tool(name))
    const preset = await mintPresetScope(ctx)
    const { agent } = await mintAgent(ctx, preset.key, 'reviewer')
    await preset.scope.ctx.plugin(toolFace, { allow: ['read', 'writing_lint'] })
    expect(ctx.tools.getAll(agent).map(entry => entry.name).sort()).toEqual(['read', 'writing_lint'])
  })

  it('rejects an allow list that restates an always-visible tool', async () => {
    // The preset files are the only table of the face; restating the baseline
    // is a declaration bug that would drift the moment the baseline changes.
    expect(() => toolFace.presetToolFace(['read', 'workspace_message_send']))
      .toThrow('agent-preset tool-face: `allow` restates always-visible tool(s) workspace_message_send; the face adds them already')
    const ctx = await mount()
    const preset = await mintPresetScope(ctx)
    await expect(preset.scope.ctx.plugin(toolFace, { allow: ['read', 'workspace_message_send'] }))
      .rejects.toThrow('restates always-visible tool(s) workspace_message_send')
  })
})
