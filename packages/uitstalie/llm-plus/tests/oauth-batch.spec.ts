import { createHash } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { grantKeyFor, OAUTH_PROVIDERS, oauthAvailableModelIds, registerOAuthFlows, resolveOAuthAuth, dropDeadGrant } from '../src/oauth/index.ts'
import type { OAuthProviderDef, PlusOAuthCredential } from '../src/oauth/types.ts'
import { postForm, positiveNumber, requestSignal, requiredString, trustedHttpUrl } from '../src/oauth/http.ts'
import { generatePKCE } from '../src/oauth/pkce.ts'

test('generatePKCE returns matching base64url verifier and S256 challenge', async () => {
  const { verifier, challenge } = await generatePKCE()
  expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'))
})

test('oauth http helpers cover signals, form posts, trusted URLs, and response fields', async () => {
  const controller = new AbortController()
  const combined = requestSignal(controller.signal)
  expect(combined.aborted).toBe(false)
  controller.abort()
  expect(combined.aborted).toBe(true)

  const calls: { url: string; init: RequestInit | undefined }[] = []
  try {
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      calls.push({ url, init })
      const text = url.endsWith('error')
        ? '{"error":"bad"}'
        : url.endsWith('array')
          ? '[]'
          : url.endsWith('plain')
            ? 'not-json'
            : '{"ok":true}'
      return new Response(text, { status: url.endsWith('error') ? 400 : 200 })
    })
    const ok = await postForm('http://test.local/ok', { a: '1' }, controller.signal, { 'X-Extra': 'yes' })
    expect(ok).toEqual({ ok: true, status: 200, json: { ok: true }, text: '{"ok":true}' })
    expect(new URLSearchParams(calls[0]?.init?.body as string).get('a')).toBe('1')
    expect(calls[0]?.init?.method).toBe('POST')
    expect(calls[0]?.init?.headers).toMatchObject({ 'X-Extra': 'yes' })
    expect(await postForm('http://test.local/error', {}, controller.signal)).toMatchObject({ ok: false, status: 400, json: { error: 'bad' } })
    expect(await postForm('http://test.local/array', {}, controller.signal)).toMatchObject({ json: null, text: '[]' })
    expect(await postForm('http://test.local/plain', {}, controller.signal)).toMatchObject({ json: null, text: 'not-json' })
  } finally {
    vi.unstubAllGlobals()
  }

  expect(trustedHttpUrl(undefined)).toBeUndefined()
  expect(trustedHttpUrl(7)).toBeUndefined()
  expect(trustedHttpUrl('')).toBeUndefined()
  expect(trustedHttpUrl('https://example.com/a')).toBe('https://example.com/a')
  expect(trustedHttpUrl('http://example.com')).toBe('http://example.com/')
  expect(trustedHttpUrl('ftp://example.com')).toBeUndefined()
  expect(trustedHttpUrl('not a url')).toBeUndefined()

  expect(requiredString({ a: 'ok' }, 'a', 'op')).toBe('ok')
  expect(() => requiredString(null, 'a', 'op')).toThrow('missing or not a string')
  expect(() => requiredString({ a: 1 }, 'a', 'op')).toThrow('missing or not a string')
  expect(() => requiredString({ a: '' }, 'a', 'op')).toThrow('missing or not a string')
  expect(positiveNumber({ n: 2.5 }, 'n', 'op')).toBe(2.5)
  expect(() => positiveNumber(null, 'n', 'op')).toThrow('missing or not a positive number')
  expect(() => positiveNumber({ n: '2' }, 'n', 'op')).toThrow('missing or not a positive number')
  expect(() => positiveNumber({ n: Number.NaN }, 'n', 'op')).toThrow('missing or not a positive number')
  expect(() => positiveNumber({ n: 0 }, 'n', 'op')).toThrow('missing or not a positive number')
})

const CREDENTIAL: PlusOAuthCredential = {
  type: 'oauth',
  access: 'access',
  refresh: 'refresh',
  expires: Date.now() + 60 * 60 * 1000,
}

function grant(payload: unknown) {
  return { kind: 'grant', payload }
}

function readCredentials(record: unknown) {
  return { readRecord: async () => record } as never
}

test('oauth grant reads reject malformed records and return available model ids', async () => {
  expect(await oauthAvailableModelIds(readCredentials(undefined), 'r')).toBeUndefined()
  expect(await oauthAvailableModelIds(readCredentials({ kind: 'other', payload: null }), 'r')).toBeUndefined()
  expect(await oauthAvailableModelIds(readCredentials(grant(null)), 'r')).toBeUndefined()
  expect(await oauthAvailableModelIds(readCredentials(grant({ type: 'oauth', access: 'a', refresh: 'r' })), 'r')).toBeUndefined()
  expect(await oauthAvailableModelIds(readCredentials(grant({ ...CREDENTIAL })), 'r')).toBeUndefined()
  expect(await oauthAvailableModelIds(readCredentials(grant({ ...CREDENTIAL, availableModelIds: [] })), 'r')).toBeUndefined()
  expect(await oauthAvailableModelIds(readCredentials(grant({ ...CREDENTIAL, availableModelIds: ['m1', 'm2'] })), 'r')).toEqual(['m1', 'm2'])
})

test('resolveOAuthAuth handles fresh, dead, refreshed, and race-resolved grants', async () => {
  const def: OAuthProviderDef = {
    id: 'test',
    loginLabel: 'Test',
    login: async () => CREDENTIAL,
    refresh: async (credential, signal) => {
      expect(signal).toBeInstanceOf(AbortSignal)
      return { ...credential, access: 'refreshed', expires: Date.now() + 60 * 60 * 1000 }
    },
    toAuth: credential => ({ apiKey: credential.access }),
  }
  const fresh = { ...CREDENTIAL, expires: Date.now() + 10 * 60 * 1000 }
  const neverModify = {
    readRecord: async () => grant(fresh),
    modifyRecord: async () => {
      throw new Error('must not refresh a fresh grant')
    },
  } as never
  expect(await resolveOAuthAuth(neverModify, def, 'r')).toEqual({ apiKey: 'access' })
  expect(await resolveOAuthAuth(readCredentials(undefined), def, 'r')).toBeUndefined()

  const expiring = { ...CREDENTIAL, expires: Date.now() + 1000 }
  const disappear = {
    readRecord: async () => grant(expiring),
    modifyRecord: async (_key: unknown, update: (current: unknown) => Promise<unknown>) => {
      expect(await update(undefined)).toBeUndefined()
      return undefined
    },
  } as never
  expect(await resolveOAuthAuth(disappear, def, 'r')).toEqual({ apiKey: 'access' })

  const raced = {
    readRecord: async () => grant(expiring),
    modifyRecord: async (_key: unknown, update: (current: unknown) => Promise<unknown>) => {
      expect(await update(grant(fresh))).toBeUndefined()
      return undefined
    },
  } as never
  expect(await resolveOAuthAuth(raced, def, 'r')).toEqual({ apiKey: 'access' })

  let refreshed = 0
  const refreshedRecord = grant({ ...CREDENTIAL, access: 'refreshed', expires: Date.now() + 10 * 60 * 1000 })
  const renew = {
    readRecord: async () => grant(expiring),
    modifyRecord: async (_key: unknown, update: (current: unknown) => Promise<unknown>) => {
      const result = await update(grant(expiring))
      expect(result).toEqual(refreshedRecord)
      return result
    },
  } as never
  const controller = new AbortController()
  expect(await resolveOAuthAuth(renew, {
    ...def,
    refresh: async (credential) => {
      refreshed += 1
      return { ...credential, access: 'refreshed', expires: Date.now() + 10 * 60 * 1000 }
    },
  }, 'r', controller.signal)).toEqual({ apiKey: 'refreshed' })
  expect(refreshed).toBe(1)

  const fallbackRenew = {
    readRecord: async () => grant(expiring),
    modifyRecord: async (_key: unknown, update: (current: unknown) => Promise<unknown>) => update(grant(expiring)),
  } as never
  expect(await resolveOAuthAuth(fallbackRenew, def, 'r')).toEqual({ apiKey: 'refreshed' })

  let deleted: unknown
  const credentials = {
    deleteRecord: async (key: unknown) => {
      deleted = key
    },
  } as never
  await dropDeadGrant(credentials, 'r')
  expect(deleted).toBe(grantKeyFor('r'))
})

test('registerOAuthFlows syncs when the seam mounts, runs login, and disposes removed routes', async () => {
  const ctx = new Context()
  const writes: unknown[] = []
  ctx.provide('credentials', {
    modifyRecord: async (_key: unknown, update: (value: unknown) => Promise<unknown>) => {
      const record = await update(undefined)
      writes.push(record)
      return record
    },
  } as never)
  const def = OAUTH_PROVIDERS['kimi-coding']
  if (def === undefined) throw new Error('missing kimi-coding definition')
  const login = vi.spyOn(def, 'login').mockResolvedValue(CREDENTIAL)
  try {
    const flows = new Map<string, { key: unknown; run: (session: never) => Promise<void> }>()
    const disposed: string[] = []
    const sync = registerOAuthFlows(ctx, ['flow-route', 'no-flow', 'missing-flow', 'flow-route'], (routeId) => {
      if (routeId === 'flow-route') return 'kimi-coding'
      if (routeId === 'missing-flow') return 'unknown-flow'
      return undefined
    })
    sync(['flow-route', 'no-flow', 'missing-flow'])
    ctx.provide('authorization', {
      registerFlow: (flow: {
        key: unknown
        label: string
        methods: { id: string; label: string }[]
        run: (session: never) => Promise<void>
      }) => {
        flows.set(String(flow.key), flow)
        return () => {
          disposed.push(String(flow.key))
        }
      },
    } as never)
    await vi.waitFor(() => {
      expect(flows.size).toBe(1)
    })
    sync(['flow-route'])
    const flow = [...flows.values()][0]
    if (flow === undefined) throw new Error('missing registered flow')
    await flow.run({} as never)
    expect(login).toHaveBeenCalledTimes(1)
    expect(writes).toEqual([{ kind: 'grant', payload: CREDENTIAL }])
    sync([])
    expect(disposed).toHaveLength(1)
  } finally {
    login.mockRestore()
  }
})
