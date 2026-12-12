/**
 * Run a child process on the stdio it inherits. The coverage-exempt lane and the
 * web snapshot lane spawn Vitest this way, and both must turn a signalled exit
 * into a failure: a lane killed by a signal reports the signal, not a green run.
 */
import { spawn } from 'node:child_process'

/**
 * Run a command with inherited stdio.
 * @param command - executable to spawn.
 * @param args - arguments passed to it unchanged.
 * @param label - lane name reported when the child dies from a signal.
 * @returns the child's exit status, or 1 when it was terminated by a signal.
 */
export function runInherited(command: string, args: readonly string[], label: string): Promise<number> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { stdio: 'inherit' })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (signal !== null) {
        console.error(`${label} terminated by ${signal}`)
        resolveRun(1)
        return
      }
      resolveRun(code ?? 1)
    })
  })
}
