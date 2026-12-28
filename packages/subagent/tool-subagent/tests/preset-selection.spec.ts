/** Deployment configuration and model-facing selection for spawn presets. */
import { mountWorkingDirectoryFixture } from '../../subagent/tests/working-directory-fixture.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import FeatureService from '@deepseek-ai/dsh-feature'
import AgentPresets from '@deepseek-ai/dsh-agent-preset-registry'
import SubagentRuntime, { applyChildComposition } from '@deepseek-ai/dsh-subagent'
import { assembleContextFor, type Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { projectToolSchema } from '@deepseek-ai/dsh-tools'
import * as SubagentSpawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as tool from '../src/index.ts'
import { SubagentPresetSelection } from '../src/preset-selection.ts'
import { mountScriptedProvider, type Config as ProviderConfig } from './scripted-provider.ts'
import { callSubagent, text } from './harness.ts'
import { brandString } from '@deepseek-ai/dsh-brand'

const contexts: Context[] = []
const roots: string[] = []
afterEach(async () => {
  try {
    for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
  } finally {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

async function mountSpawn(ctx: Context, providerName: string): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tool-preset-'))
  roots.push(root)
  await ctx.plugin(JsonlSessionPersistence, { root })
  await ctx.plugin(SubagentSpawn, { providerName })
}

async function setup(
  config: Omit<tool.Config, 'provider'>,
  providerConfig: Partial<ProviderConfig> = {},
  presetDefault = true,
) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(FeatureService, { subagentPresetDefault: presetDefault })
  await ctx.plugin(AgentLoop, {})
  await ctx.plugin(AgentPresets, { default: 'writer' })
  const presets = new Map<string, () => Promise<void>>()
  for (const id of ['writer', 'reviewer', 'subagent-slim']) {
    presets.set(id, await ctx.agentPresets.register({ id, description: `${id} persona`, plugins: [] }))
  }
  await mountWorkingDirectoryFixture(ctx)
  await ctx.plugin(SubagentRuntime)
  const onStart = vi.fn()
  const provider = await mountScriptedProvider(ctx, {
    name: 'custom-spawn', capabilities: { agentPreset: true }, onStart, ...providerConfig,
  })
  ctx.loader.builtins.subagentTool = tool
  await ctx.loader.root.update([{
    id: 'tool', name: 'cordis:subagentTool', inject: ['agentPresets'],
    config: { provider: 'custom-spawn', ...config },
  }])
  for (const entry of ctx.loader.entries()) await entry.fiber?.await()
  return { ctx, onStart, provider, presets }
}

const args = { description: 'review task', prompt: 'Review this change.' }

/** Read the model-visible system prompt text. */
async function promptText(ctx: Context): Promise<string> {
  const assembly = await ctx.systemPrompt.assemble()
  return assembly.sections.map(section => section.text).join('\n')
}

describe('spawn preset selection', () => {
  it.each([false, true])('selects presets with modelSelection=%s and enforces route authorization', async (modelSelection) => {
    const { ctx, onStart } = await setup({
      allowedAgentPresets: ['writer', 'reviewer'],
      modelSelection,
    })
    const schema = ctx.tools.getAll().find(schema => schema.name === 'subagent')
    expect(JSON.stringify(schema)).toContain('agent_preset')
    expect(schema).toHaveProperty('parameters.properties.agent_preset.enum', ['writer', 'reviewer'])
    expect(schema?.parameters.properties).toHaveProperty('agent_preset')
    expect(schema?.description).toContain('Consider setting `agent_preset` when an allowed agent preset fits the task better than the default.')
    expect(schema).toHaveProperty(
      'parameters.properties.agent_preset.description',
      'Agent preset for this child. Set it when an allowed preset fits the task better than the default; omit to use subagent-slim.',
    )
    expect(await promptText(ctx)).toContain(
      'When calling `subagent`, consider whether one of the allowed agent presets fits the task better than the default',
    )
    expect(Object.hasOwn(schema!.parameters.properties!, 'model')).toBe(modelSelection)
    expect((await callSubagent(ctx, { ...args, agent_preset: 'reviewer' })).isError).not.toBe(true)
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({
      agentPreset: 'reviewer',
    }))
    const rejected = await callSubagent(ctx, {
      ...args, agent_preset: 'reviewer', provider: 'unapproved', model: 'unapproved',
    })
    expect(rejected.isError).toBe(true)
    expect(onStart).toHaveBeenCalledTimes(1)
  })

  it('uses a default without exposing a model selector', async () => {
    const { ctx, onStart } = await setup({ agentPreset: 'reviewer' })
    expect(JSON.stringify(ctx.tools.getAll().map(tool => projectToolSchema(tool, true)))).not.toContain('agent_preset')
    expect(await promptText(ctx)).not.toContain('agent_preset')
    await callSubagent(ctx, args)
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ agentPreset: 'reviewer' }))
    const forced = await callSubagent(ctx, { ...args, agent_preset: 'writer' })
    expect(forced.isError).toBe(true)
    expect(text(forced)).toContain('selection is disabled')
    expect(forced.error?.info).toEqual({ name: 'SubagentError', code: 'PRESET_SELECTION_DISABLED' })
    expect(onStart).toHaveBeenCalledTimes(1)
  })

  it('starts a fresh spawn on subagent-slim when the default feature is enabled and no selection is configured', async () => {
    const { ctx, onStart } = await setup({})
    await callSubagent(ctx, args)
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ agentPreset: 'subagent-slim' }))
  })

  it('preserves inheritance when the default feature is disabled and no selection is configured', async () => {
    const { ctx, onStart } = await setup({}, {}, false)
    await callSubagent(ctx, args)
    expect(onStart.mock.calls[0]?.[0]).not.toHaveProperty('agentPreset')
  })

  it.each([
    { enabled: true, config: {}, independent: true, expected: 'subagent-slim' },
    { enabled: true, config: {}, independent: false, expected: undefined },
    { enabled: true, config: { allowedAgentPresets: [] }, independent: true, expected: 'subagent-slim' },
    { enabled: true, config: { allowedAgentPresets: ['writer'] }, independent: true, expected: 'subagent-slim' },
    { enabled: true, config: { allowedAgentPresets: ['writer'] }, independent: false, expected: undefined },
    { enabled: false, config: {}, independent: true, expected: undefined },
    { enabled: false, config: {}, independent: false, expected: undefined },
    { enabled: false, config: { allowedAgentPresets: ['writer'] }, independent: true, expected: undefined },
  ] as const)('resolves the omitted preset by feature and provider: %j', ({ enabled, config, independent, expected }) => {
    const selection = new SubagentPresetSelection(config, enabled)
    expect(selection.resolve({}, independent)).toBe(expected)
    expect(selection.description).toContain(enabled && config.allowedAgentPresets === undefined
      ? 'subagent-slim'
      : enabled ? 'subagent-slim' : "inherit the parent agent's current preset")
    if (expected === undefined && !enabled) expect(selection.guidance('subagent')).toBeUndefined()
  })

  it('starts a fresh spawn on the default preset when an allowlist omits the default', async () => {
    const { ctx, onStart } = await setup({ allowedAgentPresets: ['writer', 'reviewer'] })
    await callSubagent(ctx, args)
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ agentPreset: 'subagent-slim' }))
  })

  it('restores upstream inheritance and rejects an empty allowlist when the switch is disabled', async () => {
    const { ctx, onStart } = await setup({ allowedAgentPresets: ['writer', 'reviewer'] }, {}, false)
    const schema = ctx.tools.getAll().find(entry => entry.name === 'subagent')
    expect(schema).toHaveProperty('parameters.properties.agent_preset.enum', ['writer', 'reviewer'])
    expect(schema).toHaveProperty(
      'parameters.properties.agent_preset.description',
      "Agent preset for this child. Omit to inherit the parent agent's current preset.",
    )
    expect(await promptText(ctx)).not.toContain('consider whether one of the allowed agent presets')
    await callSubagent(ctx, args)
    expect(onStart.mock.calls[0]?.[0]).not.toHaveProperty('agentPreset')
    await expect(setup({ allowedAgentPresets: [] }, {}, false)).rejects.toThrow('at least one preset')
    const selection = new SubagentPresetSelection({ allowedAgentPresets: ['writer'] }, false)
    expect(selection.description).toBe("Agent preset for this child. Omit to inherit the parent agent's current preset.")
    expect(selection.guidance('subagent')).toBeUndefined()
    expect(selection.resolve({}, true)).toBeUndefined()
  })

  it('uses the default when a selectable argument is omitted and rejects unlisted ids', async () => {
    const { ctx, onStart } = await setup({ agentPreset: 'reviewer', allowedAgentPresets: ['writer', 'reviewer'] })
    await callSubagent(ctx, args)
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ agentPreset: 'reviewer' }))
    expect((await callSubagent(ctx, { ...args, agent_preset: 'absent' })).isError).toBe(true)
    expect(onStart).toHaveBeenCalledTimes(1)
  })

  it.each([
    { allowedAgentPresets: ['writer', 'writer'] },
    { allowedAgentPresets: [''] },
    { agentPreset: 'writer', allowedAgentPresets: ['reviewer'] },
    { agentPreset: '' },
  ])('rejects invalid deployment choices before registration: %j', async (config) => {
    await expect(setup(config)).rejects.toThrow()
  })

  it('keeps agent_preset out of the schema and applies the default with an empty allowlist', async () => {
    const { ctx, onStart } = await setup({ allowedAgentPresets: [] })
    const schema = ctx.tools.getAll().find(entry => entry.name === 'subagent')
    expect(JSON.stringify(projectToolSchema(schema!, true))).not.toContain('agent_preset')
    expect(await promptText(ctx)).not.toContain('agent_preset')
    expect(schema?.description).not.toContain('agent_preset')
    expect((await callSubagent(ctx, args)).isError).not.toBe(true)
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ agentPreset: 'subagent-slim' }))
    const forced = await callSubagent(ctx, { ...args, agent_preset: 'actor' })
    expect(forced.isError).toBe(true)
    expect(forced.error?.info).toEqual({ name: 'SubagentError', code: 'PRESET_SELECTION_DISABLED' })
    expect(onStart).toHaveBeenCalledTimes(1)
  })

  it('shows preset advice only while the tool with a non-empty allowlist is visible', async () => {
    const { ctx } = await setup({ allowedAgentPresets: ['writer', 'reviewer'] })
    const { agent } = await ctx.agents.create({ sessionId: brandString<SessionId>('preset-advice-scope') })
    const sectionText = async (viewer?: Agent) => (
      await ctx.systemPrompt.assemble(viewer === undefined ? undefined : assembleContextFor(viewer))
    ).sections.find(section => section.name === 'tool:subagent:preset:subagent')?.text
    expect(await sectionText()).toContain('When calling `subagent`')
    expect(await sectionText(agent)).toContain('When calling `subagent`')
    const remove = agent.ctx.tools.restrict({ deny: ['subagent'] })
    expect(await sectionText(agent) ?? '').toBe('')
    remove()
    expect(await sectionText(agent)).toContain('When calling `subagent`')
  })

  it.each([
    { inheritsParentContext: true },
    { capabilities: { agentPreset: false } },
  ])('rejects providers that cannot independently compose a child: %j', async (providerConfig) => {
    await expect(setup({ agentPreset: 'reviewer' }, providerConfig)).rejects.toThrow(/independent agent preset/)
  })

  it('rejects forced selection at the model JSON resolver', () => {
    const selection = new SubagentPresetSelection({ allowedAgentPresets: ['writer'] })
    for (const agent_preset of ['unlisted', 1]) {
      expect(() => selection.resolve({ agent_preset }, true)).toThrow(expect.objectContaining({
        name: 'SubagentError',
        code: 'PRESET_NOT_ALLOWED',
        message: 'agent_preset must be one of: writer',
      }))
    }
  })

  it('requires the preset service when selection is configured', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    expect(() => { tool.apply(ctx, { provider: 'spawn', agentPreset: 'writer' }) }).toThrow(/requires the agent-presets service/)
  })

  it.each([
    { config: { agentPreset: 'absent' }, selection: {} },
    { config: { allowedAgentPresets: ['absent'] }, selection: { agent_preset: 'absent' } },
  ])('reports a missing preset only when delegation uses it: %j', async ({ config, selection }) => {
    const { ctx, provider } = await setup(config)
    await provider.dispose()
    await mountSpawn(ctx, 'custom-spawn')
    const parent = await ctx.agents.create({ sessionId: brandString<SessionId>('missing-child-preset'), agentOptions: { provider: 'mock', model: 'mock' } })
    const sessions = ctx.sessions.list()
    const result = await callSubagent(ctx, { ...args, ...selection }, { agent: parent.agent })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('Unknown agent preset: absent')
    expect(result.error?.info).toEqual({ name: 'RemoteError', code: 'agent-preset/not-found' })
    expect(ctx.agents.list()).toEqual([parent.agent])
    expect(ctx.sessions.list()).toEqual(sessions)
  })

  it('reports an unloadable child preset through the tool result', async () => {
    const { ctx, presets, provider } = await setup({ agentPreset: 'reviewer' })
    await provider.dispose()
    await mountSpawn(ctx, 'custom-spawn')
    await presets.get('reviewer')!()
    await ctx.agentPresets.register({
      id: 'reviewer', plugins: [{ name: 'cordis:missing-plugin' }],
    })
    const parent = await ctx.agents.create({ sessionId: brandString<SessionId>('broken-child-preset'), agentOptions: { provider: 'mock', model: 'mock' } })
    const sessions = ctx.sessions.list()
    const result = await callSubagent(ctx, args, { agent: parent.agent })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('missing-plugin')
    expect(result.error?.info).toEqual({ name: 'RemoteError', code: 'agent-preset/invalid' })
    expect(ctx.agents.list()).toEqual([parent.agent])
    expect(ctx.sessions.list()).toEqual(sessions)
  })

  it('creates an Agent from a preset whose delegation tool selects itself', async () => {
    const { ctx } = await setup({})
    await ctx.agentPresets.register({
      id: 'self', description: 'Self-selected composition.',
      plugins: [{
        name: 'cordis:subagentTool',
        config: { provider: 'custom-spawn', toolName: 'self_delegate', allowedAgentPresets: ['self'] },
      }],
    })
    const handle = await ctx.agents.create({
      sessionId: brandString<SessionId>('self-selecting-preset'),
      setup: async (agentCtx) => { await ctx.agentPresets.mount(agentCtx, 'self') },
    })
    const schema = ctx.tools.getAll(handle.agent).find(schema => schema.name === 'self_delegate')
    expect(schema).toHaveProperty('parameters.properties.agent_preset.enum', ['self'])
  })

  it.each([
    ['alpha', 'beta'], ['beta', 'alpha'],
  ])('creates Agents from mutually selecting presets registered in %s/%s order', async (first, second) => {
    const { ctx } = await setup({})
    for (const id of [first, second]) {
      const other = id === 'alpha' ? 'beta' : 'alpha'
      await ctx.agentPresets.register({
        id, description: `${id} composition.`,
        plugins: [{
          name: 'cordis:subagentTool',
          config: { provider: 'custom-spawn', toolName: 'peer_delegate', allowedAgentPresets: [other] },
        }],
      })
    }
    for (const id of [first, second]) {
      const other = id === 'alpha' ? 'beta' : 'alpha'
      const handle = await ctx.agents.create({
        sessionId: brandString<SessionId>(`mutually-selecting-${id}`),
        setup: async (agentCtx) => { await ctx.agentPresets.mount(agentCtx, id) },
      })
      const schema = ctx.tools.getAll(handle.agent).find(schema => schema.name === 'peer_delegate')
      expect(schema).toHaveProperty('parameters.properties.agent_preset.enum', [other])
    }
  })

  it('shares each preset tool across Agents and repeated round trips', async () => {
    const { ctx } = await setup({})
    const declarations = new Map<string, () => Promise<void>>()
    for (const id of ['standard', 'ptc']) {
      declarations.set(id, await ctx.agentPresets.register({
        id,
        plugins: [{ name: 'cordis:subagentTool', config: {
          provider: 'custom-spawn', toolName: 'shared_delegate', allowedAgentPresets: ['reviewer'],
        } }],
      }))
    }
    const create = (id: string, preset: string) => ctx.agents.create({
      sessionId: brandString<SessionId>(id),
      setup: async (agentCtx) => { await ctx.agentPresets.mount(agentCtx, preset) },
    })
    const [standard, moving] = await Promise.all([
      create('shared-standard', 'standard'), create('shared-moving', 'standard'),
    ])
    const ptc = await create('shared-ptc', 'ptc')
    const expected = {
      standard: ctx.tools.get('shared_delegate', standard.agent),
      ptc: ctx.tools.get('shared_delegate', ptc.agent),
    }
    expect(expected.standard).toBeDefined()
    expect(expected.ptc).toBeDefined()
    expect(expected.standard).not.toBe(expected.ptc)
    expect(ctx.tools.get('shared_delegate', moving.agent)).toBe(expected.standard)
    for (const preset of ['ptc', 'standard', 'ptc', 'standard'] as const) {
      await ctx.agentPresets.select(moving.agent, preset)
      expect(ctx.tools.get('shared_delegate', moving.agent)).toBe(expected[preset])
    }
    await standard.dispose()
    expect(ctx.tools.get('shared_delegate', moving.agent)).toBe(expected.standard)
    const lease = await ctx.agentPresets.acquireScope('standard')
    const key = lease.key
    await lease[Symbol.asyncDispose]()
    await declarations.get('standard')!()
    expect(ctx.tools.get('shared_delegate', moving.agent)).toBe(expected.standard)
    await moving.dispose()
    expect(ctx.tools.get('shared_delegate', key)).toBeUndefined()
    expect(ctx.tools.get('shared_delegate', ptc.agent)).toBe(expected.ptc)
  })

  it('exposes delegation schemas as soon as a configured preset switch completes', async () => {
    const { ctx } = await setup({})
    await ctx.agentPresets.register({ id: 'explorer', plugins: [] })
    for (const id of ['planning', 'coding']) {
      await ctx.agentPresets.register({ id, plugins: [{
        name: 'cordis:subagentTool', config: {
          provider: 'custom-spawn', toolName: 'switch_delegate',
          allowedAgentPresets: ['writer', 'reviewer', 'explorer'],
        },
      }] })
    }
    const adapter = new MockAdapter([textResponse('Ready.')])
    ctx.llm.registerAdapter(['mock'], adapter)
    const { agent } = await ctx.agents.create({
      sessionId: brandString<SessionId>('switch-ready'),
      agentOptions: { provider: 'mock', model: 'mock' },
      setup: async (owner) => { await ctx.agentPresets.mount(owner, 'planning') },
    })
    const views: Array<{ preset: string; names: string[] }> = []
    for (const preset of ['coding', 'planning', 'coding', 'planning']) {
      await ctx.agentPresets.select(agent, preset)
      views.push({ preset, names: ctx.tools.getAll(agent).map(schema => schema.name) })
    }
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Reply with Ready.' }], source: { kind: 'user' } }))
    await agent.whenIdle()
    for (const { preset, names } of views) expect(names, `tools after selecting ${preset}`).toContain('switch_delegate')
    const request = adapter.requests.find(request => request.purpose === undefined)
    expect(request).toBeDefined()
    expect(request?.tools?.map(tool => tool.name)).toContain('switch_delegate')
    const header = agent.session.snapshotEvents().find(event => event.type === 'request/header')
    expect(header?.data.header.tools).toEqual(request?.tools)
  })

  it.each(['agent restriction', 'inherited historical filter', 'selected historical filter'] as const)(
    'hides preset delegation from schemas, guidance, and execution with %s', async (mode) => {
      const { ctx, onStart } = await setup({})
      await ctx.loader.root.update([])
      await ctx.agentPresets.register({ id: 'delegating', plugins: [{
        name: 'cordis:subagentTool', config: { provider: 'custom-spawn', agentPreset: 'reviewer' },
      }] })
      const create = (id: string) => ctx.agents.create({
        sessionId: brandString<SessionId>(id),
        setup: async (owner) => { await ctx.agentPresets.mount(owner, 'delegating') },
      })
      const parent = await create('restricted-parent')
      const peer = await create('unrestricted-peer')
      const subject = mode === 'agent restriction' ? parent : await ctx.agents.create({
        sessionId: brandString<SessionId>('restricted-child'),
        setup: owner => applyChildComposition(owner, parent.agent, {
          ...mode === 'selected historical filter' ? { agentPreset: 'delegating' } : {},
          toolFilter: { deny: ['subagent'] },
        }),
      })
      const removeRestriction = mode === 'agent restriction'
        ? subject.agent.ctx.tools.restrict({ deny: ['subagent'] }) : undefined
      expect(ctx.tools.getAll(subject.agent).map(schema => schema.name)).not.toContain('subagent')
      const guidance = async (agent: Agent) => (await ctx.systemPrompt.assemble(assembleContextFor(agent)))
        .sections.find(section => section.name === 'tool:subagent')?.text
      expect(await guidance(subject.agent)).toBe('')
      expect(await guidance(peer.agent)).toContain('Start independent delegations with `subagent`')
      const denied = await callSubagent(ctx, args, { agent: subject.agent })
      expect(denied.isError).toBe(true)
      expect(denied.error?.info?.code).toBe('UNKNOWN_TOOL')
      expect(onStart).not.toHaveBeenCalled()
      expect(ctx.tools.getAll(peer.agent).map(schema => schema.name)).toContain('subagent')
      expect((await callSubagent(ctx, args, { agent: peer.agent })).isError).not.toBe(true)
      expect(onStart).toHaveBeenCalledTimes(1)
      if (removeRestriction !== undefined) {
        removeRestriction()
        expect(ctx.tools.getAll(subject.agent).map(schema => schema.name)).toContain('subagent')
        expect(await guidance(subject.agent)).toContain('Start independent delegations with `subagent`')
      }
    },
  )

  it('switches to a preset with a missing child reference and retries delegation after declaration', async () => {
    const { ctx } = await setup({})
    await ctx.loader.root.update([])
    await mountSpawn(ctx, 'spawn')
    await ctx.agentPresets.register({
      id: 'pending-reference',
      plugins: [{ name: 'cordis:subagentTool', config: {
        provider: 'spawn', agentPreset: 'later',
      } }],
    })
    const lease = await ctx.agentPresets.acquireScope('pending-reference')
    const definition = ctx.tools.get('subagent', lease.key)
    expect(definition).toBeDefined()
    await lease[Symbol.asyncDispose]()
    const handle = await ctx.agents.create({
      sessionId: brandString<SessionId>('retry-preset'),
      agentOptions: { provider: 'mock', model: 'mock' },
      setup: async (agentCtx) => { await ctx.agentPresets.mount(agentCtx, 'writer') },
    })
    await ctx.agentPresets.select(handle.agent, 'pending-reference')
    expect(ctx.tools.get('subagent', handle.agent)).toBe(definition)
    expect(ctx.agentPresets.presetForSession(handle.agent.session)).toBe('pending-reference')
    const failed = await callSubagent(ctx, args, { agent: handle.agent })
    expect(failed.isError).toBe(true)
    expect(text(failed)).toContain('Unknown agent preset: later')
    expect(failed.error?.info).toEqual({ name: 'RemoteError', code: 'agent-preset/not-found' })

    await ctx.agentPresets.register({ id: 'later', plugins: [] })
    ctx.llm.registerAdapter(['mock'], new MockAdapter([textResponse('reviewed')]))
    // Completion notices must not consume the response scripted for the child.
    ctx.on('agent/pre-step', async ({ agent }, next) => agent === handle.agent ? { kind: 'reject' } : next())
    const retried = await callSubagent(ctx, args, { agent: handle.agent })
    expect(retried.isError).not.toBe(true)
    expect(text(retried)).toContain('started subagent')
    await ctx.subagents.waitForTreeWork(handle.agent)
    expect(ctx.tools.get('subagent', handle.agent)).toBe(definition)
  })
})
