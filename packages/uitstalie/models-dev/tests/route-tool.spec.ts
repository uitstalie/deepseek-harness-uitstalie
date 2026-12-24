/** The models_route agent tool registered by models-dev calls the same host service and never accepts a logged secret. */
import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ModelsDevCatalog from '@deepseek-ai/dsh-models-dev'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ProviderDraft } from '@deepseek-ai/dsh-models-dev/types'
import { routeFixture } from './route-fixture.ts'

const FIXTURE_URL = pathToFileURL(fileURLToPath(new URL('./fixtures/api.json', import.meta.url))).href

async function mountWithTools() {
  const fx = await routeFixture()
  const registered: ToolDefinition[] = []
  fx.ctx.provide('tools', {
    register: (tool: ToolDefinition) => {
      registered.push(tool)
      return () => {
        const index = registered.indexOf(tool)
        if (index >= 0) registered.splice(index, 1)
      }
    },
  } as never)
  const fiber = await fx.ctx.plugin(ModelsDevCatalog, ModelsDevCatalog.Config({
    sourceUrl: FIXTURE_URL,
    cachePath: join(fx.home, 'models-dev-cache.json'),
  }))
  await fx.ctx.modelsDev.whenReady()
  const tool = registered[0]!
  return { ...fx, catalog: fx.ctx.modelsDev, registered, tool, fiber }
}

type ToolReply = {
  ok: boolean
  result?: unknown
  error?: { code: string; message: string; details?: unknown }
}

async function call(tool: ToolDefinition, args: unknown): Promise<ToolReply> {
  return JSON.parse(await tool.execute(args, {} as never) as string) as ToolReply
}

function draft(overrides: Partial<ProviderDraft> = {}): ProviderDraft {
  return {
    routeId: 'tool-route',
    displayName: 'Tool Route',
    api: 'openai-completions',
    baseURL: 'https://api.deepseek.com',
    apiKeyEnv: 'TOOL_ROUTE_KEY',
    apiKey: '',
    headersText: '{"X-Tool":"yes"}',
    bodyText: '{"tool_body":1}',
    modelMode: 'all',
    modelIds: [],
    ...overrides,
  }
}

describe('models_route tool', () => {
  it('registers on the host tool registry and completes catalog query, default draft, preview, and save', async () => {
    const fx = await mountWithTools()
    expect(fx.registered.map(tool => tool.name)).toEqual(['models_route'])

    const providers = await call(fx.tool, { action: 'list_providers' })
    expect(providers.ok).toBe(true)
    expect((providers.result as { id: string }[]).map(provider => provider.id)).toContain('deepseek')
    const models = await call(fx.tool, { action: 'list_models', providerId: 'deepseek' })
    expect((models.result as { id: string }[]).map(model => model.id)).toEqual(['deepseek-v4-flash', 'deepseek-v4-pro'])

    const defaults = await call(fx.tool, { action: 'default_draft', providerId: 'deepseek' })
    expect(defaults.ok).toBe(true)
    const defaultDraft = defaults.result as ProviderDraft
    expect(defaultDraft).toMatchObject({
      routeId: 'deepseek', displayName: 'DeepSeek', api: 'openai-completions',
      baseURL: 'https://api.deepseek.com', apiKeyEnv: 'DEEPSEEK_API_KEY',
    })
    const edited = { ...defaultDraft, routeId: 'tool-route', headersText: '{"X-Tool":"yes"}', bodyText: '{"tool_body":1}' }

    const beforeRevision = fx.ctx.settings.describe().find(row => String(row.ns) === 'llm-pi-ai')!.revision
    const preview = await call(fx.tool, { action: 'preview', drafts: { deepseek: edited } })
    expect(preview.ok).toBe(true)
    expect((preview.result as { expectedRevision: number }).expectedRevision).toBe(beforeRevision)
    expect((preview.result as { routes: Record<string, unknown> }).routes['tool-route']).toMatchObject({
      api: 'openai-completions', catalog: 'models-dev:deepseek', headers: { 'X-Tool': 'yes' }, body: { tool_body: 1 },
    })
    expect(fx.ctx.settings.describe().find(row => String(row.ns) === 'llm-pi-ai')!.revision).toBe(beforeRevision)

    const validated = await call(fx.tool, { action: 'validate', drafts: { deepseek: edited } })
    expect(validated.ok).toBe(true)

    const saved = await call(fx.tool, { action: 'save', drafts: { deepseek: edited } })
    expect(saved.ok).toBe(true)
    expect(saved.result).toMatchObject({ routeIds: ['tool-route'], credentialRefs: [] })
    const descriptor = fx.ctx.settings.describe().find(row => String(row.ns) === 'llm-pi-ai')!
    expect((descriptor.value as { providers: Record<string, unknown> }).providers['tool-route']).toMatchObject({
      api: 'openai-completions', catalog: 'models-dev:deepseek', apiKeyEnv: 'DEEPSEEK_API_KEY',
    })
  })

  it('reports invalid drafts as structured field issues with zero writes', async () => {
    const fx = await mountWithTools()
    const current = () => {
      const descriptor = fx.ctx.settings.describe().find(row => String(row.ns) === 'llm-pi-ai')!
      return { revision: descriptor.revision, user: descriptor.user, value: descriptor.value }
    }
    const before = current()
    const result = await call(fx.tool, {
      action: 'save',
      drafts: {
        deepseek: draft({ routeId: '', api: 'bad-protocol' as never, headersText: '{bad' }),
      },
    })
    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('modelsDev/route-invalid')
    const issues = (result.error?.details as { issues: { field: string; code: string }[] }).issues
    expect(issues.map(issue => issue.field)).toEqual(expect.arrayContaining(['routeId', 'api', 'headers']))
    expect(current()).toEqual(before)
  })

  it('refuses a one-time apiKey passed through tool arguments because tool calls are logged', async () => {
    const fx = await mountWithTools()
    const secret = 'sk-tool-argument-secret-123456'
    const result = await call(fx.tool, {
      action: 'save',
      drafts: { deepseek: draft({ apiKey: secret, apiKeyEnv: 'TOOL_SECRET_KEY' }) },
    })
    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('modelsDev/api-key-not-accepted')
    expect(JSON.stringify(result)).not.toContain(secret)
    const descriptor = fx.ctx.settings.describe().find(row => String(row.ns) === 'llm-pi-ai')!
    expect((descriptor.value as { providers: Record<string, unknown> }).providers).toEqual({})
    await expect(fx.ctx.credentials.resolve('TOOL_SECRET_KEY' as never)).resolves.toBeUndefined()
  })

  it('withdraws the tool registration with the models-dev fiber', async () => {
    const fx = await mountWithTools()
    await fx.fiber.dispose()
    expect(fx.registered).toEqual([])
  })
})
