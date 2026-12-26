import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { BundleExternalCleanupEntry } from '@deepseek-ai/dsh-bundled-plugins'
import { scanOwnedSnapshots } from '@deepseek-ai/dsh-bundled-plugins'
import {
  removeExternalCleanup, resolveExternalCleanupDestination, scanExternalCleanup, unsafeExternalDestination,
} from '../src/external-cleanup.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'external-cleanup-shared-'))
  roots.push(root)
  return root
}

const ENTRY: BundleExternalCleanupEntry = {
  id: 'backup-snapshots', title: { en: 'Backup snapshots' }, rowId: 'home-backup', field: 'destination',
  defaultDirectory: 'dsh-backups', entryPrefix: 'snapshot-', entryManifest: 'manifest.json',
}

function snapshot(destination: string, name: string, manifest: unknown): string {
  const directory = join(destination, name)
  mkdirSync(join(directory, 'sessions'), { recursive: true })
  writeFileSync(join(directory, 'sessions', 'a'), 'snapshot')
  writeFileSync(join(directory, 'manifest.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest))
  return directory
}

function link(target: string, path: string): void {
  symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir')
}

describe('shared snapshot ownership between uninstall cleanup and retention', () => {
  it('accepts real format-2 snapshots and format-1 legacy snapshots while rejecting foreign, corrupt, linked, and unknown-format entries', async () => {
    const root = tempRoot()
    const home = join(root, 'home')
    const destination = join(root, 'backups')
    mkdirSync(join(home, 'sessions'), { recursive: true })
    const name = 'snapshot-2026-11-20T08-00-00-000Z'
    const created = snapshot(destination, name, { format: 2, name, home, createdAt: '2026-11-20T08:00:00.000Z' })
    const legacy = snapshot(destination, 'snapshot-000-legacy', { format: 1, name: 'snapshot-000-legacy', createdAt: '2026-01-01T00:00:00.000Z', home })
    const foreign = join(root, 'foreign')
    mkdirSync(join(foreign, 'sessions'), { recursive: true })
    writeFileSync(join(foreign, 'sessions', 'a'), 'foreign')
    const foreignSnapshot = join(destination, 'snapshot-foreign')
    mkdirSync(foreignSnapshot, { recursive: true })
    writeFileSync(join(foreignSnapshot, 'manifest.json'), JSON.stringify({ format: 2, name: 'snapshot-foreign', home: join(root, 'other-home') }))
    const corrupt = join(destination, 'snapshot-corrupt')
    mkdirSync(corrupt, { recursive: true })
    writeFileSync(join(corrupt, 'manifest.json'), '{')
    const wrongFormat = snapshot(destination, 'snapshot-wrong-format', { format: 99, name: 'snapshot-wrong-format', home })
    const linkedTarget = join(root, 'linked-target')
    mkdirSync(linkedTarget, { recursive: true })
    writeFileSync(join(linkedTarget, 'manifest.json'), JSON.stringify({ format: 2, name: 'snapshot-linked', home }))
    const linked = join(destination, 'snapshot-linked')
    link(linkedTarget, linked)

    const scan = scanExternalCleanup(ENTRY, destination, home)
    expect(scan.entries.map(entry => entry.path).sort()).toEqual([created, legacy].sort())
    expect(scan.bytes).toBeGreaterThan(0)

    const removed = await removeExternalCleanup(ENTRY, destination, home, join(root, 'user'))
    expect([...removed].sort()).toEqual([created, legacy].sort())
    expect(existsSync(created)).toBe(false)
    expect(existsSync(legacy)).toBe(false)
    for (const kept of [foreignSnapshot, corrupt, wrongFormat, linked, linkedTarget]) expect(existsSync(kept)).toBe(true)
    expect(existsSync(destination)).toBe(true)
  })

  it('uses the same shared ownership scan for uninstall scanning and the retention check', () => {
    const root = tempRoot()
    const home = join(root, 'home')
    const destination = join(root, 'backups')
    mkdirSync(join(home, 'sessions'), { recursive: true })
    const owned = snapshot(destination, 'snapshot-2026-11-20T08-00-00-000Z', { format: 2, name: 'snapshot-2026-11-20T08-00-00-000Z', home })
    const legacy = snapshot(destination, 'snapshot-000-legacy', { format: 1, name: 'snapshot-000-legacy', home })
    mkdirSync(join(destination, 'snapshot-foreign'), { recursive: true })
    writeFileSync(join(destination, 'snapshot-foreign', 'manifest.json'), JSON.stringify({ format: 2, name: 'snapshot-foreign', home: join(root, 'other-home') }))
    mkdirSync(join(destination, '.snapshot-staging.staging-x'), { recursive: true })
    writeFileSync(join(destination, 'note.txt'), 'keep')

    const shared = scanOwnedSnapshots(destination, home).map(item => item.path).sort()
    expect(shared).toEqual([owned, legacy].sort())
    expect(scanExternalCleanup(ENTRY, destination, home).entries.map(entry => entry.path).sort()).toEqual(shared)
    expect(readdirSync(destination)).toEqual(expect.arrayContaining(['snapshot-foreign', '.snapshot-staging.staging-x', 'note.txt']))
  })

  it('rejects destinations inside or above the Harness home', () => {
    const root = tempRoot()
    const home = join(root, 'home')
    mkdirSync(home, { recursive: true })
    const alias = join(root, 'alias')
    if (process.platform !== 'win32') symlinkSync(home, alias, 'dir')
    expect(unsafeExternalDestination(join(home, 'backups'), home, join(root, 'user'))).toBe(true)
    expect(unsafeExternalDestination(join(alias, 'backups'), home, join(root, 'user'))).toBe(true)
    expect(resolveExternalCleanupDestination(ENTRY, {}, {
      home, userHome: join(root, 'user'), resolvePath: path => path, joinUserHome: (...parts) => join(root, ...parts),
    })).toBe(join(root, 'dsh-backups'))
  })
})
