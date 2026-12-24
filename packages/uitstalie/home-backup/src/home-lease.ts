/**
 * Home usage leases prove that a restore target is not occupied by a live
 * harness process. Each mounted home-backup plugin holds an instance lease for
 * its lifetime under `<home>/state/home-backup/instances`; restore execution
 * first acquires the exclusive offline lock in the same directory. A restore
 * refuses when any live instance lease or a live offline lock exists, or when
 * a lease file cannot be read well enough to disprove occupancy.
 * @module @deepseek-ai/dsh-home-backup/home-lease
 */

import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HomeBackupError } from './errors.ts'
import { isRecord } from './manifest.ts'

const STATE_DIR = ['state', 'home-backup'] as const
const INSTANCES_DIR = 'instances'
const OFFLINE_LOCK = 'offline.lock.json'

interface LeaseRecord {
  readonly pid: number
  readonly token: string
  readonly createdAt: string
}

function stateDirOf(home: string): string {
  return join(home, ...STATE_DIR)
}

function instancesDirOf(home: string): string {
  return join(stateDirOf(home), INSTANCES_DIR)
}

function offlineLockOf(home: string): string {
  return join(stateDirOf(home), OFFLINE_LOCK)
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

function parseLease(text: string): LeaseRecord | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (_invalidJson) {
    // Unreadable lease text cannot disprove a live owner; callers treat it as unexplained occupancy.
    return undefined
  }
  if (!isRecord(parsed)) return undefined
  const pid = parsed.pid
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return undefined
  return {
    pid,
    token: typeof parsed.token === 'string' ? parsed.token : '',
    createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : '',
  }
}

interface InstanceProbe {
  readonly active: boolean
  readonly pids: readonly number[]
  readonly unknownReason?: string
}

function probeInstances(home: string): InstanceProbe {
  const pids: number[] = []
  let unknownReason: string | undefined
  const instancesDir = instancesDirOf(home)
  let files: string[] = []
  try {
    files = readdirSync(instancesDir).filter(name => name.endsWith('.json')).sort()
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') unknownReason = `instance lease directory cannot be read (${code ?? 'unknown'})`
  }
  for (const file of files) {
    let text: string
    try {
      text = readFileSync(join(instancesDir, file), 'utf8')
    } catch (error) {
      unknownReason = `instance lease ${JSON.stringify(file)} cannot be read (${(error as NodeJS.ErrnoException).code ?? 'unknown'})`
      continue
    }
    const lease = parseLease(text)
    if (lease === undefined) {
      unknownReason = `instance lease ${JSON.stringify(file)} is not parseable`
      continue
    }
    if (isProcessAlive(lease.pid)) pids.push(lease.pid)
  }
  return {
    active: pids.length > 0 || unknownReason !== undefined,
    pids,
    ...(unknownReason === undefined ? {} : { unknownReason }),
  }
}

/** Result of probing whether a Harness home is occupied. */
export interface HomeUsageProbe {
  /** True when a live instance lease, a live offline lock, or an unreadable lease is present. */
  readonly active: boolean
  /** PIDs of live owners observed in instance leases. */
  readonly pids: readonly number[]
  /** Whether a live offline restore lock was observed. */
  readonly offlineLock: boolean
  /** Why occupancy could not be disproved when no live owner was readable. */
  readonly unknownReason?: string
}

/**
 * Probe the home usage leases of one Harness home without writing anything.
 * @param home - Harness home to inspect.
 * @returns live owners and unreadable-lease details; `active` is true when occupancy cannot be disproved.
 */
export function probeHomeUsage(home: string): HomeUsageProbe {
  const instances = probeInstances(home)
  let offlineLock = false
  let unknownReason = instances.unknownReason
  try {
    const text = readFileSync(offlineLockOf(home), 'utf8')
    const lease = parseLease(text)
    if (lease === undefined) {
      unknownReason = 'offline restore lock is not parseable'
    } else if (isProcessAlive(lease.pid)) {
      offlineLock = true
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      unknownReason = `offline restore lock cannot be read (${(error as NodeJS.ErrnoException).code ?? 'unknown'})`
    }
  }
  return {
    active: instances.active || offlineLock || unknownReason !== undefined,
    pids: instances.pids,
    offlineLock,
    ...(unknownReason === undefined ? {} : { unknownReason }),
  }
}

function activeMessage(home: string, probe: { readonly pids: readonly number[]; readonly unknownReason?: string }): string {
  const owners = probe.pids.length > 0 ? `live process id(s) ${probe.pids.join(', ')}` : probe.unknownReason ?? 'an active harness process'
  return `home-backup: refusing to restore ${JSON.stringify(home)} while it may be in use (${owners}). Stop every dsh process using this home, then run the offline entry executeOfflineRestore from a separate Node process.`
}

/**
 * Take one instance lease for a mounted home-backup plugin. Mount fails loudly when an offline restore already
 * holds the home; disposal releases only this instance's own lease file.
 * @param home - Harness home this plugin serves.
 * @returns disposer removing this instance lease.
 * @throws HomeBackupError `HOME_BACKUP_HOME_BUSY` when an offline restore lock is live.
 */
export function acquireHomeInstanceLease(home: string): () => void {
  const instancesDir = instancesDirOf(home)
  mkdirSync(instancesDir, { recursive: true })
  const lockPath = offlineLockOf(home)
  try {
    const text = readFileSync(lockPath, 'utf8')
    const lease = parseLease(text)
    if (lease === undefined || isProcessAlive(lease.pid)) {
      throw new HomeBackupError('HOME_BACKUP_HOME_BUSY',
        `home-backup: cannot mount while an offline restore holds ${JSON.stringify(home)}; finish the restore or remove a stale offline lock after confirming no restore process is running`)
    }
    unlinkSync(lockPath)
  } catch (error) {
    if (error instanceof HomeBackupError) throw error
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const token = randomUUID()
  const ownPath = join(instancesDir, `${String(process.pid)}-${token}.json`)
  const record: LeaseRecord = { pid: process.pid, token, createdAt: new Date().toISOString() }
  writeFileSync(ownPath, `${JSON.stringify(record)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
  // Re-check after writing so a restore that acquired the offline lock concurrently refuses or is refused.
  let lockIsActive = false
  try {
    const text = readFileSync(lockPath, 'utf8')
    const lease = parseLease(text)
    lockIsActive = lease === undefined || isProcessAlive(lease.pid)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') lockIsActive = true
  }
  if (lockIsActive) {
    try {
      unlinkSync(ownPath)
    } catch (_missingOwnLease) {
      // Our own lease path was created above; absence here only means it is already released.
    }
    throw new HomeBackupError('HOME_BACKUP_HOME_BUSY',
      `home-backup: cannot mount while an offline restore holds ${JSON.stringify(home)}; finish the restore first`)
  }
  let released = false
  return () => {
    if (released) return
    released = true
    try {
      unlinkSync(ownPath)
    } catch (_missingOwnLease) {
      // A repeated release or an externally removed lease file leaves nothing to remove.
    }
    for (const directory of [instancesDir, stateDirOf(home)]) {
      try {
        rmdirSync(directory)
      } catch (_notEmptyOrMissing) {
        // The directory still has other leases or files, or was already removed.
        break
      }
    }
  }
}

/**
 * Run a restore task while holding the exclusive offline home lock. Refuses when any live instance lease or
 * another offline lock exists, or when lease state cannot be read; re-checks after acquiring the lock so a
 * concurrent mount cannot slip between the probe and the lock.
 * @param home - target Harness home.
 * @param task - restore task to execute under the lock.
 * @returns the task result.
 * @throws HomeBackupError `HOME_BACKUP_HOME_ACTIVE` when the home is occupied or occupancy is unknown, or
 *   `HOME_BACKUP_HOME_BUSY` when another offline lock is held.
 */
export async function withOfflineHomeLock<T>(home: string, task: () => Promise<T>): Promise<T> {
  const existedHome = (() => {
    try {
      lstatSync(home)
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
  })()
  const stateDir = stateDirOf(home)
  const stateParentDir = join(home, 'state')
  const existedStateParent = (() => {
    try {
      lstatSync(stateParentDir)
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
  })()
  const existedStateDir = (() => {
    try {
      lstatSync(stateDir)
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
  })()
  const instancesDir = instancesDirOf(home)
  const existedInstances = (() => {
    try {
      lstatSync(instancesDir)
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
  })()
  mkdirSync(instancesDir, { recursive: true })
  const lockPath = offlineLockOf(home)
  const cleanupDirectories = (): void => {
    if (!existedInstances) {
      try {
        rmdirSync(instancesDir)
      } catch (_notEmptyOrMissing) {
        // Another lease or restore file still occupies the directory.
      }
    }
    if (!existedStateDir) {
      try {
        rmdirSync(stateDir)
      } catch (_notEmptyOrMissing) {
        // Another state file still occupies the directory.
      }
    }
    if (!existedStateParent) {
      try {
        rmdirSync(stateParentDir)
      } catch (_notEmptyOrMissing) {
        // Another state category still occupies the directory.
      }
    }
    if (!existedHome) {
      try {
        rmdirSync(home)
      } catch (_notEmptyOrMissing) {
        // The restored home is non-empty or another process created content in it.
      }
    }
  }
  const releaseLock = (): void => {
    try {
      unlinkSync(lockPath)
    } catch (_missingLock) {
      // The offline lock was already removed or never created.
    }
  }
  let acquired = false
  try {
    const before = probeInstances(home)
    if (before.active) {
      throw new HomeBackupError('HOME_BACKUP_HOME_ACTIVE', activeMessage(home, before))
    }
    const token = randomUUID()
    const record: LeaseRecord = { pid: process.pid, token, createdAt: new Date().toISOString() }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        writeFileSync(lockPath, `${JSON.stringify(record)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
        acquired = true
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        let existing: LeaseRecord | undefined
        try {
          existing = parseLease(readFileSync(lockPath, 'utf8'))
        } catch (_unreadableLock) {
          existing = undefined
        }
        if (existing === undefined) {
          throw new HomeBackupError('HOME_BACKUP_HOME_BUSY',
            `home-backup: cannot prove ${JSON.stringify(home)} is idle because the offline restore lock is unreadable; inspect ${JSON.stringify(lockPath)} before retrying`)
        }
        if (isProcessAlive(existing.pid)) {
          throw new HomeBackupError('HOME_BACKUP_HOME_BUSY',
            `home-backup: another offline restore (process ${String(existing.pid)}) holds ${JSON.stringify(home)}; wait for it to finish`)
        }
        try {
          unlinkSync(lockPath)
        } catch (_staleLockRemovedByPeer) {
          // Another process removed the stale lock first; the next write attempt reports the real state.
        }
      }
    }
    if (!acquired) {
      throw new HomeBackupError('HOME_BACKUP_HOME_BUSY', `home-backup: could not acquire the offline restore lock for ${JSON.stringify(home)}`)
    }
    const after = probeInstances(home)
    if (after.active) {
      releaseLock()
      acquired = false
      throw new HomeBackupError('HOME_BACKUP_HOME_ACTIVE', activeMessage(home, after))
    }
    return await task()
  } finally {
    if (acquired) releaseLock()
    cleanupDirectories()
  }
}
