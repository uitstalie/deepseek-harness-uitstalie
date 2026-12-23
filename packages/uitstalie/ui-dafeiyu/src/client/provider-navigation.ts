/**
 * Capability provider links resolve to the provider's self-developed plugin page.
 *
 * Providers still declare their legacy `settings.sectionId` in capability metadata; this map
 * translates that id to the bundle package name whose `plugins.bundle.config` page now hosts
 * the provider's settings.
 *
 * @module @deepseek-ai/dsh-client-ui-dafeiyu/provider-navigation
 */

/** Legacy provider section id to the self-developed bundle package that hosts its page. */
const PROVIDER_BUNDLE_BY_SECTION: Readonly<Record<string, string>> = {
  memory: '@deepseek-ai/dsh-uitstalie-memory',
  personality: '@deepseek-ai/dsh-uitstalie-personality',
  'output-style': '@deepseek-ai/dsh-uitstalie-personality',
  'writing-rules': '@deepseek-ai/dsh-uitstalie-personality',
  'persona-card': '@deepseek-ai/dsh-uitstalie-personality',
  workspace: '@deepseek-ai/dsh-uitstalie-workspace',
  'workspace-tools': '@deepseek-ai/dsh-uitstalie-workspace',
  'token-calculator': '@deepseek-ai/dsh-uitstalie-token-calculator',
  'home-backup': '@deepseek-ai/dsh-uitstalie-home-backup',
  'writing-lint': '@deepseek-ai/dsh-uitstalie-writing-lint',
  'tool-writing-lint': '@deepseek-ai/dsh-uitstalie-writing-lint',
  models: '@deepseek-ai/dsh-uitstalie-models',
  'models-dev': '@deepseek-ai/dsh-uitstalie-models',
}

/**
 * Resolve the plugin page bundle package for one capability provider's legacy section id.
 * @param sectionId - `settings.sectionId` from the provider descriptor.
 * @returns The target bundle package name, or undefined when no plugin page owns that id.
 */
export function providerBundleForSection(sectionId: string): string | undefined {
  return PROVIDER_BUNDLE_BY_SECTION[sectionId]
}
