/**
 * Process-token scan used by `workspace_sessions stop --scope all` to reach
 * processes that left the host's managed process range (for example a shell
 * command that called `setsid`).
 *
 * Host-managed shell executions carry `DSH_SESSION_TOKEN=<sessionId>/<generation>`
 * in their environment; descendants inherit it. Linux exposes the environment
 * through `/proc/<pid>/environ`. Other platforms have no portable per-process
 * environment scan, so the scan reports itself unsupported and callers record
 * that fact instead of pretending the process list is empty.
 * @module @deepseek-ai/dsh-workspace-tools/process-scan
 */

import { readdir, readFile } from 'node:fs/promises'

/** Environment variable carrying the owning Session and generation of a shell command. */
export const SESSION_TOKEN_ENV = 'DSH_SESSION_TOKEN'

/** How a token is matched against a process environment entry. */
export type TokenMatchMode = 'prefix' | 'exact'

/** One result of scanning for processes whose environment carries a Session token. */
export interface TokenScan {
  /** Whether this platform can scan process environments. */
  readonly supported: boolean
  /** Pids whose environment carries the requested token. */
  readonly pids: readonly number[]
  /** Why the scan is unsupported, when it is. */
  readonly reason?: string
}

/** One process reached by token scan and its termination outcome. */
export interface TerminatedProcess {
  /** Process id. */
  readonly pid: number
  /** Bounded command line read before the signal, when readable. */
  readonly label?: string
  /** `terminated` after SIGTERM, `killed` after SIGKILL, `survived` when still present. */
  readonly outcome: 'terminated' | 'killed' | 'survived'
}

/** Result of terminating every process that carries a token. */
export interface TokenTermination extends TokenScan {
  /** Processes reached and their outcome, in pid order. */
  readonly processes: readonly TerminatedProcess[]
}

/**
 * Whether `/proc` is available on this platform.
 * @returns true only where `/proc/<pid>/environ` is a supported interface.
 */
function procSupported(): boolean {
  return process.platform === 'linux'
}

/**
 * Read the environment entries of one process.
 * @param pid - process whose environment is read.
 * @returns the NUL-split entries, or undefined when the process vanished or is unreadable.
 */
async function readEnviron(pid: number): Promise<string[] | undefined> {
  try {
    const bytes = await readFile(`/proc/${String(pid)}/environ`)
    return bytes.toString('utf8').split('\0').filter(entry => entry.length > 0)
  } catch (_unreadableProcess) {
    // A process that exited between readdir and read, or belongs to another user, is
    // simply not part of this scan; the caller iterates every pid defensively.
    return undefined
  }
}

/**
 * Read the bounded command line of one process for a report label.
 * @param pid - process whose command line is read.
 * @returns one line, or undefined when unreadable.
 */
async function readCommandLine(pid: number): Promise<string | undefined> {
  try {
    const bytes = await readFile(`/proc/${String(pid)}/cmdline`)
    const line = bytes.toString('utf8').split('\0').filter(part => part.length > 0).join(' ').trim()
    if (line.length === 0) return undefined
    return line.length > 200 ? `${line.slice(0, 199)}…` : line
  } catch (_unreadableCommandLine) {
    return undefined
  }
}

/**
 * Find every process whose environment carries a Session token.
 * @param token - `DSH_SESSION_TOKEN` value, or its prefix such as `<sessionId>/`.
 * @param mode - `prefix` matches every generation of one Session; `exact` matches one value.
 * @returns the scan facts, including whether the platform supports it.
 */
export async function scanTokenProcesses(token: string, mode: TokenMatchMode): Promise<TokenScan> {
  if (!procSupported()) {
    return {
      supported: false,
      pids: [],
      reason: `/proc process-environment scan is unavailable on ${process.platform}`,
    }
  }
  let entries: string[]
  try {
    entries = await readdir('/proc')
  } catch (error: unknown) {
    return {
      supported: false,
      pids: [],
      reason: `/proc could not be listed: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
  const expected = `${SESSION_TOKEN_ENV}=${token}`
  const pids: number[] = []
  for (const entry of entries) {
    if (!/^\d+$/u.test(entry)) continue
    const pid = Number(entry)
    if (pid === process.pid) continue
    const environ = await readEnviron(pid)
    if (environ === undefined) continue
    const matched = environ.some(line => mode === 'exact' ? line === expected : line.startsWith(expected))
    if (matched) pids.push(pid)
  }
  pids.sort((left, right) => left - right)
  return { supported: true, pids }
}

/**
 * Whether one pid still exists.
 * @param pid - process id to probe.
 * @returns true when the process is present (including a zombie).
 */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (_missingProcess) {
    return false
  }
}

/**
 * Send one signal to a pid, treating an already-exited process as success.
 * @param pid - target process.
 * @param signal - POSIX signal to deliver.
 */
function signalPid(pid: number, signal: 'SIGTERM' | 'SIGKILL'): void {
  try {
    process.kill(pid, signal)
  } catch (_missingProcess) {
    // The process exited between the probe and the signal, which is the intended outcome.
  }
}

/**
 * Wait for a short grace period while any of the pids remain alive.
 * @param pids - processes to wait for.
 * @param timeoutMs - grace period bound.
 */
async function waitForExit(pids: readonly number[], timeoutMs: number): Promise<void> {
  const deadline = Date.now() + Math.max(timeoutMs, 0)
  while (Date.now() < deadline) {
    if (!pids.some(alive)) return
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, Math.min(25, Math.max(1, deadline - Date.now())))
      timer.unref()
    })
  }
}

/**
 * Terminate every process carrying a token: SIGTERM first, then SIGKILL for survivors.
 * @param token - `DSH_SESSION_TOKEN` value, or its prefix such as `<sessionId>/`.
 * @param mode - `prefix` matches every generation of one Session; `exact` matches one value.
 * @param graceMs - grace period between SIGTERM and SIGKILL.
 * @returns the scan plus each reached process's outcome.
 */
export async function terminateTokenProcesses(
  token: string,
  mode: TokenMatchMode,
  graceMs: number,
): Promise<TokenTermination> {
  const scan = await scanTokenProcesses(token, mode)
  if (!scan.supported || scan.pids.length === 0) return { ...scan, processes: [] }
  const labels = new Map<number, string | undefined>()
  for (const pid of scan.pids) labels.set(pid, await readCommandLine(pid))
  for (const pid of scan.pids) signalPid(pid, 'SIGTERM')
  await waitForExit(scan.pids, graceMs)
  const terminated: TerminatedProcess[] = []
  for (const pid of scan.pids) {
    if (!alive(pid)) {
      terminated.push({
        pid,
        ...labels.get(pid) === undefined ? {} : { label: labels.get(pid) as string },
        outcome: 'terminated',
      })
      continue
    }
    signalPid(pid, 'SIGKILL')
  }
  const survivors = scan.pids.filter(alive)
  if (survivors.length > 0) await waitForExit(survivors, Math.min(graceMs, 200))
  for (const pid of scan.pids) {
    if (terminated.some(entry => entry.pid === pid)) continue
    terminated.push({
      pid,
      ...labels.get(pid) === undefined ? {} : { label: labels.get(pid) as string },
      outcome: alive(pid) ? 'survived' : 'killed',
    })
  }
  return { ...scan, processes: terminated.sort((left, right) => left.pid - right.pid) }
}
