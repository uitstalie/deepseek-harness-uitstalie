/**
 * One authority for an Agent's role: the value its creator declares, validated
 * against the closed set, with durable lineage answering only the case the
 * declaration leaves open. A value outside the set and an Agent that never
 * resolved a role both fail instead of degrading to an ordinary Agent.
 * @module @deepseek-ai/dsh-agent/tests/role
 */
import { describe, expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { agentRoleOf, assertAgentRole, resolveAgentRole } from '@deepseek-ai/dsh-agent'
import type { AgentRole } from '@deepseek-ai/dsh-agent'
import type { Agent } from '@deepseek-ai/dsh-agent/types'

describe('resolveAgentRole', () => {
  it('returns the declared role for every member of the closed set', () => {
    for (const role of ['subagent', 'agent', 'super'] as const) {
      expect(resolveAgentRole(role, {})).toBe(role)
    }
  })

  it('reads durable lineage for a child whose creator declared no role', () => {
    expect(resolveAgentRole(undefined, { origin: 'subagent' })).toBe('subagent')
    expect(resolveAgentRole(undefined, { parentSession: SessionId('parent') })).toBe('subagent')
    expect(resolveAgentRole(undefined, { delegationDepth: 1 })).toBe('subagent')
  })

  it('an undeclared root is an ordinary Agent', () => {
    expect(resolveAgentRole(undefined, { delegationDepth: 0 })).toBe('agent')
    expect(resolveAgentRole(undefined, {})).toBe('agent')
  })

  it('a declared role outranks durable lineage', () => {
    expect(resolveAgentRole('super', { origin: 'subagent', delegationDepth: 2 })).toBe('super')
  })

  it('a runtime value outside the closed set throws instead of becoming an ordinary Agent', () => {
    // Plugin options and persisted configuration reach this value untyped.
    const declared: AgentRole = JSON.parse('"owner"') as AgentRole
    expect(() => resolveAgentRole(declared, {})).toThrow(/unreachable variant in Agent role: "owner"/)
    expect(() => assertAgentRole(declared)).toThrow(/unreachable variant in Agent role/)
  })
})

describe('agentRoleOf', () => {
  const face = (role: AgentRole | undefined): Pick<Agent, 'id' | 'role'> => role === undefined
    ? { id: SessionId('no-role') }
    : { id: SessionId('sealed'), role }

  it('reads the role sealed on the Agent', () => {
    expect(agentRoleOf(face('super'))).toBe('super')
    expect(agentRoleOf(face('subagent'))).toBe('subagent')
  })

  it('an Agent whose creator resolved no role throws instead of defaulting to agent', () => {
    expect(() => agentRoleOf(face(undefined))).toThrow(/no role was resolved at creation/)
  })

  it('an Agent carrying a value outside the closed set throws', () => {
    const bogus: Pick<Agent, 'id' | 'role'> = { id: SessionId('bogus'), role: JSON.parse('"owner"') as AgentRole }
    expect(() => agentRoleOf(bogus)).toThrow(/unreachable variant in Agent role/)
  })
})
