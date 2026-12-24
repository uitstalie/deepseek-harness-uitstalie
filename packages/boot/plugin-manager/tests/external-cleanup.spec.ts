import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, parse, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { BundleExternalCleanupEntry } from '@deepseek-ai/dsh-bundled-plugins'
import {
  removeExternalCleanup, resolveExternalCleanupDestination, scanExternalCleanup, unsafeExternalDestination,
} from '../src/external-cleanup.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

function tmp(): string {
  const root = mkdtempSync(join(tmpdir(), 'external-cleanup-'))
  roots.push(root)
  return root
}

const ENTRY: BundleExternalCleanupEntry = {
  id: 'backup-snapshots', title: { en: 'Backup snapshots' }, rowId: 'home-backup', field: 'destination',
  defaultDirectory: 'dsh-backups', entryPrefix: 'snapshot-', entryManifest: 'manifest.json',
}

function snapshot(destination: string, name: string, home: unknown, files: Record<string, string> = { 'data.txt': 'x' }): string {
  const directory = join(destination, name)
  mkdirSync(directory, { recursive: true })
  if (home !== undefined) writeFileSync(join(directory, 'manifest.json'), JSON.stringify(home))
  for (const [file, body] of Object.entries(files)) writeFileSync(join(directory, file), body)
  return directory
}

describe('external cleanup destinations', () => {
  it('refuses destinations inside the Harness home or at and above the user home', () => {
    const root = resolve(tmp(), 'user')
    const home = join(root, '.dsh')
    expect(unsafeExternalDestination(join(home, 'nested'), home, root)).toBe(true)
    expect(unsafeExternalDestination(home, home, root)).toBe(true)
    expect(unsafeExternalDestination(root, home, root)).toBe(true)
    expect(unsafeExternalDestination(resolve(root, '..'), home, root)).toBe(true)
    expect(unsafeExternalDestination(join(root, 'dsh-backups'), home, root)).toBe(false)
    expect(unsafeExternalDestination(parse(root).root, home, root)).toBe(true)
  })

  it('resolves configured and default destinations and rejects non-string config fields', () => {
    const root = resolve(tmp())
    const options = {
      home: join(root, 'home'),
      userHome: join(root, 'user'),
      resolvePath: (value: string) => resolve(root, value),
      joinUserHome: (...parts: string[]) => join(root, 'user', ...parts),
    }
    expect(resolveExternalCleanupDestination(ENTRY, undefined, options)).toBe(join(root, 'user', 'dsh-backups'))
    expect(resolveExternalCleanupDestination(ENTRY, { destination: '' }, options)).toBe(join(root, 'user', 'dsh-backups'))
    expect(resolveExternalCleanupDestination(ENTRY, { destination: 'custom' }, options)).toBe(join(root, 'custom'))
    expect(resolveExternalCleanupDestination(ENTRY, { other: 'ignored' }, options)).toBe(join(root, 'user', 'dsh-backups'))
    expect(() => resolveExternalCleanupDestination(ENTRY, { destination: 42 }, options)).toThrow(/must be a string/)
    expect(resolveExternalCleanupDestination(ENTRY, { destination: options.home }, options)).toBeUndefined()
    expect(resolveExternalCleanupDestination(ENTRY, { destination: root }, options)).toBeUndefined()
  })

  it('scans only direct manifest-verified snapshot directories and reports absent or non-directory destinations', () => {
    const root = resolve(tmp())
    const home = join(root, 'home')
    const destination = join(root, 'backups')
    expect(scanExternalCleanup(ENTRY, join(root, 'absent'), home)).toEqual({
      destination: join(root, 'absent'), entries: [], bytes: 0, exists: false,
    })
    const file = join(root, 'not-a-directory')
    writeFileSync(file, 'file')
    expect(() => scanExternalCleanup(ENTRY, file, home)).toThrow()

    mkdirSync(destination, { recursive: true })
    writeFileSync(join(destination, 'snapshot-file'), 'not a directory')
    mkdirSync(join(destination, 'snapshot-'))
    mkdirSync(join(destination, 'unrelated'))
    snapshot(destination, 'snapshot-no-manifest', undefined)
    snapshot(destination, 'snapshot-directory-manifest', { format: 1, name: 'snapshot-directory-manifest', home })
    rmSync(join(destination, 'snapshot-directory-manifest', 'manifest.json'))
    mkdirSync(join(destination, 'snapshot-directory-manifest', 'manifest.json'))
    snapshot(destination, 'snapshot-bad-json', { format: 1, name: 'snapshot-bad-json', home })
    writeFileSync(join(destination, 'snapshot-bad-json', 'manifest.json'), '{')
    snapshot(destination, 'snapshot-not-object', [])
    snapshot(destination, 'snapshot-wrong-format', { format: 99, name: 'snapshot-wrong-format', home })
    snapshot(destination, 'snapshot-wrong-name', { format: 1, name: 'another', home })
    snapshot(destination, 'snapshot-missing-home', { format: 1, name: 'snapshot-missing-home' })
    snapshot(destination, 'snapshot-other-home', { format: 1, name: 'snapshot-other-home', home: join(root, 'other') })
    const validB = snapshot(destination, 'snapshot-b', { format: 1, name: 'snapshot-b', home }, { 'data.txt': 'bb' })
    const validA = snapshot(destination, 'snapshot-a', { format: 1, name: 'snapshot-a', home }, { 'data.txt': 'aaa' })
    const scan = scanExternalCleanup(ENTRY, destination, home)
    expect(scan.exists).toBe(true)
    expect(scan.entries.map(entry => entry.path)).toEqual([validA, validB])
    expect(scan.bytes).toBeGreaterThan(0)
    expect(scan.bytes).toBe(scan.entries.reduce((sum, entry) => sum + entry.bytes, 0))
  })

  it('deletes only verified entries when explicitly called and refuses unsafe destinations', async () => {
    const root = resolve(tmp())
    const home = join(root, 'home')
    const destination = join(root, 'backups')
    const valid = snapshot(destination, 'snapshot-a', { format: 1, name: 'snapshot-a', home }, { 'data.txt': 'payload' })
    const unrelated = snapshot(destination, 'unrelated', undefined)
    await expect(removeExternalCleanup(ENTRY, join(home, 'inside'), home, join(root, 'user'))).rejects.toThrow(/refusing cleanup/)
    const removed = await removeExternalCleanup(ENTRY, destination, home, join(root, 'user'))
    expect(removed).toEqual([valid])
    expect(existsSync(valid)).toBe(false)
    expect(existsSync(unrelated)).toBe(true)
    expect(existsSync(destination)).toBe(true)
  })
})
