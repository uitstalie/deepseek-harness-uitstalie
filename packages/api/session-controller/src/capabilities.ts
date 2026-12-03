/** Deployment capability answers shared by `session.describe` and the endpoints they gate. */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionDescribeValue, SessionCapability } from './types.ts'

function unavailable(reason: string): SessionCapability {
  return { available: false, reason }
}

/**
 * Report whether the mounted query provider serves full-text search.
 * The provider's own answer is authoritative: search may be disabled while
 * exact reads, filters, traces, and listing stay available.
 * @param ctx - Host context carrying the Session capability assembly.
 * @returns search availability and the provider's reason when unavailable.
 */
export function searchCapability(ctx: Context): SessionCapability {
  const provider = ctx.get('sessionQuery')
  if (provider === undefined) {
    return unavailable('no @deepseek-ai/dsh-session-query provider is mounted to serve Session search')
  }
  const availability = provider.searchAvailability()
  return availability.available ? { available: true } : unavailable(availability.reason)
}

/**
 * Report whether this deployment mounts the persisted projection cache.
 * Mounting the provider service is its availability registration; the cache
 * then serves migration-required hints and list columns for cold Sessions.
 * @param ctx - Host context carrying the Session capability assembly.
 * @returns cache availability and the absent provider when unavailable.
 */
export function projectionCacheCapability(ctx: Context): SessionCapability {
  return ctx.get('sessionProjectionCache') === undefined
    ? unavailable('no @deepseek-ai/dsh-session-projection-cache provider is mounted to serve projection hints')
    : { available: true }
}

/**
 * Report whether this deployment mounts the attachment store.
 * @param ctx - Host context carrying the Session capability assembly.
 * @returns attachment availability and the absent provider when unavailable.
 */
export function attachmentsCapability(ctx: Context): SessionCapability {
  return ctx.get('attachments') === undefined
    ? unavailable('no @deepseek-ai/dsh-attachment provider is mounted to serve attachment reads')
    : { available: true }
}

/**
 * Compose the deployment facts `session.describe` returns.
 * @param ctx - Host context carrying the Session capability assembly.
 * @param nativeOpen - native workspace-path opening answered by its owner.
 * @returns one capability entry per fact; an unavailable entry names its reason.
 */
export function describeSessionCapabilities(
  ctx: Context,
  nativeOpen: SessionCapability,
): SessionDescribeValue {
  return {
    projections: { cache: projectionCacheCapability(ctx) },
    search: searchCapability(ctx),
    attachments: attachmentsCapability(ctx),
    nativeOpen,
  }
}
