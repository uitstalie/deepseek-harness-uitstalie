import { describe, expect, it } from 'vitest'
import type { AgentRole } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { PRESET_ROLES } from '../src/definition.ts'
import { agentOn, contribution, declare, harness } from './harness.ts'

/**
 * Create one Agent bound to a preset while its options still carry a role.
 * @param ctx - harness context.
 * @param id - session id.
 * @param role - the Agent's own role, which never stands in for a preset tier.
 * @param presetId - preset to mount, if any.
 * @returns the live Agent.
 */
async function agentWithOptionRole(
  ctx: Awaited<ReturnType<typeof harness>>, id: string, role: AgentRole, presetId?: string,
) {
  const handle = await ctx.agents.create({
    sessionId: brandString<SessionId>(id),
    agentOptions: { role },
    setup: async (agentCtx) => { await ctx.agentPresets.mount(agentCtx, presetId) },
  })
  return handle.agent
}

describe('preset tier roles', () => {
  it('publishes the declared role in the roster and in resolve()', async () => {
    const ctx = await harness()
    for (const role of PRESET_ROLES) await declare(ctx, { ...contribution(`tier-${role}`), role })
    await declare(ctx, contribution('standard'))
    const roster = await ctx.agentPresets.list()
    expect(Object.fromEntries(roster.map(row => [row.id, row.role]))).toEqual({
      'tier-super': 'super',
      'tier-actor': 'actor',
      'tier-reviewer': 'reviewer',
      'tier-subagent-slim': 'subagent-slim',
    })
    for (const role of PRESET_ROLES) {
      expect((await ctx.agentPresets.resolve(`tier-${role}`)).role).toBe(role)
    }
    // The default preset declares no role, so it publishes none.
    expect((await ctx.agentPresets.resolve('standard')).role).toBeUndefined()
  })

  it('resolves an Agent role from the preset it composes', async () => {
    const ctx = await harness()
    for (const role of PRESET_ROLES) await declare(ctx, { ...contribution(`tier-${role}`), role })
    for (const role of PRESET_ROLES) {
      const agent = await agentOn(ctx, `session-${role}`, `tier-${role}`)
      expect(ctx.agentPresets.presetRoleOf(agent)).toBe(role)
    }
  })

  it('does not infer a tier from the Agent role option or its durable lineage', async () => {
    const ctx = await harness()
    await declare(ctx, contribution('plain'))
    for (const role of ['super', 'agent', 'subagent'] as const) {
      expect(ctx.agentPresets.presetRoleOf(await agentWithOptionRole(ctx, `option-${role}`, role, 'plain')))
        .toBeUndefined()
    }
    // A delegated child that composes no preset has no declaration to read either.
    const child = await ctx.agents.create({
      sessionId: brandString<SessionId>('lineage-child'),
      meta: { origin: 'subagent', delegationDepth: 1 },
    })
    expect(ctx.agentPresets.presetRoleOf(child.agent)).toBeUndefined()
  })

  it('leaves a role-less preset undefined', async () => {
    const ctx = await harness()
    await declare(ctx, contribution('plain'))
    const root = await agentOn(ctx, 'unbound-root', 'plain')
    expect(ctx.agentPresets.presetRoleOf(root)).toBeUndefined()
  })

  it('rejects an unknown declared role before activation', async () => {
    const ctx = await harness()
    await expect(declare(ctx, { ...contribution('bogus'), role: 'organizer' as never }))
      .rejects.toThrow('declares unknown role organizer')
  })
})
