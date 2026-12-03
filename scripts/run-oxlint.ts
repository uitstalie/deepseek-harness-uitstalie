import { spawnSync } from 'node:child_process'
import { availableParallelism } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defaultParallelism } from './parallelism.ts'

const oxlintCli = fileURLToPath(new URL('../node_modules/oxlint/bin/oxlint', import.meta.url))
const MAX_CAPTURED_OUTPUT_BYTES = 64 * 1024 * 1024
/** Fix passes allowed for the overlapping JS-plugin fixes that do not converge in one sweep. */
const MAX_FIX_PASSES = 2
const FIX_FLAGS = new Set(['--fix', '--fix-dangerously', '--fix-suggestions'])

function isFixInvocation(args: readonly string[]): boolean {
  return args.some(arg => FIX_FLAGS.has(arg))
}

function hasOutputFormat(args: readonly string[]): boolean {
  return args.some(arg =>
    arg === '-f'
    || arg.startsWith('-f=')
    || arg === '--format'
    || arg.startsWith('--format='))
}

/** Complete Oxlint child-process arguments and environment. */
export interface OxlintInvocation {
  readonly args: readonly string[]
  readonly env: NodeJS.ProcessEnv
}

/** Settled Oxlint child process, reduced to what the runner reports. */
export interface OxlintChildResult {
  readonly error?: Error
  readonly signal: NodeJS.Signals | null
  readonly status: number | null
}

/** Spawn one Oxlint child: `inherit` streams both pipes, `pipe` buffers them. */
export type OxlintSpawn = (args: readonly string[], env: NodeJS.ProcessEnv, stdio: 'inherit' | 'pipe') => OxlintChildResult

function spawnOxlint(args: readonly string[], env: NodeJS.ProcessEnv, stdio: 'inherit' | 'pipe'): OxlintChildResult {
  const result = stdio === 'inherit'
    ? spawnSync(process.execPath, [oxlintCli, ...args], { env, stdio: 'inherit' })
    : spawnSync(process.execPath, [oxlintCli, ...args], { encoding: 'utf8', env, maxBuffer: MAX_CAPTURED_OUTPUT_BYTES })
  return {
    ...(result.error === undefined ? {} : { error: result.error }),
    signal: result.signal,
    status: result.status,
  }
}

/**
 * Apply the repository worker bound to both Oxlint backends.
 * `DSH_OXLINT_THREADS` selects the bound; without it, CI keeps Oxlint's own default and other runs use the
 * [local worker budget](./parallelism.ts). A caller's own `--threads` without `DSH_OXLINT_THREADS` passes through.
 * @param args - Oxlint CLI arguments requested by the caller.
 * @param env - Environment inherited by the Oxlint process.
 * @param cpus - CPU count Node reports for this process.
 * @returns the complete CLI arguments and child environment.
 */
export function resolveOxlintInvocation(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  cpus: number = availableParallelism(),
): OxlintInvocation {
  const resolvedArgs = [...args]
  if (env.CI === 'true' && !hasOutputFormat(args)) resolvedArgs.push('--format=default')
  const raw = env.DSH_OXLINT_THREADS
  const explicit = raw !== undefined && raw !== ''
  if (explicit) {
    const parsed = Number.parseInt(raw, 10)
    if (!Number.isSafeInteger(parsed) || parsed < 1 || String(parsed) !== raw) {
      throw new Error(`run-oxlint: DSH_OXLINT_THREADS must be a positive integer, got ${JSON.stringify(raw)}.`)
    }
  }
  if (args.some(arg => arg === '--threads' || arg.startsWith('--threads='))) {
    if (explicit) throw new Error('run-oxlint: use DSH_OXLINT_THREADS instead of passing --threads directly.')
    return { args: resolvedArgs, env: { ...env } }
  }
  if (!explicit && env.CI === 'true') return { args: resolvedArgs, env: { ...env } }
  const threads = explicit ? raw : String(defaultParallelism(env, cpus))
  return {
    args: [...resolvedArgs, `--threads=${threads}`],
    env: { ...env, GOMAXPROCS: threads },
  }
}

/**
 * Run Oxlint with a fixed order: apply the bounded fix passes, then report.
 *
 * Overlapping staged stylistic fixes need up to two fix passes; the last pass
 * may itself expose one more fixable diagnostic. After the fix budget, the
 * report invocation carries no fix flag, so the diagnostics and the exit code
 * describe the fixed tree instead of being replaced by another rewrite. A fix
 * that still does not converge therefore shows up as a reported diagnostic.
 * @param invocation - resolved arguments and child environment.
 * @param spawn - child launcher; tests substitute a recorder.
 * @returns the settled report child, or a fix child that was killed.
 */
export function runFixThenReport(
  invocation: OxlintInvocation,
  spawn: OxlintSpawn = spawnOxlint,
): OxlintChildResult {
  if (!isFixInvocation(invocation.args)) return spawn(invocation.args, invocation.env, 'inherit')

  for (let pass = 0; pass < MAX_FIX_PASSES; pass += 1) {
    const fix = spawn(invocation.args, invocation.env, 'pipe')
    if (fix.error !== undefined) throw fix.error
    if (fix.signal !== null) return fix
    if (fix.status === 0) break
  }

  const reportArgs = invocation.args.filter(arg => !FIX_FLAGS.has(arg))
  const report = spawn(reportArgs, invocation.env, 'inherit')
  if (report.error !== undefined) throw report.error
  return report
}

function main(): void {
  const invocation = resolveOxlintInvocation(process.argv.slice(2), process.env)
  const result = runFixThenReport(invocation)
  if (result.signal !== null) {
    process.kill(process.pid, result.signal)
    return
  }
  process.exitCode = result.status ?? 1
}

const entrypoint = process.argv[1]
if (entrypoint !== undefined && resolve(entrypoint) === fileURLToPath(import.meta.url)) main()
