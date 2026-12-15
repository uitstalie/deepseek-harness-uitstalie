import { expect, test, vi } from 'vitest'
import { createMessage, createUserMessage, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type { JsonValue } from '@deepseek-ai/dsh-models-dev'
import { resolveRoutes } from '../src/config.ts'
import { BaseTranslator, mapFinishReason, readReplayEnvelope, type PlusReplayEnvelope } from '../src/protocol.ts'
import { openAiCompletions } from '../src/protocols/openai-completions.ts'
import { clampBudget, discoverModels, getJson, imagePlaceholder, parseJsonObject, validateEffort } from '../src/protocols/shared.ts'
import { parseSse, type SseEvent } from '../src/sse.ts'

const IMAGE_REF = { attachmentId: 'sha256:abc123', mediaType: 'image/png', bytes: 9, width: 3, height: 3 } as never

function jsonArray(value: JsonValue | undefined): JsonValue[] {
  if (!Array.isArray(value)) throw new Error('expected a JSON array')
  return value
}

function jsonObject(value: JsonValue | undefined): Record<string, JsonValue> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('expected a JSON object')
  return value
}

class ProbeTranslator extends BaseTranslator {
  constructor() {
    super('probe')
  }

  push(): StreamChunk[] {
    return []
  }

  open(type: 'text' | 'reasoning' | 'tool-call', fixedIndex?: number) {
    return this.openBlock(type, fixedIndex)
  }

  at(index: number) {
    return this.blockAt(index)
  }

  delta(index: number, type: 'text' | 'reasoning', text: string): StreamChunk[] {
    return this.appendDelta(index, type, text)
  }

  lazy(type: 'text' | 'reasoning', text: string) {
    return this.appendLazy(type, text)
  }

  close(index: number): StreamChunk[] {
    return this.closeBlock(index)
  }

  meta(index: number, meta: Record<string, string>): void {
    this.setBlockMeta(index, meta)
  }

  finish(reason?: string): StreamChunk[] {
    return this.terminate(reason)
  }

  defer(reason?: string): StreamChunk[] {
    return this.deferTerminate(reason)
  }
}

async function collectSse(text: string): Promise<SseEvent[]> {
  const body = new Response(text).body
  if (body === null) throw new Error('response without a body')
  const events: SseEvent[] = []
  for await (const event of parseSse(body)) events.push(event)
  return events
}

test('resolveRoutes rejects malformed route tables and fills documented defaults', () => {
  expect(() => resolveRoutes(null as never)).toThrow('routes must be an object keyed by route id')
  expect(() => resolveRoutes([] as never)).toThrow('routes must be an object keyed by route id')
  expect(() => resolveRoutes('routes' as never)).toThrow('routes must be an object keyed by route id')
  expect(() => resolveRoutes({ broken: null } as never)).toThrow('route "broken" must be an object')
  expect(() => resolveRoutes({ broken: { protocol: 'unknown' } } as never)).toThrow('unknown protocol')
  expect(() => resolveRoutes({ broken: { protocol: 'openai-completions', models: 'none' } } as never)).toThrow('models must be an array')
  expect(() => resolveRoutes({ broken: { protocol: 'openai-completions', models: [{ id: '' }] } } as never)).toThrow('non-empty string id')
  expect(() => resolveRoutes({ broken: { protocol: 'openai-completions', oauth: 'other' } } as never)).toThrow('unknown oauth flow')

  const routes = resolveRoutes({
    defaulted: { protocol: 'gemini', oauth: 'xai', models: [], defaultMaxTokens: 256 },
    declared: { protocol: 'openai-completions', baseURL: 'http://x/v1', models: [{ id: 'm', name: 'M' }] },
  } as never)
  const defaulted = routes[0]
  expect(defaulted).toMatchObject({
    id: 'defaulted',
    protocol: 'gemini',
    displayName: 'defaulted',
    baseURL: 'https://generativelanguage.googleapis.com',
    oauth: 'xai',
    defaultMaxTokens: 256,
  })
  expect(defaulted?.models).toBeUndefined()
  expect(defaulted?.apiKeyRef).toBeUndefined()
  expect(routes[1]?.models).toEqual([{ id: 'm', name: 'M' }])
})

test('resolveRoutes accepts every validation branch for valid models and headers', () => {
  const [resolved] = resolveRoutes({
    declared: {
      protocol: 'openai-completions',
      baseURL: 'http://x/v1',
      apiKeyRef: 'KEY',
      models: [{ id: 'm' }],
      headers: { 'x-test': '1' },
      body: { stream: false },
    },
  } as never)
  expect(resolved).toMatchObject({ apiKeyRef: 'KEY', headers: { 'x-test': '1' }, body: { stream: false } })
})

test('BaseTranslator reports unopened blocks, opens implicit deltas, and merges replay metadata', () => {
  const probe = new ProbeTranslator()
  expect(() => probe.at(41)).toThrow('block 41 is not open')
  expect(probe.close(9)).toEqual([])
  expect(probe.delta(5, 'text', 'hello')).toEqual([
    { type: 'block-start', index: 5, blockType: 'text' },
    { type: 'text-delta', index: 5, text: 'hello' },
  ])
  expect(probe.close(5)).toEqual([{ type: 'block-end', index: 5, block: { type: 'text', text: 'hello' } }])
  const first = probe.lazy('reasoning', 'a')
  const second = probe.lazy('reasoning', 'b')
  expect(first.chunks).toEqual([
    { type: 'block-start', index: 6, blockType: 'reasoning' },
    { type: 'reasoning-delta', index: 6, text: 'a' },
  ])
  expect(second.chunks).toEqual([{ type: 'reasoning-delta', index: 6, text: 'b' }])
  expect(probe.finish('tool_calls')).toEqual([
    { type: 'block-end', index: 6, block: { type: 'reasoning', text: 'ab' } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ])
  expect(probe.finish('stop')).toEqual([])
})

test('BaseTranslator sorts pending tool calls, synthesizes missing identity, and records metadata', () => {
  const probe = new ProbeTranslator()
  probe.open('tool-call', 2)
  probe.open('tool-call', 1)
  probe.meta(1, { signature: 's1' })
  probe.meta(1, { encrypted: 'e1', signature: 's2' })
  const chunks = probe.finish('tool_calls')
  expect(chunks[0]).toMatchObject({ type: 'block-end', index: 1, block: { type: 'tool-call', id: 'call_1', name: '' } })
  expect(chunks[1]).toMatchObject({ type: 'block-end', index: 2, block: { type: 'tool-call', id: 'call_2', name: '' } })
  expect(chunks[2]).toMatchObject({
    type: 'finish',
    replayState: { kind: 'llm-plus', protocol: 'probe', response: {}, blocks: [null, { signature: 's2', encrypted: 'e1' }] },
  })
  const deferred = new ProbeTranslator()
  deferred.open('text')
  expect(deferred.defer('stop')).toEqual([{ type: 'block-end', index: 0, block: { type: 'text', text: '' } }])
  expect(deferred.defer('stop')).toEqual([])
  expect(deferred.end()).toEqual([{ type: 'finish', reason: { kind: 'stop' } }])
  expect(deferred.end()).toEqual([])
})

test('mapFinishReason families and readReplayEnvelope validation', () => {
  expect(mapFinishReason('length').reason).toEqual({ kind: 'max-tokens' })
  expect(mapFinishReason('tool_use').reason).toEqual({ kind: 'tool-calls' })
  expect(mapFinishReason(null).reason).toEqual({ kind: 'stop' })
  expect(readReplayEnvelope(null, 'p')).toBeUndefined()
  expect(readReplayEnvelope('source', 'p')).toBeUndefined()
  expect(readReplayEnvelope({}, 'p')).toBeUndefined()
  expect(readReplayEnvelope({ replayState: null }, 'p')).toBeUndefined()
  expect(readReplayEnvelope({ replayState: { kind: 'other', version: 1, protocol: 'p', blocks: [] } }, 'p')).toBeUndefined()
  expect(readReplayEnvelope({ replayState: { kind: 'llm-plus', version: 2, protocol: 'p', blocks: [] } }, 'p')).toBeUndefined()
  expect(readReplayEnvelope({ replayState: { kind: 'llm-plus', version: 1, protocol: 'q', blocks: [] } }, 'p')).toBeUndefined()
  expect(readReplayEnvelope({ replayState: { kind: 'llm-plus', version: 1, protocol: 'p', blocks: 'none' } }, 'p')).toBeUndefined()
  const envelope: PlusReplayEnvelope = { kind: 'llm-plus', version: 1, protocol: 'p', response: {}, blocks: [] }
  expect(readReplayEnvelope({ replayState: envelope }, 'p')).toBe(envelope)
})

test('parseSse handles comments, CRLF, empty frames, ignored fields, and a tail frame', async () => {
  const events = await collectSse(': comment\r\ndata: one\r\n\r\n\n\nevent: ping\ndata: two\nid: 7\n\ndata: tail\n')
  expect(events).toEqual([{ data: 'one' }, { event: 'ping', data: 'two' }, { data: 'tail' }])
  expect(await collectSse('data: only\n\n')).toEqual([{ data: 'only' }])
})

test('shared protocol helpers validate arguments, discover models, clamp budgets, and validate efforts', async () => {
  expect(imagePlaceholder({ type: 'image', attachment: IMAGE_REF } as never)).toContain('attachment sha256:')
  expect(parseJsonObject('   ', 'subject')).toEqual({})
  expect(parseJsonObject('{"a":1}', 'subject')).toEqual({ a: 1 })
  expect(() => parseJsonObject('{bad json', 'subject')).toThrow('not valid JSON')
  expect(() => parseJsonObject('[]', 'subject')).toThrow('must be a JSON object')
  expect(() => parseJsonObject('null', 'subject')).toThrow('must be a JSON object')
  const longInvalid = 'x'.repeat(4100)
  expect(() => parseJsonObject(longInvalid, 'subject')).toThrow('more characters')
  expect(clampBudget(1, { min: 5 })).toBe(5)
  expect(clampBudget(10, { max: 8 })).toBe(8)
  expect(clampBudget(5, { min: 1, max: 10 })).toBe(5)
  expect(clampBudget(5)).toBe(5)
  expect(validateEffort('high', ['low', 'high'], 'm')).toBe('high')
  expect(validateEffort('high', undefined, 'm')).toBe('high')
  expect(validateEffort('high', [], 'm')).toBe('high')
  expect(() => validateEffort('bad', ['low'], 'm')).toThrow('is not valid for model')

  try {
    vi.stubGlobal('fetch', async () => new Response('e'.repeat(5000), { status: 500 }))
    let caught: unknown
    try {
      await getJson('http://test.local/models', {})
    } catch (error: unknown) {
      caught = error
    }
    expect(caught).toBeInstanceOf(Error)
    const message = (caught as Error).message
    expect(message).toContain('responded 500')
    expect(message).toContain('e'.repeat(4096))
    expect(message).not.toContain('e'.repeat(4097))

    const calls: { url: string; headers: Record<string, string> }[] = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      calls.push({ url, headers: Object.fromEntries(new Headers(init?.headers).entries()) })
      return new Response(JSON.stringify({ data: [{ id: 'm1' }, { id: 2 }] }), { status: 200 })
    })
    expect(await discoverModels('http://test.local/v1///', undefined)).toEqual([{ id: 'm1' }])
    expect(calls[0]).toEqual({ url: 'http://test.local/v1/models', headers: {} })
    expect(await discoverModels('http://test.local/v1', 'secret')).toEqual([{ id: 'm1' }])
    expect(calls[1]?.headers['authorization']).toBe('Bearer secret')

    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({}), { status: 200 }))
    expect(await discoverModels('http://test.local', 'key')).toEqual([])
  } finally {
    vi.unstubAllGlobals()
  }
})

test('openai-completions serializes optional request fields and degrades images to placeholder text', async () => {
  const [route] = resolveRoutes({
    r: { protocol: 'openai-completions', baseURL: 'http://test.local/v1/', defaultMaxTokens: 128 },
  })
  if (route === undefined) throw new Error('missing route')
  const options: GenerateOptions = {
    provider: 'r',
    model: 'm',
    temperature: 0.5,
    stop: ['END'],
    tools: [{ name: 'bash', description: 'run', parameters: { type: 'object' } }],
    messages: [
      createMessage({ role: 'assistant', content: [{ type: 'text', text: 'plain answer' }], source: { kind: 'model', provider: 'r', model: 'm' } }),
      createUserMessage({ content: [{ type: 'image', attachment: IMAGE_REF }], source: { kind: 'user' } }),
    ],
  }
  const request = await openAiCompletions.buildRequest(route, options, { image: async () => undefined })
  expect(request.url).toBe('http://test.local/v1/chat/completions')
  expect(request.body).toMatchObject({ temperature: 0.5, stop: ['END'], max_tokens: 128 })
  expect(request.body['tools']).toEqual([
    { type: 'function', function: { name: 'bash', description: 'run', parameters: { type: 'object' } } },
  ])
  const messages = jsonArray(request.body['messages']).map(jsonObject)
  expect(messages[0]).toEqual({ role: 'assistant', content: 'plain answer' })
  expect(messages[1]?.['role']).toBe('user')
  const parts = jsonArray(messages[1]?.['content']).map(jsonObject)
  expect(parts).toHaveLength(2)
  expect(parts[0]?.['type']).toBe('text')
  expect(parts[0]?.['text']).toMatch(/attachment sha256:/)
  expect(parts[1]).toEqual({ type: 'text', text: imagePlaceholder({ type: 'image', attachment: IMAGE_REF } as never) })

  const emptyTools: GenerateOptions = { provider: 'r', model: 'm', tools: [], messages: [] }
  const minimal = await openAiCompletions.buildRequest(route, emptyTools, { image: async () => undefined })
  expect(minimal.body['tools']).toBeUndefined()
})

test('openai-completions translator covers tool-call fallbacks and usage variants', () => {
  const [route] = resolveRoutes({ r: { protocol: 'openai-completions', baseURL: 'http://test.local/v1' } })
  if (route === undefined) throw new Error('missing route')
  const options: GenerateOptions = { provider: 'r', model: 'm', messages: [] }

  const onlyArgs = openAiCompletions.createTranslator(route, options)
  const argsChunks = onlyArgs.push({
    data: JSON.stringify({ choices: [{ delta: { tool_calls: [{ function: { arguments: '{}' } }] } }] }),
  })
  expect(argsChunks).toEqual([
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id: 'call_0', argumentsDelta: '{}' },
  ])
  expect(onlyArgs.push({ data: JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) })).toEqual([
    { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'call_0', name: '', arguments: '{}' } },
  ])
  expect(onlyArgs.end()).toEqual([
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ])

  const withoutArgs = openAiCompletions.createTranslator(route, options)
  const opened = withoutArgs.push({
    data: JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_9', function: { name: 'bash' } }] } }] }),
  })
  expect(opened).toEqual([{ type: 'block-start', index: 0, blockType: 'tool-call' }])
  expect(withoutArgs.push({ data: JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) })).toEqual([
    { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'call_9', name: 'bash', arguments: '' } },
  ])
  expect(withoutArgs.end()).toEqual([{ type: 'finish', reason: { kind: 'tool-calls' } }])

  const usageTranslator = openAiCompletions.createTranslator(route, options)
  const usageChunks = [
    {
      usage: {
        prompt_tokens: 10,
        completion_tokens: 4,
        total_tokens: 14,
        prompt_tokens_details: { cached_tokens: 2 },
        completion_tokens_details: { reasoning_tokens: 1 },
      },
    },
    { usage: { prompt_tokens: 10 } },
    { usage: { prompt_tokens_details: { cached_tokens: 7 } } },
    { usage: {} },
  ].flatMap(frame => usageTranslator.push({ data: JSON.stringify(frame) }))
  expect(usageChunks[0]).toMatchObject({
    type: 'usage',
    usage: { inputTokens: 8, outputTokens: 4, totalTokens: 14, cacheReadTokens: 2, reasoningTokens: 1 },
  })
  expect(usageChunks[1]).toMatchObject({ type: 'usage', usage: { inputTokens: 10 } })
  expect(usageChunks[2]).toMatchObject({ type: 'usage', usage: { cacheReadTokens: 7 } })
  expect(usageChunks[2]).not.toHaveProperty('usage.inputTokens')
  expect(usageChunks[3]).toMatchObject({ type: 'usage', usage: {} })
})
