/**
 * The two model-facing tools of the personality capability.
 *
 * `personality_analyze` is registered for every agent; it issues opaque server-owned candidate
 * tokens bound to the caller, session, scope, and full snapshot. `personality_apply` is registered
 * only for root agents. Its candidates path only prepares or reads a pending proposal and never
 * writes the profile; only the user's `/personality` command approves and commits it. The
 * writingRules path keeps its existing rule actions and literal confirmation.
 * @module @deepseek-ai/dsh-personality/agent-tools
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ObjectValueSchemaSpec, ToolDefinition } from '@deepseek-ai/dsh-tools'
import { analyzePersonality, renderAnalyzeResult } from './analyze.ts'
import type { AnalyzeInput } from './analyze.ts'
import { globalPersonalityPath } from './global-store.ts'
import { PERSONALITY_USER_ID } from './proposals.ts'
import type { PersonalityProposalStore, PersonalityProposalView } from './proposals.ts'
import { renderProposalView } from './proposal-render.ts'
import { writingRulesPath } from './writing-rules.ts'
import type { WritingRuleInput } from './writing-rules.ts'
import {
  renderWritingRulesResult,
  runWritingRuleAction,
  WRITING_RULE_WRITE_ACTIONS,
} from './writing-tool.ts'

/** One evidence item: an exact session excerpt that supports a candidate. */
const evidenceItemSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    sessionId: { type: 'string', required: true },
    seq: { type: 'integer', required: true },
    quote: { type: 'string', required: true },
    turn: { type: 'integer' },
  },
} as const satisfies ObjectValueSchemaSpec

/** The approval record emitted in proposal views and receipts. */
const approvalSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    channel: { type: 'string', required: true, enum: ['slash-command', 'settings-ui'] },
    userId: { type: 'string', required: true },
    sessionId: { type: 'string', required: true },
    proposalId: { type: 'string', required: true },
    digest: { type: 'string', required: true },
    version: { type: 'integer', required: true },
    approvedAt: { type: 'string', required: true },
  },
} as const satisfies ObjectValueSchemaSpec

/** The proposal object returned by the candidates path. */
const proposalSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    proposalId: { type: 'string', required: true },
    state: {
      type: 'string',
      required: true,
      enum: ['pending', 'approved', 'applying', 'rejected', 'cancelled', 'expired', 'applied', 'failed'],
    },
    digest: { type: 'string', required: true },
    version: { type: 'integer', required: true },
    createdAt: { type: 'string', required: true },
    expiresAt: { type: 'string', required: true },
    candidateIds: { type: 'array', required: true, items: { type: 'string' } },
    candidates: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          candidateId: { type: 'string', required: true },
          kind: { type: 'string', required: true },
          name: { type: 'string', required: true },
          text: { type: 'string', required: true },
          evidence: { type: 'array', required: true, items: evidenceItemSchema },
          occurrences: { type: 'integer', required: true },
          confidence: { type: 'string', required: true, enum: ['high', 'medium'] },
        },
      },
    },
    approval: approvalSchema,
    receipt: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ok: { type: 'boolean', required: true },
        outcome: { type: 'string', required: true, enum: ['applied', 'failed'] },
        applied: { type: 'array', required: true, items: { type: 'string' } },
        path: { type: 'string', required: true },
        revision: { type: 'integer', required: true },
        error: { type: 'string' },
        digest: { type: 'string', required: true },
        approval: approvalSchema,
        appliedAt: { type: 'string', required: true },
      },
    },
    confirmWith: { type: 'string', required: true },
  },
} as const satisfies ObjectValueSchemaSpec

/** Map a stored proposal view to the tool output schema. */
function proposalOutput(view: PersonalityProposalView) {
  return {
    proposalId: view.proposalId,
    state: view.state,
    digest: view.digest,
    version: view.version,
    createdAt: view.createdAt,
    expiresAt: view.expiresAt,
    candidateIds: [...view.candidateIds],
    candidates: view.candidates.map(candidate => ({
      candidateId: candidate.candidateId,
      kind: candidate.kind,
      name: candidate.name,
      text: candidate.text,
      evidence: candidate.evidence.map(ref => ({ ...ref })),
      occurrences: candidate.occurrences,
      confidence: candidate.confidence,
    })),
    ...view.approval === undefined ? {} : { approval: view.approval },
    ...view.receipt === undefined ? {} : {
      receipt: {
        ok: view.receipt.ok,
        outcome: view.receipt.outcome,
        applied: [...view.receipt.applied],
        path: view.receipt.path,
        revision: view.receipt.revision,
        ...view.receipt.error === undefined ? {} : { error: view.receipt.error },
        digest: view.receipt.digest,
        approval: {
          channel: view.receipt.approval.channel,
          userId: view.receipt.approval.userId,
          sessionId: view.receipt.approval.sessionId,
          proposalId: view.receipt.approval.proposalId,
          digest: view.receipt.approval.digest,
          version: view.receipt.approval.version,
          approvedAt: view.receipt.approval.approvedAt,
        },
        appliedAt: view.receipt.appliedAt,
      },
    },
    confirmWith: view.confirmWith,
  }
}

/** Candidate-workflow request accepted by `personality_apply`. */
interface CandidateRequest {
  readonly action: 'prepare' | 'status'
  readonly candidateIds?: readonly string[]
  readonly proposalId?: string
}

/**
 * Build the all-agent read-only analysis tool.
 * @param ctx - plugin context carrying the Session query service used for the scan.
 * @param store - server-owned proposal store that issues opaque candidate tokens.
 * @returns the `personality_analyze` tool definition; its execute path returns issued candidates with server tokens.
 */
export function personalityAnalyzeTool(ctx: Context, store: PersonalityProposalStore): ToolDefinition {
  return defineTool({
    name: 'personality_analyze',
    description:
      'Read session records and return evidence-backed personality candidates. Read-only: it never writes '
      + 'a file or changes the prompt. Each returned candidateId is a server-issued opaque token bound to '
      + 'this user, session, scope, and exact candidate snapshot; pass only those ids to personality_apply. '
      + 'Use only when the user asks to analyze their recent expressions or preferences.',
    parameters: {
      scope: {
        type: 'object',
        required: true,
        additionalProperties: false,
        properties: {
          kind: {
            type: 'string',
            required: true,
            enum: ['current', 'session', 'recent'],
            description: 'current reads the caller session; session reads sessionId; recent scans the caller workspace up to limit sessions.',
          },
          sessionId: { type: 'string', description: 'Required when scope.kind is session; ignored otherwise.' },
          limit: { type: 'integer', description: 'For scope.kind recent: maximum sessions to scan, 1-20; defaults to 20.' },
        },
      },
      kinds: {
        type: 'array',
        items: { type: 'string', enum: ['understanding', 'preference', 'style', 'character', 'value', 'opinion'] },
        description: 'Candidate kinds to collect; identity is manual-only and not accepted.',
      },
      maxCandidates: { type: 'integer', description: 'Maximum candidates to return, 1-20; defaults to 10.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          candidates: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                candidateId: { type: 'string', required: true },
                kind: { type: 'string', required: true },
                name: { type: 'string', required: true },
                text: { type: 'string', required: true },
                evidence: {
                  type: 'array',
                  required: true,
                  items: evidenceItemSchema,
                },
                occurrences: { type: 'integer', required: true },
                confidence: { type: 'string', required: true, enum: ['high', 'medium'] },
              },
            },
          },
          sessionsScanned: { type: 'integer', required: true },
          truncated: { type: 'boolean', required: true },
          warnings: { type: 'array', required: true, items: { type: 'string' } },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderAnalyzeResult(value as never) }],
    },
    async execute(args, exec) {
      const agent = requireAgent(exec.agent, 'personality_analyze')
      const input = args as AnalyzeInput
      const analysis = await analyzePersonality(ctx, agent.session, input, exec.signal)
      const issued = store.issueAnalysis({
        userId: PERSONALITY_USER_ID,
        sessionId: String(agent.session.id),
        scope: input.scope,
        ...agent.session.header.cwd === undefined ? {} : { callerCwd: agent.session.header.cwd },
        candidates: analysis.candidates,
      })
      return { ...analysis, candidates: issued.candidates } as never
    },
  })
}

/**
 * Build the root-only tool for the server candidate workflow and writing-rule actions.
 * @param ctx - plugin context carrying the global document service used for writes.
 * @param store - server-owned proposal store; this tool can only prepare or read proposals.
 * @param refresh - reloads the calling agent's prompt after at least one accepted rule write.
 * @returns the merged `personality_apply` tool definition.
 */
export function personalityApplyTool(
  ctx: Context,
  store: PersonalityProposalStore,
  refresh: (agent: Agent) => Promise<void>,
): ToolDefinition {
  return defineTool({
    name: 'personality_apply',
    description:
      'Work on the global PERSONALITY.md or WRITING_RULES.yaml. Pass exactly one of candidates or writingRules. '
      + 'The candidates path accepts only server-issued candidate ids from personality_analyze: action "prepare" '
      + 'creates a pending proposal without writing anything, and action "status" reads its state and receipt. '
      + 'A model-supplied confirm flag never approves a candidate proposal; only the user can run '
      + '/personality show <proposalId>, /personality approve <proposalId>, or /personality reject <proposalId>. '
      + 'The writingRules path requires confirm: true after the user explicitly asks for that rule change; '
      + 'writing-rule writes retry once internally on a stale conflict; if the retry still fails as stale, call list for the latest state before retrying. '
      + 'This tool never learns automatically and is available only to a root agent.',
    parameters: {
      candidates: {
        type: 'object',
        additionalProperties: false,
        description: 'Server-issued candidate workflow. prepare creates a pending proposal from candidateIds; status reads one proposal. This path never writes the profile and never accepts hand-written candidates or confirm flags. Pass this or writingRules, not both.',
        properties: {
          action: { type: 'string', required: true, enum: ['prepare', 'status'] },
          candidateIds: {
            type: 'array',
            description: 'Server-issued candidateId values returned by personality_analyze in this session (1-20 distinct ids).',
            items: { type: 'string' },
          },
          proposalId: { type: 'string', description: 'Proposal id returned by prepare, for status.' },
        },
      },
      writingRules: {
        type: 'object',
        additionalProperties: false,
        description: 'One WRITING_RULES.yaml action. A change is global: it takes effect immediately for the calling agent, and other active agents pick it up when they are reassembled; pass this or candidates, not both.',
        properties: {
          action: {
            type: 'string',
            required: true,
            enum: ['list', 'add', 'update', 'remove', 'enable', 'disable', 'preview'],
            description: 'list/preview need no other field; add needs text; update needs id and accepts text/order/enabled; remove and enable/disable need id.',
          },
          id: { type: 'string', description: 'Required for update/remove/enable/disable; optional for add (generated when absent).' },
          text: { type: 'string', description: 'Required for add; optional for update. Trimmed and whitespace-collapsed.' },
          order: { type: 'integer', description: 'Optional safe-integer order; add appends, update preserves unless supplied.' },
          enabled: { type: 'boolean', description: 'Optional enabled state; add defaults true, update preserves unless supplied.' },
        },
      },
      confirm: { type: 'boolean', description: 'Applies only to writingRules. The candidates path ignores it: model-supplied booleans never approve a candidate proposal.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          applied: { type: 'array', required: true, items: { type: 'string' } },
          rejected: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                name: { type: 'string', required: true },
                reason: { type: 'string', required: true },
              },
            },
          },
          path: { type: 'string', required: true },
          revision: { type: 'integer', required: true },
          proposal: proposalSchema,
          writingRules: {
            type: 'object',
            additionalProperties: false,
            description: 'Present only for a writingRules call: the action result.',
            properties: {
              action: { type: 'string', required: true, enum: ['list', 'add', 'update', 'remove', 'enable', 'disable', 'preview'] },
              ok: { type: 'boolean', required: true },
              error: { type: 'string' },
              rules: {
                type: 'array',
                required: true,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    id: { type: 'string', required: true },
                    text: { type: 'string', required: true },
                    enabled: { type: 'boolean', required: true },
                    order: { type: 'integer', required: true },
                  },
                },
              },
              promptSection: { type: 'string' },
              path: { type: 'string', required: true },
              version: { type: 'string' },
            },
          },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.proposal !== undefined
          ? renderProposalView(value.proposal)
          : value.writingRules === undefined
            ? renderApplyRefusal(value)
            : renderWritingRulesResult(value.writingRules),
      }],
    },
    async execute(args, exec) {
      const agent = requireAgent(exec.agent, 'personality_apply')
      if ((agent.role ?? 'agent') === 'subagent') throw /* plain-error: legacy */ new Error('personality_apply is unavailable to subagents')
      if (args.candidates !== undefined) {
        if (args.writingRules !== undefined) {
          return refusal(ctx, 'pass exactly one of candidates or writingRules, not both')
        }
        try {
          const request = args.candidates as CandidateRequest
          const sessionId = String(agent.session.id)
          let view: PersonalityProposalView
          if (request.action === 'prepare') {
            if (!Array.isArray(request.candidateIds)) {
              return refusal(ctx, 'candidates.action "prepare" needs candidateIds from personality_analyze')
            }
            view = store.prepareCandidates({
              userId: PERSONALITY_USER_ID,
              sessionId,
              candidateIds: request.candidateIds,
            })
          } else {
            if (typeof request.proposalId !== 'string' || request.proposalId === '') {
              return refusal(ctx, 'candidates.action "status" needs proposalId from prepare')
            }
            view = store.getForSession(PERSONALITY_USER_ID, sessionId, request.proposalId)
          }
          return {
            applied: [],
            rejected: [],
            path: globalPersonalityPath(ctx.systemEnvironment),
            revision: 0,
            proposal: proposalOutput(view),
          }
        } catch (error: unknown) {
          return {
            applied: [],
            rejected: [{ name: '', reason: error instanceof Error ? error.message : String(error) }],
            path: globalPersonalityPath(ctx.systemEnvironment),
            revision: 0,
          }
        }
      }
      if (args.writingRules !== undefined) {
        if (!args.confirm) {
          return writingRulesFailure(ctx, args.writingRules, 'confirm must be the literal true; the user must explicitly ask to apply')
        }
        const result = await runWritingRuleAction(ctx, args.writingRules, exec.signal)
        if (result.ok && WRITING_RULE_WRITE_ACTIONS.has(result.action)) await refresh(agent)
        return {
          applied: [],
          rejected: [],
          path: writingRulesPath(ctx.systemEnvironment),
          revision: 0,
          writingRules: { ...result, rules: [...result.rules] },
        }
      }
      return refusal(ctx, 'pass candidates or writingRules')
    },
  })
}

/** One whole-call refusal for an unusable candidate/writingRules combination. */
function refusal(ctx: Context, reason: string) {
  return { applied: [], rejected: [{ name: '', reason }], path: globalPersonalityPath(ctx.systemEnvironment), revision: 0 }
}

/** Render a candidate refusal. */
function renderApplyRefusal(value: { rejected: readonly { name: string; reason: string }[] }): string {
  const lines = ['No personality entry was written.']
  for (const item of value.rejected) lines.push(`- rejected ${item.name}: ${item.reason}`)
  return lines.join('\n')
}

/** One writingRules call refused before any read because confirmation was not literal true. */
function writingRulesFailure(ctx: Context, input: WritingRuleInput, reason: string) {
  return {
    applied: [],
    rejected: [],
    path: writingRulesPath(ctx.systemEnvironment),
    revision: 0,
    writingRules: { action: input.action, ok: false, error: reason, rules: [], path: writingRulesPath(ctx.systemEnvironment) },
  }
}

/** Require the owning agent session a tool needs. */
function requireAgent(agent: Agent | undefined, tool: string): Agent {
  /* v8 ignore next -- the tool runtime always passes the owning agent. */
  if (agent === undefined) throw /* plain-error: legacy */ new Error(`${tool} requires an owning agent`)
  return agent
}
