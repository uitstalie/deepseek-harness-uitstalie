/**
 * Identity of the merged FWK core plugin page and its `.dsh` child slot.
 *
 * The capability list and the `.dsh` rules/store configuration share the FWK core bundle
 * page; this slot lets `ui-tool-dsh-store` contribute its `.dsh` section without a runtime
 * import between feature plugins.
 *
 * @module @deepseek-ai/dsh-client-ui-dafeiyu/section
 */

/** Bundle package name whose page hosts the capability list and `.dsh` configuration. */
export const FWK_CORE_BUNDLE = '@deepseek-ai/dsh-uitstalie-fwk-core'

/** Child slot inside the FWK core page carrying the `.dsh` rules and store configuration section. */
export const FWK_CORE_DSH_SLOT = 'fwkCore.dsh'
