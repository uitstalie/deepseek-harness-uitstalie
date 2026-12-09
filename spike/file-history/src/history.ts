/**
 * Workspace file-history store for the B/C spike.
 *
 * One store per workspace holds content-addressed chunks under `objects/`,
 * immutable snapshot manifests under `snapshots/`, a SQLite object index, and
 * a plain `refs/current` pointer. No git or svn process is involved: chunking,
 * compression, hashing, and indexing use Node built-ins only.
 * @module spike/file-history/history
 */
import { createHash, type Hash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { mkdir, open, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib'
import { chunkify } from './chunking.ts'

/** Binary files larger than this keep metadata only (no chunk objects). */
export const LARGE_BINARY_LIMIT = 50 * 1024 * 1024

/** Directory names skipped anywhere in the tree. */
export const DEFAULT_EXCLUDES: ReadonlySet<string> = new Set([
  '.git', '.svn', 'node_modules', 'tmp', '.tmp', 'build', 'dist', 'out',
  '.next', '.cache', '.turbo', '.desktop-build', 'coverage', '__pycache__', '.venv',
])

/** One file recorded by a snapshot. */
export interface SnapshotEntry {
  /** Workspace-relative path with forward slashes. */
  path: string
  /** Size in bytes. */
  size: number
  /** SHA-256 of the full file content. */
  sha256: string
  /** SHA-256 of each content-defined chunk, in file order; empty when metadata-only. */
  chunks: string[]
  /** Modification time in epoch milliseconds. */
  mtime: number
  /** True when policy stored metadata only (large binary). */
  metadataOnly?: boolean
}

/** One immutable snapshot manifest. */
export interface SnapshotManifest {
  /** Content id: SHA-256 of the sorted entries. */
  id: string
  /** Absolute root that was scanned. */
  root: string
  /** Creation time in epoch milliseconds. */
  createdAt: number
  /** Entries sorted by path. */
  entries: SnapshotEntry[]
}

/** Path-level change between two snapshots. */
export interface DiffEntry {
  /** What changed. */
  kind: 'added' | 'modified' | 'deleted' | 'moved'
  /** Path in the newer snapshot ('moved' names the destination). */
  path: string
  /** Path in the older snapshot for moved/deleted/modified. */
  from?: string
  /** Content hash on the relevant side. */
  sha256?: string
}

/** Diff result. */
export interface DiffResult {
  added: DiffEntry[]
  modified: DiffEntry[]
  deleted: DiffEntry[]
  moved: DiffEntry[]
}

/** Options for one snapshot. */
export interface SnapshotOptions {
  /** Directory names to skip; defaults to {@link DEFAULT_EXCLUDES}. */
  excludes?: ReadonlySet<string>
  /** Optional parent snapshot id; not needed for the content id. */
  parent?: string
}

/** Per-run counters. */
export interface SnapshotStats {
  /** Files recorded. */
  files: number
  /** Total uncompressed bytes. */
  bytes: number
  /** Chunks seen. */
  chunks: number
  /** Chunks stored because they were new. */
  newChunks: number
  /** Files stored as metadata only. */
  metadataOnly: number
  /** Elapsed milliseconds. */
  elapsedMs: number
}

/** Snapshot call result. */
export interface SnapshotResult {
  manifest: SnapshotManifest
  stats: SnapshotStats
  /** True when a snapshot with this content id already existed. */
  reused: boolean
}

const sha256 = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex')

/** Hash one streamed file without loading it. */
async function hashFile(path: string): Promise<string> {
  const handle = await open(path, 'r')
  const hash = createHash('sha256')
  try {
    for await (const chunk of handle.createReadStream()) hash.update(chunk)
  } finally {
    await handle.close()
  }
  return hash.digest('hex')
}

/** Whether the first bytes look binary (a NUL byte in the leading 8 KiB). */
async function looksBinary(path: string): Promise<boolean> {
  const handle = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(8192)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    return buffer.subarray(0, bytesRead).includes(0)
  } finally {
    await handle.close()
  }
}

/** Files under one directory, sorted by relative path, with the exclude rule applied. */
async function walk(root: string, excludes: ReadonlySet<string>): Promise<{ path: string; absolute: string }[]> {
  const found: { path: string; absolute: string }[] = []
  const stack: { relative: string; absolute: string }[] = [{ relative: '', absolute: root }]
  while (stack.length > 0) {
    const entry = stack.pop()
    if (entry === undefined) break
    const dirents = await readdir(entry.absolute, { withFileTypes: true })
    for (const dirent of dirents) {
      const absolute = join(entry.absolute, dirent.name)
      const relative = entry.relative === '' ? dirent.name : `${entry.relative}/${dirent.name}`
      if (dirent.isDirectory()) {
        if (!excludes.has(dirent.name)) stack.push({ relative, absolute })
      } else if (dirent.isFile()) {
        found.push({ path: relative, absolute })
      }
    }
  }
  found.sort((left, right) => left.path.localeCompare(right.path))
  return found
}

/** One open workspace store. */
export class FileHistoryStore {
  /** Store root. */
  readonly root: string
  /** Chunk directory. */
  readonly objects: string
  /** Manifest directory. */
  readonly snapshots: string
  /** SQLite index handle. */
  private readonly database: DatabaseSync

  private constructor(root: string) {
    this.root = root
    this.objects = join(root, 'objects')
    this.snapshots = join(root, 'snapshots')
    this.database = new DatabaseSync(join(root, 'index.sqlite'))
    this.database.exec(`CREATE TABLE IF NOT EXISTS objects (
      sha TEXT PRIMARY KEY, size INTEGER NOT NULL, stored INTEGER NOT NULL,
      kind TEXT NOT NULL, created_at INTEGER NOT NULL)`)
  }

  /**
   * Open (or create) the per-workspace store.
   * @param workspaceId - workspace identity used in the default path.
   * @param root - explicit store root; defaults under `~/.dsh/workspaces`.
   * @returns the opened store.
   */
  static async open(workspaceId: string, root?: string): Promise<FileHistoryStore> {
    const storeRoot = root ?? join(homedir(), '.dsh', 'workspaces', workspaceId, 'history')
    await mkdir(storeRoot, { recursive: true })
    await mkdir(join(storeRoot, 'objects'), { recursive: true })
    await mkdir(join(storeRoot, 'snapshots'), { recursive: true })
    await mkdir(join(storeRoot, 'refs'), { recursive: true })
    return new FileHistoryStore(storeRoot)
  }

  /** Path of one chunk object. */
  private objectPath(sha: string): string {
    return join(this.objects, sha.slice(0, 2), sha)
  }

  /** Store one compressed chunk when new; returns whether the store grew. */
  private storeObject(data: Uint8Array, sha: string): boolean {
    const existing = this.database.prepare('SELECT 1 FROM objects WHERE sha = ?').get(sha)
    if (existing !== undefined) return false
    const compressed = zstdCompressSync(data)
    const directory = join(this.objects, sha.slice(0, 2))
    mkdirSync(directory, { recursive: true })
    writeFileSync(this.objectPath(sha), compressed)
    this.database.prepare('INSERT INTO objects (sha, size, stored, kind, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(sha, data.length, compressed.length, 'chunk', Date.now())
    return true
  }

  /**
   * Record one directory as a snapshot.
   * @param directory - root to scan.
   * @param options - excludes and optional parent.
   * @returns manifest, stats, and whether the content id already existed.
   */
  async snapshot(directory: string, options: SnapshotOptions = {}): Promise<SnapshotResult> {
    const started = Date.now()
    const excludes = options.excludes ?? DEFAULT_EXCLUDES
    const files = await walk(directory, excludes)
    const entries: SnapshotEntry[] = []
    let bytes = 0
    let chunks = 0
    let newChunks = 0
    let metadataOnly = 0
    for (const file of files) {
      const info = await stat(file.absolute)
      const large = info.size > LARGE_BINARY_LIMIT
      if (large && await looksBinary(file.absolute)) {
        entries.push({
          path: file.path, size: info.size, sha256: await hashFile(file.absolute),
          chunks: [], mtime: info.mtimeMs, metadataOnly: true,
        })
        bytes += info.size
        metadataOnly += 1
        continue
      }
      const data = await readFile(file.absolute)
      bytes += data.length
      const fileHash = createHash('sha256')
      const chunkHashes: string[] = []
      for (const chunk of chunkify(data)) {
        fileHash.update(chunk)
        const sha = sha256(chunk)
        chunkHashes.push(sha)
        chunks += 1
        if (this.storeObject(chunk, sha)) newChunks += 1
      }
      entries.push({
        path: file.path, size: info.size, sha256: fileHash.digest('hex'),
        chunks: chunkHashes, mtime: info.mtimeMs,
      })
    }
    const id = sha256(JSON.stringify(entries))
    const manifest: SnapshotManifest = { id, root: directory, createdAt: Date.now(), entries }
    const manifestPath = join(this.snapshots, `${id}.json`)
    const reused = existsSync(manifestPath)
    if (!reused) await writeFile(manifestPath, JSON.stringify(manifest, null, 2))
    await writeFile(join(this.root, 'refs', 'current'), id)
    return {
      manifest,
      stats: { files: entries.length, bytes, chunks, newChunks, metadataOnly, elapsedMs: Date.now() - started },
      reused,
    }
  }

  /**
   * Read one manifest.
   * @param id - snapshot id.
   * @returns the manifest.
   */
  async load(id: string): Promise<SnapshotManifest> {
    return JSON.parse(await readFile(join(this.snapshots, `${id}.json`), 'utf8')) as SnapshotManifest
  }

  /**
   * Diff two snapshots.
   * @param fromId - older snapshot.
   * @param toId - newer snapshot.
   * @returns added/modified/deleted/moved entries.
   */
  async diff(fromId: string, toId: string): Promise<DiffResult> {
    const from = new Map((await this.load(fromId)).entries.map(entry => [entry.path, entry]))
    const to = new Map((await this.load(toId)).entries.map(entry => [entry.path, entry]))
    const result: DiffResult = { added: [], modified: [], deleted: [], moved: [] }
    const removed: SnapshotEntry[] = []
    for (const [path, entry] of from) {
      const next = to.get(path)
      if (next === undefined) removed.push(entry)
      else if (next.sha256 !== entry.sha256) result.modified.push({ kind: 'modified', path, sha256: next.sha256 })
    }
    const byHash = new Map<string, SnapshotEntry[]>()
    for (const entry of removed) {
      const list = byHash.get(entry.sha256) ?? []
      list.push(entry)
      byHash.set(entry.sha256, list)
    }
    for (const [path, entry] of to) {
      if (from.has(path)) continue
      const candidates = byHash.get(entry.sha256)
      const source = candidates?.shift()
      if (source === undefined) {
        result.added.push({ kind: 'added', path, sha256: entry.sha256 })
      } else {
        if (candidates !== undefined && candidates.length === 0) byHash.delete(entry.sha256)
        result.moved.push({ kind: 'moved', path, from: source.path, sha256: entry.sha256 })
      }
    }
    for (const entry of byHash.values()) {
      for (const leftover of entry) result.deleted.push({ kind: 'deleted', path: leftover.path, sha256: leftover.sha256 })
    }
    return result
  }

  /**
   * Restore files from one snapshot.
   * @param id - snapshot id.
   * @param options - optional subtree prefix and target directory.
   * @returns restored paths.
   */
  async restore(id: string, options: { path?: string; target: string }): Promise<string[]> {
    const manifest = await this.load(id)
    const entries = options.path === undefined
      ? manifest.entries
      : manifest.entries.filter(entry => entry.path === options.path || entry.path.startsWith(`${options.path}/`))
    const restored: string[] = []
    for (const entry of entries) {
      if (entry.metadataOnly === true) {
        throw new Error(`cannot restore ${entry.path}: metadata-only (large binary) entry has no stored content`)
      }
      const destination = join(options.target, entry.path)
      await mkdir(join(destination, '..'), { recursive: true })
      const hash: Hash = createHash('sha256')
      const buffers: Buffer[] = []
      for (const chunkSha of entry.chunks) {
        const compressed = await readFile(this.objectPath(chunkSha))
        const data = zstdDecompressSync(compressed)
        if (sha256(data) !== chunkSha) throw new Error(`chunk ${chunkSha} failed sha256 verification`)
        hash.update(data)
        buffers.push(data)
      }
      const digest = hash.digest('hex')
      if (digest !== entry.sha256) throw new Error(`restored ${entry.path} hash mismatch: ${digest} != ${entry.sha256}`)
      await writeFile(destination, Buffer.concat(buffers))
      restored.push(entry.path)
    }
    return restored
  }

  /**
   * Verify chunk integrity for one snapshot (or every stored chunk).
   * @param id - optional snapshot id.
   * @returns number of chunks verified.
   */
  async verify(id?: string): Promise<{ chunks: number; files: number }> {
    const shas = new Set<string>()
    let files = 0
    if (id === undefined) {
      const rows = this.database.prepare('SELECT sha FROM objects').all() as { sha: string }[]
      for (const row of rows) shas.add(row.sha)
    } else {
      const manifest = await this.load(id)
      for (const entry of manifest.entries) {
        files += 1
        for (const chunkSha of entry.chunks) shas.add(chunkSha)
      }
    }
    for (const sha of shas) {
      try {
        const data = zstdDecompressSync(await readFile(this.objectPath(sha)))
        if (sha256(data) !== sha) throw new Error(`object ${sha} failed sha256 verification`)
      } catch (error: unknown) {
        if (error instanceof Error && error.message.includes('failed sha256')) throw error
        throw new Error(`object ${sha} failed sha256 verification (${error instanceof Error ? error.message : String(error)})`)
      }
    }
    return { chunks: shas.size, files }
  }

  /** Stored bytes on disk. */
  async size(): Promise<number> {
    let total = 0
    const stack = [this.objects]
    while (stack.length > 0) {
      const current = stack.pop()
      if (current === undefined) break
      for (const dirent of await readdir(current, { withFileTypes: true })) {
        const absolute = join(current, dirent.name)
        if (dirent.isDirectory()) stack.push(absolute)
        else total += (await stat(absolute)).size
      }
    }
    return total
  }

  /** Close the index. */
  close(): void {
    this.database.close()
  }
}

/** Remove one store root (test and benchmark helper). */
export async function removeStore(root: string): Promise<void> {
  await rm(root, { recursive: true, force: true })
}
