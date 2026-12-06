/**
 * The storage route for the `workspace` domain, as its own plugin.
 *
 * The route must be registered before the domain facility can mount, and the
 * toolset itself injects `workspaceRegistry`, so publishing the route from the
 * toolset closes a dependency cycle: registry → storage domain → route →
 * toolset → registry. This entry injects only the storage hub, so the chain
 * resolves in one direction: route → storage domain → registry → toolset.
 *
 * @module @deepseek-ai/dsh-workspace-tools/startup
 */

import type { Context } from '@deepseek-ai/cordis'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { mountWorkspaceStorageRoute } from './workspace-storage-route.ts'

/** Plugin name in the composition. */
export const name = 'workspace-storage-route'

/** The only service this entry needs; the domain facility waits on what it provides. */
export const inject = ['storage']

/**
 * Register the route backend the `storage-domain` route names.
 * @param ctx - plugin context carrying the storage hub.
 */
export function apply(ctx: Context): void {
  mountWorkspaceStorageRoute(ctx, resolveDshHome())
}
