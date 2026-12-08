/**
 * `workspace_judgment` — record a judgment the agent made without dispatching.
 *
 * The ledger already holds every dispatch, but not the two decisions that most
 * change a later reader's understanding: starting work on its own, and deciding
 * not to dispatch at all. This tool is the explicit way to write those down.
 *
 * It is a tool rather than an automatic hook because the alternative fills the
 * ledger with every passing consideration, which buries the decisions that
 * mattered. Nothing here runs on its own: a row exists because the agent called
 * this tool and named what it settled.
 *
 * @module @deepseek-ai/dsh-workspace-tools/judgment
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { WorkspaceScopeError } from './errors.ts'
import { recordJudgment } from './ledger.ts'
import { resolveWorkspace } from './scope.ts'

/** Longest question or conclusion the tool accepts before the ledger bounds it. */
const TEXT_LIMIT = 200

/**
 * Build `workspace_judgment`.
 * @param ctx - context carrying the store, session-query, and workspace registry.
 * @returns the tool definition.
 */
export function workspaceJudgmentTool(ctx: Context): ToolDefinition {
  return defineTool({
    lease: 'exempt',
    name: 'workspace_judgment',
    description:
      'Record a judgment you made without dispatching: you started on your own without delegating, or you decided '
      + 'not to dispatch. Write one only for a decision that would change what a later reader understands — the '
      + 'ledger is not a transcript, and a row per passing thought buries the ones that mattered. Give the question '
      + 'you were answering, what you settled, and why. The row is found again by workspace, Session, and turn '
      + 'through `workspace_tasks` with `action: "decisions"`; a refused write fails loudly, never silently.',
    parameters: {
      workspace: {
        type: 'string',
        description: 'Workspace id; defaults to the caller\'s.',
      },
      question: {
        type: 'string',
        required: true,
        description: `What you were deciding, in one line (up to ${String(TEXT_LIMIT)} characters kept).`,
      },
      conclusion: {
        type: 'string',
        required: true,
        description: `What you settled on, in one line (up to ${String(TEXT_LIMIT)} characters kept).`,
      },
      reason: {
        type: 'string',
        required: true,
        description: 'Why that is the right call: the evidence or constraint that decided it.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          workspace: { type: 'string', required: true },
          id: { type: 'string', required: true },
          at: { type: 'string', required: true },
          turn: { type: 'integer' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `judgment ${value.id} recorded in ${value.workspace}`
          + `${value.turn === undefined ? '' : ` at turn ${String(value.turn)}`} (${value.at})`,
      }],
    },
    async execute(args, exec) {
      const session = exec.agent?.session
      if (session === undefined) {
        throw new WorkspaceScopeError('workspace_judgment requires a caller Session', 'WORKSPACE_UNKNOWN')
      }
      const scope = await resolveWorkspace(ctx, session, 'judgment.record', args.workspace)
      const row = await recordJudgment(ctx, String(scope.workspace.id), session, {
        question: args.question,
        conclusion: args.conclusion,
        reason: args.reason,
      }, { signal: exec.signal })
      return {
        workspace: String(scope.workspace.id),
        id: row.id,
        at: row.at,
        ...row.dispatcherTurn === undefined ? {} : { turn: row.dispatcherTurn },
      }
    },
  })
}
