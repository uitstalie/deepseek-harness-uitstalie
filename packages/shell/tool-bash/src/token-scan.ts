/**
 * Exact-token descendant cleanup for background jobs.
 *
 * A background shell job exports `DSH_SESSION_TOKEN=<sessionId>/<generation>`
 * into its environment; a descendant that leaves the managed process group
 * (for example through `setsid`) still inherits that variable. When the job is
 * cancelled, processes whose environment carries the exact token are
 * terminated so the escaped descendant cannot outlive the job.
 * @module @deepseek-ai/dsh-tool-bash/token-scan
 */

import { readdir, readFile } from 'node:fs/promises'

/** Environment variable carrying the owning Session and generation of a shell command. */
export const SESSION_TOKEN_ENV = 'DSH_SESSION_TOKEN'

/**
 * Whether one pid still exists.
 * @param pid - process id.
 * @returns true when the process is present.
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
 * Wait until pids exit or the grace bound passes.
 * @param pids - processes to wait for.
 * @param graceMs - wait bound.
 */
async function waitForExit(pids: readonly number[], graceMs: number): Promise<void> {
  const deadline = Date.now() + Math.max(graceMs, 0)
  while (Date.now() < deadline) {
    if (!pids.some(alive)) return
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, Math.min(25, Math.max(1, deadline - Date.now())))
      timer.unref?.()
    })
  }
}

/**
 * Terminate every process whose environment carries the exact Session token.
 * @param token - exact `DSH_SESSION_TOKEN` value (`<sessionId>/<generation>`).
 * @param graceMs - grace period between SIGTERM and SIGKILL.
 * @returns pids reached, and whether the platform scan was unsupported with its reason.
 */
export async function terminateExactTokenProcesses(
  token: string,
  graceMs: number,
): Promise<{ readonly supported: boolean; readonly pids: readonly number[]; readonly reason?: string }> {
  if (process.platform !== 'linux') {
    return { supported: false, pids: [], reason: `/proc process-environment scan is unavailable on ${process.platform}` }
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
    let bytes: Buffer | undefined
    try {
      bytes = await readFile(`/proc/${entry}/environ`)
    } catch (_unreadableProcess) {
      // A process that exited between listing and reading is not a survivor.
    }
    if (bytes !== undefined && bytes.toString('utf8').split('\0').includes(expected)) pids.push(pid)
  }
  pids.sort((left, right) => left - right)
  for (const pid of pids) {
    try { process.kill(pid, 'SIGTERM') } catch (_missingProcess) { /* already exited */ }
  }
  await waitForExit(pids, graceMs)
  for (const pid of pids) {
    if (alive(pid)) {
      try { process.kill(pid, 'SIGKILL') } catch (_missingProcess) { /* already exited */ }
    }
  }
  if (pids.length > 0) await waitForExit(pids, Math.min(graceMs, 200))
  return { supported: true, pids }
}
