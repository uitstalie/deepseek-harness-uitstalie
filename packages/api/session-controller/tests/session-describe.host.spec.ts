/** `session.describe` answers deployment capabilities from the mounted providers. */

import { afterEach, describe, expect, it } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { type SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import {
  SessionQueryEngine,
  type SessionSearchAvailability,
} from '@deepseek-ai/dsh-session-query'
import { createSessionTestRemote, type TestSessionRemote } from './test-remote.ts'
import type { SessionDescribeValue } from '../src/types.ts'

const contexts: Context[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

async function baseContext(): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
  return ctx
}

/** Query provider whose deployment disables full-text search while exact reads stay available. */
class SearchlessQuery extends SessionQueryEngine {
  initialize(): Promise<void> {
    return this[Service.init]()
  }

  override searchSessions(): Promise<never> {
    return Promise.reject(new Error('search is disabled in this fixture'))
  }

  override searchEvents(): Promise<never> {
    return Promise.reject(new Error('search is disabled in this fixture'))
  }

  override searchAvailability(): SessionSearchAvailability {
    return { available: false, reason: 'this fixture disables the Session search index' }
  }
}

function remote(
  ctx: Context,
  defaults: { readonly nativeOpen?: boolean } = {},
): Promise<TestSessionRemote> {
  return createSessionTestRemote(ctx, {
    defaultModelSelection: () => ({ provider: 'test', model: 'test' }),
    cwd: '/tmp',
    ...defaults,
  })
}

async function described(value: Awaited<ReturnType<TestSessionRemote['describe']>>): Promise<SessionDescribeValue> {
  expect(value.ok).toBe(true)
  if (!value.ok) throw new Error('describe failed')
  return value.value
}

describe('session.describe', () => {
  it('reports every capability without inventing fields or available-only reasons', async () => {
    const ctx = await baseContext()
    const value = await described(await remote(ctx, { nativeOpen: true }).then(r => r.describe()))

    expect(Object.keys(value).sort()).toEqual(['attachments', 'nativeOpen', 'projections', 'search'])
    expect(Object.keys(value.projections)).toEqual(['cache'])
    expect(value).not.toHaveProperty('writable')
    expect(value.search).toEqual({ available: true })
    expect(value.attachments).toEqual({ available: true })
    expect(value.nativeOpen).toEqual({ available: true })
    expect(Object.hasOwn(value.search, 'reason')).toBe(false)
    expect(Object.hasOwn(value.nativeOpen, 'reason')).toBe(false)
  })

  it('reports the absent projection cache provider with its package and reason', async () => {
    const ctx = await baseContext()
    const value = await described(await remote(ctx).then(r => r.describe()))

    expect(value.projections.cache).toEqual({
      available: false,
      reason: expect.stringContaining('@deepseek-ai/dsh-session-projection-cache') as string,
    })
  })

  it('reports a mounted projection cache provider as available', async () => {
    const ctx = await baseContext()
    ctx.provide('sessionProjectionCache', {
      cachedSnapshot: () => undefined,
      cachedPredecessorTitle: () => undefined,
    } as never)
    const value = await described(await remote(ctx).then(r => r.describe()))

    expect(value.projections.cache).toEqual({ available: true })
  })

  it('copies the query provider answer when search is disabled', async () => {
    const ctx = await baseContext()
    await new SearchlessQuery(ctx).initialize()
    const value = await described(await remote(ctx).then(r => r.describe()))

    expect(value.search).toEqual({ available: false, reason: 'this fixture disables the Session search index' })
    expect(value.attachments).toEqual({ available: true })
    expect(value.projections.cache.available).toBe(false)
  })

  it('reports configured native opening as unavailable with the disabling configuration', async () => {
    const ctx = await baseContext()
    const value = await described(await remote(ctx, { nativeOpen: false }).then(r => r.describe()))

    expect(value.nativeOpen).toEqual({
      available: false,
      reason: expect.stringContaining('nativeOpen: false') as string,
    })
  })

  it('does not need a Session instance or read persisted history', async () => {
    const ctx = await baseContext()
    const r = await remote(ctx, { nativeOpen: true })
    // No Session is created anywhere in this composition: an identity read is
    // not needed to answer a deployment fact.
    expect(ctx.sessions.get('absent' as SessionId)).toBeUndefined()
    await expect(r.describe()).resolves.toMatchObject({ ok: true })
  })
})
