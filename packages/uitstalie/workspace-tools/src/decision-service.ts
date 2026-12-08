/**
 * The decision-ledger writer other packages call for a dispatch they make
 * themselves.
 *
 * The workspace ledger belongs to this toolset, but not every dispatch is a
 * `workspace_sessions` call: a delegation to a child agent starts its child
 * from the subagent runtime, which owns neither the ledger nor the workspace
 * scope. This module publishes the one write that such a caller needs, so the
 * row is produced by the package that owns the ledger and the scope resolution
 * stays here instead of being re-implemented by each dispatcher.
 *
 * A caller that passes no dispatcher has no row to write: the row names who
 * decided, and the ledger never records an anonymous dispatch.
 *
 * @module @deepseek-ai/dsh-workspace-tools/decision-service
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { readDecisionLedger } from './decision-archive.ts'
import { recordDecisionFrom } from './ledger.ts'
import { resolveWorkspace, workspaceOwningSession } from './scope.ts'

/** Service key the decision-recording seam publishes. */
export const WORKSPACE_DECISIONS_SERVICE = 'workspaceDecisions'

/** One dispatch another package asks the workspace ledger to record. */
export interface WorkspaceDispatchDecision {
  /** The dispatched request text; bounded to one line by the ledger. */
  readonly request: string
  /** Session the dispatch reached or starts. */
  readonly targetSessionId: string
  /** Task the dispatch fulfills, when the caller has one. */
  readonly taskId?: string | undefined
  /** Session that made the decision; its workspace owns the row. */
  readonly dispatcher: Session
}

/** Which turns of one Session recorded a decision. */
export interface SessionDecisionTurns {
  /** Whether the Session belongs to a registered workspace whose ledger was read. */
  readonly registered: boolean
  /** Turns of that Session that hold at least one decision row, ascending. */
  readonly turns: readonly number[]
  /**
   * Rows that could have been written in a turn this answer cannot name: rows of
   * this Session without a turn, and rows without a dispatcher at all. A caller
   * must not read a turn as decision-free while any of these could belong to it.
   */
  readonly unknownTurnRows: number
}

/** What the decision seam offers its callers. */
export interface WorkspaceDecisionsService {
  /**
   * Append one dispatch decision to the dispatcher's workspace ledger.
   * @param input - the request, the target Session, and the dispatching Session.
   * @param signal - cancellation for the reads and the write.
   * @returns the appended row's identity and the workspace that owns it.
   * @throws WorkspaceRecordError `WORKSPACE_DECISION_UNRECORDED` when the row cannot be appended.
   * @throws WorkspaceScopeError when the dispatcher belongs to no registered workspace.
   */
  recordDispatch(
    input: WorkspaceDispatchDecision,
    signal?: AbortSignal,
  ): Promise<{ readonly decisionId: string; readonly workspaceId: string }>

  /**
   * Report which turns of one Session recorded a decision.
   *
   * A caller that unloads turns of deciding nothing needs the answer to be
   * exact, so the result separates "no row names this turn" from "a row could
   * name this turn and does not say which": only an empty turn list with no
   * unknown rows proves a turn decided nothing.
   * @param sessionId - Session whose turns are asked about.
   * @param signal - cancellation for the ledger read.
   * @returns the registered flag, the deciding turns, and the unattributable rows.
   */
  decidedTurns(sessionId: string, signal?: AbortSignal): Promise<SessionDecisionTurns>
}

/**
 * Publish the decision writer for other packages.
 *
 * The workspace is the dispatcher's own: a decision is recorded where it was
 * made, and a package that dispatches into another workspace records nothing
 * here — that dispatch names its workspace explicitly and is not this seam's
 * caller.
 * @param ctx - context carrying the `.dsh` store, session-query, and registry.
 */
export function provideWorkspaceDecisions(ctx: Context): void {
  const service: WorkspaceDecisionsService = {
    async recordDispatch(input, signal) {
      const scope = await resolveWorkspace(ctx, input.dispatcher, 'dispatch')
      const row = await recordDecisionFrom(ctx, String(scope.workspace.id), input.dispatcher, {
        request: input.request,
        targetSessionId: input.targetSessionId,
        ...input.taskId === undefined ? {} : { taskId: input.taskId },
      }, signal === undefined ? {} : { signal })
      return { decisionId: row.id, workspaceId: String(scope.workspace.id) }
    },
    async decidedTurns(sessionId, signal) {
      const workspace = workspaceOwningSession(ctx, sessionId)
      // A Session outside every workspace has no ledger to decide anything in;
      // that is "unknown", not "no decisions", and the caller treats it so.
      if (workspace === undefined) return { registered: false, turns: [], unknownTurnRows: 0 }
      const ledger = await readDecisionLedger(ctx, String(workspace.id), signal)
      const turns = new Set<number>()
      let unknownTurnRows = 0
      for (const row of ledger.records) {
        // A row written before the ledger named its dispatcher could belong to
        // any Session in this workspace, so it makes every turn unsure.
        if (row.dispatcherSessionId === undefined) {
          unknownTurnRows += 1
          continue
        }
        if (row.dispatcherSessionId !== sessionId) continue
        if (row.dispatcherTurn === undefined) unknownTurnRows += 1
        else turns.add(row.dispatcherTurn)
      }
      return { registered: true, turns: [...turns].sort((left, right) => left - right), unknownTurnRows }
    },
  }
  ctx.provide(WORKSPACE_DECISIONS_SERVICE, service)
}
