/** Request metadata exposed to pi-ai request contributors. */

import type { GenerateOptions } from '@deepseek-ai/dsh-llm'

/**
 * Model-hidden routing metadata from the exact prepared adapter call, shared by
 * the `llm-pi-ai/request-headers` and `llm-pi-ai/request-body` waterfall events.
 */
export interface PiAiRequestContext extends Readonly<Pick<GenerateOptions<string>,
  'provider' | 'model' | 'sessionId' | 'purpose'>> {
  /** Resolved endpoint of the model selected for this call. */
  readonly baseURL: string
}

/** Header-role alias of {@link PiAiRequestContext}. */
export type PiAiRequestHeaderContext = PiAiRequestContext
