import type { AssistantBlock } from '@deepseek-ai/dsh-client-ui-conversation/client'

/**
 * Test whether Assistant blocks contain a user-facing reply rather than only
 * reasoning or Tool-call protocol material.
 * @param blocks - Assistant content blocks.
 * @returns whether the blocks contain visible reply content.
 */
export function hasAssistantReplyContent(blocks: readonly AssistantBlock[]): boolean {
  return blocks.some((block) => {
    if (block.kind === 'reasoning' || block.kind === 'tool-call') return false
    if (block.kind === 'text') return block.text.trim() !== ''
    return true
  })
}

/**
 * Test whether Assistant blocks are a mid-turn progress update: visible
 * text-only reply content in a Step that also carries a Tool call. A Step
 * without Tool calls is a final answer or a Notice/record reply and keeps
 * ordinary reply presentation.
 * @param blocks - Assistant content blocks.
 * @returns whether the blocks are progress narration beside Tool work.
 */
export function isAssistantProgressUpdate(blocks: readonly AssistantBlock[]): boolean {
  let hasText = false
  let hasToolCall = false
  for (const block of blocks) {
    if (block.kind === 'tool-call') {
      hasToolCall = true
      continue
    }
    if (block.kind === 'reasoning') continue
    if (block.kind !== 'text') return false
    if (block.text.trim() !== '') hasText = true
  }
  return hasText && hasToolCall
}
