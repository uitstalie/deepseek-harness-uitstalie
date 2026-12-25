/**
 * Dispatch-level write reservations and access bindings.
 *
 * One workspace root has at most one dispatch write reservation at a time. A
 * write dispatch acquires it before delivery; a read dispatch takes none. The
 * durable record lives outside the checkout at
 * `$DSH_HOME/workspaces/<key>/write-reservation.json`, keyed like the write
 * lease. It records the holder, bounded conflict audit rows, and the access
 * binding of each Session whose work came from a dispatch.
 *
 * The reservation is the task-level front check in front of the per-call write
 * lease: every write-class tool rejects a read-only binding, refuses a stale
 * write generation, and refuses an unbound Session while a current reservation
 * exists. A write tool then continues to the existing lease guard.
 * @module @deepseek-ai/dsh-workspace-tools/reservation
 */

import { randomUUID } from 'node:crypto'
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { WorkspaceRecordError } from './errors.ts'
import { resolveSessionWorkspaceKey } from './scope.ts'
import { readTask } from './store.ts'

/** Refusal code for a write dispatch whose workspace root already has a current write reservation. */
export const WORKSPACE_WRITE_RESERVED = 'WORKSPACE_WRITE_RESERVED'

/** Refusal code for a write-class tool in a Session whose dispatched work is bound read-only. */
export const WORKSPACE_DISPATCH_READ_ONLY = 'WORKSPACE_DISPATCH_READ_ONLY'

/** Refusal code for a write-class tool whose reservation generation is no longer current. */
export const WORKSPACE_WRITE_RESERVATION_STALE = 'WORKSPACE_WRITE_RESERVATION_STALE'

/** Conflict audit rows kept per workspace root. */
export const DEFAULT_CONFLICT_LIMIT = 20

/** Age after which an abandoned reservation lock file is reclaimed: ten seconds. */
export const RESERVATION_LOCK_STALE_MS = 10 * 1000

/** How long one reservation transition waits for its lock: fifteen seconds. */
export const RESERVATION_LOCK_WAIT_MS = 15 * 1000

const RESERVATION_FILE = 'write-reservation.json'
const RESERVATION_LOCK = 'write-reservation.lock'

/** Host identity: one value per process, so records from another process are recognizable. */
const PROCESS_HOST_ID = randomUUID()

/** What one dispatch may do to a workspace: read-only or writing. */
export type DispatchAccess = 'read' | 'write'

/** Why a reservation record no longer counts as held. */
export type ReservationStaleReason =
  | 'owner_gone'
  | 'session_archived'
  | 'session_missing'
  | 'task_terminal'
  | 'task_missing'

/** One current write reservation holder. */
export interface ReservationHolder {
  /** Workspace the holder belongs to. */
  readonly workspaceId: string
  /** Canonical workspace root. */
  readonly root: string
  /** Session holding the reservation; empty while a new Session is being created. */
  readonly sessionId: string
  /** Session title, when known. */
  readonly sessionTitle?: string
  /** Task the reservation is bound to, when the dispatch named one. */
  readonly taskId?: string
  /** Bounded dispatch title. */
  readonly title?: string
  /** ISO-8601 acquisition instant. */
  readonly acquiredAt: string
  /** Fencing generation of this binding. */
  readonly generation: number
  /** Host process identity of the holder. */
  readonly hostId: string
  /** Process id of the holder. */
  readonly pid: number
}

/** Bounded holder facts shown in a conflict refusal and the overview. */
export interface ReservationHolderFacts {
  /** Workspace the holder belongs to. */
  readonly workspaceId: string
  /** Holding Session id. */
  readonly sessionId: string
  /** Holding task, when bound. */
  readonly taskId?: string
  /** Holder title. */
  readonly title?: string
  /** ISO-8601 acquisition instant. */
  readonly acquiredAt: string
  /** Fencing generation. */
  readonly generation: number
}

/** One refused write-acquisition audit row. */
export interface ReservationConflict {
  /** ISO-8601 instant of the refusal. */
  readonly at: string
  /** Workspace the refused dispatch addressed. */
  readonly workspaceId: string
  /** Canonical workspace root. */
  readonly root: string
  /** Target Session of the refused dispatch, when known. */
  readonly sessionId: string
  /** Refused dispatch title, when known. */
  readonly title?: string
  /** Refused dispatch task, when known. */
  readonly taskId?: string
  /** Holder at the moment of refusal, when one existed. */
  readonly holder?: ReservationHolderFacts
}

/** Access binding of one Session's dispatched work. */
export interface AccessBinding {
  /** Session the binding applies to. */
  readonly sessionId: string
  /** Task the binding belongs to, when the dispatch named one. */
  readonly taskId?: string
  /** Read-only or write binding. */
  readonly access: DispatchAccess
  /** Reservation generation the write binding is checked against. */
  readonly generation?: number
  /** ISO-8601 instant the binding was recorded. */
  readonly createdAt: string
}

/** One workspace root's durable reservation state. */
export interface ReservationState {
  readonly version: 1
  /** Canonical workspace root. */
  readonly root: string
  /** Registered workspace id, when known. */
  readonly workspaceId?: string
  /** Next generation to mint. */
  readonly nextGeneration: number
  /** Current holder, absent when the root is free. */
  readonly holder?: ReservationHolder | undefined
  /** Latest access binding per Session. */
  readonly bindings: readonly AccessBinding[]
  /** Bounded refused-acquisition audit rows, oldest first. */
  readonly conflicts: readonly ReservationConflict[]
}

/** Read-only view of one workspace root's reservation for the overview. */
export interface ReservationSnapshot {
  /** Lease/reservation storage key. */
  readonly key: string
  /** Canonical workspace root, when known. */
  readonly root?: string
  /** Current holder, absent when none is recorded. */
  readonly holder?: ReservationHolder
  /** Whether the recorded holder is stale. */
  readonly stale: boolean
  /** Why the holder is stale, when it is. */
  readonly staleReason?: ReservationStaleReason
  /** Bounded conflict audit rows. */
  readonly conflicts: readonly ReservationConflict[]
  /** Recorded access bindings. */
  readonly bindings: readonly AccessBinding[]
}

/** One write reservation acquisition request. */
export interface AcquireRequest {
  /** Registered workspace id. */
  readonly workspaceId: string
  /** Canonical workspace root. */
  readonly root: string
  /** Target Session, when already known. */
  readonly sessionId?: string
  /** Target Session title, when known. */
  readonly sessionTitle?: string
  /** Bounded dispatch title. */
  readonly title?: string
  /** Task the dispatch fulfills, when any. */
  readonly taskId?: string
  /** Lifecycle action that requested the reservation, for audit. */
  readonly action: string
}

/** Result of one write reservation acquisition. */
export type AcquireOutcome =
  | {
    /** The reservation is now held for this dispatch. */
    readonly acquired: true
    /** Generation the write binding must carry. */
    readonly generation: number
    /** Whether the same Session already held the reservation. */
    readonly reentered: boolean
  }
  | {
    /** Another current holder refused the acquisition. */
    readonly acquired: false
    /** Current holder facts. */
    readonly holder: ReservationHolder
    /** Bounded conflict row appended to the audit. */
    readonly conflict: ReservationConflict
  }

/** One access binding request. */
export interface AccessBindingRequest {
  /** Registered workspace id. */
  readonly workspaceId: string
  /** Canonical workspace root. */
  readonly root: string
  /** Target Session whose work is bound. */
  readonly sessionId: string
  /** Task the work belongs to, when any. */
  readonly taskId?: string
  /** Declared access. */
  readonly access: DispatchAccess
  /** Reservation generation, required for a write binding. */
  readonly generation?: number
  /** Whether the target was running at delivery. */
  readonly wasRunning?: boolean
  /** Delivery mode the host used. */
  readonly deliveryMode?: 'queue' | 'interrupt'
}

/** Options of one write reservation guard. */
export interface WriteReservationOptions {
  /** Harness home that holds the reservation records. */
  readonly home: string
  /** Clock override; defaults to the wall clock. */
  readonly now?: () => number
  /** Host identity; defaults to one value per process. */
  readonly hostId?: string
  /** Process id; defaults to the current process. */
  readonly pid?: number
  /** Age after which an abandoned lock file is reclaimed, in milliseconds. */
  readonly lockStaleMs?: number
  /** How long one transition waits for the lock, in milliseconds. */
  readonly lockWaitMs?: number
  /** Conflict audit rows kept per workspace root. */
  readonly conflictLimit?: number
}

/** Result of one write-class tool check. */
export interface WriteCheckResult {
  /** Refusal to return instead of running the tool, when the call may not write. */
  readonly result?: ToolExecutionResult
}

/** The write reservation guard shared by every Session in one host process. */
export interface WorkspaceWriteReservations {
  /**
   * Acquire the workspace root for one write dispatch.
   * @param request - workspace, target, title, task, and action.
   * @returns the acquired generation or the current holder with its conflict row.
   */
  acquire(request: AcquireRequest): Promise<AcquireOutcome>
  /**
   * Record the target Session created for a reservation that started before it existed.
   * @param request - workspace, generation, Session id, and optional title.
   */
  bindSession(request: {
    readonly workspaceId: string
    readonly generation: number
    readonly sessionId: string
    readonly sessionTitle?: string
  }): Promise<void>
  /**
   * Record the access binding of delivered work.
   * @param request - workspace, Session, task, access, generation, and turn facts.
   */
  bindAccess(request: AccessBindingRequest): Promise<void>
  /**
   * Release a reservation bound to a task when that task reaches a terminal state.
   * @param workspaceId - workspace that owns the task.
   * @param taskId - task that ended.
   * @param reason - audit label.
   * @returns whether a current holder was released.
   */
  releaseForTask(workspaceId: string, taskId: string, reason: string): Promise<boolean>
  /**
   * Release a reservation held by a Session and optionally drop its binding.
   * @param workspaceId - workspace root key.
   * @param sessionId - Session being stopped, aborted, archived, deleted, or disposed.
   * @param reason - audit label.
   * @param options - whether to remove the Session's binding as well.
   * @returns whether a holder or binding changed.
   */
  releaseForSession(
    workspaceId: string,
    sessionId: string,
    reason: string,
    options?: { readonly removeBinding?: boolean },
  ): Promise<boolean>
  /**
   * Check one write-class tool call against the Session's binding and the root's holder.
   * @param session - calling Session.
   * @param toolName - registered tool name, for the refusal text.
   * @returns a refusal result, or no result when the write may proceed to the lease.
   */
  checkWrite(session: Session, toolName: string): Promise<WriteCheckResult>
  /**
   * Read one workspace root's reservation without mutating it.
   * @param workspaceId - workspace root key.
   * @returns the snapshot.
   */
  inspect(workspaceId: string): Promise<ReservationSnapshot>
  /**
   * Reclaim stale holders at startup or on demand.
   * @returns how many stale holders were cleared.
   */
  reclaimAllStale(): Promise<number>
  /**
   * Note one Session turn start for taskless write bindings.
   * @param sessionId - Session whose turn started.
   * @param turn - turn number.
   */
  onTurnStart(sessionId: string, turn: number): Promise<void>
  /**
   * Note one Session turn end and release a taskless write reservation it consumed.
   * @param sessionId - Session whose turn ended.
   * @param turn - turn number.
   */
  onTurnEnd(sessionId: string, turn: number): Promise<void>
  /**
   * Query the current live holder of one workspace root.
   * @param workspaceId - workspace root key.
   * @returns the live holder, or undefined when none is held.
   */
  currentHolder(workspaceId: string): Promise<ReservationHolder | undefined>
}

/** In-memory turn tracking for one taskless write binding. */
interface TasklessBinding {
  readonly workspaceId: string
  readonly generation: number
  boundTurn?: number | undefined
  skipEnds: number
  awaitingNext: boolean
}

/** One empty reservation state. */
function emptyState(root = '', workspaceId?: string): ReservationState {
  return {
    version: 1,
    root,
    ...workspaceId === undefined ? {} : { workspaceId },
    nextGeneration: 1,
    bindings: [],
    conflicts: [],
  }
}

/**
 * Extract bounded holder facts for a refusal or conflict row.
 * @param holder - reservation holder.
 * @returns holder facts.
 */
export function holderFactsOf(holder: ReservationHolder): ReservationHolderFacts {
  return {
    workspaceId: holder.workspaceId,
    sessionId: holder.sessionId,
    ...holder.taskId === undefined ? {} : { taskId: holder.taskId },
    ...holder.title === undefined ? {} : { title: holder.title },
    acquiredAt: holder.acquiredAt,
    generation: holder.generation,
  }
}

/**
 * Build the actions a refusal is rendered with.
 * @param holder - current reservation holder.
 * @returns lines naming every required holder fact.
 */
export function renderHolder(holder: ReservationHolder): string {
  return [
    `workspace: ${holder.workspaceId}`,
    `holder session: ${holder.sessionId || '(pending)'}`,
    `holder task: ${holder.taskId ?? '(none)'}`,
    `holder title: ${holder.title ?? '(untitled)'}`,
    `holder acquired: ${holder.acquiredAt}`,
    `holder generation: ${String(holder.generation)}`,
  ].join('\n')
}

/**
 * Read one workspace root's reservation state without mutating anything.
 * @param home - harness home holding `workspaces/`.
 * @param key - lease/reservation key.
 * @returns the state, or an empty state when the file is absent.
 * @throws {WorkspaceRecordError} the record exists but is unreadable or malformed.
 */
export async function readReservationState(home: string, key: string): Promise<ReservationState> {
  const target = join(home, 'workspaces', key, RESERVATION_FILE)
  let text: string
  try {
    text = await readFile(target, 'utf8')
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyState()
    throw corruptReservation(target, `could not be read: ${error instanceof Error ? error.message : String(error)}`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error: unknown) {
    throw corruptReservation(target, `is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw corruptReservation(target, 'is not a JSON object')
  }
  const candidate = parsed as Partial<ReservationState>
  if (candidate.version !== 1
    || !Array.isArray(candidate.bindings)
    || !Array.isArray(candidate.conflicts)
    || typeof candidate.nextGeneration !== 'number') {
    throw corruptReservation(target, 'does not carry the version, nextGeneration, bindings, and conflicts fields a reservation requires')
  }
  if (candidate.holder !== undefined) {
    const holder = candidate.holder as Partial<ReservationHolder>
    if (typeof holder.sessionId !== 'string' || typeof holder.generation !== 'number'
      || typeof holder.workspaceId !== 'string' || typeof holder.acquiredAt !== 'string') {
      throw corruptReservation(target, 'carries a malformed holder record')
    }
  }
  return parsed as ReservationState
}

/**
 * Inspect one workspace root's reservation for the read-only overview.
 * @param ctx - context carrying the store and workspace registry.
 * @param home - harness home holding `workspaces/`.
 * @param key - lease/reservation key.
 * @param identity - host identity and clock used for staleness evaluation.
 * @returns the snapshot; missing records read as an uninspected free root.
 */
export async function inspectReservation(
  ctx: Context,
  home: string,
  key: string,
  identity: { readonly now?: () => number; readonly hostId?: string; readonly pid?: number } = {},
): Promise<ReservationSnapshot> {
  const state = await readReservationState(home, key)
  const holder = state.holder
  const staleReason = holder === undefined
    ? undefined
    : await staleReasonOf(ctx, holder, identity)
  return {
    key,
    ...state.root === '' ? {} : { root: state.root },
    ...holder === undefined ? {} : { holder },
    stale: staleReason !== undefined,
    ...staleReason === undefined ? {} : { staleReason },
    conflicts: state.conflicts,
    bindings: state.bindings,
  }
}

/**
 * Build the guard. One instance per host process.
 * @param ctx - plugin context carrying the store, registry, and agents.
 * @param options - home, clock, identity, lock windows, and conflict bound.
 * @returns the guard.
 */
export function createWriteReservationGuard(
  ctx: Context,
  options: WriteReservationOptions,
): WorkspaceWriteReservations {
  const now = options.now ?? Date.now
  const hostId = options.hostId ?? PROCESS_HOST_ID
  const pid = options.pid ?? process.pid
  const lockStaleMs = options.lockStaleMs ?? RESERVATION_LOCK_STALE_MS
  const lockWaitMs = options.lockWaitMs ?? RESERVATION_LOCK_WAIT_MS
  const conflictLimit = options.conflictLimit ?? DEFAULT_CONFLICT_LIMIT
  const chains = new Map<string, Promise<unknown>>()
  const activeTurns = new Map<string, number>()
  const taskless = new Map<string, TasklessBinding>()

  const statePath = (key: string): string => join(options.home, 'workspaces', key, RESERVATION_FILE)
  const lockPath = (key: string): string => join(options.home, 'workspaces', key, RESERVATION_LOCK)

  /**
   * Run one state transition with no other transition of this root running in this process.
   * @param key - workspace root key.
   * @param run - transition body.
   * @returns the transition's value.
   */
  async function transactional<T>(key: string, run: () => Promise<T>): Promise<T> {
    const previous = chains.get(key) ?? Promise.resolve()
    const current = previous.then(run, run)
    const settled = current.then(() => undefined, () => undefined)
    chains.set(key, settled)
    try {
      return await current
    } finally {
      if (chains.get(key) === settled) chains.delete(key)
    }
  }

  /**
   * Take the cross-process lock of one workspace root.
   * @param key - workspace root key.
   * @returns this transition's lock token.
   */
  async function lock(key: string): Promise<string> {
    const target = lockPath(key)
    await mkdir(dirname(target), { recursive: true })
    const token = randomUUID()
    const deadline = Date.now() + lockWaitMs
    for (;;) {
      try {
        const handle = await open(target, 'wx')
        try {
          await handle.writeFile(JSON.stringify({ pid, hostId, token }), 'utf8')
        } finally {
          await handle.close()
        }
        return token
      } catch (error: unknown) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        let stale = false
        try {
          stale = (Date.now() - (await stat(target)).mtimeMs) > lockStaleMs
        } catch (_lockGone: unknown) {
          // The holder removed the lock after the failed create and before this probe.
        }
        if (stale) {
          await rm(target, { force: true })
          continue
        }
        if (Date.now() > deadline) {
          throw /* plain-error: legacy */ new Error(`workspace reservation: could not take ${target} within ${String(lockWaitMs)}ms`)
        }
        await sleep(5 + Math.random() * 15)
      }
    }
  }

  /**
   * Remove the lock only when it is still this transition's.
   * @param key - workspace root key.
   * @param token - token written by {@link lock}.
   */
  async function unlock(key: string, token: string): Promise<void> {
    const target = lockPath(key)
    let holder: { token?: unknown }
    try {
      holder = JSON.parse(await readFile(target, 'utf8')) as { token?: unknown }
    } catch (_lockGone: unknown) {
      // The lock is already gone, or it was reclaimed and replaced.
      return
    }
    if (holder.token !== token) return
    try {
      await rm(target, { force: true })
    } catch (_lockRemoved: unknown) {
      // The holder removed the lock between the check and the removal.
    }
  }

  async function exclusive<T>(key: string, run: () => Promise<T>): Promise<T> {
    return await transactional(key, async () => {
      const token = await lock(key)
      try {
        return await run()
      } finally {
        await unlock(key, token)
      }
    })
  }

  async function writeState(key: string, state: ReservationState): Promise<void> {
    const target = statePath(key)
    await mkdir(dirname(target), { recursive: true })
    const temporary = `${target}.${randomUUID()}.tmp`
    await writeFile(temporary, `${JSON.stringify(state, undefined, 2)}\n`, 'utf8')
    await rename(temporary, target)
  }

  async function staleReasonFor(
    holder: ReservationHolder,
  ): Promise<ReservationStaleReason | undefined> {
    return await staleReasonOf(ctx, holder, { hostId, pid })
  }

  async function reclaimIfStale(key: string, state: ReservationState): Promise<ReservationState> {
    if (state.holder === undefined) return state
    const reason = await staleReasonFor(state.holder)
    if (reason === undefined) return state
    return await exclusive(key, async () => {
      const fresh = await readReservationState(options.home, key)
      if (fresh.holder === undefined) return fresh
      if (fresh.holder.generation !== state.holder?.generation) return fresh
      const stillStale = await staleReasonFor(fresh.holder)
      if (stillStale === undefined) return fresh
      const next: ReservationState = { ...fresh, holder: undefined }
      await writeState(key, next)
      return next
    })
  }

  function conflictOf(request: AcquireRequest, holder: ReservationHolder): ReservationConflict {
    return {
      at: new Date(now()).toISOString(),
      workspaceId: request.workspaceId,
      root: request.root,
      sessionId: request.sessionId ?? '',
      ...request.title === undefined ? {} : { title: request.title },
      ...request.taskId === undefined ? {} : { taskId: request.taskId },
      holder: holderFactsOf(holder),
    }
  }

  function withConflict(state: ReservationState, conflict: ReservationConflict): ReservationState {
    return { ...state, conflicts: [...state.conflicts, conflict].slice(-conflictLimit) }
  }

  async function acquire(request: AcquireRequest): Promise<AcquireOutcome> {
    const key = request.workspaceId
    return await exclusive(key, async () => {
      let state = await readReservationState(options.home, key)
      let generationBase = state.nextGeneration
      if (state.holder !== undefined) {
        generationBase = Math.max(generationBase, state.holder.generation + 1)
      }
      if (state.root === '' || state.workspaceId === undefined) {
        state = {
          ...state,
          root: state.root === '' ? request.root : state.root,
          ...state.workspaceId === undefined ? { workspaceId: request.workspaceId } : {},
        }
      }
      if (state.holder !== undefined) {
        const reason = await staleReasonFor(state.holder)
        if (reason !== undefined) state = { ...state, holder: undefined, nextGeneration: generationBase }
      }
      if (state.holder !== undefined) {
        if (request.sessionId !== undefined && request.sessionId !== ''
          && state.holder.sessionId === request.sessionId) {
          const holder: ReservationHolder = {
            ...state.holder,
            ...request.title === undefined ? {} : { title: request.title },
            ...request.sessionTitle === undefined ? {} : { sessionTitle: request.sessionTitle },
          }
          await writeState(key, { ...state, holder })
          return { acquired: true, generation: holder.generation, reentered: true }
        }
        const conflict = conflictOf(request, state.holder)
        await writeState(key, withConflict(state, conflict))
        return { acquired: false, holder: state.holder, conflict }
      }
      const generation = Math.max(generationBase, 1)
      const holder: ReservationHolder = {
        workspaceId: request.workspaceId,
        root: request.root,
        sessionId: request.sessionId ?? '',
        ...request.sessionTitle === undefined ? {} : { sessionTitle: request.sessionTitle },
        ...request.taskId === undefined ? {} : { taskId: request.taskId },
        ...request.title === undefined ? {} : { title: request.title },
        acquiredAt: new Date(now()).toISOString(),
        generation,
        hostId,
        pid,
      }
      await writeState(key, { ...state, nextGeneration: generation + 1, holder })
      return { acquired: true, generation, reentered: false }
    })
  }

  async function bindSession(request: {
    readonly workspaceId: string
    readonly generation: number
    readonly sessionId: string
    readonly sessionTitle?: string
  }): Promise<void> {
    await exclusive(request.workspaceId, async () => {
      const state = await readReservationState(options.home, request.workspaceId)
      if (state.holder === undefined || state.holder.generation !== request.generation) return
      const holder: ReservationHolder = {
        ...state.holder,
        sessionId: request.sessionId,
        ...request.sessionTitle === undefined ? {} : { sessionTitle: request.sessionTitle },
      }
      await writeState(request.workspaceId, { ...state, holder })
    })
  }

  async function bindAccess(request: AccessBindingRequest): Promise<void> {
    if (request.access === 'write' && request.generation === undefined) {
      throw /* plain-error: legacy */ new Error('workspace reservation: a write binding requires a generation')
    }
    await exclusive(request.workspaceId, async () => {
      const state = await readReservationState(options.home, request.workspaceId)
      const nextRoot = state.root === '' ? request.root : state.root
      const binding: AccessBinding = {
        sessionId: request.sessionId,
        ...request.taskId === undefined ? {} : { taskId: request.taskId },
        access: request.access,
        ...request.access === 'write' ? { generation: request.generation } : {},
        createdAt: new Date(now()).toISOString(),
      }
      const bindings = [...state.bindings.filter(existing => existing.sessionId !== request.sessionId), binding]
      await writeState(request.workspaceId, {
        ...state,
        root: nextRoot,
        workspaceId: state.workspaceId ?? request.workspaceId,
        bindings,
      })
    })
    if (request.access === 'write' && request.taskId === undefined && request.generation !== undefined) {
      const activeTurn = activeTurns.get(request.sessionId)
      if (request.wasRunning === true && request.deliveryMode !== 'interrupt') {
        taskless.set(request.sessionId, {
          workspaceId: request.workspaceId,
          generation: request.generation,
          skipEnds: 1,
          awaitingNext: true,
        })
      } else if (activeTurn !== undefined && request.wasRunning === true) {
        taskless.set(request.sessionId, {
          workspaceId: request.workspaceId,
          generation: request.generation,
          boundTurn: activeTurn,
          skipEnds: 0,
          awaitingNext: false,
        })
      } else {
        taskless.set(request.sessionId, {
          workspaceId: request.workspaceId,
          generation: request.generation,
          skipEnds: 0,
          awaitingNext: true,
        })
      }
    } else {
      taskless.delete(request.sessionId)
    }
  }

  async function releaseForTask(workspaceId: string, taskId: string, _reason: string): Promise<boolean> {
    return await exclusive(workspaceId, async () => {
      const state = await readReservationState(options.home, workspaceId)
      if (state.holder === undefined || state.holder.taskId !== taskId) return false
      await writeState(workspaceId, { ...state, holder: undefined })
      return true
    })
  }

  async function releaseForSession(
    workspaceId: string,
    sessionId: string,
    _reason: string,
    releaseOptions: { readonly removeBinding?: boolean } = {},
  ): Promise<boolean> {
    taskless.delete(sessionId)
    return await exclusive(workspaceId, async () => {
      const state = await readReservationState(options.home, workspaceId)
      const holder = state.holder?.sessionId === sessionId ? undefined : state.holder
      const bindings = releaseOptions.removeBinding === true
        ? state.bindings.filter(binding => binding.sessionId !== sessionId)
        : state.bindings
      if (holder === state.holder && bindings.length === state.bindings.length) return false
      await writeState(workspaceId, {
        ...state,
        ...holder === undefined ? { holder: undefined } : { holder },
        bindings,
      })
      return true
    })
  }

  async function releaseTaskless(sessionId: string, entry: TasklessBinding): Promise<void> {
    await exclusive(entry.workspaceId, async () => {
      const state = await readReservationState(options.home, entry.workspaceId)
      const removeHolder = state.holder !== undefined
        && state.holder.sessionId === sessionId
        && state.holder.generation === entry.generation
        && state.holder.taskId === undefined
      const bindings = state.bindings.filter(binding =>
        binding.sessionId !== sessionId
        || binding.taskId !== undefined
        || (binding.generation !== undefined && binding.generation !== entry.generation))
      if (!removeHolder && bindings.length === state.bindings.length) return
      await writeState(entry.workspaceId, {
        ...state,
        ...removeHolder ? { holder: undefined } : {},
        bindings,
      })
    })
  }

  async function sessionChain(session: Session): Promise<string[]> {
    const ids = [String(session.id)]
    const seen = new Set(ids)
    const agents = ctx.get('agents')
    let parent = session.header.parentSession
    while (parent !== undefined) {
      const id = String(parent)
      if (seen.has(id)) break
      seen.add(id)
      ids.push(id)
      parent = agents?.get(parent)?.session.header.parentSession
    }
    return ids
  }

  function refusal(
    code: string,
    text: string,
    info: Record<string, unknown> = {},
  ): ToolExecutionResult {
    return {
      content: [{ type: 'text', text }],
      isError: true,
      error: { message: text, info: { name: 'WorkspaceReservationError', code, ...info } },
    }
  }

  function reservedRefusal(root: string, holder: ReservationHolder, subject: string): ToolExecutionResult {
    const text = [
      WORKSPACE_WRITE_RESERVED,
      `workspace: ${root}`,
      `request: ${subject}`,
      renderHolder(holder),
      'Another dispatch holds the write reservation for this workspace root. Nothing was delivered or changed.',
      'Do not start another writer: report the holder and wait for its report or completion notice, stop it, or ask the user.',
    ].join('\n')
    return refusal(WORKSPACE_WRITE_RESERVED, text, {
      workspaceId: holder.workspaceId,
      holderSessionId: holder.sessionId,
      ...holder.taskId === undefined ? {} : { holderTaskId: holder.taskId },
      ...holder.title === undefined ? {} : { holderTitle: holder.title },
      holderAcquiredAt: holder.acquiredAt,
      holderGeneration: holder.generation,
    })
  }

  async function checkWrite(session: Session, toolName: string): Promise<WriteCheckResult> {
    const resolved = await resolveSessionWorkspaceKey(ctx, session)
    if (resolved === undefined) return {}
    let state = await readReservationState(options.home, resolved.key)
    state = await reclaimIfStale(resolved.key, state)
    const chain = await sessionChain(session)
    let binding: AccessBinding | undefined
    for (const id of chain) {
      binding = state.bindings.find(candidate => candidate.sessionId === id)
      if (binding !== undefined) break
    }
    if (binding !== undefined) {
      if (binding.access === 'read') {
        const text = [
          WORKSPACE_DISPATCH_READ_ONLY,
          `workspace: ${resolved.root}`,
          `session: ${String(session.id)}`,
          `tool: ${toolName}`,
          'This Session\'s dispatched work is bound read-only; write-class tools are refused.',
          'A later explicit write dispatch for this Session must acquire a write reservation before it can write.',
        ].join('\n')
        return {
          result: refusal(WORKSPACE_DISPATCH_READ_ONLY, text, {
            workspaceId: resolved.workspaceId ?? resolved.key,
            sessionId: String(session.id),
            tool: toolName,
          }),
        }
      }
      const holder = state.holder
      if (holder !== undefined
        && holder.generation === binding.generation
        && holder.sessionId === binding.sessionId) {
        return {}
      }
      const text = [
        WORKSPACE_WRITE_RESERVATION_STALE,
        `workspace: ${resolved.root}`,
        `session: ${String(session.id)}`,
        `tool: ${toolName}`,
        `binding generation: ${String(binding.generation ?? 'none')}`,
        holder === undefined ? 'current holder: none' : renderHolder(holder),
        'This write binding is no longer current. Write tools for that work are refused until a new write dispatch acquires a fresh reservation generation.',
      ].join('\n')
      return {
        result: refusal(WORKSPACE_WRITE_RESERVATION_STALE, text, {
          workspaceId: resolved.workspaceId ?? resolved.key,
          sessionId: String(session.id),
          tool: toolName,
          ...binding.generation === undefined ? {} : { bindingGeneration: binding.generation },
          ...holder === undefined ? {} : { holderSessionId: holder.sessionId, holderGeneration: holder.generation },
        }),
      }
    }
    const holder = state.holder
    if (holder !== undefined) {
      if (chain.includes(holder.sessionId) && holder.sessionId !== String(session.id)) return {}
      if (holder.sessionId === String(session.id)) {
        const text = [
          WORKSPACE_WRITE_RESERVATION_STALE,
          `workspace: ${resolved.root}`,
          `session: ${String(session.id)}`,
          `tool: ${toolName}`,
          renderHolder(holder),
          'This Session holds the reservation but has no current binding; acquire a new write dispatch before writing.',
        ].join('\n')
        return { result: refusal(WORKSPACE_WRITE_RESERVATION_STALE, text, { workspaceId: holder.workspaceId }) }
      }
      const conflict: ReservationConflict = {
        at: new Date(now()).toISOString(),
        workspaceId: resolved.workspaceId ?? holder.workspaceId,
        root: resolved.root,
        sessionId: String(session.id),
        holder: holderFactsOf(holder),
      }
      await exclusive(resolved.key, async () => {
        const fresh = await readReservationState(options.home, resolved.key)
        if (fresh.holder === undefined || fresh.holder.generation !== holder.generation) return
        await writeState(resolved.key, withConflict(fresh, conflict))
      })
      return { result: reservedRefusal(resolved.root, holder, `write tool ${toolName}`) }
    }
    return {}
  }

  async function inspect(workspaceId: string): Promise<ReservationSnapshot> {
    return await inspectReservation(ctx, options.home, workspaceId, { now, hostId, pid })
  }

  async function reclaimAllStale(): Promise<number> {
    let reclaimed = 0
    let keys: string[] = []
    try {
      keys = (await readdir(join(options.home, 'workspaces'), { withFileTypes: true }))
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
    } catch (_missing: unknown) {
      return 0
    }
    for (const key of keys) {
      try {
        const state = await readReservationState(options.home, key)
        if (state.holder === undefined) continue
        const reason = await staleReasonFor(state.holder)
        if (reason === undefined) continue
        const cleared = await exclusive(key, async () => {
          const fresh = await readReservationState(options.home, key)
          if (fresh.holder === undefined) return false
          const stillStale = await staleReasonFor(fresh.holder)
          if (stillStale === undefined) return false
          await writeState(key, { ...fresh, holder: undefined })
          return true
        })
        if (cleared) reclaimed += 1
      } catch (error: unknown) {
        ctx.logger.warn(
          'workspace-tools: could not reclaim stale write reservation %s: %s',
          key,
          error instanceof Error ? error.message : String(error),
        )
      }
    }
    return reclaimed
  }

  async function onTurnStart(sessionId: string, turn: number): Promise<void> {
    activeTurns.set(sessionId, turn)
    const entry = taskless.get(sessionId)
    if (entry === undefined || !entry.awaitingNext) return
    if (entry.skipEnds > 0) return
    entry.boundTurn = turn
    entry.awaitingNext = false
  }

  async function onTurnEnd(sessionId: string, turn: number): Promise<void> {
    if (activeTurns.get(sessionId) === turn) activeTurns.delete(sessionId)
    const entry = taskless.get(sessionId)
    if (entry === undefined) return
    if (entry.skipEnds > 0) {
      entry.skipEnds -= 1
      return
    }
    if (entry.boundTurn !== undefined) {
      if (entry.boundTurn !== turn) return
      taskless.delete(sessionId)
      await releaseTaskless(sessionId, entry)
      return
    }
    if (entry.awaitingNext) {
      taskless.delete(sessionId)
      await releaseTaskless(sessionId, entry)
    }
  }

  async function currentHolder(workspaceId: string): Promise<ReservationHolder | undefined> {
    const snapshot = await inspect(workspaceId)
    return snapshot.stale ? undefined : snapshot.holder
  }

  return {
    acquire,
    bindSession,
    bindAccess,
    releaseForTask,
    releaseForSession,
    checkWrite,
    inspect,
    reclaimAllStale,
    onTurnStart,
    onTurnEnd,
    currentHolder,
  }
}

/**
 * Evaluate whether a recorded holder is stale.
 *
 * A holder is live while its process is alive, its target Session is not
 * archived or missing from its registered workspace, and its bound task is
 * still open. Waiting for the user or review is open, so it is not stale.
 * @param ctx - context carrying the store and workspace registry.
 * @param holder - recorded holder.
 * @param identity - host identity and clock.
 * @returns the stale reason, or undefined when the holder is live.
 */
export async function staleReasonOf(
  ctx: Context,
  holder: ReservationHolder,
  identity: { readonly hostId?: string; readonly pid?: number } = {},
): Promise<ReservationStaleReason | undefined> {
  const hostId = identity.hostId ?? PROCESS_HOST_ID
  const pid = identity.pid ?? process.pid
  if (!(holder.hostId === hostId && holder.pid === pid)) {
    if (!processAlive(holder.pid) || (holder.pid === pid && holder.hostId !== hostId)) return 'owner_gone'
  }
  if (holder.sessionId !== '') {
    const workspace = ctx.get('workspaceRegistry')?.list().find(candidate => String(candidate.id) === holder.workspaceId)
    const archived = ctx.get('workspaceRegistry')?.archivedSessionIds ?? []
    if (archived.some(id => String(id) === holder.sessionId)) return 'session_archived'
    if (workspace !== undefined) {
      if (!workspace.sessionIds.some(id => String(id) === holder.sessionId)) return 'session_missing'
    }
  }
  if (holder.taskId !== undefined && holder.workspaceId !== '') {
    const stored = await readTask(ctx, holder.workspaceId, holder.taskId)
    if (stored === undefined) return 'task_missing'
    if (stored.task.status === 'done' || stored.task.status === 'cancelled') return 'task_terminal'
  }
  return undefined
}

function corruptReservation(path: string, reason: string): WorkspaceRecordError {
  return new WorkspaceRecordError(
    `workspace write reservation: ${path} ${reason}. A corrupt reservation is not treated as free: inspect it and delete the file if no write is running.`,
    'WORKSPACE_RECORD_CORRUPT',
  )
}

function processAlive(target: number): boolean {
  try {
    process.kill(target, 0)
    return true
  } catch (error: unknown) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolveSleep) => {
    setTimeout(resolveSleep, ms)
  })
}

declare module '@deepseek-ai/cordis' {
  /** The dispatch write reservation guard provided by the workspace toolset. */
  interface Context {
    workspaceWriteReservations: WorkspaceWriteReservations
  }
}

/**
 * Mount the write reservation guard on a plugin context: provide the service,
 * reclaim stale holders at startup, and wire Session turn and disposal events.
 * @param ctx - plugin context.
 * @param options - home, clock, identity, lock windows, and conflict bound.
 * @returns the mounted guard.
 */
export function mountWriteReservations(
  ctx: Context,
  options: WriteReservationOptions,
): WorkspaceWriteReservations {
  const guard = createWriteReservationGuard(ctx, options)
  ctx.provide('workspaceWriteReservations', guard)
  void guard.reclaimAllStale().catch((error: unknown) => {
    ctx.logger.warn(
      'workspace-tools: startup write reservation reclaim failed: %s',
      error instanceof Error ? error.message : String(error),
    )
  })
  ctx.on('session/event', (session: Session, event: SessionEvent): void => {
    const sessionId = String(session.id)
    if (event.type === 'turn/start') {
      void guard.onTurnStart(sessionId, event.data.turn).catch((error: unknown) => {
        ctx.logger.warn('workspace-tools: write reservation turn start for %s failed: %s', sessionId, String(error))
      })
      return
    }
    if (event.type !== 'turn/end') return
    void guard.onTurnEnd(sessionId, event.data.turn).catch((error: unknown) => {
      ctx.logger.warn('workspace-tools: write reservation turn end for %s failed: %s', sessionId, String(error))
    })
  }, { global: true })
  ctx.on('agent/disposed', ({ agent }) => {
    void (async () => {
      const resolved = await resolveSessionWorkspaceKey(ctx, agent.session)
      if (resolved === undefined) return
      await guard.releaseForSession(
        resolved.workspaceId ?? resolved.key,
        String(agent.session.id),
        'session disposed',
      )
    })().catch((error: unknown) => {
      ctx.logger.warn(
        'workspace-tools: write reservation release after disposing %s failed: %s',
        String(agent.session.id),
        error instanceof Error ? error.message : String(error),
      )
    })
  })
  return guard
}
