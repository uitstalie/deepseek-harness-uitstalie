/**
 * Capability judgement for one connected MCP server. The SDK answers an
 * undeclared capability with an empty page, so every caller that lists or
 * reports server data reads the `initialize` answer here instead.
 *
 * @module
 */

import type { Client } from '@modelcontextprotocol/client'

/** Capabilities a server may advertise in its `initialize` answer. */
export type McpServerCapability = 'tools' | 'resources' | 'prompts'

/**
 * Whether the connected server advertised one capability.
 * @param client - the connected SDK client.
 * @param capability - the capability the caller needs.
 * @returns true only when `initialize` advertised it; a server that advertises
 *   none is answering "unsupported", not "empty".
 */
export function declaresCapability(client: Client, capability: McpServerCapability): boolean {
  return client.getServerCapabilities()?.[capability] !== undefined
}
