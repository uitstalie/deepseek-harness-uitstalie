import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  checkMode,
  failureDecision,
  preMergeBase,
  preMergeCheck,
  preMergeSteps,
  type PreMergeStep,
} from './pre-merge-check.ts'

const BASE = 'b'.repeat(40)

/**
 * Run the gate exactly as the workflow does, under plain Node.
 * @param env - Environment additions; the inherited one is dropped.
 * @returns The exit status and both streams.
 */
function runGate(env: Readonly<Record<string, string>>): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [join(import.meta.dirname, 'pre-merge-check.ts')], {
    env: { PATH: process.env.PATH, ...env },
    encoding: 'utf8',
  })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

/**
 * Steps that exit with the given codes, so the check runs without pnpm.
 * @param codes - Exit code of each step, in order.
 * @returns The steps.
 */
function steps(codes: readonly number[]): PreMergeStep[] {
  return codes.map((code, index) => ({ name: `step-${index}`, command: process.execPath, args: ['-e', `process.exit(${code})`] }))
}

describe('pre-merge check', () => {
  it('runs every step in order and passes when they all succeed', async () => {
    const lines: string[] = []
    const outcome = await preMergeCheck(process.cwd(), { steps: steps([0, 0, 0]), report: line => void lines.push(line) })
    expect(outcome).toEqual({ ok: true })
    expect(lines).toEqual(['pre-merge-check: running step-0', 'pre-merge-check: running step-1', 'pre-merge-check: running step-2'])
  })

  it('stops at the first step that fails', async () => {
    const lines: string[] = []
    const outcome = await preMergeCheck(process.cwd(), { steps: steps([1, 0]), report: line => void lines.push(line) })
    expect(outcome).toEqual({ ok: false, reason: 'the step-0 step failed' })
    expect(lines).not.toContain('pre-merge-check: running step-1')
  })

  it('reports a command that cannot start', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-pre-merge-'))
    try {
      const outcome = await preMergeCheck(root, {
        steps: [{ name: 'missing', command: join(root, 'no-such-command'), args: [] }],
        report: () => {},
      })
      expect(outcome.ok).toBe(false)
      expect(outcome.reason).toContain('cannot run')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('checks the versions before it installs, and installs before the upgrade guides, which need the merged base commit, and the builds', () => {
    const steps = preMergeSteps('/repo', BASE)
    expect(steps.map(step => step.name)).toEqual(['versions', 'install', 'upgrade guides', 'host contracts', 'client'])
    expect(steps[0]).toEqual({ name: 'versions', command: process.execPath, args: [join('/repo', 'scripts', 'verify-version-sync.ts'), '/repo'] })
    expect(steps[1]).toEqual({ name: 'install', command: 'pnpm', args: ['install', '--frozen-lockfile'] })
    expect(steps[2]?.args).toEqual(['run', 'verify-upgrade-guides', '--base', BASE])
    expect(steps[4]?.args).toEqual(['exec', 'tsx', 'scripts/compile-referenced-projects.ts', 'client'])
  })

  it('annotates a failure as a warning and passes in report mode', () => {
    expect(checkMode('report')).toBe('report')
    expect(checkMode('block')).toBe('block')
    expect(checkMode('off')).toBe('off')
    expect(checkMode(undefined)).toBe('report')
    expect(checkMode('')).toBe('report')
    expect(failureDecision('report', 'the install step failed')).toEqual({
      line: '::warning title=Pre-Merge Check::the merged tree fails its pre-merge check: the install step failed',
      exitCode: 0,
    })
    expect(failureDecision('block', 'the install step failed')).toEqual({
      line: '::error title=Pre-Merge Check::the merged tree fails its pre-merge check: the install step failed',
      exitCode: 1,
    })
    expect(failureDecision('off', 'the client step failed').exitCode).toBe(0)
  })

  it('rejects an unknown mode instead of downgrading it to report', () => {
    expect(() => checkMode('blockk')).toThrow(/CHECK_MODE must be off, report, or block/)
    expect(() => checkMode(' true')).toThrow(/CHECK_MODE must be off, report, or block/)
  })

  it('rejects a missing or malformed base commit instead of dropping the upgrade-guide step', () => {
    expect(preMergeBase(BASE)).toBe(BASE)
    expect(() => preMergeBase(undefined)).toThrow(/BASE_SHA must be the 40-hex base-branch commit/)
    expect(() => preMergeBase('')).toThrow(/BASE_SHA must be the 40-hex base-branch commit/)
    expect(() => preMergeBase('abc123')).toThrow(/BASE_SHA must be the 40-hex base-branch commit/)
    expect(preMergeSteps('/repo', BASE).map(step => step.name)).toContain('upgrade guides')
  })

  it('exits non-zero when the job passes an unknown mode', () => {
    const outcome = runGate({ CHECK_MODE: 'blockk', BASE_SHA: BASE })
    expect(outcome.status).toBe(1)
    expect(outcome.stderr).toContain('CHECK_MODE must be off, report, or block')
  })

  it('fails the blocking job when BASE_SHA is absent instead of skipping the upgrade guides', () => {
    const outcome = runGate({ CHECK_MODE: 'block' })
    expect(outcome.status).toBe(1)
    expect(outcome.stderr).toContain('BASE_SHA must be the 40-hex base-branch commit')
  })

  it('reports a missing BASE_SHA as a workflow warning in report mode', () => {
    const outcome = runGate({ CHECK_MODE: 'report' })
    expect(outcome.status).toBe(0)
    expect(outcome.stdout).toContain('::warning title=Pre-Merge Check::')
    expect(outcome.stdout).toContain('BASE_SHA must be the 40-hex base-branch commit')
  })
})
