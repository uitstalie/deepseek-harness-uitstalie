/**
 * Per-task dispatch budget: how much one task chain may consume before dispatch
 * stops.
 *
 * The budget bounds one task, not the workspace: a new task starts with its own
 * round count and wall clock. Any exhausted limit refuses the dispatch before the
 * decision row is written, so nothing is delivered; the caller returns to the
 * person instead of retrying, and no call parameter bypasses the refusal.
 * @module @deepseek-ai/dsh-workspace-tools/budget
 */
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type { TaskBudget, TaskBudgetUsage, TaskRecord } from './records.ts'
import { WorkspaceSessionError } from './errors.ts'
import { readTask, writeTask } from './store.ts'

/** Dispatches one task may record before the budget stops it. */
export const DEFAULT_MAX_ROUNDS = 3

/** Context tokens a dispatch target may occupy before the budget stops it. */
export const DEFAULT_MAX_TOKENS = 200_000

/** Wall-clock milliseconds one task may run before the budget stops it. */
export const DEFAULT_MAX_WALL_CLOCK_MS = 7_200_000

/** One exhausted budget limit. */
export type BudgetLimit = 'rounds' | 'tokens' | 'wallclock'

/** Effective limits of one task's budget, defaults filled in. */
export interface BudgetLimits {
  /** Dispatches the task chain may record. */
  readonly maxRounds: number
  /** Context tokens a dispatch target may occupy. */
  readonly maxTokens: number
  /** Wall-clock milliseconds from the task's budget start. */
  readonly maxWallClockMs: number
}

/** One budget limit at or past its ceiling. */
export interface BudgetViolation {
  /** Limit that stopped the dispatch. */
  readonly limit: BudgetLimit
  /** Consumption recorded and observed so far. */
  readonly used: number
  /** Ceiling the consumption reached. */
  readonly max: number
}

/**
 * Fill one task's budget defaults in.
 * @param budget - recorded overrides, when the task has any.
 * @returns the effective limits.
 */
export function budgetLimitsOf(budget: TaskBudget | undefined): BudgetLimits {
  return {
    maxRounds: budget?.maxRounds ?? DEFAULT_MAX_ROUNDS,
    maxTokens: budget?.maxTokens ?? DEFAULT_MAX_TOKENS,
    maxWallClockMs: budget?.maxWallClockMs ?? DEFAULT_MAX_WALL_CLOCK_MS,
  }
}

/** Consumption of one task's budget as its record reports it. */
export interface BudgetUsage {
  /** Dispatches recorded so far. */
  readonly rounds: number
  /** Highest context token count observed so far. */
  readonly tokens: number
  /** ISO-8601 instant the wall clock started. */
  readonly startedAt: string
}

/**
 * Read one task's budget consumption, defaulting an unrecorded task to zero.
 * @param task - task whose consumption is read.
 * @returns the recorded rounds, token peak, and wall-clock start.
 */
export function budgetUsageOf(task: TaskRecord): BudgetUsage {
  return {
    rounds: task.budgetUsage?.rounds ?? 0,
    tokens: task.budgetUsage?.tokens ?? 0,
    startedAt: task.budgetUsage?.wallClockStart ?? task.createdAt,
  }
}

/**
 * Report the first budget limit one dispatch would exceed.
 *
 * Rounds count dispatches that were recorded, the token figure is the higher of
 * the recorded peak and the target's current occupancy, and the wall clock runs
 * from the task's first dispatch. A limit reached exactly stops the dispatch, so
 * `maxRounds: 1` allows one dispatch.
 * @param task - task about to be dispatched.
 * @param observedTokens - target Session's current context tokens, zero for a new Session.
 * @param now - instant the dispatch is checked at.
 * @returns the exhausted limit, or undefined when the dispatch may proceed.
 */
export function budgetViolationOf(task: TaskRecord, observedTokens: number, now: Date): BudgetViolation | undefined {
  const limits = budgetLimitsOf(task.budget)
  const usage = budgetUsageOf(task)
  if (usage.rounds >= limits.maxRounds) {
    return { limit: 'rounds', used: usage.rounds, max: limits.maxRounds }
  }
  const tokens = Math.max(usage.tokens, observedTokens)
  if (tokens >= limits.maxTokens) {
    return { limit: 'tokens', used: tokens, max: limits.maxTokens }
  }
  const elapsed = now.getTime() - Date.parse(usage.startedAt)
  if (Number.isFinite(elapsed) && elapsed >= limits.maxWallClockMs) {
    return { limit: 'wallclock', used: elapsed, max: limits.maxWallClockMs }
  }
  return undefined
}

/**
 * Compose the refusal one exhausted budget produces.
 * @param taskId - task the dispatch serves.
 * @param violation - the limit that stopped it.
 * @returns the operator-facing sentence, including where the limit came from.
 */
export function budgetMessage(taskId: string, violation: BudgetViolation): string {
  const unit = budgetUnit(violation.limit)
  return `task ${taskId} reached its dispatch budget: ${violation.limit} ${String(violation.used)}/${String(violation.max)} ${unit}. `
    + 'The budget stops further dispatch and does not retry or downgrade: nothing was delivered, so report the '
    + 'situation to the person and wait for their decision on how to continue.'
}

/**
 * Name the quantity one budget limit counts.
 * @param limit - the exhausted limit.
 * @returns the unit shown in the refusal.
 */
function budgetUnit(limit: BudgetLimit): string {
  switch (limit) {
    case 'rounds':
      return 'dispatches'
    case 'tokens':
      return 'context tokens'
    case 'wallclock':
      return 'ms of wall clock'
  }
}

/**
 * Refuse one dispatch when its task's budget is exhausted.
 *
 * The check runs before the decision row is written, so a refusal leaves the
 * ledger, the target, and the task untouched.
 * @param ctx - context carrying the store.
 * @param workspaceId - workspace that owns the task.
 * @param taskId - task the dispatch serves.
 * @param observedTokens - target Session's current context tokens, zero for a new Session.
 * @param now - instant the dispatch is checked at.
 * @param signal - cancellation for the store read.
 * @throws WorkspaceSessionError `WORKSPACE_BUDGET_EXCEEDED` when a limit is reached.
 */
export async function requireDispatchBudget(
  ctx: Context,
  workspaceId: string,
  taskId: string,
  observedTokens: number,
  now: Date,
  signal: AbortSignal | undefined,
): Promise<void> {
  const stored = await readTask(ctx, workspaceId, taskId, signal)
  if (stored === undefined) return
  const violation = budgetViolationOf(stored.task, observedTokens, now)
  if (violation === undefined) return
  throw new WorkspaceSessionError(budgetMessage(taskId, violation), 'WORKSPACE_BUDGET_EXCEEDED')
}

/**
 * Record one dispatch against its task's budget.
 *
 * Called after the decision row is written, because a dispatch counts once it is
 * recorded: the round count advances, the token figure keeps the highest observed
 * occupancy (compaction may lower the live figure but does not refund budget),
 * and the wall clock starts at the first dispatch. The dispatch already happened,
 * so the caller reports a failure here instead of undoing it.
 * @param ctx - context carrying the store.
 * @param workspaceId - workspace that owns the task.
 * @param taskId - task the dispatch serves.
 * @param observedTokens - target Session's current context tokens, zero for a new Session.
 * @param at - ISO-8601 instant the dispatch was recorded.
 * @param options - Session supplying the store mode, and cancellation.
 */
export async function noteDispatchBudget(
  ctx: Context,
  workspaceId: string,
  taskId: string,
  observedTokens: number,
  at: string,
  options: { readonly session?: Session | undefined; readonly signal?: AbortSignal | undefined } = {},
): Promise<void> {
  const stored = await readTask(ctx, workspaceId, taskId, options.signal)
  if (stored === undefined) return
  const usage = budgetUsageOf(stored.task)
  const nextUsage: TaskBudgetUsage = {
    rounds: usage.rounds + 1,
    tokens: Math.max(usage.tokens, observedTokens),
    wallClockStart: usage.startedAt,
  }
  const next: TaskRecord = { ...stored.task, budgetUsage: nextUsage, updatedAt: at }
  await writeTask(ctx, workspaceId, next, {
    ...stored.version === undefined ? {} : { expected: stored.version },
    ...options.session === undefined ? {} : { session: options.session },
  })
}
