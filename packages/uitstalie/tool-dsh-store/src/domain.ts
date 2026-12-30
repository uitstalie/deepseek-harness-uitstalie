/**
 * Shared argument and rendering helpers of the `.dsh` domain tools.
 * @module @deepseek-ai/dsh-tool-dsh-store/domain
 */

import { ToolArgsError } from '@deepseek-ai/dsh-tools'

/** Write intent one domain write names explicitly. */
export type DomainWriteExpect = 'create' | 'replace'

/**
 * Validate the explicit write expectation of a domain write.
 * @param expect - caller-supplied expectation.
 * @returns the accepted expectation.
 * @throws ToolArgsError when the expectation is missing or unrecognized.
 */
export function parseExpect(expect: string | undefined): DomainWriteExpect {
  if (expect === 'create' || expect === 'replace') return expect
  throw new ToolArgsError(['`expect` must be `create` or `replace` for a write'])
}

/**
 * Resolve one domain path relative to `.dsh` and refuse paths outside its namespace.
 * @param normalizer - the store's path normalizer.
 * @param path - model-supplied path relative to `.dsh`.
 * @param belongs - namespace predicate for the tool.
 * @param namespace - namespace name for the error message.
 * @returns the normalized store-relative path.
 * @throws ToolArgsError when the path is outside the namespace or names the namespace root itself.
 */
export function domainPath(
  normalizer: (path: string) => string,
  path: string,
  belongs: (displayPath: string) => boolean,
  namespace: 'rules' | 'skills',
): string {
  const normalized = normalizer(path)
  if (!belongs(normalized) || normalized === namespace) {
    throw new ToolArgsError([`path must name a ${namespace} entry under \`${namespace}/\`, got ${JSON.stringify(path)}`])
  }
  return normalized
}

/** Common output schema properties shared by both domain tools. */
export const DOMAIN_OUTPUT_PROPERTIES = {
  action: { type: 'string' as const, required: true as const, enum: ['list', 'read', 'write', 'delete'] },
  path: { type: 'string' as const },
  entries: {
    type: 'array' as const,
    items: {
      type: 'object' as const,
      additionalProperties: false,
      properties: {
        path: { type: 'string' as const, required: true as const },
        kind: { type: 'string' as const, required: true as const },
        size: { type: 'integer' as const },
      },
    },
  },
  text: { type: 'string' as const },
  exists: { type: 'boolean' as const },
  created: { type: 'boolean' as const },
  updated: { type: 'boolean' as const },
  deleted: { type: 'boolean' as const },
}
