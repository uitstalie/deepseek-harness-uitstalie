/**
 * The token calculator capability: a `count_tokens` tool and `/tokens` command backed by the
 * bundled DeepSeek V4 tokenizer.
 *
 * The plugin row registers its `count_tokens` tool contribution and its `/tokens` command
 * together; disabling the row withdraws both. Counting is offline and pure: the tokenizer asset
 * ships with the package and nothing is written.
 * @module @deepseek-ai/dsh-token-calculator
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Contribution } from '@deepseek-ai/dsh-dafeiyu'
import { registerTokensCommand } from './commands.ts'
import { countTokensTool } from './tool.ts'

/** Cordis plugin name. */
export const name = 'token-calculator'
/** The capability organizer that wires the tool. */
export const inject = ['dafeiyu']

export { TOKENS_COMMAND_NAME, TOKENS_COMMAND_USAGE, registerTokensCommand, tokensCommand } from './commands.ts'
export { TOKEN_TEXT_MAX_BYTES, TOKEN_TOOL_NAME, countTokensTool } from './tool.ts'
export { countTokens, encodeTokens, loadTokenizer } from '@deepseek-ai/dsh-deepseek-tokenizer'
export type { CountTokensOptions, TokenCount } from '@deepseek-ai/dsh-deepseek-tokenizer'

/**
 * Register the token-calculator tool contribution and the `/tokens` command.
 * @param ctx - plugin context carrying the organizer (and optionally the command registry).
 */
export function apply(ctx: Context): void {
  const registration = ctx.dafeiyu.register({
    id: 'tokens',
    create: (): Contribution => ({
      tools: () => [countTokensTool()],
    }),
  })
  ctx.effect(() => registration, 'token-calculator.register()')

  ctx.inject(['commands'], (commandCtx) => {
    ctx.effect(() => registerTokensCommand(commandCtx), 'token-calculator.commands()')
  })
}
