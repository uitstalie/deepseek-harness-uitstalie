/**
 * Resolve one Agent's explicit role.
 *
 * The role is global Agent metadata, not a personality or organizer concern.
 * `AgentOptions.role` is its only authority: the creator declares it, and a
 * value outside `AgentRole` is a misconfiguration that throws instead of
 * degrading to an ordinary Agent. An Agent created without a declaration takes
 * its role from durable lineage alone — a delegated child is `subagent`, an
 * undeclared root is `agent`. Cwd, workspace titles, preset names, and tool
 * presence never participate.
 * @module @deepseek-ai/dsh-agent/role
 */

import type { SessionHeader } from '@deepseek-ai/dsh-session'
import {
  AGENT_ROLE_SUBAGENT,
  WORKSPACE_ROLE_AGENT,
  WORKSPACE_ROLE_SUPER,
} from '@deepseek-ai/dsh-feature/constant'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type { Agent } from './types.ts'
import type { AgentRole } from './runtime-types.ts'

/** The durable header fields that declare an Agent's lineage. */
export type AgentLineage = Pick<SessionHeader, 'origin' | 'parentSession' | 'delegationDepth'>

/**
 * Check one declared role against the closed `AgentRole` set.
 * @param role - the declared role, typed as `AgentRole` by every declaration site
 *   but readable from untyped plugin options and persisted configuration at runtime.
 * @returns the same role when it names a member.
 * @throws when the value is not a member of `AgentRole`.
 */
export function assertAgentRole(role: AgentRole): AgentRole {
  switch (role) {
    case AGENT_ROLE_SUBAGENT:
    case WORKSPACE_ROLE_AGENT:
    case WORKSPACE_ROLE_SUPER:
      return role
    default:
      return assertNever(role, 'Agent role')
  }
}

/**
 * Resolve the role an Agent is created with.
 * @param declared - `AgentOptions.role`, the creator's explicit decision.
 * @param lineage - durable header fields naming the creator and the delegation depth.
 * @returns the validated declared role, `subagent` for a delegated child, or `agent` for an undeclared root.
 * @throws when the declared value is not a member of `AgentRole`.
 */
export function resolveAgentRole(declared: AgentRole | undefined, lineage: AgentLineage): AgentRole {
  if (declared !== undefined) return assertAgentRole(declared)
  if (lineage.origin === AGENT_ROLE_SUBAGENT
    || lineage.parentSession !== undefined
    || (lineage.delegationDepth !== undefined && lineage.delegationDepth > 0)) return AGENT_ROLE_SUBAGENT
  return WORKSPACE_ROLE_AGENT
}

/**
 * Read one Agent's resolved role.
 * @param agent - Agent whose creator resolved the role when it was constructed;
 *   only the sealed role and the identity named in a diagnostic are read.
 * @returns the role sealed at creation.
 * @throws when the Agent carries no resolved role, or a value outside `AgentRole`.
 */
export function agentRoleOf(agent: Pick<Agent, 'id' | 'role'>): AgentRole {
  const role = agent.role
  if (role === undefined) throw /* plain-error: legacy */ new Error(`agent ${String(agent.id)}: no role was resolved at creation`)
  return assertAgentRole(role)
}
