/**
 * The FWK core plugin page: a shell for the `.dsh` rules and store
 * configuration child slot contributed by `ui-tool-dsh-store`. It renders no
 * capability list, status list, or organizer switch.
 *
 * @module @deepseek-ai/dsh-client-ui-dafeiyu/CoreBundlePage
 */

import type { PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import styles from './CoreBundlePage.module.css'

/** Props of the FWK core plugin page. */
export type CoreBundlePageProps = PropsRuntime<'plugins.bundle.config'> & PropsRenderSlots<'fwkCore.dsh'>

/**
 * Render the `.dsh` child slot on the FWK core bundle page.
 * @param props - configuration page owner props and child-slot renderer.
 * @returns The page content.
 */
export function CoreBundlePage(props: CoreBundlePageProps) {
  return (
    <div className={styles.page} data-fwk-core-page>
      {props.renderSlot('fwkCore.dsh', {})}
    </div>
  )
}
