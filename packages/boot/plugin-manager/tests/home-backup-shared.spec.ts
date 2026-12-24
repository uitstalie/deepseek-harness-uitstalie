import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { BundleExternalCleanupEntry } from '@deepseek-ai/dsh-bundled-plugins'
import {
  pruneSnapshots, runBackup, scanOwnedSnapshots, snapshotName, verifySnapshot,
} from '@deepseek-ai/dsh-home-backup'
import {
  removeExternalCleanup, resolveExternalCleanupDestination, scanExternalCleanup, unsafeExternalDestination,
} from '../src/external-cleanup.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'home-backup-shared-'))
  roots.push(root)
  return root
}

const ENTRY: BundleExternalCleanupEntry = {
  id: 'backup-snapshots', title: { en: 'Backup snapshots' }, rowId: 'home-backup', field: 'destination',
  defaultDirectory: 'dsh-backups', entryPrefix: 'snapshot-', entryManifest: 'manifest.json',
}

function legacySnapshot(destination: string, name: string, home: string): string {
  const directory = join(destination, name)
  mkdirSync(join(directory, 'sessions'), { recursive: true })
  writeFileSync(join(directory, 'sessions', 'a'), 'legacy')
  writeFileSync(join(directory, 'manifest.json'), JSON.stringify({ format: 1, name, createdAt: '2026-01-01T00:00:00.000Z', home, credentials: false, entries: [], inventory: [] }))
  return directory
}

function link(target: string, path: string): void {
  symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir')
}

describe('shared home-backup ownership between uninstall cleanup and retention', () => {
  it('accepts real format-2 snapshots and format-1 legacy snapshots while rejecting foreign, corrupt, linked, and unknown-format entries', async () => {
    const root = tempRoot()
    const home = join(root, 'home')
    const destination = join(root, 'backups')
    mkdirSync(join(home, 'sessions'), { recursive: true })
    writeFileSync(join(home, 'sessions', 'root.jsonl'), 'session')
    const fix = {
      home, destination, retain: 10,
      selection: { paths: ['sessions'], profileConfig: false, credentials: false },
      now: () => new Date('2026-11-20T08:00:00.000Z'),
    }
    const created = await runBackup(fix)
    expect((await verifySnapshot({ home, destination, snapshot: created.snapshot.name })).status).toBe('valid')

    const legacy = legacySnapshot(destination, 'snapshot-000-legacy', home)
    const foreign = join(root, 'foreign')
    mkdirSync(join(foreign, 'sessions'), { recursive: true })
    writeFileSync(join(foreign, 'sessions', 'a'), 'foreign')
    const foreignSnapshot = join(destination, 'snapshot-foreign')
    mkdirSync(foreignSnapshot, { recursive: true })
    writeFileSync(join(foreignSnapshot, 'manifest.json'), JSON.stringify({ format: 2, name: 'snapshot-foreign', home: join(root, 'other-home') }))
    const corrupt = join(destination, 'snapshot-corrupt')
    mkdirSync(corrupt, { recursive: true })
    writeFileSync(join(corrupt, 'manifest.json'), '{')
    const wrongFormat = legacySnapshot(destination, 'snapshot-wrong-format', home)
    writeFileSync(join(wrongFormat, 'manifest.json'), JSON.stringify({ format: 99, name: 'snapshot-wrong-format', home }))
    const linkedTarget = join(root, 'linked-target')
    mkdirSync(linkedTarget, { recursive: true })
    writeFileSync(join(linkedTarget, 'manifest.json'), JSON.stringify({ format: 2, name: 'snapshot-linked', home }))
    const linked = join(destination, 'snapshot-linked')
    link(linkedTarget, linked)

    const scan = scanExternalCleanup(ENTRY, destination, home)
    expect(scan.entries.map(entry => entry.path).sort()).toEqual([created.snapshot.directory, legacy].sort())
    expect(scan.bytes).toBeGreaterThan(0)

    const removed = await removeExternalCleanup(ENTRY, destination, home, join(root, 'user'))
    expect([...removed].sort()).toEqual([created.snapshot.directory, legacy].sort())
    expect(existsSync(created.snapshot.directory)).toBe(false)
    expect(existsSync(legacy)).toBe(false)
    for (const kept of [foreignSnapshot, corrupt, wrongFormat, linked, linkedTarget]) expect(existsSync(kept)).toBe(true)
    expect(existsSync(destination)).toBe(true)
  })

  it('uses the same shared ownership rule for retention pruning as uninstall scanning', async () => {
    const root = tempRoot()
    const home = join(root, 'home')
    const destination = join(root, 'backups')
    mkdirSync(join(home, 'sessions'), { recursive: true })
    writeFileSync(join(home, 'sessions', 'root.jsonl'), 'session')
    const request = {
      home, destination, retain: 10,
      selection: { paths: ['sessions'], profileConfig: false, credentials: false },
      now: () => new Date('2026-11-20T08:00:00.000Z'),
    }
    const created = await runBackup(request)
    const olderLegacy = legacySnapshot(destination, 'snapshot-000-legacy', home)
    mkdirSync(join(destination, 'snapshot-foreign'), { recursive: true })
    writeFileSync(join(destination, 'snapshot-foreign', 'manifest.json'), JSON.stringify({ format: 2, name: 'snapshot-foreign', home: join(root, 'other-home') }))
    mkdirSync(join(destination, '.snapshot-staging.staging-x'), { recursive: true })
    writeFileSync(join(destination, 'note.txt'), 'keep')

    const owned = scanOwnedSnapshots(destination, home).map(snapshot => snapshot.name).sort()
    expect(owned).toEqual([snapshotName(new Date('2026-11-20T08:00:00.000Z')), 'snapshot-000-legacy'].sort())
    const removed = await pruneSnapshots({ home, destination, retain: 1 })
    expect(removed).toEqual(owned.slice(0, 1))
    const remainingFiles = readdirSync(destination).sort()
    for (const kept of ['snapshot-foreign', '.snapshot-staging.staging-x', 'note.txt']) expect(remainingFiles).toContain(kept)
    if (removed[0] === created.snapshot.name) {
      expect(existsSync(created.snapshot.directory)).toBe(false)
      expect(existsSync(olderLegacy)).toBe(true)
    } else {
      expect(existsSync(olderLegacy)).toBe(false)
      expect(existsSync(created.snapshot.directory)).toBe(true)
    }
    const remainingOwned = scanOwnedSnapshots(destination, home).map(snapshot => snapshot.name)
    expect(remainingOwned.length).toBe(1)
    expect(scanExternalCleanup(ENTRY, destination, home).entries.map(entry => entry.path)).toEqual([join(destination, remainingOwned[0]!)])
  })

  it('rejects alias destinations that resolve into the Harness home for uninstall cleanup', () => {
    const root = tempRoot()
    const home = join(root, 'home')
    mkdirSync(home, { recursive: true })
    const alias = join(root, 'alias')
    link(home, alias)
    expect(unsafeExternalDestination(join(alias, 'backups'), home, join(root, 'user'))).toBe(true)
    const options = {
      home, userHome: join(root, 'user'),
      resolvePath: (value: string) => join(root, value),
      joinUserHome: (...parts: string[]) => join(root, 'user', ...parts),
    }
    expect(resolveExternalCleanupDestination(ENTRY, { destination: join('alias', 'backups') }, options)).toBeUndefined()
  })
})
