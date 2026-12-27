import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { acquireHomeInstanceLease } from '../src/home-lease.ts'
import { executeOfflineRestore, executeRestore, executeRestoreWithDigest, planRestore } from '../src/restore.ts'
import { verifySnapshot } from '../src/verify.ts'
import type { RestoreRequest } from '../src/index.ts'
import { AT, TempRoots, backupFixture, makeFixture, writeSnapshot, type Fixture } from './fixture.ts'

const roots = new TempRoots()
afterEach(async () => { await roots.cleanup() })

async function makeLink(target: string, link: string): Promise<void> {
  await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir')
}

async function listTree(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const result: string[] = []
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(root, entry.name)
    if (entry.isDirectory() && !entry.isSymbolicLink()) result.push(...await listTree(path))
    else result.push(path)
  }
  return result
}

async function addBulk(fx: Fixture, count = 80): Promise<void> {
  await mkdir(join(fx.home, 'sessions', 'bulk'), { recursive: true })
  await Promise.all(Array.from({ length: count }, (_, index) =>
    writeFile(join(fx.home, 'sessions', 'bulk', `file-${String(index).padStart(3, '0')}.txt`), `bulk-${String(index)}-` + 'x'.repeat(2048))))
}

async function damagedTarget(fx: Fixture): Promise<void> {
  await rm(join(fx.home, 'sessions', 'root.jsonl'))
  await writeFile(join(fx.home, 'sessions', '--ws--', 'session-a', 'session.v4.jsonl.zstd'), 'changed-target-session')
  await rm(join(fx.home, 'storages'), { recursive: true, force: true })
  await writeFile(join(fx.home, 'profiles', 'web', 'package.json'), '{"name":"target-changed"}')
  await rm(join(fx.home, 'profiles', 'web', 'cordis.patch.yml'))
  await writeFile(join(fx.home, 'sessions', 'extra-new.txt'), 'user-added-after-snapshot')
  await writeFile(join(fx.home, 'memory', 'GLOBAL.md'), 'target memory must stay')
  await writeFile(join(fx.home, '.credentials.yaml'), 'token: TARGET-ONLY-SECRET\n')
}

function requestFor(fx: Fixture, snapshot: string, overrides: Partial<RestoreRequest> = {}): RestoreRequest {
  return { home: fx.home, destination: fx.destination, snapshot, ...overrides }
}

describe('restore planning and execution', () => {
  it('plans read-only, deterministically, restores only selected covered files, and preserves uncovered target data', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-restore-')
    const name = await backupFixture(fx)
    await damagedTarget(fx)
    const targetBefore = await listTree(fx.home)
    const request = requestFor(fx, name)
    const plan = await planRestore(request)
    const again = await planRestore(request)
    expect(again).toEqual(plan)
    const targetAfterPlan = await listTree(fx.home)
    expect(targetAfterPlan.filter(path => !path.includes(join('state', 'home-backup')))).toEqual(targetBefore)
    expect(plan.conflicts).toEqual([])
    expect(plan.operations.map(operation => [operation.path, operation.action])).toEqual([
      ['profiles/web/cordis.patch.yml', 'add'],
      ['profiles/web/package.json', 'overwrite'],
      ['sessions/--ws--/session-a/session.v4.jsonl.zstd', 'overwrite'],
      ['sessions/root.jsonl', 'add'],
      ['storages/workspace.json', 'add'],
    ])
    expect(plan.directoriesToCreate).toContain('storages')
    expect(plan.operations.some(operation => operation.path === 'manifest.json')).toBe(false)
    expect(plan.operations.some(operation => operation.path === '.credentials.yaml')).toBe(false)

    const result = await executeRestore(plan)
    expect(result.added).toEqual(['profiles/web/cordis.patch.yml', 'sessions/root.jsonl', 'storages/workspace.json'])
    expect(result.overwritten).toEqual(['profiles/web/package.json', 'sessions/--ws--/session-a/session.v4.jsonl.zstd'])
    expect(result.directoriesCreated).toContain('storages')
    expect(await readFile(join(fx.home, 'sessions', 'root.jsonl'), 'utf8')).toBe('root-session')
    expect(await readFile(join(fx.home, 'sessions', '--ws--', 'session-a', 'session.v4.jsonl.zstd'), 'utf8')).toBe('session-bytes')
    expect(await readFile(join(fx.home, 'storages', 'workspace.json'), 'utf8')).toBe('{"workspaces":[]}')
    expect(await readFile(join(fx.home, 'profiles', 'web', 'package.json'), 'utf8')).toBe('{"name":"profile"}')
    expect(await readFile(join(fx.home, 'profiles', 'web', 'cordis.patch.yml'), 'utf8')).toBe('- id: ui\n')
    expect(await readFile(join(fx.home, 'sessions', 'extra-new.txt'), 'utf8')).toBe('user-added-after-snapshot')
    expect(await readFile(join(fx.home, 'memory', 'GLOBAL.md'), 'utf8')).toBe('target memory must stay')
    expect(await readFile(join(fx.home, '.credentials.yaml'), 'utf8')).toBe('token: TARGET-ONLY-SECRET\n')
    expect(existsSync(join(fx.home, 'manifest.json'))).toBe(false)
    expect(await readFile(join(fx.home, 'profiles', 'web', 'node_modules', 'dep', 'index.js'), 'utf8')).toBe('ignored')
    expect((await readdir(fx.destination)).filter(entry => entry.includes('rollback'))).toEqual([])
    expect((await listTree(fx.home)).filter(path => path.includes('.home-backup-'))).toEqual([])
    expect((await readdir(fx.destination)).filter(entry => entry.includes('rollback'))).toEqual([])
  })

  it('honors path, profileConfig, and credentials selection, and never leaks credential contents', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-restore-')
    const plainName = await backupFixture(fx, AT)
    await damagedTarget(fx)
    const sessionsOnly = await planRestore(requestFor(fx, plainName, { paths: ['sessions'], profileConfig: false }))
    expect(sessionsOnly.paths).toEqual(['sessions'])
    expect(sessionsOnly.operations.every(operation => operation.path.startsWith('sessions/'))).toBe(true)
    expect(sessionsOnly.operations.some(operation => operation.path.startsWith('profiles/'))).toBe(false)
    await expect(planRestore(requestFor(fx, plainName, { credentials: true })))
      .rejects.toMatchObject({ code: 'HOME_BACKUP_CREDENTIALS_UNAVAILABLE' })
    const noProfiles = await executeRestore(await planRestore(requestFor(fx, plainName, { paths: ['sessions'], profileConfig: false, credentials: false })))
    expect(noProfiles.added).toEqual(['sessions/root.jsonl'])
    expect(await readFile(join(fx.home, 'profiles', 'web', 'package.json'), 'utf8')).toBe('{"name":"target-changed"}')
    expect(await readFile(join(fx.home, '.credentials.yaml'), 'utf8')).toBe('token: TARGET-ONLY-SECRET\n')

    const secretFx = await makeFixture(roots, 'dsh-hb-restore-secret-')
    const withSecret = await backupFixture(secretFx, AT, { credentials: true })
    await writeFile(join(secretFx.home, '.credentials.yaml'), 'token: TARGET-OVERWRITE-ME\n')
    const defaultPlan = await planRestore(requestFor(secretFx, withSecret))
    expect(defaultPlan.operations.some(operation => operation.path === '.credentials.yaml')).toBe(false)
    const credentialPlan = await planRestore(requestFor(secretFx, withSecret, { credentials: true }))
    expect(credentialPlan.operations).toContainEqual(expect.objectContaining({ path: '.credentials.yaml', action: 'overwrite', role: 'credentials' }))
    const serializedPlan = JSON.stringify(credentialPlan)
    expect(serializedPlan).not.toContain('TOP-SECRET-CREDENTIAL')
    const result = await executeRestore(credentialPlan)
    expect(JSON.stringify(result)).not.toContain('TOP-SECRET-CREDENTIAL')
    expect(await readFile(join(secretFx.home, '.credentials.yaml'), 'utf8')).toBe('token: TOP-SECRET-CREDENTIAL\n')
  })

  it('reports target conflicts and refuses execution without changing the target', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-restore-')
    const name = await backupFixture(fx)
    await rm(join(fx.home, 'sessions'), { recursive: true, force: true })
    await writeFile(join(fx.home, 'sessions'), 'blocking-file')
    const conflicting = await planRestore(requestFor(fx, name))
    expect(conflicting.conflicts).toContainEqual(expect.objectContaining({ path: 'sessions', reason: 'target-not-directory' }))
    expect(conflicting.operations.some(operation => operation.path.startsWith('sessions/'))).toBe(false)
    await expect(executeRestore(conflicting)).rejects.toMatchObject({ code: 'HOME_BACKUP_TARGET_CONFLICT' })
    expect(await readFile(join(fx.home, 'sessions'), 'utf8')).toBe('blocking-file')
    expect(await readFile(join(fx.home, 'memory', 'GLOBAL.md'), 'utf8')).toBe('uncovered memory')

    const linkedFx = await makeFixture(roots, 'dsh-hb-restore-')
    const linkedName = await backupFixture(linkedFx)
    await rm(join(linkedFx.home, 'sessions', 'root.jsonl'))
    await mkdir(join(linkedFx.root, 'other-dir'), { recursive: true })
    await makeLink(join(linkedFx.root, 'other-dir'), join(linkedFx.home, 'sessions', 'root.jsonl'))
    const linkPlan = await planRestore(requestFor(linkedFx, linkedName))
    expect(linkPlan.conflicts).toContainEqual(expect.objectContaining({ path: 'sessions/root.jsonl', reason: 'target-symlink' }))
    await expect(executeRestore(linkPlan)).rejects.toMatchObject({ code: 'HOME_BACKUP_TARGET_CONFLICT' })
    expect(existsSync(join(linkedFx.root, 'other-dir'))).toBe(true)

    const parentFx = await makeFixture(roots, 'dsh-hb-restore-')
    const parentName = await backupFixture(parentFx)
    await rename(join(parentFx.home, 'sessions'), join(parentFx.home, 'real-sessions'))
    await makeLink(join(parentFx.home, 'real-sessions'), join(parentFx.home, 'sessions'))
    const parentPlan = await planRestore(requestFor(parentFx, parentName))
    expect(parentPlan.conflicts.some(conflict => conflict.path.startsWith('sessions') && (conflict.reason === 'target-symlink' || conflict.reason === 'parent-symlink'))).toBe(true)
    await expect(executeRestore(parentPlan)).rejects.toMatchObject({ code: 'HOME_BACKUP_TARGET_CONFLICT' })
  })

  it('rejects stale plans when target content changes or a new target file appears, leaving the target untouched', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-restore-')
    const name = await backupFixture(fx)
    await damagedTarget(fx)
    const plan = await planRestore(requestFor(fx, name))
    await writeFile(join(fx.home, 'profiles', 'web', 'package.json'), '{"name":"changed-after-plan"}')
    const listingBefore = await listTree(fx.home)
    await expect(executeRestore(plan)).rejects.toMatchObject({ code: 'HOME_BACKUP_PLAN_STALE' })
    expect(await listTree(fx.home)).toEqual(listingBefore)
    expect(await readFile(join(fx.home, 'profiles', 'web', 'package.json'), 'utf8')).toBe('{"name":"changed-after-plan"}')

    const freshPlan = await planRestore(requestFor(fx, name))
    await mkdir(join(fx.home, 'storages'), { recursive: true })
    await writeFile(join(fx.home, 'storages', 'workspace.json'), 'appeared-after-plan')
    await expect(executeRestore(freshPlan)).rejects.toMatchObject({ code: 'HOME_BACKUP_PLAN_STALE' })
    expect(await readFile(join(fx.home, 'storages', 'workspace.json'), 'utf8')).toBe('appeared-after-plan')
    expect(await readFile(join(fx.home, 'profiles', 'web', 'package.json'), 'utf8')).toBe('{"name":"changed-after-plan"}')
  })

  it('rejects a tampered snapshot before or after planning without modifying the target', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-restore-')
    const name = await backupFixture(fx)
    await damagedTarget(fx)
    const plan = await planRestore(requestFor(fx, name))
    const snapshotFile = join(fx.destination, name, 'sessions', 'root.jsonl')
    await writeFile(snapshotFile, 'tampered-snapshot')
    const targetBefore = await listTree(fx.home)
    await expect(executeRestore(plan)).rejects.toMatchObject({ code: 'HOME_BACKUP_SNAPSHOT_CORRUPT' })
    expect(await listTree(fx.home)).toEqual(targetBefore)
    await expect(executeOfflineRestore(requestFor(fx, name), plan.planDigest)).rejects.toMatchObject({ code: 'HOME_BACKUP_SNAPSHOT_CORRUPT' })
    await expect(planRestore(requestFor(fx, name))).rejects.toMatchObject({ code: 'HOME_BACKUP_SNAPSHOT_CORRUPT' })
    await expect(executeRestoreWithDigest(requestFor(fx, name), 'deadbeef')).rejects.toMatchObject({ code: 'HOME_BACKUP_SNAPSHOT_CORRUPT' })
  })

  it('refuses legacy format-1 snapshots and never reports them restorable', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-restore-')
    await writeSnapshot(fx.destination, fx.home, 'snapshot-legacy', { 'sessions/a': 'legacy' }, { format: 1 })
    const verification = await verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: 'snapshot-legacy' })
    expect(verification.status).toBe('unverified-legacy')
    await expect(planRestore(requestFor(fx, 'snapshot-legacy'))).rejects.toMatchObject({ code: 'HOME_BACKUP_SNAPSHOT_UNVERIFIED' })
    await expect(executeOfflineRestore(requestFor(fx, 'snapshot-legacy'), 'whatever')).rejects.toMatchObject({ code: 'HOME_BACKUP_SNAPSHOT_UNVERIFIED' })
    expect(await readFile(join(fx.home, 'sessions', 'root.jsonl'), 'utf8')).toBe('root-session')
  })

  it('refuses to restore while a live home instance lease exists and succeeds through the offline entry after release', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-restore-')
    const name = await backupFixture(fx)
    await damagedTarget(fx)
    const request = requestFor(fx, name)
    const plan = await planRestore(request)
    const release = acquireHomeInstanceLease(fx.home)
    const before = await readFile(join(fx.home, 'sessions', 'extra-new.txt'), 'utf8')
    try {
      await expect(executeRestore(plan)).rejects.toMatchObject({ code: 'HOME_BACKUP_HOME_ACTIVE' })
      await expect(executeOfflineRestore(request, plan.planDigest)).rejects.toMatchObject({ code: 'HOME_BACKUP_HOME_ACTIVE' })
      const error = await executeOfflineRestore(request, plan.planDigest).catch((reason: unknown) => reason) as Error & { code?: string }
      expect(error.code).toBe('HOME_BACKUP_HOME_ACTIVE')
      expect(error.message).toContain('executeOfflineRestore')
      expect(await readFile(join(fx.home, 'sessions', 'extra-new.txt'), 'utf8')).toBe(before)
      expect(await readFile(join(fx.home, 'profiles', 'web', 'package.json'), 'utf8')).toBe('{"name":"target-changed"}')
      await expect(verifySnapshot({ home: fx.home, destination: fx.destination, snapshot: name })).resolves.toMatchObject({ status: 'valid' })
    } finally {
      release()
    }
    const result = await executeOfflineRestore(request, plan.planDigest)
    expect(result.added).toContain('sessions/root.jsonl')
    expect(await readFile(join(fx.home, 'sessions', 'root.jsonl'), 'utf8')).toBe('root-session')
    expect(await readFile(join(fx.home, 'profiles', 'web', 'package.json'), 'utf8')).toBe('{"name":"profile"}')
  })

  it('rolls back overwritten and added files and removes created directories on a mid-flight failure', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-restore-rollback-')
    await addBulk(fx)
    const name = await backupFixture(fx)
    await damagedTarget(fx)
    await writeFile(join(fx.home, 'profiles', 'web', 'package.json'), '{"name":"OLD-PACKAGE"}')
    await writeFile(join(fx.home, 'sessions', 'root.jsonl'), 'OLD-ROOT')
    const request = requestFor(fx, name)
    const plan = await planRestore(request)
    expect(plan.operations.some(operation => operation.path === 'profiles/web/cordis.patch.yml' && operation.action === 'add')).toBe(true)
    const controller = new AbortController()
    let stopped = false
    const watcher = (async () => {
      const cordis = join(fx.home, 'profiles', 'web', 'cordis.patch.yml')
      while (!stopped && !controller.signal.aborted) {
        if (existsSync(cordis)) {
          const content = readFileSync(cordis, 'utf8')
          if (content === '- id: ui\n') {
            controller.abort()
            return
          }
        }
        await new Promise(resolve => setTimeout(resolve, 1))
      }
    })()
    const error = await executeRestore(plan, { signal: controller.signal }).then(
      () => { stopped = true; return undefined },
      (reason: unknown) => { stopped = true; return reason },
    )
    await watcher
    expect(error).toBeDefined()
    expect((error as { code?: string }).code).toBe('HOME_BACKUP_RESTORE_FAILED')
    expect((error as Error).message).toContain('rolled back')
    expect(existsSync(join(fx.home, 'profiles', 'web', 'cordis.patch.yml'))).toBe(false)
    expect(await readFile(join(fx.home, 'profiles', 'web', 'package.json'), 'utf8')).toBe('{"name":"OLD-PACKAGE"}')
    expect(await readFile(join(fx.home, 'sessions', 'root.jsonl'), 'utf8')).toBe('OLD-ROOT')
    expect(existsSync(join(fx.home, 'storages'))).toBe(false)
    expect(await readFile(join(fx.home, 'sessions', 'extra-new.txt'), 'utf8')).toBe('user-added-after-snapshot')
    expect(await readFile(join(fx.home, 'memory', 'GLOBAL.md'), 'utf8')).toBe('target memory must stay')
    expect((await listTree(fx.home)).filter(path => path.includes('.home-backup-'))).toEqual([])
    expect((await readdir(fx.destination)).filter(entry => entry.includes('rollback'))).toEqual([])
    expect(await listTree(fx.home).then(paths => paths.filter(path => path.includes(join('state', 'home-backup'))))).toEqual([])
  })

  it('reports rollback failure explicitly with actual state and retains the rollback directory for manual recovery', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-restore-rollback-fail-')
    await addBulk(fx)
    const name = await backupFixture(fx)
    await writeFile(join(fx.home, 'profiles', 'web', 'package.json'), '{"name":"OLD-PACKAGE"}')
    const request = requestFor(fx, name)
    const plan = await planRestore(request)
    const controller = new AbortController()
    const packagePath = join(fx.home, 'profiles', 'web', 'package.json')
    let stopped = false
    const watcher = (async () => {
      while (!stopped && !controller.signal.aborted) {
        if (existsSync(packagePath) && readFileSync(packagePath, 'utf8') === '{"name":"profile"}') {
          writeFileSync(packagePath, 'TAMPERED-AFTER-RESTORE')
          controller.abort()
          return
        }
        await new Promise(resolve => setTimeout(resolve, 1))
      }
    })()
    let error: unknown
    try {
      await executeRestore(plan, { signal: controller.signal })
    } catch (reason) {
      error = reason
    } finally {
      stopped = true
      await watcher
    }
    expect(error).toBeDefined()
    const failure = error as Error & { code?: string; details?: { rollbackDirectory?: string; restored?: string[]; failed?: string[] } }
    expect(failure.code).toBe('HOME_BACKUP_ROLLBACK_FAILED')
    expect(failure.message).toContain('rollback could not be confirmed')
    expect(failure.details?.rollbackDirectory).toBeDefined()
    const rollbackDirectory = failure.details?.rollbackDirectory ?? ''
    expect(existsSync(rollbackDirectory)).toBe(true)
    expect(await readFile(join(rollbackDirectory, 'profiles', 'web', 'package.json'), 'utf8')).toBe('{"name":"OLD-PACKAGE"}')
    expect(failure.details?.failed?.some(path => path.includes('profiles/web/package.json'))).toBe(true)
    expect(await readFile(packagePath, 'utf8')).toBe('TAMPERED-AFTER-RESTORE')
    expect(await readFile(join(fx.home, 'memory', 'GLOBAL.md'), 'utf8')).toBe('uncovered memory')
  })
})
