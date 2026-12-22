/**
 * Estimate retained heap bytes for a JSON-compatible immutable value without
 * allocating a serialized copy. The result is approximate and is intended
 * only for bounding in-memory caches.
 */

/**
 * Estimate the retained V8 heap cost of a frozen JSON value tree.
 * @param value - parsed JSON-compatible value to estimate.
 * @returns approximate retained bytes, including string and container overhead.
 */
export function estimateRetainedBytes(value: unknown): number {
  let bytes = 0
  const stack: unknown[] = [value]
  while (stack.length > 0) {
    const current = stack.pop()
    if (typeof current === 'string') {
      bytes += 24 + current.length * 2
    } else if (typeof current === 'number' || typeof current === 'bigint') {
      bytes += 8
    } else if (Array.isArray(current)) {
      bytes += 32 + current.length * 8
      for (const item of current) stack.push(item)
    } else if (current !== null && typeof current === 'object') {
      const keys = Object.keys(current)
      bytes += 24 + keys.length * 16
      for (const key of keys) stack.push((current as Record<string, unknown>)[key])
    }
  }
  return bytes
}
