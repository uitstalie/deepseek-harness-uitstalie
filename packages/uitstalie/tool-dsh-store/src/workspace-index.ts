/**
 * `workspace_index` runtime: scan workspaces, maintain AGENTS.md pointer blocks,
 * render the global index and per-workspace structure, and inspect freshness.
 * @module @deepseek-ai/dsh-tool-dsh-store/workspace-index
 */

import { createHash } from 'node:crypto'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { FileSystem, FsDirEntry, FsVersion } from '@deepseek-ai/dsh-fs'
import { canonicalPath } from '@deepseek-ai/dsh-sandbox'
import type { Session } from '@deepseek-ai/dsh-session'
import {
  resolveSessionStorePolicy,
  type DshStore,
} from '@deepseek-ai/dsh-store-atom'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { Workspace } from '@deepseek-ai/dsh-workspace'
import type {
  WorkspaceIndexAction,
  WorkspaceIndexCheckValue,
  WorkspaceIndexErrorCode,
  WorkspaceIndexFileChange,
  WorkspaceIndexFileState,
  WorkspaceIndexFreshness,
  WorkspaceIndexProblem,
  WorkspaceIndexRefreshValue,
  WorkspaceIndexScope,
  WorkspaceIndexStatusValue,
  WorkspaceIndexTruncation,
  WorkspaceIndexValue,
} from './workspace-index-types.ts'
import { formatUpdated, lineDelta, withoutUpdated } from './render/common.ts'
import {
  parseIndexDocument,
  renderIndexDocument,
  type IndexRenderRow,
  type ParsedIndexRow,
} from './render/index.ts'
import {
  parseStructureDocument,
  renderStructureDocument,
  type ParsedStructureDocument,
  type StructureCommand,
  type StructureCommands,
  type StructureDirectoryEntry,
  type StructureKeyFile,
  type StructureLimits,
} from './render/structure.ts'

/** Arguments accepted by `workspace_index` after schema validation. */
export interface WorkspaceIndexArgs {
  /** `status`, `refresh`, or `check`. */
  readonly action: WorkspaceIndexAction
  /** File set to address; default `all`. */
  readonly scope?: WorkspaceIndexScope
  /** `refresh`: compute the plan without writing. */
  readonly dryRun?: boolean
  /** Optional per-list cap; affects truncation lines, never totals. */
  readonly maxEntries?: number
}

/** Services and config one `workspace_index` runtime needs. */
export interface WorkspaceIndexRuntime {
  /** Plugin context carrying the filesystem and optional registry. */
  readonly ctx: Context
  /** Store atom used for project-root discovery and the default `$DSH_HOME`. */
  readonly store: DshStore
  /** Tool-config override of the index root; absent means the store's global root. */
  readonly indexRoot?: string
  /** Clock used for the generated `updated` headers. */
  readonly now?: () => Date
}

/** A failure the tool raises instead of returning a value. */
export class WorkspaceIndexError extends HarnessError {
  /**
   * @param message - actionable explanation of the refusal.
   * @param code - which precondition refused the call.
   */
  constructor(message: string, code: WorkspaceIndexErrorCode) {
    super(message, code)
    this.name = 'WorkspaceIndexError'
  }
}

/** Opening marker of the AGENTS.md pointer block. */
export const WORKSPACE_INDEX_MARKER_BEGIN = '<!-- workspace-index:begin -->'
/** Closing marker of the AGENTS.md pointer block. */
export const WORKSPACE_INDEX_MARKER_END = '<!-- workspace-index:end -->'
/** Comment line that identifies the generated block. */
export const WORKSPACE_INDEX_MARKER_COMMENT = '<!-- 由 workspace_index refresh 生成；改内容请改索引后重跑，勿手改本块 -->'

const SCAFFOLD_FILES = ['AGENTS.md', 'CLAUDE.md', 'README.md'] as const
const SUMMARY_FILES = ['README.md', 'AGENTS.md', 'CLAUDE.md'] as const
const KEY_FILE_CANDIDATES = [
  'AGENTS.md',
  'CLAUDE.md',
  'README.md',
  'docs/AGENTS.md',
  'docs/architecture.md',
  'docs/design/v4/00-索引.md',
] as const
const ENTRY_FALLBACKS = ['src/index.ts', 'src/index.tsx', 'src/index.js', 'index.ts', 'index.js'] as const
const NOT_READ_NAMES = new Set([
  'node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.cache', '.turbo',
  '.dsh-build', '.dsh-report', 'out', 'target',
])
const COMMAND_PRIORITY = [
  'test', 'typecheck', 'lint', 'test:docs', 'build', 'build:check', 'test:coverage', 'test:snapshot', 'dev', 'start',
] as const

type ReadFileState =
  | { readonly kind: 'absent' }
  | { readonly kind: 'file'; readonly text: string; readonly version: FsVersion }
  | { readonly kind: 'error'; readonly message: string }

interface MarkerValid {
  readonly kind: 'valid'
  readonly start: number
  readonly end: number
  readonly lineStart: number
  readonly lineEnd: number
  readonly text: string
}

type MarkerParse =
  | { readonly kind: 'missing' }
  | MarkerValid
  | { readonly kind: 'invalid'; readonly reason: string }

/** One candidate workspace, before name-conflict resolution. */
interface CandidateSeed {
  readonly root: string
  readonly workspace?: Workspace
}

/** One resolved project row plus the facts `check` needs. */
export interface WorkspaceIndexCandidate {
  /** Absolute workspace root. */
  readonly root: string
  /** Directory basename shown in the 项目 column. */
  readonly project: string
  /** Unique folder key under `projects/`; gets `-<id8>` when basenames collide. */
  readonly indexedName: string
  /** Structure path relative to `projects/`. */
  readonly structurePath: string
  /** Scaffold entry as `path:line`, or `absent`. */
  readonly entry: string
  /** One-sentence summary or `unknown`. */
  readonly summary: string
  /** Registered-and-present status or `unknown`. */
  readonly status: string
  /** Whether the basename collided with another candidate. */
  readonly conflict: boolean
  /** Whether a workspace registry record owns this root. */
  readonly registered: boolean
  /** Workspace id when registered. */
  readonly workspaceId?: string
}

/** Complete global-index scan model. */
export interface WorkspaceIndexModel {
  /** Candidates in stable render order. */
  readonly candidates: readonly WorkspaceIndexCandidate[]
  /** Current workspace's indexed folder key. */
  readonly currentIndexName: string
  /** Canonical project root of the calling session. */
  readonly currentRoot: string
  /** Current workspace's HEAD, when readable. */
  readonly currentHead?: string
  /** Coordinate carrying the complete candidate list. */
  readonly fullList: string
}

/** Scanned facts for one workspace structure document. */
export interface WorkspaceStructureScan {
  /** Top-level directories and direct-entry counts. */
  readonly directories: readonly StructureDirectoryEntry[]
  /** Key files / entry anchors that exist now. */
  readonly keyFiles: readonly StructureKeyFile[]
  /** Package scripts or an explicit unknown marker. */
  readonly commands: StructureCommands
  /** Not-read patterns derived from existing heavy directories. */
  readonly notRead: readonly string[]
  /** Whether the top-level directory listing failed. */
  readonly scanFailed: boolean
}

interface RefreshTarget {
  readonly path: string
  readonly text: string
  readonly oldText?: string
  readonly oldVersion?: FsVersion
}

interface FileDeltaEntry {
  readonly target: RefreshTarget
  readonly change: WorkspaceIndexFileChange
}

interface PackageInfo {
  readonly kind: 'ok'
  readonly scripts: Readonly<Record<string, string>>
  readonly packageManager?: string
  readonly main?: string
}

type PackageRead = PackageInfo | { readonly kind: 'missing' | 'invalid' }

/** Turn a thrown value into one readable line. */
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Compare paths as the same root on this host. */
function pathKey(root: string): string {
  const absolute = resolve(root)
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute
}

/** Stable eight-character suffix derived from a path. */
function pathId8(root: string): string {
  return createHash('sha256').update(root).digest('hex').slice(0, 8)
}

/** Stable eight-character suffix from a workspace id. */
function workspaceId8(id: string): string {
  return id.replaceAll('-', '').slice(0, 8)
}

/** Read one file's text and version, classifying absence and errors. */
async function readFileState(fs: FileSystem, path: string, signal?: AbortSignal): Promise<ReadFileState> {
  try {
    const target = await fs.resolve(path, signal === undefined ? {} : { signal })
    const info = await fs.stat(target, signal)
    if (info === undefined) return { kind: 'absent' }
    if (info.type !== 'file') return { kind: 'error', message: `${path} is not a regular file` }
    return { kind: 'file', text: await fs.readText(target, signal), version: info.version }
  } catch (error) {
    return { kind: 'error', message: errorText(error) }
  }
}

/** Read text, returning undefined for absence and read failures. */
async function readTextOptional(fs: FileSystem, path: string, signal?: AbortSignal): Promise<string | undefined> {
  const state = await readFileState(fs, path, signal)
  return state.kind === 'file' ? state.text : undefined
}

/** Whether an absolute path currently names a regular file. */
async function isFile(fs: FileSystem, path: string, signal?: AbortSignal): Promise<boolean> {
  try {
    const target = await fs.resolve(path, signal === undefined ? {} : { signal })
    return (await fs.stat(target, signal))?.type === 'file'
  } catch {
    return false
  }
}

/** Whether an absolute path currently names a directory. */
async function isDirectory(fs: FileSystem, path: string, signal?: AbortSignal): Promise<boolean> {
  try {
    const target = await fs.resolve(path, signal === undefined ? {} : { signal })
    return (await fs.stat(target, signal))?.type === 'directory'
  } catch {
    return false
  }
}

/** List a directory's entries, or undefined when the listing failed. */
async function listDirectory(fs: FileSystem, path: string, signal?: AbortSignal): Promise<FsDirEntry[] | undefined> {
  try {
    const target = await fs.resolve(path, signal === undefined ? {} : { signal })
    if ((await fs.stat(target, signal))?.type !== 'directory') return undefined
    return await fs.listDir(target, signal)
  } catch {
    return undefined
  }
}

/** Read `.git/HEAD` (including a simple worktree gitdir file) without spawning git. */
async function readHeadCommit(fs: FileSystem, root: string, signal?: AbortSignal): Promise<string | undefined> {
  const dotGit = join(root, '.git')
  let gitDir = dotGit
  try {
    const target = await fs.resolve(dotGit, signal === undefined ? {} : { signal })
    const info = await fs.stat(target, signal)
    if (info?.type === 'file') {
      const text = await fs.readText(target, signal)
      const gitdir = /^gitdir:\s*(.+)$/mu.exec(text)?.[1]?.trim()
      if (gitdir === undefined) return undefined
      gitDir = resolve(root, gitdir)
    } else if (info?.type !== 'directory') {
      return undefined
    }
  } catch {
    return undefined
  }
  const detachedOrRef = await readTextOptional(fs, join(gitDir, 'HEAD'), signal)
  if (detachedOrRef === undefined) return undefined
  const stem = detachedOrRef.trim()
  if (/^[0-9a-f]{40,64}$/iu.test(stem)) return stem.slice(0, 12).toLowerCase()
  const ref = /^ref:\s*(.+)$/u.exec(stem)?.[1]?.trim()
  if (ref === undefined) return undefined
  const direct = await readTextOptional(fs, join(gitDir, ref), signal)
  if (direct !== undefined && /^[0-9a-f]{40,64}$/iu.test(direct.trim())) return direct.trim().slice(0, 12).toLowerCase()
  const packed = await readTextOptional(fs, join(gitDir, 'packed-refs'), signal)
  if (packed !== undefined) {
    for (const line of packed.split('\n')) {
      const match = /^([0-9a-f]{40,64})\s+(.+)$/iu.exec(line.trim())
      if (match?.[2] === ref && match[1] !== undefined) return match[1].slice(0, 12).toLowerCase()
    }
  }
  return undefined
}

/** Strip inline Markdown syntax from one candidate summary line. */
function cleanInlineMarkdown(value: string): string {
  return value
    .replaceAll(/!\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replaceAll(/\[([^\]]+)\]\([^)]*\)/gu, '$1')
    .replaceAll(/`([^`]*)`/gu, '$1')
    .replaceAll(/\*\*|__/gu, '')
    .replaceAll(/<[^>]+>/gu, '')
    .replaceAll(/\s+/gu, ' ')
    .trim()
}

/** Extract a short one-sentence summary from Markdown prose. */
function extractSummary(markdown: string): string | undefined {
  const lines = markdown.replace(/^\uFEFF/u, '').replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n')
  let index = 0
  if (lines[0]?.trim() === '---') {
    index = 1
    while (index < lines.length && lines[index]?.trim() !== '---') index += 1
    index += 1
  }
  let inComment = false
  let inFence = false
  for (; index < lines.length; index += 1) {
    let line = lines[index]?.trim() ?? ''
    if (inFence) {
      if (line.startsWith('```')) inFence = false
      continue
    }
    if (inComment) {
      const end = line.indexOf('-->')
      if (end < 0) continue
      inComment = false
      line = line.slice(end + 3).trim()
    }
    if (line.length === 0) continue
    if (line.startsWith('```')) {
      inFence = true
      continue
    }
    if (line.startsWith('<!--')) {
      const end = line.indexOf('-->')
      if (end < 0) {
        inComment = true
        continue
      }
      line = line.slice(end + 3).trim()
      if (line.length === 0) continue
    }
    if (line.startsWith('#')) continue
    if (/^(?:English\s*\|\s*\[?中文|\[English\][^|]*\|\s*中文|中文\s*\|\s*\[?English)/u.test(line)) continue
    line = line.replace(/^>\s?/u, '').replace(/^(?:[-*+]|\d+\.)\s+/u, '')
    if (line.length === 0 || /^\|?[-:| ]+\|?$/u.test(line)) continue
    const cleaned = cleanInlineMarkdown(line)
    if (cleaned.length === 0) continue
    const sentence = /^(.+?[。！？!?])(?:\s|$)|^(.+?\.)(?:\s|$)/u.exec(cleaned)
    const text = (sentence?.[1] ?? sentence?.[2] ?? cleaned).trim()
    const chars = Array.from(text)
    if (chars.length <= 60) return text
    return `${chars.slice(0, 59).join('')}…`
  }
  return undefined
}

/** Read the first non-empty summary from the workspace's scaffold files. */
async function readWorkspaceSummary(fs: FileSystem, root: string, signal?: AbortSignal): Promise<string> {
  for (const name of SUMMARY_FILES) {
    const text = await readTextOptional(fs, join(root, name), signal)
    if (text === undefined) continue
    const summary = extractSummary(text)
    if (summary !== undefined) return summary
  }
  return 'unknown'
}

/** Choose the actual scaffold entry in stable priority order. */
async function findScaffoldEntry(fs: FileSystem, root: string, signal?: AbortSignal, assumeAgents = false): Promise<string> {
  if (assumeAgents) return 'AGENTS.md:1'
  for (const name of SCAFFOLD_FILES) {
    if (await isFile(fs, join(root, name), signal)) return `${name}:1`
  }
  return 'absent'
}

/** Read package.json's script map, entry point, and package manager hint. */
async function readPackage(fs: FileSystem, root: string, signal?: AbortSignal): Promise<PackageRead> {
  const text = await readTextOptional(fs, join(root, 'package.json'), signal)
  if (text === undefined) return { kind: 'missing' }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { kind: 'invalid' }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { kind: 'invalid' }
  const record = value as Record<string, unknown>
  const rawScripts = record.scripts
  const scripts: Record<string, string> = {}
  if (rawScripts !== undefined) {
    if (typeof rawScripts !== 'object' || rawScripts === null || Array.isArray(rawScripts)) return { kind: 'invalid' }
    for (const [key, entry] of Object.entries(rawScripts as Record<string, unknown>)) {
      if (typeof entry === 'string') scripts[key] = entry
    }
  }
  return {
    kind: 'ok',
    scripts,
    ...(typeof record.packageManager === 'string' ? { packageManager: record.packageManager } : {}),
    ...(typeof record.main === 'string' ? { main: record.main } : {}),
  }
}

/** Build the command section from package.json scripts. */
async function scanCommands(fs: FileSystem, root: string, signal?: AbortSignal, preloaded?: PackageRead): Promise<StructureCommands> {
  const pkg = preloaded ?? await readPackage(fs, root, signal)
  if (pkg.kind !== 'ok') {
    return { kind: 'unknown', reason: pkg.kind === 'missing' ? 'package.json missing' : 'package.json scripts unavailable' }
  }
  let manager = 'npm'
  if (pkg.packageManager?.startsWith('pnpm@') === true || await isFile(fs, join(root, 'pnpm-lock.yaml'), signal)) manager = 'pnpm'
  else if (pkg.packageManager?.startsWith('yarn@') === true || await isFile(fs, join(root, 'yarn.lock'), signal)) manager = 'yarn'
  const names = Object.keys(pkg.scripts)
  const priority = (COMMAND_PRIORITY as readonly string[]).filter(name => names.includes(name))
  const rest = names.filter(name => !priority.includes(name)).sort((left, right) => left < right ? -1 : left > right ? 1 : 0)
  const items: StructureCommand[] = [...priority, ...rest].map(name => ({
    name,
    command: `${manager} run ${name}`,
  }))
  return { kind: 'list', items, fullList: join(root, 'package.json') }
}

/** Discover existing key files and entry anchors. */
async function scanKeyFiles(fs: FileSystem, root: string, pkg: PackageRead, signal?: AbortSignal): Promise<StructureKeyFile[]> {
  const found: StructureKeyFile[] = []
  const seen = new Set<string>()
  const add = async (relativePath: string): Promise<void> => {
    const key = relativePath.replaceAll('\\', '/')
    if (seen.has(key)) return
    if (!await isFile(fs, resolve(root, relativePath), signal)) return
    seen.add(key)
    found.push({ path: key, line: 1 })
  }
  for (const candidate of KEY_FILE_CANDIDATES) await add(candidate)
  if (pkg.kind === 'ok' && pkg.main !== undefined) {
    const candidate = relative(root, resolve(root, pkg.main))
    if (candidate !== '' && !candidate.startsWith('..') && !isAbsolute(candidate)) await add(candidate)
  }
  for (const candidate of ENTRY_FALLBACKS) await add(candidate)
  return found
}

/** Build the not-read pattern list from concrete heavy directories that exist. */
async function scanNotRead(fs: FileSystem, root: string, rootEntries: readonly FsDirEntry[], signal?: AbortSignal): Promise<string[]> {
  const patterns = new Set<string>()
  for (const entry of rootEntries) {
    if (entry.type === 'directory' && NOT_READ_NAMES.has(entry.name)) patterns.add(`${entry.name}/**`)
  }
  if (rootEntries.some(entry => entry.type === 'directory' && entry.name === 'packages')) {
    const packages = await listDirectory(fs, join(root, 'packages'), signal)
    for (const entry of packages ?? []) {
      if (entry.type !== 'directory') continue
      if (await isDirectory(fs, join(root, 'packages', entry.name, 'lib'), signal)) {
        patterns.add(`packages/${entry.name}/lib/**`)
      }
    }
  }
  if (await isDirectory(fs, join(root, 'benchmarks', '.dsh-build'), signal)) patterns.add('benchmarks/.dsh-build/**')
  return [...patterns].sort((left, right) => left < right ? -1 : left > right ? 1 : 0)
}

/**
 * Scan one workspace's structural facts.
 * @param fs - filesystem service used for every read.
 * @param root - absolute workspace root.
 * @param signal - cancellation for filesystem reads.
 * @param assumeAgents - include the AGENTS.md entry refresh is about to create.
 * @returns directory counts, key files, commands, not-read patterns, and scan status.
 */
export async function scanWorkspaceStructure(
  fs: FileSystem,
  root: string,
  signal?: AbortSignal,
  assumeAgents = false,
): Promise<WorkspaceStructureScan> {
  const entries = await listDirectory(fs, root, signal)
  if (entries === undefined) {
    return { directories: [], keyFiles: [], commands: { kind: 'unknown', reason: 'workspace root unavailable' }, notRead: [], scanFailed: true }
  }
  const directories: StructureDirectoryEntry[] = []
  for (const entry of entries) {
    if (entry.type !== 'directory') continue
    let count: number | 'unknown'
    try {
      count = (await fs.listDir(entry.target, signal)).length
    } catch {
      count = 'unknown'
    }
    directories.push({ name: entry.name, count })
  }
  directories.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)
  const pkg = await readPackage(fs, root, signal)
  const [commands, keyFiles, notRead] = await Promise.all([
    scanCommands(fs, root, signal, pkg),
    scanKeyFiles(fs, root, pkg, signal),
    scanNotRead(fs, root, entries, signal),
  ])
  if (assumeAgents && !keyFiles.some(file => file.path === 'AGENTS.md')) keyFiles.unshift({ path: 'AGENTS.md', line: 1 })
  return { directories, keyFiles, commands, notRead, scanFailed: false }
}

/**
 * Read the workspace registry's current rows.
 *
 * Only a missing service (ctx.get returns undefined) means "no registry rows".
 * A mounted registry whose list() throws or returns a non-array is a failure of
 * the index model and must not collapse into an empty table.
 */
function readRegistry(ctx: Context): readonly Workspace[] {
  const registry = ctx.get('workspaceRegistry')
  if (registry === undefined) return []
  try {
    const rows = registry.list()
    if (!Array.isArray(rows)) {
      throw /* plain-error: legacy */ new Error(`workspaceRegistry.list() returned ${typeof rows} instead of an array`)
    }
    return rows
  } catch (error: unknown) {
    if (error instanceof WorkspaceIndexError) throw error
    throw new WorkspaceIndexError(
      `WORKSPACE_INDEX_REGISTRY_FAILED: workspaceRegistry.list() failed: ${errorText(error)}; `
      + 'refusing to build the index model from an incomplete registry',
      'WORKSPACE_INDEX_REGISTRY_FAILED',
    )
  }
}

/** Collect registered workspaces, the current workspace, and sibling candidates. */
async function collectSeeds(runtime: WorkspaceIndexRuntime, currentRoot: string, signal?: AbortSignal): Promise<CandidateSeed[]> {
  const fs = runtime.ctx.fs
  const registry = readRegistry(runtime.ctx)
  const workspaceRegistry = runtime.ctx.get('workspaceRegistry')
  const workspaceRoots = new Map<Workspace, string>()
  for (const workspace of registry) {
    if (workspaceRegistry === undefined) {
      throw new WorkspaceIndexError(
        'WORKSPACE_INDEX_REGISTRY_FAILED: workspace registry disappeared while reading its rows',
        'WORKSPACE_INDEX_REGISTRY_FAILED',
      )
    }
    workspaceRoots.set(workspace, workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId))
  }
  const rootOf = (workspace: Workspace): string => {
    const root = workspaceRoots.get(workspace)
    if (root === undefined) {
      throw new WorkspaceIndexError(
        'WORKSPACE_INDEX_REGISTRY_FAILED: workspace has no resolved main directory',
        'WORKSPACE_INDEX_REGISTRY_FAILED',
      )
    }
    return root
  }
  const byRoot = new Map<string, Workspace>()
  for (const workspace of registry) byRoot.set(pathKey(rootOf(workspace)), workspace)
  const seeds = new Map<string, CandidateSeed>()
  const add = (root: string): void => {
    const key = pathKey(root)
    if (seeds.has(key)) return
    const workspace = byRoot.get(key)
    seeds.set(key, workspace === undefined ? { root } : { root, workspace })
  }
  for (const workspace of registry) add(rootOf(workspace))
  add(currentRoot)
  if (registry.length > 0) {
    const parents = new Set<string>()
    for (const key of seeds.keys()) {
      // The seeds map keys are path-normalized; recover the actual root from each seed.
      const seed = seeds.get(key)
      if (seed !== undefined) parents.add(dirname(resolve(seed.root)))
    }
    for (const parent of parents) {
      const entries = await listDirectory(fs, parent, signal)
      if (entries === undefined) {
        throw new WorkspaceIndexError(
          `WORKSPACE_INDEX_MODEL_INCOMPLETE: cannot list sibling workspaces under ${parent}; `
          + 'the workspace registry has rows, so the index model would be incomplete',
          'WORKSPACE_INDEX_MODEL_INCOMPLETE',
        )
      }
      for (const entry of entries) {
        if (entry.type !== 'directory' || entry.name.startsWith('.')) continue
        add(resolve(parent, entry.name))
      }
    }
  }
  return [...seeds.values()]
}

/**
 * Build the global index model with conflict-resolved folder names.
 * @param runtime - context, store, clock, and index-root override.
 * @param session - calling session whose project root is the current workspace.
 * @param signal - cancellation for filesystem reads.
 * @param options - planning assumptions for the generated AGENTS.md file.
 * @returns candidates, current workspace key, HEAD, and full-list coordinate.
 */
export async function buildWorkspaceIndexModel(
  runtime: WorkspaceIndexRuntime,
  session: Session,
  signal?: AbortSignal,
  options: { readonly assumeAgentsForCurrent?: boolean } = {},
): Promise<WorkspaceIndexModel> {
  const fs = runtime.ctx.fs
  const currentRoot = resolve(await runtime.store.projectRootFor(session, signal))
  const seeds = await collectSeeds(runtime, currentRoot, signal)
  const groups = new Map<string, CandidateSeed[]>()
  for (const seed of seeds) {
    const key = basename(seed.root).toLowerCase()
    const group = groups.get(key) ?? []
    group.push(seed)
    groups.set(key, group)
  }
  const resolvedSeeds = seeds.map((seed) => {
    const base = basename(seed.root)
    const group = groups.get(base.toLowerCase()) ?? []
    const conflict = group.length > 1
    const suffix = seed.workspace !== undefined ? workspaceId8(String(seed.workspace.id)) : pathId8(seed.root)
    return { seed, base, conflict, indexedName: conflict ? `${base}-${suffix}` : base }
  })
  resolvedSeeds.sort((left, right) => {
    const a = left.indexedName
    const b = right.indexedName
    return a < b ? -1 : a > b ? 1 : 0
  })
  const used = new Set<string>()
  for (const resolved of resolvedSeeds) {
    let name = resolved.indexedName
    let index = 2
    while (used.has(name.toLowerCase())) {
      name = `${resolved.indexedName}-${String(index)}`
      index += 1
    }
    used.add(name.toLowerCase())
    resolved.indexedName = name
  }
  const candidates: WorkspaceIndexCandidate[] = []
  const currentKey = pathKey(currentRoot)
  let currentIndexName: string | undefined
  for (const resolved of resolvedSeeds) {
    const { seed, base, conflict, indexedName } = resolved
    const exists = await isDirectory(fs, seed.root, signal)
    const isCurrent = pathKey(seed.root) === currentKey
    const assumeAgents = options.assumeAgentsForCurrent === true && isCurrent && exists
    const summary = exists ? await readWorkspaceSummary(fs, seed.root, signal) : 'unknown'
    const entry = exists ? await findScaffoldEntry(fs, seed.root, signal, assumeAgents) : 'absent'
    const registered = seed.workspace !== undefined
    const status = registered && exists ? '活' : 'unknown'
    candidates.push({
      root: seed.root,
      project: base,
      indexedName,
      structurePath: `${indexedName}/structure.md`,
      entry,
      summary,
      status,
      conflict,
      registered,
      ...(seed.workspace === undefined ? {} : { workspaceId: String(seed.workspace.id) }),
    })
    if (isCurrent) currentIndexName = indexedName
  }
  const parents = [...new Set(seeds.map(seed => dirname(resolve(seed.root))))]
    .sort((left, right) => left < right ? -1 : left > right ? 1 : 0)
  const currentHead = await readHeadCommit(fs, currentRoot, signal)
  return {
    candidates,
    currentIndexName: currentIndexName ?? basename(currentRoot),
    currentRoot,
    ...(currentHead === undefined ? {} : { currentHead }),
    fullList: parents.join(', '),
  }
}

/** Render the global index from a model. */
function renderIndexForModel(
  model: WorkspaceIndexModel,
  indexPath: string,
  updated: string,
  maxEntries?: number,
): { text: string; truncated: readonly WorkspaceIndexTruncation[] } {
  const rows: IndexRenderRow[] = model.candidates.map(candidate => ({
    project: candidate.project,
    summary: candidate.summary,
    entry: candidate.entry,
    status: candidate.status,
    ...(candidate.conflict ? { structurePath: candidate.structurePath } : {}),
  }))
  return renderIndexDocument({
    path: indexPath,
    rows,
    updated,
    commit: model.currentHead ?? 'unknown',
    ...(maxEntries === undefined ? {} : { maxEntries }),
    fullList: model.fullList,
  })
}

/** Render the current workspace's structure document from a scan. */
function renderStructureForWorkspace(
  model: WorkspaceIndexModel,
  scan: WorkspaceStructureScan,
  structurePath: string,
  updated: string,
  maxEntries?: number,
): { text: string; truncated: readonly WorkspaceIndexTruncation[] } {
  const limits: Partial<StructureLimits> | undefined = maxEntries === undefined
    ? undefined
    : { directories: maxEntries, keyFiles: maxEntries, commands: maxEntries, notRead: maxEntries }
  return renderStructureDocument({
    path: structurePath,
    root: model.currentRoot,
    workspace: model.currentIndexName,
    updated,
    commit: model.currentHead ?? 'unknown',
    directories: scan.directories,
    keyFiles: scan.keyFiles,
    commands: scan.commands,
    notRead: scan.notRead,
    ...(limits === undefined ? {} : { limits }),
  })
}

/**
 * Resolve the index root from the tool configuration or the store's global root.
 * @param runtime - runtime holding the optional configured index root.
 * @param signal - cancellation for store root resolution.
 * @returns absolute index root path.
 */
export async function resolveWorkspaceIndexRoot(runtime: WorkspaceIndexRuntime, signal?: AbortSignal): Promise<string> {
  if (runtime.indexRoot !== undefined && runtime.indexRoot.trim() !== '') return resolve(runtime.indexRoot)
  return resolve(await runtime.store.rootFor('global', undefined, signal))
}

/** Scope membership of the generated files. */
function scopeIncludes(scope: WorkspaceIndexScope): { readonly index: boolean; readonly structure: boolean; readonly agents: boolean } {
  return {
    index: scope === 'global' || scope === 'all',
    structure: scope === 'workspace' || scope === 'all',
    agents: scope === 'workspace' || scope === 'all',
  }
}

/**
 * Refuse a structure write requested for any root other than the current workspace.
 * @param scope - requested scope.
 * @param currentRoot - the calling session's project root.
 * @param targetRoot - root whose structure would be written.
 * @throws {WorkspaceIndexError} `WORKSPACE_INDEX_SCOPE_INVALID`.
 */
export function assertWorkspaceStructureScope(scope: WorkspaceIndexScope, currentRoot: string, targetRoot: string): void {
  if (scope === 'global') return
  if (pathKey(currentRoot) !== pathKey(targetRoot)) {
    throw new WorkspaceIndexError(
      `WORKSPACE_INDEX_SCOPE_INVALID: scope ${scope} may write structure.md only for the current workspace (${currentRoot}), not ${targetRoot}`,
      'WORKSPACE_INDEX_SCOPE_INVALID',
    )
  }
}

/**
 * Parse the two AGENTS.md markers and compute the replaceable span.
 * @param text - current AGENTS.md text.
 * @returns missing, valid span, or invalid reason.
 */
export function parseWorkspaceIndexMarker(text: string): MarkerParse {
  const lines = text.split('\n')
  const offsets: number[] = []
  let cursor = 0
  for (const line of lines) {
    offsets.push(cursor)
    cursor += line.length + 1
  }
  const begins: number[] = []
  const ends: number[] = []
  for (let index = 0; index < lines.length; index += 1) {
    const clean = (lines[index] ?? '').replace(/\r$/u, '').trim()
    if (clean === WORKSPACE_INDEX_MARKER_BEGIN) begins.push(index)
    if (clean === WORKSPACE_INDEX_MARKER_END) ends.push(index)
  }
  if (begins.length === 0 && ends.length === 0) return { kind: 'missing' }
  if (begins.length !== 1 || ends.length !== 1) {
    return { kind: 'invalid', reason: `expected exactly one begin/end marker pair, found ${String(begins.length)} begin and ${String(ends.length)} end` }
  }
  const beginLine = begins[0] as number
  const endLine = ends[0] as number
  if (beginLine > endLine) return { kind: 'invalid', reason: 'end marker precedes begin marker' }
  const start = offsets[beginLine] as number
  const endLineText = lines[endLine] ?? ''
  const end = offsets[endLine] as number + endLineText.length
  return {
    kind: 'valid',
    start,
    end,
    lineStart: beginLine + 1,
    lineEnd: endLine + 1,
    text: text.slice(start, end),
  }
}

/**
 * Render the generated pointer block without a trailing newline.
 * @param indexPath - absolute generated global-index path.
 * @param structurePath - absolute generated structure path for the current workspace.
 * @param projectCount - total projects the global index declares.
 * @param activeCount - active registered projects the global index declares.
 * @param newline - line separator used by the target AGENTS.md.
 * @returns block text without a trailing newline.
 */
export function renderWorkspaceIndexMarker(
  indexPath: string,
  structurePath: string,
  projectCount: number,
  activeCount: number,
  newline = '\n',
): string {
  return [
    WORKSPACE_INDEX_MARKER_BEGIN,
    WORKSPACE_INDEX_MARKER_COMMENT,
    `- 全局快速索引：\`${indexPath}\`（${String(projectCount)} 个项目，${String(activeCount)} 个活跃）`,
    `- 本工作区结构：\`${structurePath}\`（目录构成、入口、常用命令、不读目录）`,
    WORKSPACE_INDEX_MARKER_END,
  ].join(newline)
}

/**
 * Apply a new generated block while preserving every byte outside the block.
 * @param oldText - existing AGENTS.md text, or undefined for a new file.
 * @param block - rendered marker block without a trailing newline.
 * @returns AGENTS.md text with the marker in place.
 */
export function applyWorkspaceIndexMarker(oldText: string | undefined, block: string): string {
  if (oldText === undefined || oldText.length === 0) return `${block}\n`
  const parsed = parseWorkspaceIndexMarker(oldText)
  if (parsed.kind === 'invalid') {
    throw new WorkspaceIndexError(`WORKSPACE_INDEX_MARKER_INVALID: ${parsed.reason}`, 'WORKSPACE_INDEX_MARKER_INVALID')
  }
  const newline = oldText.includes('\r\n') ? '\r\n' : '\n'
  const normalizedBlock = newline === '\n' ? block : block.replaceAll('\n', newline)
  if (parsed.kind === 'valid') {
    return oldText.slice(0, parsed.start) + normalizedBlock + oldText.slice(parsed.end)
  }
  const needsNewline = !oldText.endsWith('\n')
  return oldText + (needsNewline ? newline : '') + normalizedBlock + newline
}

/** Build the policy that additionally grants the index root and current workspace root. */
function writePolicy(ctx: Context, session: Session, roots: readonly string[]): ReturnType<typeof resolveSessionStorePolicy> {
  const base = resolveSessionStorePolicy(ctx, session)
  if (base === undefined) return undefined
  const extra = [...(base.fsAdditionalWritableRoots ?? []), ...roots].map(root => canonicalPath(root))
  return Object.freeze({
    ...base,
    fsAdditionalWritableRoots: Object.freeze([...new Set(extra)]),
  })
}

/** Atomically write one target through the filesystem service, creating its parent first. */
async function writeFileAtomic(
  fs: FileSystem,
  target: RefreshTarget,
  policy: ReturnType<typeof writePolicy>,
  signal?: AbortSignal,
): Promise<void> {
  const parent = dirname(target.path)
  const parentTarget = await fs.resolve(parent, signal === undefined ? {} : { signal })
  const parentInfo = await fs.stat(parentTarget, signal)
  if (parentInfo === undefined) await fs.mkdir(parentTarget, signal, policy)
  else if (parentInfo.type !== 'directory') throw /* plain-error: legacy */ new Error(`workspace_index target parent is not a directory: ${parent}`)
  const resolved = await fs.resolve(target.path, signal === undefined ? {} : { signal })
  const intent = target.oldVersion === undefined
    ? { kind: 'createIfAbsent' as const }
    : { kind: 'replaceIfVersion' as const, version: target.oldVersion }
  await fs.writeText(resolved, target.text, { createMode: 0o644, expected: intent }, signal, policy)
}

/** Compare a generated file's old/new text and record the line delta. */
function makeFileDelta(target: RefreshTarget): FileDeltaEntry {
  const oldCanonical = target.oldText === undefined ? undefined : withoutUpdated(target.oldText)
  const newCanonical = withoutUpdated(target.text)
  const changed = oldCanonical === undefined ? newCanonical.length > 0 : oldCanonical !== newCanonical
  const delta = changed ? lineDelta(oldCanonical ?? '', newCanonical) : { added: 0, removed: 0, modified: 0 }
  return {
    target,
    change: { path: target.path, changed, added: delta.added, removed: delta.removed, modified: delta.modified },
  }
}

/** Build a refresh plan, validating the marker before anything is written. */
async function planRefresh(
  runtime: WorkspaceIndexRuntime,
  model: WorkspaceIndexModel,
  indexRoot: string,
  scope: WorkspaceIndexScope,
  maxEntries: number | undefined,
  updated: string,
  signal?: AbortSignal,
): Promise<{ readonly targets: RefreshTarget[]; readonly truncated: WorkspaceIndexTruncation[] }> {
  const fs = runtime.ctx.fs
  const flags = scopeIncludes(scope)
  const indexPath = join(indexRoot, 'projects', 'index.md')
  const structurePath = join(indexRoot, 'projects', ...model.currentIndexName.split('/'), 'structure.md')
  assertWorkspaceStructureScope(scope, model.currentRoot, model.currentRoot)
  const agentsPath = join(model.currentRoot, 'AGENTS.md')
  const agentsRead = await readFileState(fs, agentsPath, signal)
  if (agentsRead.kind === 'error') throw /* plain-error: legacy */ new Error(`workspace_index cannot read ${agentsPath}: ${agentsRead.message}`)
  const oldAgents = agentsRead.kind === 'file' ? agentsRead.text : undefined
  const marker = oldAgents === undefined ? { kind: 'missing' as const } : parseWorkspaceIndexMarker(oldAgents)
  if (marker.kind === 'invalid') {
    throw new WorkspaceIndexError(
      `WORKSPACE_INDEX_MARKER_INVALID: ${agentsPath}: ${marker.reason}; no file was written`,
      'WORKSPACE_INDEX_MARKER_INVALID',
    )
  }
  const scan = flags.structure ? await scanWorkspaceStructure(fs, model.currentRoot, signal, flags.agents) : undefined
  if (scan?.scanFailed === true) {
    throw new WorkspaceIndexError(
      `WORKSPACE_INDEX_MODEL_INCOMPLETE: scanning the workspace root ${model.currentRoot} failed; no file was written`,
      'WORKSPACE_INDEX_MODEL_INCOMPLETE',
    )
  }
  const truncated: WorkspaceIndexTruncation[] = []
  const targets: RefreshTarget[] = []
  if (flags.structure && scan !== undefined) {
    const rendered = renderStructureForWorkspace(model, scan, structurePath, updated, maxEntries)
    truncated.push(...rendered.truncated)
    const read = await readFileState(fs, structurePath, signal)
    if (read.kind === 'error') throw /* plain-error: legacy */ new Error(`workspace_index cannot read ${structurePath}: ${read.message}`)
    targets.push({
      path: structurePath,
      text: rendered.text,
      ...(read.kind === 'file' ? { oldText: read.text, oldVersion: read.version } : {}),
    })
  }
  if (flags.index) {
    const rendered = renderIndexForModel(model, indexPath, updated, maxEntries)
    truncated.push(...rendered.truncated)
    const read = await readFileState(fs, indexPath, signal)
    if (read.kind === 'error') throw /* plain-error: legacy */ new Error(`workspace_index cannot read ${indexPath}: ${read.message}`)
    targets.push({
      path: indexPath,
      text: rendered.text,
      ...(read.kind === 'file' ? { oldText: read.text, oldVersion: read.version } : {}),
    })
  }
  if (flags.agents) {
    const block = renderWorkspaceIndexMarker(indexPath, structurePath, model.candidates.length, activeCount(model))
    const text = applyWorkspaceIndexMarker(oldAgents, block)
    targets.push({
      path: agentsPath,
      text,
      ...(agentsRead.kind === 'file' ? { oldText: agentsRead.text, oldVersion: agentsRead.version } : {}),
    })
  }
  return { targets, truncated }
}

/** Count registered-active rows in the model. */
function activeCount(model: WorkspaceIndexModel): number {
  return model.candidates.filter(candidate => candidate.status === '活').length
}

/** Run `refresh`. */
async function runRefresh(
  runtime: WorkspaceIndexRuntime,
  session: Session,
  args: WorkspaceIndexArgs,
  scope: WorkspaceIndexScope,
  indexRoot: string,
  signal?: AbortSignal,
): Promise<WorkspaceIndexRefreshValue> {
  const fs = runtime.ctx.fs
  const now = runtime.now ?? (() => new Date())
  const updated = formatUpdated(now())
  const flags = scopeIncludes(scope)
  const model = await buildWorkspaceIndexModel(runtime, session, signal, { assumeAgentsForCurrent: flags.agents })
  const plan = await planRefresh(runtime, model, indexRoot, scope, args.maxEntries, updated, signal)
  const entries = plan.targets.map(makeFileDelta)
  const changed = entries.some(entry => entry.change.changed)
  const dryRun = args.dryRun === true
  if (!dryRun && changed) {
    const flags = scopeIncludes(scope)
    const policy = writePolicy(runtime.ctx, session, flags.index || flags.structure ? [indexRoot, model.currentRoot] : [model.currentRoot])
    for (const entry of entries) {
      if (!entry.change.changed) continue
      await writeFileAtomic(fs, entry.target, policy, signal)
    }
  }
  return {
    action: 'refresh',
    scope,
    dryRun,
    changed,
    files: entries.map(entry => entry.change),
    truncated: plan.truncated,
  }
}

/** Build a fresh/absent/unknown state record. */
function stateRecord(
  kind: 'index' | 'structure',
  path: string,
  exists: boolean,
  freshness: WorkspaceIndexFreshness,
  fields: { readonly updated?: string; readonly commit?: string; readonly entries?: number } = {},
): WorkspaceIndexFileState {
  return {
    kind,
    path,
    exists,
    ...(fields.updated === undefined ? {} : { updated: fields.updated }),
    ...(fields.commit === undefined ? {} : { commit: fields.commit }),
    ...(fields.entries === undefined ? {} : { entries: fields.entries }),
    freshness,
  }
}

/** Install one problem in the list. */
function addProblem(problems: WorkspaceIndexProblem[], problem: WorkspaceIndexProblem): void {
  problems.push(problem)
}

/** Compare a generated header commit against the workspace's current HEAD. */
function commitFreshness(commit: string | undefined, head: string | undefined): 'fresh' | 'stale' | 'unknown' {
  if (commit === undefined || head === undefined || commit === 'unknown') return 'unknown'
  return commit === head ? 'fresh' : 'stale'
}

/** Anchors and structure paths found in one index entry cell. */
interface EntryAnchors {
  /** `path:line` anchors found in the cell. */
  readonly anchors: readonly { readonly path: string; readonly line: number }[]
  /** Structure paths appended for a same-basename conflict. */
  readonly structurePaths: readonly string[]
}

/** Extract line anchors from index entry cells, handling conflict suffixes. */
function entryAnchors(cell: string): EntryAnchors {
  const tokens = cell.split('·').map(part => part.trim().replaceAll('`', '')).filter(part => part.length > 0 && part !== 'absent')
  const anchors: { path: string; line: number }[] = []
  const structurePaths: string[] = []
  for (const token of tokens) {
    const anchor = /^(.+):(\d+)$/u.exec(token)
    if (anchor?.[1] !== undefined && anchor[2] !== undefined) {
      anchors.push({ path: anchor[1], line: Number.parseInt(anchor[2], 10) })
    } else if (token.endsWith('/structure.md')) {
      structurePaths.push(token)
    }
  }
  return { anchors, structurePaths }
}

/** Check one index document and compute its state. */
function inspectIndexDocument(
  text: string,
  path: string,
  model: WorkspaceIndexModel,
  indexRoot: string,
): { readonly state: WorkspaceIndexFileState; readonly problems: readonly WorkspaceIndexProblem[] } {
  const parsed = parseIndexDocument(text)
  const problems: WorkspaceIndexProblem[] = []
  const head = model.currentHead
  let countMismatch = false
  let unknown = false
  if (parsed.updated === undefined || parsed.commit === undefined) {
    unknown = true
    addProblem(problems, {
      code: 'unknown-value',
      path,
      message: 'index.md is missing its updated or commit header',
    })
  }
  const commitState = commitFreshness(parsed.commit, head)
  if (commitState === 'stale') {
    addProblem(problems, {
      code: 'stale-commit',
      path,
      message: `index commit ${parsed.commit ?? 'unknown'} is behind current HEAD ${head ?? 'unknown'}`,
    })
  } else if (commitState === 'unknown') {
    unknown = true
    addProblem(problems, {
      code: 'unknown-value',
      path,
      message: `index commit ${parsed.commit ?? 'unknown'} cannot be compared with HEAD ${head ?? 'unknown'}`,
    })
  }
  if (parsed.total !== model.candidates.length) {
    countMismatch = true
    addProblem(problems, {
      code: 'count-mismatch',
      path,
      message: `index declares ${String(parsed.total)} projects but the scan finds ${String(model.candidates.length)}`,
    })
  }
  void indexRoot
  const freshness: WorkspaceIndexFreshness = countMismatch || commitState === 'stale'
    ? 'stale'
    : unknown || commitState === 'unknown' ? 'unknown' : 'fresh'
  return {
    state: stateRecord('index', path, true, freshness, {
      ...(parsed.updated === undefined ? {} : { updated: parsed.updated }),
      ...(parsed.commit === undefined ? {} : { commit: parsed.commit }),
      entries: parsed.total,
    }),
    problems,
  }
}

/** Asynchronously validate the path:line anchors of one index document. */
async function inspectIndexFile(
  fs: FileSystem,
  path: string,
  text: string,
  model: WorkspaceIndexModel,
  indexRoot: string,
): Promise<{ readonly state: WorkspaceIndexFileState; readonly problems: readonly WorkspaceIndexProblem[] }> {
  const base = inspectIndexDocument(text, path, model, indexRoot)
  const problems = [...base.problems]
  const parsed = parseIndexDocument(text)
  for (let rowIndex = 0; rowIndex < parsed.rows.length; rowIndex += 1) {
    const row = parsed.rows[rowIndex] as ParsedIndexRow
    const candidate = model.candidates[rowIndex]
    if (candidate === undefined) continue
    const cell = entryAnchors(row.entryCell)
    for (const anchor of cell.anchors) {
      const filePath = join(candidate.root, anchor.path)
      if (!await isFile(fs, filePath)) {
        addProblem(problems, {
          code: 'stale-entry',
          path: anchor.path,
          line: anchor.line,
          source: path,
          message: `index row ${row.project} points at missing ${anchor.path}:${String(anchor.line)}`,
        })
      }
    }
    for (const structureRel of cell.structurePaths) {
      if (!await isFile(fs, join(indexRoot, 'projects', structureRel))) {
        addProblem(problems, {
          code: 'target-missing',
          path: join(indexRoot, 'projects', structureRel),
          message: `index row ${row.project} points at missing structure ${structureRel}`,
        })
      }
    }
  }
  return {
    state: base.state,
    problems,
  }
}

/** Check one structure document and compute its state. */
function inspectStructureDocument(
  text: string,
  path: string,
  model: WorkspaceIndexModel,
  scan: WorkspaceStructureScan,
): { readonly state: WorkspaceIndexFileState; readonly problems: readonly WorkspaceIndexProblem[] } {
  const parsed = parseStructureDocument(text)
  const problems: WorkspaceIndexProblem[] = []
  const head = model.currentHead
  let countMismatch = false
  let unknown = scan.scanFailed || scan.commands.kind === 'unknown'
  if (parsed.updated === undefined || parsed.commit === undefined) {
    unknown = true
    addProblem(problems, { code: 'unknown-value', path, message: 'structure.md is missing its updated or commit header' })
  }
  const commitState = commitFreshness(parsed.commit, head)
  if (commitState === 'stale') {
    addProblem(problems, { code: 'stale-commit', path, message: `structure commit ${parsed.commit ?? 'unknown'} is behind current HEAD ${head ?? 'unknown'}` })
  } else if (commitState === 'unknown') {
    unknown = true
    addProblem(problems, { code: 'unknown-value', path, message: `structure commit ${parsed.commit ?? 'unknown'} cannot be compared with HEAD ${head ?? 'unknown'}` })
  }
  if (scan.scanFailed) {
    addProblem(problems, { code: 'unknown-value', path, message: 'workspace directory scan failed; structure freshness is unknown' })
  }
  if (scan.commands.kind === 'unknown') {
    addProblem(problems, { code: 'unknown-value', path, message: `commands are unknown: ${scan.commands.reason}` })
  }
  const section = (title: string): ParsedStructureDocument['sections'][number] | undefined => parsed.sections.find(item => item.title === title)
  const bullets = (title: string): readonly { text: string; line: number }[] => {
    const skip = /^-\s+(?:其余\s+\d+\s+个(?:项目)?略|无|absent|unknown)$/u
    return section(title)?.lines.filter(item => !skip.test(item.text)) ?? []
  }
  const omittedOf = (title: string): number => {
    for (const item of section(title)?.lines ?? []) {
      const match = /^-\s+其余\s+(\d+)\s+个(?:项目)?略/u.exec(item.text)
      if (match?.[1] !== undefined) return Number.parseInt(match[1], 10)
    }
    return 0
  }
  const directories = section('目录构成')
  const declaredDirs = directories?.declared
  countMismatch = declaredDirs !== undefined && declaredDirs !== 'unknown' && declaredDirs !== scan.directories.length
  if (countMismatch) {
    addProblem(problems, {
      code: 'count-mismatch',
      path,
      message: `directory section declares ${String(declaredDirs)} but the scan finds ${String(scan.directories.length)} top-level directories`,
    })
  }
  if (directories === undefined) {
    countMismatch = true
    addProblem(problems, { code: 'count-mismatch', path, message: 'structure.md has no directory composition section' })
  } else {
    const actualDirs = new Map(scan.directories.map(item => [item.name, item.count]))
    const shown = bullets('目录构成').map(item => /^-\s+(.+?)\/\s+\((unknown|\d+)\)$/u.exec(item.text)).filter((match): match is RegExpExecArray => match !== null)
    if (shown.length + omittedOf('目录构成') !== scan.directories.length) {
      countMismatch = true
      addProblem(problems, {
        code: 'count-mismatch',
        path,
        message: `directory bullets (${String(shown.length)} shown + ${String(omittedOf('目录构成'))} omitted) do not match ${String(scan.directories.length)} scanned directories`,
      })
    }
    for (const match of shown) {
      const name = match[1] ?? ''
      const rawCount = match[2] ?? ''
      const actual = actualDirs.get(name)
      const declared = rawCount === 'unknown' ? 'unknown' : Number.parseInt(rawCount, 10)
      if (actual === undefined || String(actual) !== String(declared)) {
        countMismatch = true
        addProblem(problems, { code: 'count-mismatch', path, message: `directory ${name}/ declares ${String(declared)} entries but the scan finds ${String(actual ?? 'missing')}` })
      }
    }
  }
  const keySection = section('关键文件与入口')
  if (keySection === undefined) {
    addProblem(problems, { code: 'count-mismatch', path, message: 'structure.md has no key-file section' })
  } else if (keySection.declared !== scan.keyFiles.length) {
    countMismatch = true
    addProblem(problems, { code: 'count-mismatch', path, message: `key-file section declares ${String(keySection.declared)} but the scan finds ${String(scan.keyFiles.length)}` })
  }
  const cmdSection = section('常用命令')
  if (cmdSection === undefined) {
    addProblem(problems, { code: 'count-mismatch', path, message: 'structure.md has no commands section' })
  } else if (scan.commands.kind === 'list' && cmdSection.declared !== scan.commands.items.length) {
    countMismatch = true
    addProblem(problems, { code: 'count-mismatch', path, message: `commands section declares ${String(cmdSection.declared)} but package.json has ${String(scan.commands.items.length)} scripts` })
  }
  const freshness: WorkspaceIndexFreshness = countMismatch || commitState === 'stale' ? 'stale' : unknown || commitState === 'unknown' ? 'unknown' : 'fresh'
  return {
    state: stateRecord('structure', path, true, freshness, {
      ...(parsed.updated === undefined ? {} : { updated: parsed.updated }),
      ...(parsed.commit === undefined ? {} : { commit: parsed.commit }),
      ...(typeof declaredDirs === 'number' ? { entries: declaredDirs } : {}),
    }),
    problems,
  }
}

/** Asynchronously validate the path:line anchors in one structure document. */
async function inspectStructureFile(
  fs: FileSystem,
  path: string,
  text: string,
  model: WorkspaceIndexModel,
  scan: WorkspaceStructureScan,
): Promise<{ readonly state: WorkspaceIndexFileState; readonly problems: readonly WorkspaceIndexProblem[] }> {
  const base = inspectStructureDocument(text, path, model, scan)
  const problems = [...base.problems]
  const parsed = parseStructureDocument(text)
  const section = parsed.sections.find(item => item.title === '关键文件与入口')
  for (const item of section?.lines ?? []) {
    const match = /^-\s+(.+):(\d+)$/u.exec(item.text)
    if (match?.[1] === undefined || match[2] === undefined) continue
    const target = resolve(model.currentRoot, match[1])
    const rel = relative(model.currentRoot, target)
    if (rel.startsWith('..') || isAbsolute(rel)) continue
    const fileText = await readTextOptional(fs, target)
    const line = Number.parseInt(match[2], 10)
    const lineCount = fileText === undefined ? 0 : fileText.split('\n').length
    if (fileText === undefined || line < 1 || line > lineCount) {
      addProblem(problems, {
        code: 'stale-entry',
        path: match[1],
        line,
        source: path,
        message: `structure points at missing ${match[1]}:${String(line)}`,
      })
    }
  }
  return { state: base.state, problems }
}

/** Check the current workspace's AGENTS.md marker block. */
function inspectMarker(agentsPath: string, text: string | undefined, model: WorkspaceIndexModel): WorkspaceIndexProblem[] {
  const problems: WorkspaceIndexProblem[] = []
  if (text === undefined) {
    addProblem(problems, { code: 'target-missing', path: agentsPath, message: 'AGENTS.md is missing; refresh appends the workspace-index block' })
    return problems
  }
  const parsed = parseWorkspaceIndexMarker(text)
  if (parsed.kind === 'missing') {
    addProblem(problems, { code: 'invalid-marker', path: agentsPath, message: 'AGENTS.md has no workspace-index marker block' })
    return problems
  }
  if (parsed.kind === 'invalid') {
    addProblem(problems, { code: 'invalid-marker', path: agentsPath, message: `WORKSPACE_INDEX_MARKER_INVALID: ${parsed.reason}` })
    return problems
  }
  const counts = /（(\d+) 个项目，(\d+) 个活跃）/u.exec(parsed.text)
  if (counts === null) {
    addProblem(problems, { code: 'count-mismatch', path: agentsPath, message: 'workspace-index block has no project/active counts' })
    return problems
  }
  if (Number.parseInt(counts[1] ?? '-1', 10) !== model.candidates.length
    || Number.parseInt(counts[2] ?? '-1', 10) !== activeCount(model)) {
    addProblem(problems, {
      code: 'count-mismatch',
      path: agentsPath,
      message: `workspace-index block counts ${counts[1] ?? '?'} projects / ${counts[2] ?? '?'} active do not match the scan (${String(model.candidates.length)} / ${String(activeCount(model))})`,
    })
  }
  return problems
}

/** Run `status` or `check` without writing. */
async function runInspect(
  runtime: WorkspaceIndexRuntime,
  session: Session,
  action: 'status' | 'check',
  scope: WorkspaceIndexScope,
  indexRoot: string,
  signal?: AbortSignal,
): Promise<WorkspaceIndexStatusValue | WorkspaceIndexCheckValue> {
  const fs = runtime.ctx.fs
  const flags = scopeIncludes(scope)
  const state: WorkspaceIndexFileState[] = []
  const problems: WorkspaceIndexProblem[] = []
  const model = await buildWorkspaceIndexModel(runtime, session, signal)
  const indexPath = join(indexRoot, 'projects', 'index.md')
  const structurePath = join(indexRoot, 'projects', ...model.currentIndexName.split('/'), 'structure.md')
  if (flags.index) {
    const read = await readFileState(fs, indexPath, signal)
    if (read.kind === 'file') {
      const result = await inspectIndexFile(fs, indexPath, read.text, model, indexRoot)
      state.push(result.state)
      problems.push(...result.problems)
    } else if (read.kind === 'absent') {
      state.push(stateRecord('index', indexPath, false, 'absent'))
      addProblem(problems, { code: 'target-missing', path: indexPath, message: 'global index.md is missing' })
    } else {
      state.push(stateRecord('index', indexPath, false, 'unknown'))
      addProblem(problems, { code: 'unknown-value', path: indexPath, message: `global index.md cannot be read: ${read.message}` })
    }
  }
  let scan: WorkspaceStructureScan | undefined
  if (flags.structure) {
    scan = await scanWorkspaceStructure(fs, model.currentRoot, signal)
    const read = await readFileState(fs, structurePath, signal)
    if (read.kind === 'file') {
      const result = await inspectStructureFile(fs, structurePath, read.text, model, scan)
      state.push(result.state)
      problems.push(...result.problems)
    } else if (read.kind === 'absent') {
      state.push(stateRecord('structure', structurePath, false, 'absent'))
      addProblem(problems, { code: 'target-missing', path: structurePath, message: 'workspace structure.md is missing' })
    } else {
      state.push(stateRecord('structure', structurePath, false, 'unknown'))
      addProblem(problems, { code: 'unknown-value', path: structurePath, message: `workspace structure.md cannot be read: ${read.message}` })
    }
  }
  if (flags.agents) {
    const agentsPath = join(model.currentRoot, 'AGENTS.md')
    const agentsRead = await readFileState(fs, agentsPath, signal)
    problems.push(...inspectMarker(agentsPath, agentsRead.kind === 'file' ? agentsRead.text : undefined, model))
  }
  if (action === 'status') {
    return { action, scope, ok: problems.length === 0, state, problems }
  }
  return { action, scope, ok: problems.length === 0, state, problems }
}

/**
 * Execute one `workspace_index` call.
 * @param runtime - filesystem, store, config, and clock.
 * @param session - owning Agent session; anchors the current workspace.
 * @param args - validated action arguments.
 * @param signal - cancellation for filesystem work.
 * @returns the structured action result.
 */
export async function runWorkspaceIndex(
  runtime: WorkspaceIndexRuntime,
  session: Session,
  args: WorkspaceIndexArgs,
  signal?: AbortSignal,
): Promise<WorkspaceIndexValue> {
  if (args.maxEntries !== undefined && (!Number.isInteger(args.maxEntries) || args.maxEntries < 1)) {
    throw new ToolArgsError(['`maxEntries` must be a positive integer'])
  }
  const scope = args.scope ?? 'all'
  const indexRoot = await resolveWorkspaceIndexRoot(runtime, signal)
  if (args.action === 'refresh') {
    return await runRefresh(runtime, session, args, scope, indexRoot, signal)
  }
  return await runInspect(runtime, session, args.action, scope, indexRoot, signal)
}

/**
 * Check the existing global project index and indexed structure files.
 * @param runtime - filesystem, workspace registry, and store services.
 * @param session - session whose workspace supplies the current project root.
 * @param signal - cancellation for read operations.
 * @returns the unchanged `workspace_index` check value.
 */
export async function runWorkspaceProjectIndexCheck(
  runtime: WorkspaceIndexRuntime,
  session: Session,
  signal?: AbortSignal,
): Promise<WorkspaceIndexCheckValue> {
  const value = await runWorkspaceIndex(runtime, session, { action: 'check', scope: 'all' }, signal)
  if (value.action !== 'check') {
    throw new WorkspaceIndexError('workspace index check returned an unexpected action', 'WORKSPACE_INDEX_SCOPE_INVALID')
  }
  return value
}
