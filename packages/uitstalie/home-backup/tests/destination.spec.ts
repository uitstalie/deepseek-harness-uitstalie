import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, readdir, readFile, stat, symlink } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { backupNow, pruneSnapshots, runBackup, snapshot } from '../src/backup.ts'
import { isUnsafeBackupDestination } from '../src/destination.ts'
import { planRestore } from '../src/restore.ts'
import { listSnapshots, verifySnapshot } from '../src/verify.ts'
import { AT, TempRoots, makeFixture, makeRequest, snapshotName, writeSnapshot } from './fixture.ts'

const roots = new TempRoots()
const originalDshHome = process.env.DSH_HOME
afterEach(async () => {
  if (originalDshHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = originalDshHome
  await roots.cleanup()
})

async function makeLink(target: string, link: string): Promise<void> {
  await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir')
}

describe('safe backup destinations', () => {
  it('accepts sibling paths, a default-style path, and a directory symlink that resolves outside the home', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-dest-')
    await expect(runBackup(makeRequest(fx, AT))).resolves.toMatchObject({ snapshot: { name: snapshotName(AT) } })
    const outside = join(fx.root, 'outside-real')
    await mkdir(outside, { recursive: true })
    const alias = join(fx.root, 'outside-alias')
    await makeLink(outside, alias)
    const aliasDestination = join(alias, 'backups')
    const result = await runBackup({ ...makeRequest(fx, new Date('2026-10-26T09:00:00.000Z')), destination: aliasDestination })
    expect(result.snapshot.name).toBe(snapshotName(new Date('2026-10-26T09:00:00.000Z')))
    expect(await readdir(join(outside, 'backups'))).toContain(result.snapshot.name)
  })

  it('rejects the home itself, descendants, ancestors, traversal spelling, relative paths, and symlink aliases into the home', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-dest-')
    expect(isUnsafeBackupDestination(fx.home, fx.home)).toBe(true)
    expect(isUnsafeBackupDestination(join(fx.home, 'backups'), fx.home)).toBe(true)
    expect(isUnsafeBackupDestination(fx.root, fx.home)).toBe(true)
    expect(isUnsafeBackupDestination(`${fx.destination}${sep}..${sep}backups`, fx.home)).toBe(true)
    expect(isUnsafeBackupDestination('relative/backups', fx.home)).toBe(true)
    const aliasIntoHome = join(fx.root, 'alias-into-home')
    await makeLink(fx.home, aliasIntoHome)
    expect(isUnsafeBackupDestination(join(aliasIntoHome, 'backups'), fx.home)).toBe(true)
    expect(isUnsafeBackupDestination(aliasIntoHome, fx.home)).toBe(true)
    if (process.platform === 'win32') {
      expect(isUnsafeBackupDestination(join(fx.home.toUpperCase(), 'backups'), fx.home)).toBe(true)
    }
    expect(isUnsafeBackupDestination(fx.destination, fx.home)).toBe(false)
  })

  it('rejects every public write atom with zero side effects when the destination is inside the home', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-dest-')
    const unsafe = join(fx.home, 'backups')
    const before = (await readdir(fx.home)).sort()
    const request = { ...makeRequest(fx), destination: unsafe }
    await expect(runBackup(request)).rejects.toMatchObject({ code: 'HOME_BACKUP_UNSAFE_DESTINATION' })
    await expect(snapshot(request)).rejects.toMatchObject({ code: 'HOME_BACKUP_UNSAFE_DESTINATION' })
    await expect(backupNow(request)).rejects.toMatchObject({ code: 'HOME_BACKUP_UNSAFE_DESTINATION' })
    await expect(pruneSnapshots({ home: fx.home, destination: unsafe, retain: 1 })).rejects.toMatchObject({ code: 'HOME_BACKUP_UNSAFE_DESTINATION' })
    await expect(listSnapshots({ home: fx.home, destination: unsafe })).rejects.toMatchObject({ code: 'HOME_BACKUP_UNSAFE_DESTINATION' })
    await expect(verifySnapshot({ home: fx.home, destination: unsafe, snapshot: snapshotName(AT) })).rejects.toMatchObject({ code: 'HOME_BACKUP_UNSAFE_DESTINATION' })
    await expect(planRestore({ home: fx.home, destination: unsafe, snapshot: snapshotName(AT) })).rejects.toMatchObject({ code: 'HOME_BACKUP_UNSAFE_DESTINATION' })
    await expect(stat(unsafe)).rejects.toThrow()
    expect((await readdir(fx.home)).sort()).toEqual(before)
  })

  it('refuses to prune owned-looking snapshots when the destination is the home itself', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-dest-')
    const directory = await writeSnapshot(fx.home, fx.home, snapshotName(AT), { 'sessions/a': 'keep' })
    await expect(pruneSnapshots({ home: fx.home, destination: fx.home, retain: 1 }))
      .rejects.toMatchObject({ code: 'HOME_BACKUP_UNSAFE_DESTINATION' })
    expect(await readFile(join(directory, 'sessions', 'a'), 'utf8')).toBe('keep')
  })

  it('fails at plugin mount when the configured destination escapes into the home through an alias', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-dest-')
    const { Context } = await import('@deepseek-ai/cordis')
    const HomeBackup = await import('../src/api.ts')
    const alias = join(fx.root, 'alias-into-home')
    await makeLink(fx.home, alias)
    const ctx = new Context()
    process.env.DSH_HOME = fx.home
    expect(() => {
      HomeBackup.apply(ctx, {
        destination: join(alias, 'backups'), initialDelayMs: 60_000, intervalMs: 60_000, paths: ['sessions'],
      })
    }).toThrow(/refusing destination/)
    expect(await readdir(fx.home)).not.toContain('state')
  })
})
