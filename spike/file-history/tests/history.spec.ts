/**
 * Spike tests for the content-defined file history.
 *
 * Each test owns a temporary workspace and store under the OS temp directory
 * and removes both on completion, so the suite passes beside other workers.
 */
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_EXCLUDES, FileHistoryStore, LARGE_BINARY_LIMIT, removeStore } from '../src/history.ts'

const roots: string[] = []

/** Create one temporary directory owned by the test. */
async function tempDir(label: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), `fh-${label}-`))
  roots.push(root)
  return root
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

/** Write a small tree used by several tests. */
async function seedTree(root: string): Promise<void> {
  await mkdir(join(root, 'src'), { recursive: true })
  await writeFile(join(root, 'README.md'), '# demo\n')
  await writeFile(join(root, 'src/a.ts'), 'export const a = 1\n')
  await writeFile(join(root, 'src/b.ts'), 'export const b = 2\n')
  await writeFile(join(root, 'src/c.ts'), 'export const c = 3\n')
}

/** Open a store outside the scanned workspace. */
async function openStore(): Promise<FileHistoryStore> {
  return FileHistoryStore.open('spike', join(await tempDir('store'), 'history'))
}

describe('file history', () => {
  it('diffs modified, deleted, renamed, and added paths; sha across paths is a move', async () => {
    const workspace = await tempDir('diff')
    await seedTree(workspace)
    const store = await openStore()
    try {
      const first = await store.snapshot(workspace)
      await writeFile(join(workspace, 'src/a.ts'), 'export const a = 42\n')
      await rm(join(workspace, 'src/b.ts'))
      await rm(join(workspace, 'src/c.ts'))
      await writeFile(join(workspace, 'src/c-renamed.ts'), 'export const c = 3\n')
      await writeFile(join(workspace, 'src/d.ts'), 'export const d = 4\n')
      const second = await store.snapshot(workspace)
      const diff = await store.diff(first.manifest.id, second.manifest.id)
      expect(diff.modified.map(entry => entry.path)).toEqual(['src/a.ts'])
      expect(diff.deleted.map(entry => entry.path)).toEqual(['src/b.ts'])
      expect(diff.moved.map(entry => `${entry.from}->${entry.path}`)).toEqual(['src/c.ts->src/c-renamed.ts'])
      expect(diff.added.map(entry => entry.path)).toEqual(['src/d.ts'])
    } finally {
      store.close()
    }
  })

  it('restores a snapshot, including a subtree only', async () => {
    const workspace = await tempDir('restore')
    await seedTree(workspace)
    const store = await openStore()
    try {
      const snapshot = await store.snapshot(workspace)
      const target = await tempDir('restore-target')
      await store.restore(snapshot.manifest.id, { target })
      expect(await readFile(join(target, 'README.md'), 'utf8')).toBe('# demo\n')
      expect(await readFile(join(target, 'src/b.ts'), 'utf8')).toBe('export const b = 2\n')
      const subtree = await tempDir('restore-subtree')
      await store.restore(snapshot.manifest.id, { path: 'src', target: subtree })
      const restored = await stat(join(subtree, 'src/a.ts'))
      expect(restored.isFile()).toBe(true)
      await expect(stat(join(subtree, 'README.md'))).rejects.toThrow()
    } finally {
      store.close()
    }
  })

  it('skips excluded directories', async () => {
    const workspace = await tempDir('exclude')
    await seedTree(workspace)
    await mkdir(join(workspace, '.git'), { recursive: true })
    await writeFile(join(workspace, '.git/HEAD'), 'ref: refs/heads/main\n')
    await mkdir(join(workspace, 'node_modules/pkg'), { recursive: true })
    if (!DEFAULT_EXCLUDES.has('node_modules')) throw new Error('node_modules must be excluded')
    await writeFile(join(workspace, 'node_modules/pkg/index.js'), 'module.exports = 1\n')
    await mkdir(join(workspace, 'build'), { recursive: true })
    await writeFile(join(workspace, 'build/out.js'), 'built\n')
    const store = await openStore()
    try {
      const snapshot = await store.snapshot(workspace)
      const paths = snapshot.manifest.entries.map(entry => entry.path)
      expect(paths).toEqual(['README.md', 'src/a.ts', 'src/b.ts', 'src/c.ts'])
    } finally {
      store.close()
    }
  })

  it('records an empty directory as an empty snapshot and reuses it', async () => {
    const workspace = await tempDir('empty')
    const store = await openStore()
    try {
      const first = await store.snapshot(workspace)
      expect(first.manifest.entries).toEqual([])
      const second = await store.snapshot(workspace)
      expect(second.manifest.id).toBe(first.manifest.id)
      expect(second.reused).toBe(true)
      expect(second.stats.newChunks).toBe(0)
    } finally {
      store.close()
    }
  })

  it('is idempotent: a second snapshot of unchanged files stores no new chunk', async () => {
    const workspace = await tempDir('idempotent')
    await seedTree(workspace)
    const store = await openStore()
    try {
      const first = await store.snapshot(workspace)
      const second = await store.snapshot(workspace)
      expect(second.manifest.id).toBe(first.manifest.id)
      expect(second.reused).toBe(true)
      expect(second.stats.newChunks).toBe(0)
      expect(second.stats.chunks).toBe(first.stats.chunks)
    } finally {
      store.close()
    }
  })

  it('verifies every chunk hash and rejects a corrupted object', async () => {
    const workspace = await tempDir('verify')
    await seedTree(workspace)
    const store = await openStore()
    try {
      const snapshot = await store.snapshot(workspace)
      const verified = await store.verify(snapshot.manifest.id)
      expect(verified.chunks).toBeGreaterThan(0)
      const entry = snapshot.manifest.entries.find(candidate => candidate.chunks.length > 0)
      if (entry === undefined) throw new Error('fixture must contain a chunked file')
      const chunk = entry.chunks[0] as string
      const objectPath = join(store.objects, chunk.slice(0, 2), chunk)
      await writeFile(objectPath, 'corrupted')
      await expect(store.verify(snapshot.manifest.id)).rejects.toThrow(/failed sha256/)
    } finally {
      store.close()
    }
  })

  it('keeps a large binary as metadata only and refuses to restore it', async () => {
    const workspace = await tempDir('binary')
    await writeFile(join(workspace, 'app.bin'), Buffer.alloc(LARGE_BINARY_LIMIT + 1))
    const store = await openStore()
    try {
      const snapshot = await store.snapshot(workspace)
      const entry = snapshot.manifest.entries[0]
      expect(entry?.metadataOnly).toBe(true)
      expect(entry?.chunks).toEqual([])
      await expect(store.restore(snapshot.manifest.id, { target: await tempDir('binary-target') }))
        .rejects.toThrow(/metadata-only/)
    } finally {
      store.close()
    }
  })
})
