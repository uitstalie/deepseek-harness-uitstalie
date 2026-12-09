/**
 * Benchmark driver: cold and warm snapshot, diff, restore, and dedup on a real
 * directory, plus one synthetic large-binary fixture.
 *
 * Usage: `pnpm exec tsx spike/file-history/src/bench.ts <directory> [store-root]`
 * The store and any restore target live under the OS temp directory.
 */
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FileHistoryStore, LARGE_BINARY_LIMIT, removeStore } from './history.ts'

/** Milliseconds rounded for reporting. */
const now = (): number => Math.round(Number(process.hrtime.bigint() / 1_000_000n))

/** Byte formatter. */
const mb = (bytes: number): string => `${(bytes / (1024 * 1024)).toFixed(1)} MiB`

/** Run the measured scenario. */
async function main(): Promise<void> {
  const directory = process.argv[2]
  if (directory === undefined) throw new Error('usage: bench.ts <directory> [store-root]')
  const storeRoot = process.argv[3] ?? join(tmpdir(), 'fh-bench-store')
  await removeStore(storeRoot)

  const store = await FileHistoryStore.open('bench', storeRoot)
  try {
    const coldStart = now()
    const cold = await store.snapshot(directory)
    const coldMs = now() - coldStart

    const warmStart = now()
    const warm = await store.snapshot(directory)
    const warmMs = now() - warmStart

    const diffStart = now()
    const diff = await store.diff(cold.manifest.id, warm.manifest.id)
    const diffMs = now() - diffStart

    const target = await mkdtemp(join(tmpdir(), 'fh-bench-restore-'))
    const restoreStart = now()
    let restored = 0
    try {
      restored = (await store.restore(cold.manifest.id, { target })).length
    } finally {
      await rm(target, { recursive: true, force: true })
    }
    const restoreMs = now() - restoreStart

    const verifyStart = now()
    const verified = await store.verify(cold.manifest.id)
    const verifyMs = now() - verifyStart

    const storeBytes = await store.size()
    console.log(JSON.stringify({
      scenario: 'directory',
      directory,
      files: cold.stats.files,
      bytes: cold.stats.bytes,
      bytesHuman: mb(cold.stats.bytes),
      chunks: cold.stats.chunks,
      coldMs,
      warmMs,
      coldNewChunks: cold.stats.newChunks,
      warmNewChunks: warm.stats.newChunks,
      dedupWarm: cold.stats.chunks === 0 ? 1 : 1 - warm.stats.newChunks / cold.stats.chunks,
      reused: warm.reused,
      diff: {
        ms: diffMs,
        added: diff.added.length,
        modified: diff.modified.length,
        deleted: diff.deleted.length,
        moved: diff.moved.length,
      },
      restore: { ms: restoreMs, files: restored },
      verify: { ms: verifyMs, chunks: verified.chunks },
      storeBytes,
      storeHuman: mb(storeBytes),
      ratio: cold.stats.bytes === 0 ? 0 : storeBytes / cold.stats.bytes,
    }, null, 2))

    // Large-binary fixture: metadata only, no chunk objects, restore refuses.
    const fixture = await mkdtemp(join(tmpdir(), 'fh-bench-binary-'))
    const fixtureStore = await FileHistoryStore.open('binary', join(fixture, '.store'))
    try {
      await writeFile(join(fixture, 'blob.bin'), Buffer.alloc(LARGE_BINARY_LIMIT + 1))
      const start = now()
      const snap = await fixtureStore.snapshot(fixture)
      const elapsed = now() - start
      const entry = snap.manifest.entries.find(candidate => candidate.path === 'blob.bin')
      let restoreError = ''
      try {
        await fixtureStore.restore(snap.manifest.id, { target: join(fixture, 'out') })
      } catch (error: unknown) {
        restoreError = error instanceof Error ? error.message : String(error)
      }
      const storeSize = await fixtureStore.size()
      console.log(JSON.stringify({
        scenario: 'large-binary',
        sizeBytes: (await stat(join(fixture, 'blob.bin'))).size,
        metadataOnly: entry?.metadataOnly === true,
        chunks: entry?.chunks.length ?? 0,
        snapshotMs: elapsed,
        storeBytes: storeSize,
        restoreError,
      }, null, 2))
    } finally {
      fixtureStore.close()
      await rm(fixture, { recursive: true, force: true })
    }
  } finally {
    store.close()
    await removeStore(storeRoot)
  }
}

await main()
