/**
 * Single source for request parameters: headers and body saved by the host
 * service and by the models_route tool are consumed by the real llm-pi-ai
 * adapter and appear on the HTTP request received by a local mock server.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ModelsDevCatalog from '@deepseek-ai/dsh-models-dev'
import * as LlmPlus from '@deepseek-ai/dsh-llm-plus'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ProviderDraft } from '@deepseek-ai/dsh-models-dev/types'
import { routeFixture } from './route-fixture.ts'
import { assemble } from '../../../llm/llm-pi-ai/tests/assemble.ts'
import { closeMockServers, mockServer, textEvents } from '../../../llm/llm-pi-ai/tests/mock-server.ts'

const FIXTURE_URL = pathToFileURL(fileURLToPath(new URL('./fixtures/api.json', import.meta.url))).href

afterEach(async () => {
  await closeMockServers()
})

function draft(overrides: Partial<ProviderDraft> = {}): ProviderDraft {
  return {
    routeId: 'svc-route',
    displayName: 'Service Route',
    api: 'openai-completions',
    baseURL: '',
    apiKeyEnv: 'SERVICE_ROUTE_KEY',
    apiKey: 'sk-service-request-secret',
    headersText: '{"X-Service-Header":"service-value"}',
    bodyText: '{"service_body":{"source":"service"}}',
    modelMode: 'all',
    modelIds: [],
    ...overrides,
  }
}

describe('request parameter single source', () => {
  it('sends headers and body saved by the service and the tool through the real adapter', async () => {
    const server = await mockServer([{ events: textEvents }, { events: textEvents }])
    const fx = await routeFixture({ realAdapter: true })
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
    await fx.ctx.plugin(ModelsDevCatalog, ModelsDevCatalog.Config({
      sourceUrl: FIXTURE_URL,
      cachePath: join(fx.home, 'models-dev-cache.json'),
    }))
    await fx.ctx.modelsDev.whenReady()
    await fx.ctx.plugin(LlmPlus)
    await vi.waitFor(() => {
      expect(fx.ctx.piAiCatalogs.sources().get('models-dev')?.provider('deepseek')?.models.length).toBe(2)
    })
    const tool = registered[0]!

    const serviceReceipt = await fx.ctx.modelsDev.commitRouteBatch({
      deepseek: draft({ baseURL: server.url }),
    })
    expect(serviceReceipt.credentialRefs).toEqual(['SERVICE_ROUTE_KEY'])

    // The tool path cannot set a secret; create the reference through the
    // low-level credentials atom, then save the route through the tool.
    await fx.ctx.credentials.set('TOOL_ROUTE_KEY' as never, 'sk-tool-request-secret')
    const saved = JSON.parse(await tool.execute({
      action: 'save',
      drafts: {
        deepseek: draft({
          routeId: 'tool-route',
          displayName: 'Tool Route',
          baseURL: server.url,
          apiKeyEnv: 'TOOL_ROUTE_KEY',
          apiKey: '',
          headersText: '{"X-Tool-Header":"tool-value"}',
          bodyText: '{"tool_body":{"source":"tool"}}',
        }),
      },
    }, {} as never) as string) as { ok: boolean }
    expect(saved.ok).toBe(true)

    const serviceResult = await assemble(fx.ctx, {
      provider: 'svc-route', model: 'deepseek-v4-flash', messages: [],
    })
    expect(serviceResult.finish).toEqual({ kind: 'stop' })
    expect(server.headers[0]).toMatchObject({
      'x-service-header': 'service-value',
      authorization: 'Bearer sk-service-request-secret',
    })
    expect(server.requests[0]).toMatchObject({
      model: 'deepseek-v4-flash',
      service_body: { source: 'service' },
    })

    const toolResult = await assemble(fx.ctx, {
      provider: 'tool-route', model: 'deepseek-v4-flash', messages: [],
    })
    expect(toolResult.finish).toEqual({ kind: 'stop' })
    expect(server.headers[1]).toMatchObject({
      'x-tool-header': 'tool-value',
      authorization: 'Bearer sk-tool-request-secret',
    })
    expect(server.requests[1]).toMatchObject({
      model: 'deepseek-v4-flash',
      tool_body: { source: 'tool' },
    })
    // The removed extraParams location is not part of the service configuration.
    expect(ModelsDevCatalog.Config({ sourceUrl: FIXTURE_URL })).not.toHaveProperty('extraParams')
  })
})
