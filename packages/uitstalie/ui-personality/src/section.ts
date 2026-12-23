/**
 * Identity of the self-developed personality bundle page shared by the host entry and the browser half.
 * @module @deepseek-ai/dsh-client-ui-personality/section
 */

/** Self-developed personality bundle package that owns the Plugins configuration page. */
export const PERSONALITY_BUNDLE_PACKAGE = '@deepseek-ai/dsh-uitstalie-personality'

/** Tabs of the personality bundle page, in display order. */
export const PERSONALITY_PAGE_TABS = ['output-style', 'writing-rules', 'persona-card'] as const

/** One tab of the personality bundle page. */
export type PersonalityPageTab = (typeof PERSONALITY_PAGE_TABS)[number]
