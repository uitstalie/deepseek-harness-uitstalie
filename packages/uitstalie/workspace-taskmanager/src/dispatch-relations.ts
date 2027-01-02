/**
 * The dispatch relations a workspace recorded, as a service other packages read.
 *
 * A delivery records one relation in the *receiving* workspace
 * (`workspaces/<id>/dispatches/<source>~<target>.json`), which is what makes a
 * later reply authorized. This module republishes that fact under one service
 * name so a read can ask "did this caller dispatch into that Session?" without
 * knowing where the relation lives or parsing it again.
 *
 * The relation is durable and host-restart bound: it is a file, not a live
 * Session, so an answer here does not depend on either Session still being
 * loaded.
 *
 * @module @deepseek-ai/dsh-workspace-tools/dispatch-relations
 */

import type { Context } from '@deepseek-ai/cordis'
import { WORKSPACE_DISPATCH_RELATIONS_SERVICE } from '@deepseek-ai/dsh-feature/constant'
import { dispatchPath, recordsRoot } from './store.ts'

export { WORKSPACE_DISPATCH_RELATIONS_SERVICE } from '@deepseek-ai/dsh-feature/constant'

/** What a reader may ask about recorded dispatch relations. */
export interface DispatchRelationsService {
  /**
   * Whether `sourceSessionId` dispatched into `targetSessionId`.
   * @param sourceSessionId - the Session that sent the delivery.
   * @param targetSessionId - the Session that received it.
   * @param signal - cancellation for the store reads.
   * @returns true when at least one recorded relation names that exact pair.
   */
  sentBy(sourceSessionId: string, targetSessionId: string, signal?: AbortSignal): Promise<boolean>
}

/**
 * Find the dispatch relation for one ordered pair.
 *
 * The relation is stored in the receiving workspace, so the lookup walks the
 * workspace roots rather than assuming which one received it. The pair is
 * matched exactly: a relation recorded in the other direction, or for another
 * target, does not answer for this one.
 * @param ctx - context carrying the `.dsh` store.
 * @param sourceSessionId - the Session that sent the delivery.
 * @param targetSessionId - the Session that received it.
 * @param signal - cancellation for the store reads.
 * @returns true when a relation file for that pair exists.
 */
export async function findDispatchRelation(
  ctx: Context,
  sourceSessionId: string,
  targetSessionId: string,
  signal?: AbortSignal,
): Promise<boolean> {
  if (sourceSessionId === targetSessionId) return false
  const root = recordsRoot()
  const query = await ctx.dshStore.query(undefined, root, {
    scope: 'global',
    ...signal === undefined ? {} : { signal },
  })
  if (query.kind !== 'directory') return false
  const prefix = `${root}/`
  const workspaces = query.entries.flatMap((entry) => {
    if (entry.kind !== 'directory' || !entry.path.startsWith(prefix)) return []
    const rest = entry.path.slice(prefix.length)
    return rest !== '' && !rest.includes('/') ? [rest] : []
  })
  for (const workspaceId of workspaces) {
    const read = await ctx.dshStore.readFile(undefined, dispatchPath(workspaceId, sourceSessionId, targetSessionId), {
      scope: 'global',
      ...signal === undefined ? {} : { signal },
    })
    if (read.text !== undefined) return true
  }
  return false
}

/**
 * Publish the dispatch-relation lookup for other packages.
 * @param ctx - context carrying the `.dsh` store.
 */
export function provideDispatchRelations(ctx: Context): void {
  ctx.provide(WORKSPACE_DISPATCH_RELATIONS_SERVICE, {
    sentBy: (sourceSessionId: string, targetSessionId: string, signal?: AbortSignal) =>
      findDispatchRelation(ctx, sourceSessionId, targetSessionId, signal),
  } satisfies DispatchRelationsService)
}
