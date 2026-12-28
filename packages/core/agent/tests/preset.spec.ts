/** Current agent-preset identity: live registry projection first, Session header only without a registry. */
import { afterEach, expect, test } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createLiveSession, MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { currentPresetId } from '../src/preset.ts'

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

async function liveSession(id: string, agentPreset?: string) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SessionStore)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  const session = await createLiveSession(ctx, {
    id: SessionId(id),
    meta: agentPreset === undefined ? {} : { agentPreset },
  })
  return { ctx, session }
}

test('uses the Session creation header when no agentPresets service is mounted', async () => {
  const { ctx, session } = await liveSession('preset-header', 'standard')
  expect(currentPresetId(ctx, session)).toBe('standard')
  const empty = await liveSession('preset-header-empty')
  expect(currentPresetId(empty.ctx, empty.session)).toBeUndefined()
})

test('uses the live projection when mounted and treats null as no recorded preset', async () => {
  const { ctx, session } = await liveSession('preset-projection', 'standard')
  let recorded: string | null = 'cordis'
  ctx.provide('agentPresets', {
    presetForSession: (candidate: unknown) => candidate === session ? recorded : null,
  })
  expect(currentPresetId(ctx, session)).toBe('cordis')
  recorded = null
  expect(currentPresetId(ctx, session)).toBeUndefined()
})
