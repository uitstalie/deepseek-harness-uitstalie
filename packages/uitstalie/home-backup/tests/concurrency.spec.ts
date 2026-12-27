import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { readFile, readdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as HomeBackup from '../src/api.ts'
import { backupNow, runBackup, snapshot, snapshotName } from '../src/backup.ts'
import { verifySnapshot } from '../src/verify.ts'
import { AT, TempRoots, makeFixture, makeRequest } from './fixture.ts'

const roots = new TempRoots()
const originalDshHome = process.env.DSH_HOME
afterEach(async () => {
  if (originalDshHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = originalDshHome
  await roots.cleanup()
})

async function waitFor(check: () => Promise<boolean>, label: string, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!await check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

describe('snapshot serialization, naming conflicts, and failure cleanup', () => {
  it('serializes concurrent same-clock snapshots so one wins and the other fails explicitly without replacing it', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-conc-')
    const outcomes = await Promise.allSettled([
      backupNow(makeRequest(fx, AT)),
      backupNow(makeRequest(fx, AT)),
      backupNow(makeRequest(fx, AT)),
    ])
    expect(outcomes.filter(outcome => outcome.status === 'fulfilled')).toHaveLength(1)
    const rejected = outcomes.filter((outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected')
    expect(rejected).toHaveLength(2)
    for (const outcome of rejected) expect(outcome.reason).toMatchObject({ code: 'HOME_BACKUP_SNAPSHOT_EXISTS' })
    const names = await readdir(fx.destination)
    expect(names).toEqual([snapshotName(AT)])
    expect((await verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: snapshotName(AT) })).status).toBe('valid')
  })

  it('never overwrites an existing snapshot with the same name', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-conc-')
    const first = await snapshot(makeRequest(fx, AT))
    const marker = join(first.snapshot.directory, 'sessions', 'root.jsonl')
    await writeFile(marker, 'kept-by-first')
    const manifestBefore = await readFile(join(first.snapshot.directory, 'manifest.json'), 'utf8')
    await expect(runBackup(makeRequest(fx, AT))).rejects.toMatchObject({ code: 'HOME_BACKUP_SNAPSHOT_EXISTS' })
    expect(await readFile(marker, 'utf8')).toBe('kept-by-first')
    expect(await readFile(join(first.snapshot.directory, 'manifest.json'), 'utf8')).toBe(manifestBefore)
    expect((await readdir(fx.destination)).filter(name => name.startsWith('.'))).toEqual([])
  })

  it('queues concurrent snapshots with different clocks and leaves no staging directories behind', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-conc-')
    const times = Array.from({ length: 8 }, (_, index) => new Date(AT.getTime() + index * 1000))
    const results = await Promise.all(times.map(time => backupNow(makeRequest(fx, time))))
    expect(results).toHaveLength(8)
    const names = await readdir(fx.destination)
    expect(names.filter(name => name.startsWith('.'))).toEqual([])
    expect(names.sort()).toEqual(times.map(snapshotName).sort())
    for (const name of names) {
      expect((await verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: name })).status).toBe('valid')
    }
  })

  it('applies retention after queued runs keep only the newest requested count', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-conc-')
    const times = Array.from({ length: 5 }, (_, index) => new Date(AT.getTime() + index * 1000))
    await Promise.all(times.map(time => backupNow(makeRequest(fx, time, {}, 2))))
    expect((await readdir(fx.destination)).sort()).toEqual([snapshotName(times[3]!), snapshotName(times[4]!)].sort())
  })

  it('cleans its unique staging directory and leaves no half snapshot when copying or integrity fails', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-conc-')
    const existing = await backupNow(makeRequest(fx, new Date('2026-10-26T07:00:00.000Z')))
    const existingFile = await readFile(join(existing.snapshot.directory, 'sessions', 'root.jsonl'), 'utf8')

    await expect(runBackup(makeRequest(fx, AT, { paths: ['sessions', 'absent'] }))).rejects.toMatchObject({ code: 'HOME_BACKUP_INVALID_REQUEST' })
    expect((await readdir(fx.destination)).filter(name => name.startsWith('.'))).toEqual([])
    await expect(verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: snapshotName(AT) })).resolves.toMatchObject({ status: 'missing' })

    const outside = join(fx.root, 'outside-link-target')
    await writeFile(outside, 'outside')
    await symlink(outside, join(fx.home, 'sessions', 'root.jsonl.link'), 'file')
    await expect(runBackup(makeRequest(fx, AT))).rejects.toMatchObject({ code: 'HOME_BACKUP_UNSUPPORTED_LINK' })
    expect((await readdir(fx.destination)).filter(name => name.startsWith('.'))).toEqual([])
    await expect(verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: snapshotName(AT) })).resolves.toMatchObject({ status: 'missing' })
    expect(await readFile(join(existing.snapshot.directory, 'sessions', 'root.jsonl'), 'utf8')).toBe(existingFile)
  })

  it('shares one queue between scheduled snapshots and manual immediate backups', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-conc-')
    process.env.DSH_HOME = fx.home
    const ctx = new Context()
    const info = vi.spyOn(ctx.logger, 'info')
    const fiber = await ctx.plugin({ name: 'home-backup-queue-test', apply: HomeBackup.apply }, {
      destination: fx.destination, initialDelayMs: 10, intervalMs: 60_000, paths: ['sessions'], retain: 20,
    })
    const manual = await backupNow(makeRequest(fx, AT))
    await waitFor(async () => info.mock.calls.length >= 1 && (await readdir(fx.destination)).filter(name => name.startsWith('snapshot-')).length >= 2, 'both snapshots')
    await fiber.dispose()
    const names = (await readdir(fx.destination)).filter(name => name.startsWith('snapshot-'))
    expect(names).toContain(manual.snapshot.name)
    expect(names.length).toBeGreaterThanOrEqual(2)
    for (const name of names) {
      expect((await verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: name })).status).toBe('valid')
    }
  })
})
