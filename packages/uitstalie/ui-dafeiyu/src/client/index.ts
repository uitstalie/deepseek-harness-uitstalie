/**
 * The FWK core bundle page's browser plugin: contributes the page shell that
 * hosts the `.dsh` rules and store configuration child slot. The page has no
 * capability list, status list, switch, or organizer configuration of its own;
 * each plugin is enabled from the Plugins page.
 *
 * @module @deepseek-ai/dsh-client-ui-dafeiyu/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: pulls `plugins.bundle.config` declarations.
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { CoreBundlePage } from './CoreBundlePage.tsx'
import { FWK_CORE_BUNDLE } from '../section.ts'

export type { CoreBundlePageProps } from './CoreBundlePage.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** The `.dsh` rules and store configuration section inside the FWK core bundle page. */
    'fwkCore.dsh': { kind: 'single'; scope: 'root'; owner: {} }
  }
}

/** This package's plugin name. */
export const name = 'ui-dafeiyu'

/** Required services: the page contributes only its slot-based shell. */
export const inject = ['slots']

/**
 * Contribute the FWK core bundle page and declare its `.dsh` child slot.
 * @param ctx - browser plugin context carrying the slot registry.
 */
export function apply(ctx: ClientContext): void {
  ctx.inject(['slots'], (scoped) => {
    scoped.slots.inject('plugins.bundle.config', () => scoped.slots.register({
      name: 'plugins.bundle.config',
      key: FWK_CORE_BUNDLE,
      children: { 'fwkCore.dsh': { kind: 'single', scope: 'root' } },
    }, CoreBundlePage))
  })
}
