/**
 * Read-only workspace project record matching for `session_search`.
 * @module @deepseek-ai/dsh-tool-session-query/project-records
 */

import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { FsError, type FileSystem, type FsTarget } from '@deepseek-ai/dsh-fs'
import { serviceBoundary } from './service-boundary.ts'

const RECORD_DOCUMENTS = ['terms.md', 'decisions.md', 'state.md', 'outputs.md'] as const
const MAX_RECORD_MATCHES = 20
const MAX_MATCH_LINE = 200
const HEADING = 'Workspace project record matches:'

/** The nearest Git project owns the records. Outside Git, only the caller's directory does. */
async function projectRoot(fs: FileSystem, cwd: string, signal: AbortSignal): Promise<FsTarget> {
  if (!isAbsolute(cwd)) throw new FsError('Expected an absolute workspace path', 'FS_INVALID_ARGUMENT')
  const start = await fs.resolve(cwd, { signal })
  if ((await fs.stat(start, signal))?.type !== 'directory') {
    throw new FsError('Workspace directory unavailable', 'FS_NOT_DIRECTORY')
  }
  let current = start
  for (;;) {
    const directory = fs.processPath(current)
    if (await fs.lstat('.git', { cwd: directory }, signal) !== undefined) return current
    const parent = await fs.resolve('..', { cwd: directory, signal })
    if (parent.targetKey === current.targetKey) return start
    current = parent
  }
}

/** Reject links before following them, then check the resolved target the provider will read. */
async function recordEntry(
  fs: FileSystem,
  parent: FsTarget,
  name: string,
  type: 'file' | 'directory',
  signal: AbortSignal,
): Promise<FsTarget | undefined> {
  const cwd = fs.processPath(parent)
  const entry = await fs.lstat(name, { cwd }, signal)
  if (entry === undefined) return undefined
  if (entry.type !== type) {
    throw new FsError(`Expected ${type}: ${name}`, type === 'file' ? 'FS_NOT_REGULAR_FILE' : 'FS_NOT_DIRECTORY')
  }
  const target = await fs.resolve(name, { cwd, signal })
  if (!fs.contains(parent, target) || target.targetKey === parent.targetKey) {
    throw new FsError(`Record path leaves its directory: ${name}`, 'FS_INVALID_ARGUMENT')
  }
  return target
}

/**
 * Search four fixed project documents independently of the session index.
 * @param ctx - context with an optional filesystem provider.
 * @param cwd - caller's authorized workspace directory.
 * @param query - normalized literal query text.
 * @param signal - cancellation for discovery and reads.
 * @returns the model-facing section, or undefined without a filesystem provider.
 * @throws The caller's cancellation reason if the search is aborted.
 */
export async function searchProjectRecords(
  ctx: Context,
  cwd: string,
  query: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  const fs = ctx.get('fs')
  if (fs === undefined) return undefined
  const unreadable = (path: string, error: unknown): string => {
    signal.throwIfAborted()
    const failure = serviceBoundary.sanitizeError(ctx, `reading ${path}`, error)
    return `${path}: ${error instanceof FsError ? error.code : failure.code}`
  }
  let directory: FsTarget | undefined
  try {
    const root = await projectRoot(fs, cwd, signal)
    const dsh = await recordEntry(fs, root, '.dsh', 'directory', signal)
    if (dsh !== undefined) directory = await recordEntry(fs, dsh, 'projects', 'directory', signal)
  } catch (error) {
    return `${HEADING}\nNot searched (unreadable): ${unreadable('.dsh/projects', error)}.`
  }
  const needle = query.toLowerCase()
  const matches: string[] = []
  const absent: string[] = []
  const problems: string[] = []
  let capped = false
  for (const name of RECORD_DOCUMENTS) {
    const path = `.dsh/projects/${name}`
    try {
      const target = directory === undefined ? undefined : await recordEntry(fs, directory, name, 'file', signal)
      if (target === undefined) {
        absent.push(path)
        continue
      }
      const text = await fs.readText(target, signal)
      for (const [index, line] of text.split('\n').entries()) {
        if (line.trim() === '' || !line.toLowerCase().includes(needle)) continue
        if (matches.length >= MAX_RECORD_MATCHES) {
          capped = true
          break
        }
        matches.push(`- ${path}:${String(index + 1)}: ${line.trim().slice(0, MAX_MATCH_LINE)}`)
      }
    } catch (error) {
      problems.push(unreadable(path, error))
    }
    if (capped) break
  }
  signal.throwIfAborted()
  const lines = [HEADING, ...matches]
  if (matches.length === 0 && problems.length === 0) lines.push('None found.')
  if (capped) lines.push('Record match cap reached; narrow the query or read the documents directly.')
  if (absent.length > 0) lines.push(`Not recorded (absent): ${absent.join(', ')}.`)
  if (problems.length > 0) lines.push(`Not searched (unreadable): ${problems.join(' ; ')}.`)
  return lines.join('\n')
}
