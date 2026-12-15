/** The models.dev catalog extension registers a pi-ai catalog source and keeps it current. */
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import ModelsDevCatalog from '@deepseek-ai/dsh-models-dev'
import * as PiAi from '@deepseek-ai/dsh-llm-pi-ai'
import * as LlmPlus from '../src/index.ts'
import { apply, reasoningEffortsOf } from '../src/api.ts'

const FIXTURE = fileURLToPath(new URL('../../models-dev/tests/fixtures/api.json', import.meta.url))

const cleanup: string[] = []
afterEach(async () => {
  for (const path of cleanup.splice(0)) await rm(path, { recursive: true, force: true })
})

describe('models.dev reasoning mapping', () => {
  it('maps toggle and effort options to pi-ai reasoning declarations', () => {
    const model = { id: 'm', reasoning: true, reasoning_options: [] }
    expect(reasoningEffortsOf(model, { reasoningToggle: true, reasoningEfforts: ['off', 'low', 'high', 'low'] }))
      .toEqual({ off: null, low: 'low', high: 'high' })
    expect(reasoningEffortsOf(model, { reasoningEfforts: ['none', 'max'] }))
      .toEqual({ off: null, max: 'max' })
    expect(reasoningEffortsOf(model, { reasoningToggle: true, reasoningEfforts: ['default', 'unknown'] }))
      .toBeUndefined()
    expect(reasoningEffortsOf({ id: 'm', reasoning: false }, { reasoningEfforts: ['high'] })).toBe(false)
    expect(reasoningEffortsOf(model, {})).toBeUndefined()
  })
})

describe('extension source registration', () => {
  it('serves the fixture catalog through llm-pi-ai and follows catalog refreshes', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-llm-plus-'))
    cleanup.push(dir)
    const fixturePath = join(dir, 'api.json')
    await copyFile(FIXTURE, fixturePath)
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(PiAi, {
      providers: {
        'deepseek-catalog': {
          api: 'openai-completions',
          baseURL: 'https://api.deepseek.com',
          catalog: 'models-dev:deepseek',
        },
      },
    })
    await ctx.plugin(ModelsDevCatalog, ModelsDevCatalog.Config({
      sourceUrl: pathToFileURL(fixturePath).href,
      cachePath: join(dir, 'cache.json'),
    }))
    await ctx.modelsDev.whenReady()
    await ctx.plugin(LlmPlus, {})
    await vi.waitFor(() => {
      expect(ctx.piAiCatalogs.sources().get('models-dev')?.provider('deepseek')?.models.length).toBe(2)
    })

    const source = ctx.piAiCatalogs.sources().get('models-dev')
    expect(source?.provider('unknown')).toBeUndefined()
    const models = await ctx.llm.listModels('deepseek-catalog')
    expect(models.map(model => model.id).sort()).toEqual(['deepseek-v4-flash', 'deepseek-v4-pro'])
    const flash = await ctx.llm.resolveModelInfo('deepseek-catalog', 'deepseek-v4-flash')
    expect(flash).toMatchObject({
      provider: 'deepseek-catalog',
      id: 'deepseek-v4-flash',
      name: 'DeepSeek V4 Flash',
      inputModalities: ['text'],
      context: { contextWindow: 1_000_000 },
      reasoning: {
        efforts: [
          { id: 'off', name: 'Off' },
          { id: 'low', name: 'Low' },
          { id: 'high', name: 'High' },
          { id: 'max', name: 'Max' },
        ],
      },
    })

    // A catalog refresh replaces the source and the referencing route follows it.
    const text = await readFile(fixturePath, 'utf8')
    const data = JSON.parse(text) as { deepseek: { models: Record<string, unknown> } }
    data.deepseek.models['deepseek-v4-lite'] = {
      id: 'deepseek-v4-lite',
      name: 'DeepSeek V4 Lite',
      modalities: { input: ['text', 'image', 'audio'], output: ['text'] },
      limit: { context: 32768, output: 4096 },
    }
    await writeFile(fixturePath, JSON.stringify(data))
    await ctx.modelsDev.refresh()
    await vi.waitFor(async () => {
      expect((await ctx.llm.listModels('deepseek-catalog')).map(model => model.id)).toContain('deepseek-v4-lite')
    })
    const lite = await ctx.llm.resolveModelInfo('deepseek-catalog', 'deepseek-v4-lite')
    expect(lite).toMatchObject({
      inputModalities: ['text', 'image'],
      context: { contextWindow: 32768 },
    })
    expect(lite).not.toHaveProperty('defaultMaxTokens')
  })

  it('registers an empty source when no catalog service is mounted', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(PiAi, {
      providers: {
        gateway: { api: 'openai-completions', baseURL: 'https://g.test', catalog: 'models-dev:notes' },
      },
    })
    await ctx.plugin(LlmPlus, {})
    expect(ctx.piAiCatalogs.sources().get('models-dev')?.provider('notes')).toBeUndefined()
    expect(ctx.llm.listConfigurableProviders().find(entry => entry.provider === 'gateway')?.error)
      .toContain('resolves no models')
  })

  it('refuses the legacy routes config with the migration location', () => {
    expect(() => { apply({} as never, { routes: {} } as never) })
      .toThrow(/moved to llm-pi-ai\.providers.*upgrade-guide/)
  })

  it('omits absent model fields and catalog providers, and logs a failed snapshot replacement', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(ModelsDevCatalog, ModelsDevCatalog.Config({
      sourceUrl: pathToFileURL(FIXTURE).href,
      cachePath: join(tmpdir(), 'dsh-llm-plus-skip.json'),
    }))
    await ctx.modelsDev.whenReady()
    const sourceFor = async (): Promise<{ provider: (id: string) => unknown }> => {
      const handle = { replace: vi.fn() }
      const fakeCtx = {
        piAiCatalogs: { register: vi.fn((_source: unknown) => handle) },
        inject: (_deps: string[], callback: (scoped: unknown) => void) => {
          callback({
            modelsDev: ctx.modelsDev,
            logger: { error: vi.fn() },
            on: () => () => {},
            effect: (run: () => (() => void)) => { run() },
          })
        },
      }
      apply(fakeCtx as never)
      await vi.waitFor(() => { expect(handle.replace).toHaveBeenCalledTimes(1) })
      return handle.replace.mock.calls[0]?.[0] as { provider: (id: string) => unknown }
    }
    const real = await sourceFor()
    expect(real.provider('unknown')).toBeUndefined()
    expect(real.provider('deepseek')).toBeTruthy()
    expect(real.provider('missing')).toBeUndefined()
    const partial = real.provider('partial') as { models: { id: string; name?: string; input?: string[] }[] }
    expect(partial.models).toEqual([{ id: 'good-model', contextWindow: 8192, maxTokens: 1024, input: ['text'] }])

    const spy = vi.spyOn(ctx.modelsDev, 'resolveModelDefaults').mockReturnValue({})
    const sparse = await sourceFor()
    expect(sparse.provider('partial')).toEqual({
      models: [{ id: 'good-model' }],
    })
    spy.mockReturnValue({ inputModalities: ['audio'] })
    const audioOnly = await sourceFor()
    expect(audioOnly.provider('partial')).toEqual({
      models: [{ id: 'good-model' }],
    })
    spy.mockRestore()
  })

  it('logs a failed snapshot replacement and skips a publish that settles after disposal', async () => {
    let resolveReady: (() => void) | undefined
    const ready = new Promise<void>((resolve) => { resolveReady = resolve })
    const handlers: (() => void)[] = []
    let cleanupEffect: (() => void) | undefined
    const off = vi.fn()
    const logger = { error: vi.fn() }
    const handle = { replace: vi.fn(() => { throw new Error('replace failed') }) }
    const fakeCtx = {
      piAiCatalogs: { register: vi.fn((_source: unknown) => handle) },
      inject: (_deps: string[], callback: (scoped: unknown) => void) => {
        callback({
          modelsDev: { whenReady: () => ready, getProvider: () => undefined },
          logger,
          on: (_event: string, handler: () => void) => {
            handlers.push(handler)
            return off
          },
          effect: (run: () => (() => void)) => { cleanupEffect = run() },
        })
      },
    }
    apply(fakeCtx as never)
    handlers[0]?.()
    expect(logger.error).toHaveBeenCalledTimes(2)
    cleanupEffect?.()
    expect(off).toHaveBeenCalledTimes(1)
    resolveReady?.()
    await Promise.resolve()
    expect(handle.replace).toHaveBeenCalledTimes(1)
  })
})
