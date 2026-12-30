/**
 * Per-subcommand validation state stored at `.dsh/state.json` and the
 * project_overview coverage digest computed over `AGENTS.md` and
 * `.dsh/workspace/`. Writes only the caller's own state entry.
 * @module @deepseek-ai/dsh-refresh/state
 */

import type { FileSystem } from '@deepseek-ai/dsh-fs'
import { RefreshToolError } from './errors.ts'
import {
  errorMessage,
  readFileBytes,
  resolveWorkspaceTarget,
  sha256HexBytes,
  sha256HexText,
} from './workspace.ts'
import type { WorkspaceFs } from './workspace.ts'

/** Workspace-relative path of the shared state file. */
export const STATE_PATH = '.dsh/state.json'

/** One recorded per-subcommand state entry. */
export interface StateEntry {
  /** Lowercase SHA-256 hex digest over the item's coverage. */
  readonly sha256: string
  /** UTC ISO-8601 timestamp of the last write to this entry. */
  readonly updatedAt: string
}

/** State comparison result reported to the caller. */
export type StateComparison = 'unrecorded' | 'changed' | 'matched'

/** Loaded state file content plus the requested item's entry. */
export interface LoadedState {
  /** Parsed raw state object when the file exists; preserved on write. */
  readonly raw: Record<string, unknown> | undefined
  /** The requested item's entry, or undefined when absent. */
  readonly entry: StateEntry | undefined
}

/** Whether a value is a plain non-array object record. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Whether a candidate is a 64-character lowercase hex SHA-256 digest. */
function isSha256(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value)
}

/** Throw one explicit state-file failure naming the state path and reason. */
function stateInvalid(reason: string): never {
  throw new RefreshToolError(`state file ${STATE_PATH} is invalid: ${reason}`, 'REFRESH_STATE_INVALID')
}

/** Read, parse, and validate the shared state file. */
async function readRawState(workspace: WorkspaceFs, signal: AbortSignal): Promise<Record<string, unknown> | undefined> {
  const target = await resolveWorkspaceTarget(workspace, STATE_PATH, signal)
  const info = await workspace.fs.stat(target, signal)
  if (info === undefined) return undefined
  if (info.type !== 'file') stateInvalid(`${STATE_PATH} is not a regular file`)
  let text: string
  try {
    text = await workspace.fs.readText(target, signal)
  } catch (error: unknown) {
    stateInvalid(`cannot read ${STATE_PATH}: ${errorMessage(error)}`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error: unknown) {
    stateInvalid(`JSON parse failed: ${errorMessage(error)}`)
  }
  if (!isRecord(parsed)) stateInvalid('top-level JSON value must be an object')
  if (parsed['version'] !== 1) stateInvalid(`unsupported version ${JSON.stringify(parsed['version'] ?? null)}; expected 1`)
  const subcommands = parsed['subcommands']
  if (!isRecord(subcommands)) stateInvalid('subcommands must be an object')
  for (const [name, value] of Object.entries(subcommands)) {
    if (!isRecord(value)) stateInvalid(`subcommands.${name} must be an object`)
    if (!isSha256(value['sha256'])) stateInvalid(`subcommands.${name}.sha256 must be 64 lowercase hex characters`)
    if (typeof value['updatedAt'] !== 'string') stateInvalid(`subcommands.${name}.updatedAt must be a string`)
  }
  return parsed
}

/**
 * Read the state file and extract one item's entry after validating the whole file.
 * @param workspace - opened workspace context.
 * @param itemName - registered subcommand key to read.
 * @param signal - cancellation for reads.
 * @returns raw state object and the requested entry.
 */
export async function readStateEntry(
  workspace: WorkspaceFs,
  itemName: string,
  signal: AbortSignal,
): Promise<LoadedState> {
  const raw = await readRawState(workspace, signal)
  if (raw === undefined) return { raw: undefined, entry: undefined }
  const subcommands = raw['subcommands']
  if (!isRecord(subcommands)) return { raw, entry: undefined }
  const value = subcommands[itemName]
  if (!isRecord(value)) return { raw, entry: undefined }
  const sha256 = value['sha256']
  const updatedAt = value['updatedAt']
  if (!isSha256(sha256) || typeof updatedAt !== 'string') return { raw, entry: undefined }
  return { raw, entry: { sha256, updatedAt } }
}

/**
 * Compare a computed digest with a recorded entry.
 * @param entry - recorded entry, or undefined when unrecorded.
 * @param digest - computed current digest.
 * @returns unrecorded, changed, or matched.
 */
export function compareState(entry: StateEntry | undefined, digest: string): StateComparison {
  if (entry === undefined) return 'unrecorded'
  return entry.sha256 === digest ? 'matched' : 'changed'
}

/**
 * Atomically write only one item's entry, preserving other entries and the version.
 * @param workspace - opened workspace context.
 * @param itemName - registered subcommand key to update.
 * @param digest - new coverage digest.
 * @param updatedAt - UTC ISO-8601 timestamp.
 * @param previousRaw - previously parsed state object to preserve.
 * @param signal - cancellation for the write.
 */
export async function updateStateEntry(
  workspace: WorkspaceFs,
  itemName: string,
  digest: string,
  updatedAt: string,
  previousRaw: Record<string, unknown> | undefined,
  signal: AbortSignal,
): Promise<void> {
  const next: Record<string, unknown> = previousRaw === undefined ? { version: 1, subcommands: {} } : { ...previousRaw }
  const previousSubcommands = next['subcommands']
  const subcommands: Record<string, unknown> = isRecord(previousSubcommands) ? { ...previousSubcommands } : {}
  subcommands[itemName] = { sha256: digest, updatedAt }
  next['version'] = 1
  next['subcommands'] = subcommands
  const text = `${JSON.stringify(next, null, 2)}\n`
  const target = await resolveWorkspaceTarget(workspace, STATE_PATH, signal)
  try {
    await workspace.fs.writeText(target, text, { createMode: 0o644 }, signal)
  } catch (error: unknown) {
    throw new RefreshToolError(`failed to write ${STATE_PATH}: ${errorMessage(error)}`, 'REFRESH_STATE_WRITE_FAILED')
  }
}

/** One covered entry used to build the deterministic coverage digest. */
interface CoverageRecord {
  readonly path: string
  readonly line: string
}

/**
 * Compute the project_overview coverage digest over `AGENTS.md` and the
 * `.dsh/workspace/` subtree using dir/file records joined by newlines.
 * @param workspace - opened workspace context.
 * @param signal - cancellation for traversal and reads.
 * @returns 64-character lowercase hex SHA-256 digest.
 */
export async function computeProjectOverviewDigest(workspace: WorkspaceFs, signal: AbortSignal): Promise<string> {
  const records: CoverageRecord[] = []
  const fs: FileSystem = workspace.fs

  const agentsTarget = await resolveWorkspaceTarget(workspace, 'AGENTS.md', signal)
  const agentsInfo = await fs.stat(agentsTarget, signal)
  if (agentsInfo !== undefined) {
    if (agentsInfo.type !== 'file') {
      throw new RefreshToolError('AGENTS.md is not a regular file', 'REFRESH_TARGET_INVALID')
    }
    const bytes = await readFileBytes(fs, agentsTarget, signal)
    records.push({ path: 'AGENTS.md', line: `file:AGENTS.md:${sha256HexBytes(bytes)}` })
  }

  async function walkDirectory(relativeDir: string): Promise<void> {
    const target = await resolveWorkspaceTarget(workspace, relativeDir, signal)
    const entries = await fs.listDir(target, signal)
    for (const entry of entries) {
      const relative = `${relativeDir}/${entry.name}`
      if (!fs.contains(workspace.root, entry.target)) {
        throw new RefreshToolError(`coverage entry "${relative}" escapes the workspace`, 'REFRESH_TARGET_INVALID')
      }
      if (entry.type === 'directory') {
        records.push({ path: relative, line: `dir:${relative}` })
        await walkDirectory(relative)
      } else if (entry.type === 'file') {
        const bytes = await fs.readBytes(entry.target, signal, Number.MAX_SAFE_INTEGER)
        records.push({ path: relative, line: `file:${relative}:${sha256HexBytes(bytes)}` })
      } else {
        throw new RefreshToolError(`coverage entry "${relative}" is not a regular file or directory`, 'REFRESH_TARGET_INVALID')
      }
    }
  }

  const workspaceRelative = '.dsh/workspace'
  const workspaceTarget = await resolveWorkspaceTarget(workspace, workspaceRelative, signal)
  const workspaceInfo = await fs.stat(workspaceTarget, signal)
  if (workspaceInfo !== undefined) {
    if (workspaceInfo.type !== 'directory') {
      throw new RefreshToolError('.dsh/workspace is not a directory', 'REFRESH_TARGET_INVALID')
    }
    records.push({ path: workspaceRelative, line: `dir:${workspaceRelative}` })
    await walkDirectory(workspaceRelative)
  }

  records.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return sha256HexText(records.map(record => record.line).join('\n'))
}
