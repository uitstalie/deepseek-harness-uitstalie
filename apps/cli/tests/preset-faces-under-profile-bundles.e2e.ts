/**
 * Every shipped preset mounts under the profile bundle selection a new profile
 * actually gets.
 *
 * `verify-wire-faces` mounts the tool packages itself, and `verify-preset-faces`
 * reconciles a catalog, so a preset that names a tool only an optional bundle
 * registers passes both while the shipped Loader refuses it: the preset rows
 * activate while the web-app layer applies, and the session-search layer that
 * owns the tool applies later. This case boots the shipped Web bundle list
 * through the real Loader and mounts the four derived faces on it.
 *
 * Driver-only e2e; run with
 * `pnpm exec vitest run --config vitest.e2e.config.ts apps/cli/tests/preset-faces-under-profile-bundles.e2e.ts`.
 */
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { assembleContextFor } from '@deepseek-ai/dsh-agent'
import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import type { ProfileContext } from '@deepseek-ai/dsh-app-boot'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage, LlmAdapter, type GenerateOptions, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished } from 'vitest'

const root = fileURLToPath(new URL('../../..', import.meta.url))
const installAnchor = join(root, 'apps/cli/package.json')

/** Only the external model is scripted; every tool and preset row is shipped code. */
class ScriptedModel extends LlmAdapter {
  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model })
  }

  override async * stream(_request: GenerateOptions): AsyncIterable<StreamChunk> {
    throw new Error('scripted model: no turn runs in this case')
  }
}

/** Records each model request and answers one text step. */
class ChatFaceModel extends LlmAdapter {
  readonly requests: GenerateOptions[] = []

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model })
  }

  override async * stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(request)
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Ready.' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

describe.skipIf(!existsSync(join(root, 'apps/cli/lib/bin.js')))('Presets under the shipped profile bundles', { retry: 0 }, () => {
  let ctx: Context
  let temporary: string
  let workspace: string
  const handles = new Set<AgentHandle>()
  let originalEnvironment: Record<string, string | undefined> = {}

  beforeAll(async () => {
    temporary = await mkdtemp(join(tmpdir(), 'dsh-preset-bundles-'))
    workspace = join(temporary, 'workspace')
    await mkdir(workspace)
    const home = join(temporary, 'home')
    const values = {
      DSH_HOME: home, DSH_AGENTS_HOME: join(temporary, 'agents'), DSH_BUNDLED_SKILL_DIR: join(temporary, 'skills'),
      DSH_TELEMETRY_DISABLED: '1', TMUX: '', TMUX_PANE: '',
    }
    originalEnvironment = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]))
    Object.assign(process.env, values)
    const require = createRequire(import.meta.url)
    const app = require(join(root, 'packages/boot/app-boot/lib/index.js')) as typeof import('@deepseek-ai/dsh-app-boot')
    const cmdline = require(join(root, 'packages/boot/cmdline/lib/index.js')) as typeof import('@deepseek-ai/dsh-cmdline')
    const official = require(join(root, 'packages/util/official-bundles/lib/index.js')) as
      { PROFILE_TEMPLATES: Record<string, { bundles: readonly string[] }> }
    const directory = join(home, 'profiles', 'web')
    // The shipped default list, which selects the session-search bundle.
    app.initProfile(directory, official.PROFILE_TEMPLATES.web!.bundles)
    await writeFile(join(directory, 'cordis.yml'), '[]\n')
    await writeFile(join(directory, 'cordis.patch.yml'), JSON.stringify([
      { id: 'agent-default-model', config: { provider: 'preset-test', model: 'scripted' } },
      { id: 'web', config: { fetchProvider: 'http', searchProvider: 'deepseek-official' } },
      { id: 'web-search-deepseek', config: { apiKey: 'test-web-search-key' } },
    ]))
    const profile = app.loadProfileDirectory('preset-test', directory, installAnchor)
    const profileContext: ProfileContext = {
      name: 'web', dir: directory, patchPath: profile.patchPath, installAnchor, cwd: workspace, home,
      startedBundles: profile.layers.map(layer => layer.packageName), overlayPaths: [], telemetryDisabledEnv: '1',
    }
    const resolution = await app.createRuntimeResolution({ installAnchor, home, profile })
    const listeners = new Set<() => void>()
    let ready = false
    ctx = await app.boot('preset-test', join(directory, 'cordis.yml'), app.readProfilePatches('preset-test', profileContext), async (owner) => {
      owner.provide('profileContext', profileContext)
      owner.provide('appReady', { onReady: (listener) => {
        if (ready) { listener(); return () => {} }
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      } })
      await owner.plugin(app.PluginPackages, { resolution })
      cmdline.provideCmdline(owner, { args: ['--no-open', '--port', '0'], exit: (code) => { throw new Error(`Web command exited ${String(code)}`) } })
    })
    ready = true
    for (const listener of listeners) listener()
    listeners.clear()
    ctx.llm.registerAdapter(['preset-test'], new ScriptedModel())
  }, 120_000)

  afterEach(async () => {
    for (const handle of handles) await handle.dispose()
    handles.clear()
  }, 60_000)

  afterAll(async () => {
    try {
      await ctx?.fiber.dispose()
    } finally {
      for (const [key, value] of Object.entries(originalEnvironment)) {
        if (value === undefined) Reflect.deleteProperty(process.env, key)
        else process.env[key] = value
      }
      if (temporary !== undefined) await rm(temporary, { recursive: true, force: true })
    }
  }, 60_000)

  /** Mount one shipped preset the way the application does: through the Agent's setup hook. */
  async function mount(preset: string): Promise<Agent> {
    const handle = await ctx.agents.create({
      sessionId: brandString<SessionId>(`preset-${preset}-${String(Date.now())}`), meta: { cwd: workspace, agentPreset: preset },
      agentOptions: { provider: 'preset-test', model: 'scripted' },
      setup: scoped => ctx.agentPresets.mount(scoped, preset).then(() => undefined),
    })
    handles.add(handle)
    return handle.agent
  }

  /** Tool names one Agent's next step can call. */
  const names = (owner: Agent): string[] => ctx.tools.getAll(owner).map(tool => tool.name).sort()

  /** Reload one preset declaration so its next mount reads the current feature service. */
  const remountPreset = async (presetId: string): Promise<void> => {
    const presetEntry = [...ctx.loader.entries()].find(entry =>
      entry.options.name === '@deepseek-ai/dsh-agent-preset'
      && (entry.options.config as { id?: string } | undefined)?.id === presetId)
    if (presetEntry === undefined) throw new Error(`expected the ${presetId} preset declaration entry`)
    await presetEntry.update({ disabled: true })
    await presetEntry.update({ disabled: false })
    await ctx.loader.await()
  }

  it('mounts every derived face on the shipped bundle selection', async () => {
    for (const preset of ['actor', 'commander', 'reviewer', 'subagent-slim']) {
      const owner = await mount(preset)
      const face = names(owner)
      expect(face.length, `${preset} mounts with a non-empty face`).toBeGreaterThan(0)
      if (preset === 'subagent-slim') expect(face).not.toContain('session_event_read')
      else expect(face).toContain('session_event_read')
    }
  }, 120_000)

  it('keeps the intent contract tools callable on the commander face', async () => {
    const owner = await mount('commander')
    const face = names(owner)
    expect(face).toEqual(expect.arrayContaining(['intent_check', 'intent_heuristic']))
    const schemas = ctx.tools.schemas(owner)
    for (const name of ['workspace_index', 'workspace_records']) {
      const schema = schemas.find(entry => entry.name === name)
      expect(schema, name).toBeDefined()
      expect(schema?.deferLoading, name).toBeUndefined()
    }
    const assembly = await ctx.systemPrompt.assemble({ scope: owner })
    const section = assembly.sections.find(entry => entry.name === 'harness:intent-contract')
    expect(section?.text).toContain('intent_check')
    expect(section?.text).toContain('intent_heuristic')
  }, 120_000)

  it('gives chat only its tool-face allow list plus the always-visible baseline toggled by feature.alwaysVisibleTools', async () => {
    const adapter = new ChatFaceModel()
    const unregister = ctx.llm.registerAdapter(['chat-face'], adapter)
    onTestFinished(unregister)
    const featureEntry = [...ctx.loader.entries()].find(entry =>
      entry.options.name === '@deepseek-ai/dsh-feature')
    if (featureEntry === undefined) throw new Error('expected the feature Loader entry')
    const hostTool = defineContentToolFixture({
      name: 'host_probe', description: 'Host probe', parameters: {},
      execute: async () => [],
    })
    const removeHostTool = ctx.tools.register(hostTool)
    onTestFinished(removeHostTool)

    const requestTools = async (id: string): Promise<string[]> => {
      adapter.requests.length = 0
      const handle = await ctx.agents.create({
        sessionId: brandString<SessionId>(id),
        meta: { cwd: workspace, agentPreset: 'chat' },
        agentOptions: { provider: 'chat-face', model: 'chat-face' },
        setup: scoped => ctx.agentPresets.mount(scoped, 'chat').then(() => undefined),
      })
      try {
        handle.agent.ctx.tools.register({ ...hostTool, name: 'agent_probe', description: 'Agent probe' })
        handle.agent.followup(createUserMessage({
          content: [{ type: 'text', text: 'Reply with Ready.' }],
          source: { kind: 'user' },
        }))
        await handle.agent.whenIdle()
        const request = adapter.requests.find(candidate => candidate.purpose === undefined)
        if (request === undefined) throw new Error(`${id} issued no model request`)
        const names = request.tools?.map(tool => tool.name) ?? []
        expect(handle.agent.session.requestHeader()?.tools?.map(tool => tool.name)).toEqual(names)
        return names
      } finally {
        await handle.dispose()
      }
    }

    try {
      expect(await requestTools('chat-face-enabled')).toEqual([
        'web_fetch', 'web_search', 'workspace_message_edit', 'workspace_message_retract',
        'workspace_message_send', 'writing_lint',
      ])
      await featureEntry.update({
        config: { ...(featureEntry.options.config as Record<string, unknown>), alwaysVisibleTools: false },
      })
      await ctx.loader.await()
      await remountPreset('chat')
      expect(await requestTools('chat-face-disabled')).toEqual(['web_fetch', 'web_search'])
    } finally {
      await featureEntry.update({
        config: { ...(featureEntry.options.config as Record<string, unknown>), alwaysVisibleTools: true },
      })
      await ctx.loader.await()
      await remountPreset('chat')
    }
  }, 120_000)

  it('mounts cordis, standard, commander, and allround with omitted preset selection for both subagentPresetDefault values', async () => {
    const featureEntry = [...ctx.loader.entries()].find(entry =>
      entry.options.name === '@deepseek-ai/dsh-feature')
    if (featureEntry === undefined) throw new Error('expected the feature Loader entry')
    const presets = ['cordis', 'standard', 'commander', 'allround'] as const
    const inspect = async (preset: string, suffix: string) => {
      const handle = await ctx.agents.create({
        sessionId: brandString<SessionId>(`f4-${preset}-${suffix}`),
        meta: { cwd: workspace, agentPreset: preset },
        agentOptions: { provider: 'preset-test', model: 'scripted' },
        setup: scoped => ctx.agentPresets.mount(scoped, preset).then(() => undefined),
      })
      try {
        const schema = ctx.tools.getAll(handle.agent).find(tool => tool.name === 'subagent')
        expect(schema, preset).toBeDefined()
        const properties = schema?.parameters.properties
        return typeof properties === 'object' && properties !== null
          && Object.hasOwn(properties, 'agent_preset')
      } finally {
        await handle.dispose()
      }
    }

    try {
      for (const preset of presets) {
        expect(await inspect(preset, 'enabled'), preset).toBe(false)
      }
      await featureEntry.update({
        config: { ...(featureEntry.options.config as Record<string, unknown>), subagentPresetDefault: false },
      })
      await ctx.loader.await()
      for (const preset of presets) await remountPreset(preset)
      for (const preset of presets) {
        expect(await inspect(preset, 'disabled'), preset).toBe(false)
      }
    } finally {
      await featureEntry.update({
        config: { ...(featureEntry.options.config as Record<string, unknown>), subagentPresetDefault: true },
      })
      await ctx.loader.await()
      for (const preset of presets) await remountPreset(preset)
    }
  }, 120_000)

  it('replays feature.compactionWholeTurnUnload through the profile Loader and rejects an illegal dependency combination', async () => {
    const featureEntry = [...ctx.loader.entries()].find(entry =>
      entry.options.name === '@deepseek-ai/dsh-feature')
    if (featureEntry === undefined) throw new Error('expected the feature Loader entry')
    const original = { ...(featureEntry.options.config as Record<string, unknown>) }
    const read = (): { isEnabled(name: string): boolean } | undefined => ctx.get('feature')
    const invalidMessage = new RegExp(
      'feature\\.compactionWholeTurnUnload is enabled but requires feature\\.compactionUnload '
      + 'and feature\\.workspaceDecisionSeam.*disable feature\\.compactionWholeTurnUnload',
    )

    expect(read()?.isEnabled('compactionWholeTurnUnload')).toBe(true)
    try {
      await featureEntry.update({ config: { ...original, compactionWholeTurnUnload: false } })
      await ctx.loader.await()
      expect(read()?.isEnabled('compactionWholeTurnUnload')).toBe(false)
      await expect(featureEntry.update({
        config: { ...original, compactionWholeTurnUnload: true, compactionUnload: false },
      })).rejects.toThrow(invalidMessage)
    } finally {
      await featureEntry.update({ config: original })
      await ctx.loader.await()
    }
    expect(read()?.isEnabled('compactionWholeTurnUnload')).toBe(true)
  }, 120_000)

  it('reads the live preset projection for seat variables and tools after a pre-turn select', async () => {
    const create = async (id: string, header: string | undefined, mounted: string): Promise<Agent> => {
      const handle = await ctx.agents.create({
        sessionId: brandString<SessionId>(id),
        meta: { cwd: workspace, ...(header === undefined ? {} : { agentPreset: header }) },
        agentOptions: { provider: 'preset-test', model: 'scripted' },
        setup: scoped => ctx.agentPresets.mount(scoped, mounted).then(() => undefined),
      })
      handles.add(handle)
      return handle.agent
    }
    const face = (agent: Agent): string[] => ctx.tools.getAll(agent).map(tool => tool.name).sort()
    const seat = async (agent: Agent): Promise<string | undefined> =>
      (await ctx.systemPrompt.assemble(assembleContextFor(agent))).variables.seat

    const directStandard = await create('f5-direct-standard', 'standard', 'standard')
    const directCordis = await create('f5-direct-cordis', 'cordis', 'cordis')
    const forward = await create('f5-forward', 'standard', 'standard')
    await ctx.agentPresets.select(forward, 'cordis')
    expect(await seat(forward)).toBe('general-purpose')
    expect(face(forward)).toEqual(face(directCordis))

    const backward = await create('f5-backward', 'cordis', 'cordis')
    await ctx.agentPresets.select(backward, 'standard')
    expect(await seat(backward)).toBe('standard')
    expect(face(backward)).toEqual(face(directStandard))

    const adapter = new ChatFaceModel()
    const unregister = ctx.llm.registerAdapter(['f5-face'], adapter)
    onTestFinished(unregister)
    const headerless = await ctx.agents.create({
      sessionId: brandString<SessionId>('f5-headerless'),
      meta: { cwd: workspace },
      agentOptions: { provider: 'f5-face', model: 'f5-face' },
      setup: scoped => ctx.agentPresets.mount(scoped, 'standard').then(() => undefined),
    })
    handles.add(headerless)
    headerless.agent.followup(createUserMessage({
      content: [{ type: 'text', text: 'Reply with Ready.' }],
      source: { kind: 'user' },
    }))
    await headerless.agent.whenIdle()
    const recorded = headerless.agent.session.snapshotEvents().find(event => event.type === 'agent-preset/selected')
    expect(recorded?.data).toEqual({ agentPreset: 'standard' })
    expect(await seat(headerless.agent)).toBe('standard')
  }, 120_000)
})
