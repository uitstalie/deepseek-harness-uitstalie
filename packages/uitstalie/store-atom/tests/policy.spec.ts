/**
 * Store policy gate tests: sessionless and session-scoped resolution, the
 * read-only refusal marker, and the absent-provider case.
 */
import { afterEach, expect, test } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { resolveSessionStorePolicy, resolveStorePolicy, sandboxPolicyOf } from '../src/policy.ts'

let ctx: Context | undefined

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
})

test('a context without the policy service resolves no policy', () => {
  ctx = new Context()
  expect(sandboxPolicyOf(ctx)).toBeUndefined()
  const session = {} as Session
  expect(resolveSessionStorePolicy(ctx, session)).toBeUndefined()
  expect(resolveStorePolicy(ctx, { agent: { session } } as never)).toEqual({ execution: undefined })
  expect(resolveStorePolicy(ctx, { agent: undefined } as never)).toEqual({ execution: undefined })
})

test('resolveStorePolicy gates a session call and leaves an agentless call open', () => {
  ctx = new Context()
  let mode: 'workspace-write' | 'read-only' = 'workspace-write'
  ctx.provide('sandboxPolicy', { resolve: () => ({ mode, workspaceRoot: '/root' }) } as never)
  const session = {} as Session
  expect(resolveStorePolicy(ctx, { agent: undefined } as never))
    .toEqual({ execution: { mode: 'workspace-write', workspaceRoot: '/root' } })
  expect(resolveStorePolicy(ctx, { agent: { session } } as never))
    .toEqual({ execution: { mode: 'workspace-write', workspaceRoot: '/root' } })
  mode = 'read-only'
  expect(() => resolveStorePolicy(ctx as Context, { agent: { session } } as never)).toThrow(/\[sandbox:/)
})
