/**
 * The merged FWK core plugin page: the former capabilities list plus the `.dsh` rules and store
 * configuration child slot contributed by `ui-tool-dsh-store`.
 *
 * @module @deepseek-ai/dsh-client-ui-dafeiyu/CoreBundlePage
 */

import type { InjectFace, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { CapabilitiesSection, type CapabilitiesSectionInjected } from './CapabilitiesSection.tsx'
import styles from './CoreBundlePage.module.css'

/** Injected page face shared with the capability list. */
export type CoreBundlePageInjected = CapabilitiesSectionInjected

/** Props of the merged FWK core plugin page. */
export type CoreBundlePageProps = PropsRuntime<'plugins.bundle.config'> & PropsRenderSlots<'fwkCore.dsh'>
  & InjectFace<CoreBundlePageInjected>

/**
 * Render the capabilities section and the `.dsh` child slot on the FWK core bundle page.
 * @param props - configuration page owner props, child-slot renderer, and capabilities face.
 * @returns The merged page content.
 */
export function CoreBundlePage(props: CoreBundlePageProps) {
  return (
    <div className={styles.page} data-fwk-core-page>
      <CapabilitiesSection {...props} />
      {props.renderSlot('fwkCore.dsh', {})}
    </div>
  )
}
