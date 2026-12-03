/**
 * Validate the tree a pull request produces once merged with its base branch: the version
 * synchronization of the released manifests, the install, the version directories of added upgrade
 * guides, and the Host and Client builds.
 *
 * The `Policy / Pre-Merge Check` job runs this file with `node`, and knows nothing else about the
 * merged tree, so what that tree needs changes here without touching the check. The file runs under
 * plain Node and spawns its steps itself, so no dependency is installed before it starts.
 */

import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

/** One command of the check. */
export interface PreMergeStep {
  /** Short name for the log. */
  readonly name: string
  readonly command: string
  readonly args: readonly string[]
}

/**
 * The steps that check the merged tree, in order. The versions come first because reading the
 * manifests needs no install, so a mistyped release stops the check before anything is built.
 * The upgrade-guide step compares with the base-branch commit the job merged, so a release published
 * after the pull request was written rejects its stale guides. That commit is part of the job's
 * contract: without it the check reports a failure instead of dropping the step.
 * @param root - Repository root.
 * @param base - Validated base-branch commit merged into the pull request.
 * @returns Steps in run order.
 */
export function preMergeSteps(root: string, base: string): PreMergeStep[] {
  return [
    { name: 'versions', command: process.execPath, args: [join(root, 'scripts', 'verify-version-sync.ts'), root] },
    { name: 'install', command: 'pnpm', args: ['install', '--frozen-lockfile'] },
    { name: 'upgrade guides', command: 'pnpm', args: ['run', 'verify-upgrade-guides', '--base', base] },
    { name: 'host contracts', command: 'pnpm', args: ['exec', 'tsx', 'scripts/compile-referenced-projects.ts', 'host-contracts'] },
    { name: 'client', command: 'pnpm', args: ['exec', 'tsx', 'scripts/compile-referenced-projects.ts', 'client'] },
  ]
}

/** How the job that runs this file reacts to a failure. */
export type CheckMode = 'off' | 'report' | 'block'

/** What a failure prints and the exit code it leaves. */
export interface FailureDecision {
  readonly line: string
  readonly exitCode: number
}

/**
 * Read the base-branch commit the job merged.
 *
 * The upgrade-guide step cannot run without it, and omitting that step would leave an
 * incompatible release green, so the job contract is enforced here rather than by a
 * conditional step list.
 * @param value - The `BASE_SHA` value, when the environment provides one.
 * @returns The commit.
 * @throws If the value is absent or is not a full commit id.
 */
export function preMergeBase(value: string | undefined): string {
  if (value === undefined || !/^[0-9a-f]{40}$/i.test(value)) {
    throw new Error(`pre-merge-check: BASE_SHA must be the 40-hex base-branch commit the job merged, got ${JSON.stringify(value ?? null)}`)
  }
  return value
}

/**
 * Read the job's mode. The check owns its own mode handling, so the workflow only calls it.
 * @param value - The `CHECK_MODE` value, when the environment provides one.
 * @returns The mode. An unset value is the workflow's documented default, `report`; any
 *   other value must name a real mode, so a misspelled variable cannot turn blocking into
 *   reporting.
 * @throws If the value is set to anything other than a mode.
 */
export function checkMode(value: string | undefined): CheckMode {
  if (value === undefined || value === '') return 'report'
  if (value === 'off' || value === 'report' || value === 'block') return value
  throw new Error(`pre-merge-check: CHECK_MODE must be off, report, or block, got ${JSON.stringify(value)}`)
}

/**
 * Decide how a failed tree is reported, so `report` annotates and passes while `block` fails the job.
 * @param mode - Mode of the job.
 * @param reason - Why the tree failed.
 * @returns The annotation and exit code for that mode.
 */
export function failureDecision(mode: CheckMode, reason: string): FailureDecision {
  const summary = `the merged tree fails its pre-merge check: ${reason}`
  if (mode === 'block') return { line: `::error title=Pre-Merge Check::${summary}`, exitCode: 1 }
  if (mode === 'report') return { line: `::warning title=Pre-Merge Check::${summary}`, exitCode: 0 }
  return { line: `pre-merge-check: ${summary}`, exitCode: 0 }
}

/** Options of the check. */
export interface PreMergeOptions {
  /** Sink for the check's own lines. */
  readonly report?: (line: string) => void
  /** Steps to run; the repository's own steps when absent. */
  readonly steps?: readonly PreMergeStep[]
}

/** What the check decided. */
export interface PreMergeOutcome {
  readonly ok: boolean
  /** Why the tree failed, when it did. */
  readonly reason?: string
}

/**
 * Run one step with the caller's terminal, so its output reaches the job log as it arrives.
 * @param step - Step to run.
 * @param root - Working directory.
 * @returns Why the step failed, or `undefined` when it succeeded.
 */
function run(step: PreMergeStep, root: string): Promise<string | undefined> {
  return new Promise((settle) => {
    const child = spawn(step.command, [...step.args], { cwd: root, stdio: 'inherit' })
    child.once('error', (error: Error) => {
      settle(`cannot run ${step.command}: ${error.message}`)
    })
    child.once('close', (code) => {
      settle(code === 0 ? undefined : `the ${step.name} step failed`)
    })
  })
}

/**
 * Run every step of the merged tree in order, stopping at the first failure.
 * @param root - Repository root.
 * @param options - Sink for the check's own lines, and the steps to run.
 * @returns Whether the tree passed, with the reason when it did not.
 */
export async function preMergeCheck(root: string, options: PreMergeOptions = {}): Promise<PreMergeOutcome> {
  const report = options.report ?? ((line: string): void => {
    process.stdout.write(`${line}\n`)
  })
  for (const step of options.steps ?? preMergeSteps(root)) {
    report(`pre-merge-check: running ${step.name}`)
    const failure = await run(step, root)
    if (failure !== undefined) return { ok: false, reason: failure }
  }
  return { ok: true }
}

const invokedPath = process.argv[1]
const isMain = invokedPath !== undefined && import.meta.url === pathToFileURL(resolve(invokedPath)).href
if (isMain) {
  const root = resolve(import.meta.dirname, '..')
  let mode: CheckMode
  try {
    mode = checkMode(process.env.CHECK_MODE)
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
    throw error
  }
  let outcome: PreMergeOutcome
  try {
    outcome = await preMergeCheck(root, { steps: preMergeSteps(root, preMergeBase(process.env.BASE_SHA)) })
  } catch (error) {
    outcome = { ok: false, reason: error instanceof Error ? error.message : String(error) }
  }
  if (outcome.ok) {
    process.stdout.write('pre-merge-check: passed\n')
  } else {
    const decision = failureDecision(mode, outcome.reason ?? 'unknown reason')
    ;(decision.exitCode === 0 ? process.stdout : process.stderr).write(`${decision.line}\n`)
    process.exitCode = decision.exitCode
  }
}
