/**
 * Registration and lookup of refresh sub-maintenance items with single-owner path checks.
 * @module @deepseek-ai/dsh-refresh/registry
 */

import { RefreshToolError } from './errors.ts'
import type { RefreshItemRegistration, RefreshService } from './types.ts'

/** One item's normalized owned-path declaration. */
interface OwnedPath {
  readonly item: string
  readonly path: string
  readonly pattern: RegExp | undefined
}

/** Normalize one workspace-relative owned path or pattern, rejecting escapes. */
function normalizeOwnedPath(raw: string, item: string): string {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new RefreshToolError(`item "${item}" declares an empty owned path`, 'REFRESH_REGISTRATION_INVALID')
  }
  if (raw.startsWith('/') || raw.includes('\\') || /^[A-Za-z]:/u.test(raw)) {
    throw new RefreshToolError(`item "${item}" owned path "${raw}" must be workspace-relative`, 'REFRESH_REGISTRATION_INVALID')
  }
  const segments: string[] = []
  for (const segment of raw.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      throw new RefreshToolError(`item "${item}" owned path "${raw}" must not contain parent segments`, 'REFRESH_REGISTRATION_INVALID')
    }
    segments.push(segment)
  }
  if (segments.length === 0) {
    throw new RefreshToolError(`item "${item}" owned path "${raw}" is empty after normalization`, 'REFRESH_REGISTRATION_INVALID')
  }
  return segments.join('/')
}

/** Compile a simple workspace path pattern where * matches within a segment and ** crosses segments. */
function compilePattern(path: string): RegExp | undefined {
  if (!/[*?]/u.test(path)) return undefined
  let source = '^'
  for (let i = 0; i < path.length; i++) {
    const char = path[i] ?? ''
    if (char === '*') {
      if (path[i + 1] === '*') {
        source += '.*'
        i += 1
      } else {
        source += '[^/]*'
      }
    } else if (char === '?') {
      source += '[^/]'
    } else {
      source += char.replace(/[.+^$(){}|[\]\\]/gu, match => `\\${match}`)
    }
  }
  return new RegExp(`${source}$`, 'u')
}

/** First literal segment prefix before any wildcard. */
function literalPrefix(path: string): string {
  const wildcard = path.search(/[*?]/u)
  if (wildcard === -1) return path
  const prefix = path.slice(0, wildcard)
  const slash = prefix.lastIndexOf('/')
  return slash === -1 ? '' : prefix.slice(0, slash)
}

/** Whether two owned path declarations overlap. */
function overlaps(a: OwnedPath, b: OwnedPath): boolean {
  if (a.path === b.path) return true
  const aExact = a.pattern === undefined
  const bExact = b.pattern === undefined
  if (aExact && bExact) {
    return a.path.startsWith(`${b.path}/`) || b.path.startsWith(`${a.path}/`)
  }
  if (aExact && b.pattern !== undefined) return b.pattern.test(a.path)
  if (bExact && a.pattern !== undefined) return a.pattern.test(b.path)
  const aPrefix = literalPrefix(a.path)
  const bPrefix = literalPrefix(b.path)
  if (aPrefix === bPrefix) return true
  if (aPrefix === '' || bPrefix === '') return true
  return aPrefix.startsWith(`${bPrefix}/`) || bPrefix.startsWith(`${aPrefix}/`)
}

/** In-memory item registry owned by one refresh plugin instance. */
export class RefreshItemRegistry implements RefreshService {
  private readonly items = new Map<string, RefreshItemRegistration>()
  private readonly owned: OwnedPath[] = []
  private disposed = false

  /**
   * Register one item after validating its declaration and path ownership.
   * @param item - item definition to register.
   * @returns disposer removing the item and its owned-path declarations.
   */
  register(item: RefreshItemRegistration): () => void {
    if (this.disposed) {
      throw new RefreshToolError('refresh item registry has been disposed', 'REFRESH_REGISTRATION_INVALID')
    }
    if (typeof item.name !== 'string' || item.name.trim() === '') {
      throw new RefreshToolError('refresh item registration requires a non-empty name', 'REFRESH_REGISTRATION_INVALID')
    }
    if (this.items.has(item.name)) {
      throw new RefreshToolError(`refresh item "${item.name}" is already registered`, 'REFRESH_REGISTRATION_INVALID')
    }
    if (typeof item.owner !== 'string' || item.owner.trim() === '') {
      throw new RefreshToolError(`refresh item "${item.name}" requires a non-empty owner`, 'REFRESH_REGISTRATION_INVALID')
    }
    if (typeof item.description !== 'string' || item.description.trim() === '') {
      throw new RefreshToolError(`refresh item "${item.name}" requires a non-empty description`, 'REFRESH_REGISTRATION_INVALID')
    }
    if (typeof item.execute !== 'function') {
      throw new RefreshToolError(`refresh item "${item.name}" requires an execute function`, 'REFRESH_REGISTRATION_INVALID')
    }
    const declared: OwnedPath[] = []
    for (const raw of item.ownedPaths ?? []) {
      const path = normalizeOwnedPath(raw, item.name)
      const owned: OwnedPath = { item: item.name, path, pattern: compilePattern(path) }
      for (const existing of this.owned) {
        if (overlaps(owned, existing)) {
          throw new RefreshToolError(
            `refresh item "${item.name}" owned path "${path}" overlaps "${existing.path}" owned by "${existing.item}"`,
            'REFRESH_REGISTRATION_INVALID',
          )
        }
      }
      declared.push(owned)
    }
    this.items.set(item.name, item)
    this.owned.push(...declared)
    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      this.items.delete(item.name)
      for (const owned of declared) {
        const index = this.owned.indexOf(owned)
        if (index !== -1) this.owned.splice(index, 1)
      }
    }
  }

  /**
   * Get one registered item by name.
   * @param name - registered item name.
   * @returns the item registration, or undefined when not mounted.
   */
  get(name: string): RefreshItemRegistration | undefined {
    return this.items.get(name)
  }

  /**
   * List registered items in registration order.
   * @returns all mounted item registrations.
   */
  list(): RefreshItemRegistration[] {
    return [...this.items.values()]
  }

  /** Remove all registrations and refuse later registrations; called on unload. */
  dispose(): void {
    this.disposed = true
    this.items.clear()
    this.owned.length = 0
  }
}
