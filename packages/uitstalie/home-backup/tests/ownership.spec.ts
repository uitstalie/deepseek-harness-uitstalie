import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pruneSnapshots } from '../src/backup.ts'
import { scanOwnedSnapshots } from '../src/ownership.ts'
import { listSnapshots, verifySnapshot } from '../src/verify.ts'
import { TempRoots, backupFixture, makeFixture, readManifest, sha256, writeSnapshot } from './fixture.ts'

const roots = new TempRoots()
afterEach(async () => { await roots.cleanup() })

async function makeLink(target: string, link: string): Promise<void> {
  await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir')
}

describe('shared snapshot ownership, listing, verification, and retention', () => {
  it('lists valid format-2 snapshots and explicit legacy, foreign, corrupt, link, and missing-manifest states in stable order', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-own-')
    const validName = await backupFixture(fx)
    await writeSnapshot(fx.destination, fx.home, 'snapshot-legacy', { 'sessions/a': 'legacy' }, { format: 1 })
    await writeSnapshot(fx.destination, join(fx.root, 'other-home'), 'snapshot-foreign', { 'sessions/a': 'foreign' })
    await mkdir(join(fx.destination, 'snapshot-bad-json'), { recursive: true })
    await writeFile(join(fx.destination, 'snapshot-bad-json', 'manifest.json'), '{')
    await mkdir(join(fx.destination, 'snapshot-no-manifest'), { recursive: true })
    await mkdir(join(fx.destination, 'snapshot-wrong-name'), { recursive: true })
    await writeFile(join(fx.destination, 'snapshot-wrong-name', 'manifest.json'), JSON.stringify({ format: 2, name: 'another', home: fx.home }))
    await mkdir(join(fx.destination, 'snapshot-prefix-only-file'), { recursive: true })
    await writeFile(join(fx.destination, 'snapshot-only-file'), 'not a directory')
    const realTarget = join(fx.root, 'real-link-target')
    await mkdir(realTarget, { recursive: true })
    await writeFile(join(realTarget, 'manifest.json'), JSON.stringify({ format: 2, name: 'snapshot-linked', home: fx.home }))
    await makeLink(realTarget, join(fx.destination, 'snapshot-linked'))

    const first = await listSnapshots({ home: fx.home, destination: fx.destination })
    const second = await listSnapshots({ home: fx.home, destination: fx.destination })
    expect(first).toEqual(second)
    expect(first.valid).toEqual([validName])
    expect(first.entries.map(entry => entry.name)).toEqual([...first.entries.map(entry => entry.name)].sort())
    const byName = new Map(first.entries.map(entry => [entry.name, entry]))
    expect(byName.get(validName)?.status).toBe('valid')
    expect(byName.get('snapshot-legacy')?.status).toBe('legacy-unverified')
    expect(byName.get('snapshot-foreign')?.status).toBe('foreign-home')
    expect(byName.get('snapshot-bad-json')?.status).toBe('corrupt')
    expect(byName.get('snapshot-no-manifest')?.problems[0]?.kind).toBe('manifest-missing')
    expect(byName.get('snapshot-wrong-name')?.problems[0]?.kind).toBe('manifest-name-mismatch')
    expect(byName.get('snapshot-linked')?.problems[0]?.kind).toBe('directory-link')
    expect(byName.get('snapshot-only-file')?.status).toBe('corrupt')
    expect(byName.has('other')).toBe(false)

    const legacy = await verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: 'snapshot-legacy' })
    expect(legacy.status).toBe('unverified-legacy')
    expect(legacy.problems[0]?.kind).toBe('legacy-format-unverified')
    const foreign = await verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: 'snapshot-foreign' })
    expect(foreign.status).toBe('foreign-home')
    const missing = await verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: 'snapshot-absent' })
    expect(missing.status).toBe('missing')
  })

  it('verifies files by size and SHA-256 and detects missing, truncated, tampered, extra, and mismatched content', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-verify-')
    const name = await backupFixture(fx)
    const snapshotDirectory = join(fx.destination, name)
    const valid = await verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: name })
    expect(valid.status).toBe('valid')
    if (valid.status !== 'valid') throw new Error('expected valid')
    expect(valid.files).toBeGreaterThan(0)
    expect(valid.integrityFiles.length).toBe(valid.files - 1)
    expect(valid.problems).toEqual([])
    const again = await verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: name })
    expect(again.status === 'valid' ? again.snapshotDigest : '').toBe(valid.snapshotDigest)

    const rootFile = join(snapshotDirectory, 'sessions', 'root.jsonl')
    const original = await readFile(rootFile, 'utf8')

    await rm(rootFile)
    const missing = await verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: name })
    expect(missing.status).toBe('corrupt')
    expect(missing.problems.map(problem => problem.kind)).toContain('missing-file')
    await writeFile(rootFile, original)

    await writeFile(rootFile, original.slice(0, 3))
    const truncated = await verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: name })
    expect(truncated.problems.map(problem => problem.kind)).toEqual(expect.arrayContaining(['size-mismatch', 'hash-mismatch']))
    await writeFile(rootFile, original)

    await writeFile(rootFile, 'X'.repeat(original.length))
    const tampered = await verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: name })
    expect(tampered.problems.map(problem => problem.kind)).toContain('hash-mismatch')
    expect(tampered.problems.map(problem => problem.kind)).not.toContain('size-mismatch')
    await writeFile(rootFile, original)

    await writeFile(join(snapshotDirectory, 'extra.txt'), 'extra')
    const extra = await verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: name })
    expect(extra.problems).toContainEqual(expect.objectContaining({ kind: 'unexpected-file', path: 'extra.txt' }))
    await rm(join(snapshotDirectory, 'extra.txt'))

    const manifest = await readManifest(snapshotDirectory)
    const entries = manifest.entries as { path: string; files: number; bytes: number }[]
    const firstEntry = entries[0]
    if (firstEntry === undefined) throw new Error('expected at least one manifest entry')
    entries[0] = { path: firstEntry.path, files: firstEntry.files + 1, bytes: firstEntry.bytes }
    await writeFile(join(snapshotDirectory, 'manifest.json'), JSON.stringify(manifest))
    const mismatch = await verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: name })
    expect(mismatch.problems.map(problem => problem.kind)).toContain('manifest-inconsistency')
  })

  it('rejects integrity paths that escape the snapshot or manifest and detects links and unexpected directories', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-verify-')
    await writeSnapshot(fx.destination, fx.home, 'snapshot-ok', { 'sessions/a': 'hello' })
    const escapeDirectory = join(fx.destination, 'snapshot-ok')
    const manifest = await readManifest(escapeDirectory)
    const integrity = manifest.integrity as { files: Record<string, unknown>[]; directories: string[] }
    integrity.files.push({ path: '../escape.txt', size: 1, sha256: sha256('x'), role: 'entry' })
    await writeFile(join(escapeDirectory, 'manifest.json'), JSON.stringify(manifest))
    const escaped = await verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: 'snapshot-ok' })
    expect(escaped.status).toBe('corrupt')
    expect(escaped.problems.map(problem => problem.kind)).toContain('path-escape')
    expect(escaped.problems.some(problem => problem.kind === 'path-escape' && problem.path === '../escape.txt')).toBe(true)

    await writeSnapshot(fx.destination, fx.home, 'snapshot-links', { 'sessions/a': 'hello' })
    const outside = join(fx.root, 'outside-file')
    await writeFile(outside, 'outside')
    const linkPath = join(fx.destination, 'snapshot-links', 'sessions', 'link')
    await symlink(outside, linkPath, 'file')
    const linked = await verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: 'snapshot-links' })
    expect(linked.status).toBe('corrupt')
    expect(linked.problems.map(problem => problem.kind)).toContain('symlink')

    await writeSnapshot(fx.destination, fx.home, 'snapshot-extra-dir', { 'sessions/a': 'hello' })
    await mkdir(join(fx.destination, 'snapshot-extra-dir', 'extra-dir'))
    const extraDirectory = await verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: 'snapshot-extra-dir' })
    expect(extraDirectory.problems.map(problem => problem.kind)).toContain('unexpected-directory')
  })

  it('prunes only owned real snapshot directories for this home and never foreign, corrupt, linked, staging, or unrelated entries', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-prune-')
    await writeSnapshot(fx.destination, fx.home, 'snapshot-001-owned', { 'sessions/a': 'old' })
    const ownedLegacy = await writeSnapshot(fx.destination, fx.home, 'snapshot-002-legacy', { 'sessions/a': 'legacy' }, { format: 1 })
    const foreign = await writeSnapshot(fx.destination, join(fx.root, 'other-home'), 'snapshot-003-foreign', { 'sessions/a': 'foreign' })
    const corrupt = await writeSnapshot(fx.destination, fx.home, 'snapshot-004-corrupt', { 'sessions/a': 'corrupt' })
    await writeFile(join(corrupt, 'manifest.json'), '{')
    const missingManifest = join(fx.destination, 'snapshot-005-missing-manifest')
    await mkdir(missingManifest, { recursive: true })
    await writeFile(join(missingManifest, 'data.txt'), 'keep')
    const manifestLinkTarget = join(fx.root, 'manifest-link-target.json')
    await writeFile(manifestLinkTarget, JSON.stringify({ format: 2, name: 'snapshot-006-manifest-link', home: fx.home }))
    const manifestLink = join(fx.destination, 'snapshot-006-manifest-link')
    await mkdir(join(manifestLink, 'sessions'), { recursive: true })
    await symlink(manifestLinkTarget, join(manifestLink, 'manifest.json'), 'file')
    const realTarget = join(fx.root, 'real-snapshot-target')
    await mkdir(join(realTarget, 'sessions'), { recursive: true })
    await writeFile(join(realTarget, 'sessions', 'a'), 'linked target')
    await writeFile(join(realTarget, 'manifest.json'), JSON.stringify({ format: 2, name: 'snapshot-007-linked', home: fx.home }))
    await makeLink(realTarget, join(fx.destination, 'snapshot-007-linked'))
    const staging = join(fx.destination, '.snapshot-008-owned.staging-abc')
    await mkdir(staging, { recursive: true })
    await writeFile(join(staging, 'manifest.json'), JSON.stringify({ format: 2, name: 'snapshot-008-owned', home: fx.home }))
    await mkdir(join(fx.destination, 'snapshot-'), { recursive: true })
    await mkdir(join(fx.destination, 'unrelated-dir'))
    await writeFile(join(fx.destination, 'note.txt'), 'note')

    const ownedBefore = scanOwnedSnapshots(fx.destination, fx.home).map(snapshot => snapshot.name)
    expect(ownedBefore).toEqual(['snapshot-001-owned', 'snapshot-002-legacy'])

    const removed = await pruneSnapshots({ home: fx.home, destination: fx.destination, retain: 1 })
    expect(removed).toEqual(['snapshot-001-owned'])
    expect(await readdir(fx.destination)).not.toContain('snapshot-001-owned')
    expect(await readdir(fx.destination)).toEqual(expect.arrayContaining([
      'snapshot-002-legacy', 'snapshot-003-foreign', 'snapshot-004-corrupt', 'snapshot-005-missing-manifest',
      'snapshot-006-manifest-link', 'snapshot-007-linked', '.snapshot-008-owned.staging-abc', 'snapshot-',
      'unrelated-dir', 'note.txt',
    ]))
    expect(await readFile(join(ownedLegacy, 'sessions', 'a'), 'utf8')).toBe('legacy')
    expect(await readFile(join(foreign, 'sessions', 'a'), 'utf8')).toBe('foreign')
    expect(await readFile(join(realTarget, 'sessions', 'a'), 'utf8')).toBe('linked target')
    expect(await readdir(manifestLink)).toContain('sessions')
  })
})
