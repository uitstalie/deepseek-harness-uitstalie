/**
 * Workspace-relative path validation and owner path-pattern matching.
 * @module @deepseek-ai/dsh-refresh/paths
 */

import { RefreshError } from './errors.ts'
import type { RefreshOwner } from './types.ts'

/**
 * Normalize one workspace-relative path or pattern.
 * @param value - path or pattern using forward or back slashes.
 * @param allowRoot - whether the empty path and `.` mean the workspace root.
 * @returns the normalized forward-slash path.
 * @throws RefreshError `REFRESH_PATH_REJECTED` for an absolute, parent, or empty path.
 */
export function normalizeWorkspacePath(value: string, allowRoot = false): string {
  if (value.includes('\0')) {
    throw new RefreshError('REFRESH_PATH_REJECTED', `workspace path contains a NUL byte: ${JSON.stringify(value)}`)
  }
  const slash = value.replaceAll('\\', '/')
  if (slash === '' || slash === '.') {
    if (allowRoot) return ''
    throw new RefreshError('REFRESH_PATH_REJECTED', `workspace path is empty: ${JSON.stringify(value)}`)
  }
  if (slash.startsWith('/') || /^[A-Za-z]:\//u.test(slash)) {
    throw new RefreshError('REFRESH_PATH_REJECTED', `workspace path must be relative: ${JSON.stringify(value)}`)
  }
  const segments = slash.split('/')
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') {
      throw new RefreshError('REFRESH_PATH_REJECTED', `workspace path has an invalid segment: ${JSON.stringify(value)}`)
    }
  }
  return segments.join('/')
}

/** Convert one path segment pattern with `*` and `?` into an anchored expression. */
function segmentExpression(segment: string): RegExp {
  const escaped = segment.replace(/[.+^${}()|[\]\\]/gu, '\\$&').replaceAll('*', '[^/]*').replaceAll('?', '[^/]')
  return new RegExp(`^${escaped}$`, 'u')
}

/** Test whether one concrete segment matches one pattern segment. */
function segmentMatches(pattern: string, value: string): boolean {
  if (pattern === '*') return true
  return segmentExpression(pattern).test(value)
}

/** Recursive matcher for `**` and single-segment patterns. */
function matchSegments(pattern: readonly string[], path: readonly string[], patternIndex: number, pathIndex: number): boolean {
  if (patternIndex === pattern.length) return pathIndex === path.length
  const segment = pattern[patternIndex] as string
  if (segment === '**') {
    if (matchSegments(pattern, path, patternIndex + 1, pathIndex)) return true
    return pathIndex < path.length && matchSegments(pattern, path, patternIndex, pathIndex + 1)
  }
  if (pathIndex === path.length) return false
  return segmentMatches(segment, path[pathIndex] as string)
    && matchSegments(pattern, path, patternIndex + 1, pathIndex + 1)
}

/**
 * Test whether one workspace path matches an owner path or pattern.
 * @param pattern - exact path or pattern with `*`, `?`, or `**` segments.
 * @param path - concrete workspace-relative path.
 * @returns true when the pattern matches.
 */
export function matchesPathPattern(pattern: string, path: string): boolean {
  const normalizedPattern = normalizeWorkspacePath(pattern)
  const normalizedPath = normalizeWorkspacePath(path)
  return matchSegments(normalizedPattern.split('/'), normalizedPath.split('/'), 0, 0)
}

/** Whether two owner declarations can claim the same workspace path. */
function segmentOverlap(left: string, right: string): boolean {
  if (left === right || left === '*' || right === '*') return true
  if (!left.includes('*') && !left.includes('?')) return segmentExpression(right).test(left)
  if (!right.includes('*') && !right.includes('?')) return segmentExpression(left).test(right)
  return true
}

/** Recursive overlap test that treats `**` as zero or more segments. */
function overlapSegments(
  left: readonly string[],
  right: readonly string[],
  leftIndex: number,
  rightIndex: number,
): boolean {
  if (leftIndex === left.length && rightIndex === right.length) return true
  if (leftIndex === left.length) return right.slice(rightIndex).every(segment => segment === '**')
  if (rightIndex === right.length) return left.slice(leftIndex).every(segment => segment === '**')
  const leftSegment = left[leftIndex] as string
  const rightSegment = right[rightIndex] as string
  if (leftSegment === '**') {
    if (overlapSegments(left, right, leftIndex + 1, rightIndex)) return true
    return overlapSegments(left, right, leftIndex, rightIndex + 1)
  }
  if (rightSegment === '**') {
    if (overlapSegments(left, right, leftIndex, rightIndex + 1)) return true
    return overlapSegments(left, right, leftIndex + 1, rightIndex)
  }
  return segmentOverlap(leftSegment, rightSegment)
    && overlapSegments(left, right, leftIndex + 1, rightIndex + 1)
}

/**
 * Test whether two owner declarations overlap for at least one possible path.
 * @param left - first path or pattern.
 * @param right - second path or pattern.
 * @returns true when the declarations conflict.
 */
export function patternsOverlap(left: string, right: string): boolean {
  const leftSegments = normalizeWorkspacePath(left).split('/')
  const rightSegments = normalizeWorkspacePath(right).split('/')
  return overlapSegments(leftSegments, rightSegments, 0, 0)
}

/**
 * Test whether one target path is owned by an owner declaration.
 * @param owner - registered owner.
 * @param path - normalized target path.
 * @returns true when a declared path or pattern matches.
 */
export function ownerOwnsPath(owner: RefreshOwner, path: string): boolean {
  return owner.ownedFiles.some(pattern => matchesPathPattern(pattern, path))
}
