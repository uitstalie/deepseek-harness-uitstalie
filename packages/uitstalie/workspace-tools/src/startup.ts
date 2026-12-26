/**
 * Legacy storage-route entry kept for profiles and compositions that still name
 * `@deepseek-ai/dsh-workspace-tools/startup`. The built-in workspace storage
 * component owns the route, mirror, and removal guard.
 *
 * @module @deepseek-ai/dsh-workspace-tools/startup
 */

import type { Context } from '@deepseek-ai/cordis'
import * as storage from '@deepseek-ai/dsh-workspace-storage'
import type { Config as StorageConfig } from '@deepseek-ai/dsh-workspace-storage'

export { inject, name } from '@deepseek-ai/dsh-workspace-storage'

/** Configuration accepted by the built-in workspace storage component. */
export const Config = storage.Config

/**
 * Run the built-in workspace storage component, keeping the legacy profile's
 * removal guard pointed at the external workspace bundle by default.
 * @param ctx - plugin context carrying the storage hub.
 * @param config - optional overrides forwarded to the built-in component.
 */
export function apply(ctx: Context, config: StorageConfig = {}): void {
  storage.apply(ctx, {
    removableBundlePackage: config.removableBundlePackage ?? '@deepseek-ai/dsh-uitstalie-workspace',
  })
}
