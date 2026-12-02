/**
 * The `job` family of an Agent's cancellation scope: a live owner turn that is
 * cancelled explicitly stops the background jobs that owner started. Installed
 * by every registry implementation through the seam's constructor, so it holds
 * for each of them through the abstract `list` and `kill` alone.
 *
 * @module @deepseek-ai/dsh-jobs
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type { JobRegistry } from './index.ts'

/**
 * Kill the live jobs owned by an Agent whose active work was cancelled. Owner
 * disposal already cancels jobs through their scoped cleanup, and a hook cancel
 * replaces failed work, so those causes leave jobs to their owners. A job
 * already `stopping` has its kill requested; killing it again would repeat the
 * producer's reason.
 * @param ctx - the registry's registration context.
 * @param registry - the registry whose `list` and `kill` answer.
 */
export function installJobOwnerCancellation(ctx: Context, registry: JobRegistry): void {
  ctx.on('agent/cancel', ({ agent, cause }) => {
    if (cause.kind === 'hook' || cause.kind === 'disposed') return
    for (const job of registry.list(agent.id)) {
      if (job.owner !== agent.id || job.status !== 'running') continue
      try {
        registry.kill(job.id, agent.id, "cancelled with the owner's turn")
      } catch (error: unknown) {
        // One producer refusing its cancel must not keep the owner's other jobs running.
        ctx.logger.warn(`jobs: killing "${job.id}" for a cancelled owner failed: ${String(error)}`)
      }
    }
  })
}
