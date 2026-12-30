/**
 * The FWK core plugin page: an empty configuration shell. The FWK core bundle
 * has no configuration controls; plugin enablement stays on the Plugins page.
 *
 * @module @deepseek-ai/dsh-client-ui-dafeiyu/CoreBundlePage
 */

import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import styles from './CoreBundlePage.module.css'

/** Props of the FWK core plugin page. */
export type CoreBundlePageProps = PropsRuntime<'plugins.bundle.config'>

/**
 * Render the empty FWK core bundle page shell.
 * @param _props - configuration page owner props.
 * @returns The page content.
 */
export function CoreBundlePage(_props: CoreBundlePageProps) {
  return (
    <div className={styles.page} data-fwk-core-page />
  )
}
