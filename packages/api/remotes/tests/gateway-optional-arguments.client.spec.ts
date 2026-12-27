import { Context } from '@deepseek-ai/cordis'
import { apply as applyGateway, inject as gatewayInject } from '@deepseek-ai/dsh-api-gateway/client'
import pluginManagerRemote from '@deepseek-ai/dsh-plugin-manager/remote'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { expect, it, onTestFinished, vi } from 'vitest'

interface PluginManagerRemote {
  setBundleEnabled(name: string, enabled: boolean, options?: { cascade?: boolean }): Promise<RemoteResult<unknown>>
  inspect(spec: string, options?: object, signal?: AbortSignal): Promise<RemoteResult<unknown>>
}

async function realGatewayBench() {
  const call = vi.fn(async (_channel: string, _endpoint: string, _payload: unknown, _signal?: AbortSignal) => ({
    ok: true as const,
    value: {},
  }))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  ctx.provide('typert', {
    remotes: { register: () => () => undefined },
  } as never)
  ctx.provide('connection', {
    interactions: 'answer',
    openWebSocket: () => { throw new Error('fixture uses no websocket') },
    isLoopback: true,
    generation: { getSnapshot: () => undefined, subscribe: () => () => {} },
    state: { getSnapshot: () => undefined, subscribe: () => () => {} },
    reconnect: () => {},
    rpc: {
      call,
      open: async function* () { throw new Error('fixture uses no stream') },
    },
    registerGenerationSource: () => () => {},
    start: () => ({ stop: () => {} }),
  } as never)
  await ctx.plugin({ inject: gatewayInject, apply: applyGateway })
  const dispose = await ctx.remote.$mount(pluginManagerRemote)
  onTestFinished(dispose)
  return { ctx, call }
}

it('mounts the generated plugin-manager descriptors and accepts omitted optional arguments through the real gateway client', async () => {
  const { ctx, call } = await realGatewayBench()
  const pluginManager = Reflect.get(ctx.remote, 'pluginManager') as PluginManagerRemote
  const descriptor = pluginManagerRemote.descriptors.find(item => item.id.endsWith('#pluginManager/setBundleEnabled'))
  expect(descriptor?.parameters.map(parameter => parameter.acceptsUndefined)).toEqual([undefined, undefined, true])

  const connectors = '@deepseek-ai/dsh-client-ui-connectors'
  await expect(pluginManager.setBundleEnabled(connectors, true)).resolves.toEqual({ ok: true, value: {} })
  expect(call).toHaveBeenLastCalledWith(
    '/api',
    'pluginManager/setBundleEnabled',
    { args: { name: connectors, enabled: true } },
    expect.any(AbortSignal),
  )
  await pluginManager.setBundleEnabled(connectors, false)
  expect(call).toHaveBeenLastCalledWith(
    '/api',
    'pluginManager/setBundleEnabled',
    { args: { name: connectors, enabled: false } },
    expect.any(AbortSignal),
  )
  await pluginManager.setBundleEnabled(connectors, false, { cascade: true })
  expect(call).toHaveBeenLastCalledWith(
    '/api',
    'pluginManager/setBundleEnabled',
    { args: { name: connectors, enabled: false, options: { cascade: true } } },
    expect.any(AbortSignal),
  )
  await pluginManager.setBundleEnabled(connectors, true, undefined)
  expect(call).toHaveBeenLastCalledWith(
    '/api',
    'pluginManager/setBundleEnabled',
    { args: { name: connectors, enabled: true } },
    expect.any(AbortSignal),
  )

  const before = call.mock.calls.length
  const setBundleEnabled = pluginManager.setBundleEnabled.bind(pluginManager)
  await expect(Reflect.apply(setBundleEnabled, pluginManager, [connectors]))
    .rejects.toThrow('client api: pluginManager/setBundleEnabled expected 2 to 3 argument(s), got 1')
  await expect(Reflect.apply(setBundleEnabled, pluginManager, [connectors, true, undefined, undefined]))
    .rejects.toThrow('client api: pluginManager/setBundleEnabled expected 2 to 3 argument(s), got 4')
  expect(call).toHaveBeenCalledTimes(before)
})

it('keeps the generated cancellation signal compatible with an omitted optional tail', async () => {
  const { ctx, call } = await realGatewayBench()
  const pluginManager = Reflect.get(ctx.remote, 'pluginManager') as PluginManagerRemote
  const descriptor = pluginManagerRemote.descriptors.find(item => item.id.endsWith('#pluginManager/inspect'))
  expect(descriptor?.parameters.map(parameter => parameter.acceptsUndefined)).toEqual([undefined, true])
  expect(descriptor?.cancellation).toEqual({ parameter: 'signal' })

  await pluginManager.inspect('dsh-fixture')
  expect(call).toHaveBeenLastCalledWith(
    '/api',
    'pluginManager/inspect',
    { args: { spec: 'dsh-fixture' } },
    expect.any(AbortSignal),
  )
  const abort = new AbortController()
  await pluginManager.inspect('dsh-fixture', undefined, abort.signal)
  const carried = call.mock.calls.at(-1)?.[3] as AbortSignal
  expect(carried.aborted).toBe(false)
  abort.abort()
  expect(carried.aborted).toBe(true)
  expect(call).toHaveBeenLastCalledWith(
    '/api',
    'pluginManager/inspect',
    { args: { spec: 'dsh-fixture' } },
    expect.any(AbortSignal),
  )
  await pluginManager.inspect('dsh-fixture', { registry: null }, new AbortController().signal)
  expect(call).toHaveBeenLastCalledWith(
    '/api',
    'pluginManager/inspect',
    { args: { spec: 'dsh-fixture', options: { registry: null } } },
    expect.any(AbortSignal),
  )
  const before = call.mock.calls.length
  const inspect = pluginManager.inspect.bind(pluginManager)
  await expect(Reflect.apply(inspect, pluginManager, []))
    .rejects.toThrow('client api: pluginManager/inspect expected 1 to 2 business argument(s) plus an optional AbortSignal, got 0')
  expect(call).toHaveBeenCalledTimes(before)
})
