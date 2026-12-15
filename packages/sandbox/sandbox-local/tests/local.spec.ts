/**
 * LocalSandboxProvider tests. No real runner is assumed to exist on the test
 * host: `runnerCommand` injects deterministic runner argvs, and `internals`
 * injects probe verdicts plus fake Landlock launcher / `sandbox-exec`
 * scripts, so profile dialects, ladder selection, verdict caching,
 * probe-report parsing, per-rung denial signatures, and fail-closed behavior
 * are all exercised through the real `confine()` path.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { LAUNCHER_FAILURE_EXIT } from '@deepseek-ai/node-addon-system/landlock-run'
import { SANDBOX_UNAVAILABLE, SandboxPreparationError, SandboxUnavailableError } from '@deepseek-ai/dsh-sandbox'
import type { SandboxPolicy } from '@deepseek-ai/dsh-sandbox'
import {
  LocalSandboxProvider,
} from '@deepseek-ai/dsh-sandbox-local'
import type { Config } from '@deepseek-ai/dsh-sandbox-local'
import { bwrapProfileArgs } from '@deepseek-ai/dsh-util-bwrap'
import { landlockProfileArgs, seatbeltProfileArgs } from '../src/profiles.ts'

const RO: SandboxPolicy = { mode: 'read-only', workspaceRoot: '/ws' }
const WW: SandboxPolicy = { mode: 'workspace-write', workspaceRoot: '/ws' }

/** Every temp dir created by this file (fake launchers and runner entries), removed after each test. */
const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function setup(config: Config = {}, internals: LocalSandboxProvider['internals'] = {}) {
  const ctx = new Context()
  await ctx.plugin(LocalSandboxProvider, config)
  const sandbox = ctx.sandbox as LocalSandboxProvider
  sandbox.internals = internals
  return { ctx, sandbox }
}

/**
 * A path inside a fresh temp dir where no file is written: an absent built
 * runner entry, i.e. the missing-build state `build:artifacts` would repair.
 * Without it the resolution depends on whether the checkout has been built,
 * which emits `sandbox-windows-acl/lib/runner.js`.
 */
function absentRunnerEntry(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-absent-acl-entry-'))
  tempDirs.push(dir)
  return join(dir, 'runner.js')
}

/** The package's TypeScript runner entry, loaded through tsx by the source test hook. */
function sourceRunnerEntry(): string {
  return fileURLToPath(new URL('../../sandbox-windows-acl/src/runner.ts', import.meta.url))
}

/** Write an executable fake `landlock-run` that answers `--probe` with `report`. */
function fakeLauncher(report = 'landlock: fully enforced'): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-fake-landlock-'))
  tempDirs.push(dir)
  const launcher = join(dir, 'landlock-run')
  writeFileSync(launcher, `#!/bin/sh\nif [ "$1" = "--probe" ]; then echo "${report}"; exit 0; fi\nexit ${LAUNCHER_FAILURE_EXIT}\n`, { mode: 0o755 })
  return launcher
}

/** Write an executable fake `sandbox-exec` that exits `status` for any invocation. */
function fakeSeatbeltExec(status: number): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-fake-seatbelt-'))
  tempDirs.push(dir)
  const exec = join(dir, 'sandbox-exec')
  writeFileSync(exec, `#!/bin/sh\nexit ${status}\n`, { mode: 0o755 })
  return exec
}

/** The seatbelt read-only profile — every seatbelt profile starts with these forms. */
const SEATBELT_RO_PROFILE = '(version 1) (allow default) (deny file-write*) (allow file-write* (literal "/dev/null"))'

describe('profile dialects', () => {
  it('landlock read-only: readable tree plus a writable /dev/null, nothing else', () => {
    // /dev/null specifically, NOT /dev: a whole-/dev grant would let confined
    // commands write real host paths beneath it (/dev/shm) under read-only.
    expect(landlockProfileArgs(RO)).toEqual(['--ro', '/', '--rw', '/dev/null'])
  })

  it('home-write profiles: bwrap binds home/workspace and ro-binds exclusions; Landlock refuses them; Seatbelt denies them', () => {
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-home-')))
    const ws = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-ws-')))
    const temp = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-temp-')))
    const secret = join(home, '.ssh')
    mkdirSync(secret)
    tempDirs.push(home, ws, temp)
    const policy = {
      mode: 'home-write' as const,
      workspaceRoot: ws,
      homeWriteRoots: [home],
      homeWriteTempRoots: [temp],
      excludePaths: [secret],
    }
    expect(bwrapProfileArgs(policy)).toEqual([
      '--ro-bind', '/', '/', '--dev', '/dev', '--unshare-pid', '--proc', '/proc', '--die-with-parent',
      '--bind', home, home, '--bind', ws, ws, '--bind', temp, temp,
      '--ro-bind', realpathSync.native(secret), realpathSync.native(secret),
    ])
    expect(() => landlockProfileArgs(policy)).toThrow(/Landlock cannot express excludePaths/u)
    const seatbelt = seatbeltProfileArgs(policy)[1] ?? ''
    expect(seatbelt).toContain('(allow file-write* (subpath')
    expect(seatbelt).toContain('(deny file-write* (subpath')
    expect(seatbelt).toContain('.ssh')
  })

  it('landlock workspace-write: adds the host /tmp and the workspace root', () => {
    expect(landlockProfileArgs(WW)).toEqual(['--ro', '/', '--rw', '/dev/null', '--rw', '/tmp', '--rw', '/ws'])
  })

  it('landlock workspace-write adds each explicit extra root to the writable list', () => {
    const ws = mkdtempSync(join(tmpdir(), 'dsh-ws-'))
    const extra = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-extra-')))
    tempDirs.push(ws, extra)
    expect(landlockProfileArgs({ mode: 'workspace-write', workspaceRoot: ws, additionalWritableRoots: [extra] })).toEqual([
      '--ro', '/', '--rw', '/dev/null', '--rw', '/tmp', '--rw', realpathSync.native(ws), '--rw', realpathSync.native(extra),
    ])
  })

  it('read-only ignores extra roots in the landlock and seatbelt dialects', () => {
    const policy: SandboxPolicy = { mode: 'read-only', workspaceRoot: '/ws', additionalWritableRoots: ['/extra'] }
    expect(landlockProfileArgs(policy)).toEqual(['--ro', '/', '--rw', '/dev/null'])
    expect(seatbeltProfileArgs(policy)).toEqual(['-p', SEATBELT_RO_PROFILE])
  })

  it('seatbelt read-only: allow-default with every file write denied except the /dev/null literal', () => {
    expect(seatbeltProfileArgs(RO)).toEqual(['-p', SEATBELT_RO_PROFILE])
  })

  it('seatbelt workspace-write: one more allow for the canonicalized workspace root, /tmp, and the user temp dir', () => {
    // `/ws` does not exist, so it is granted as spelled (the canonicalization
    // fallback); `/tmp` and `os.tmpdir()` exist everywhere and are granted
    // CANONICALIZED — Seatbelt matches resolved paths (`/tmp` IS
    // `/private/tmp` on macOS), and both collapse to one grant on hosts
    // where they resolve to the same directory.
    const roots = [...new Set(['/ws', realpathSync('/tmp'), realpathSync(tmpdir())])]
    const allow = `(allow file-write* ${roots.map(root => `(subpath "${root}")`).join(' ')})`
    expect(seatbeltProfileArgs(WW)).toEqual(['-p', `${SEATBELT_RO_PROFILE} ${allow}`])
  })

  it('seatbelt workspace-write grants every explicit extra root', () => {
    const ws = mkdtempSync(join(tmpdir(), 'dsh-ws-'))
    const extra = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-extra-')))
    tempDirs.push(ws, extra)
    const profile = seatbeltProfileArgs({
      mode: 'workspace-write',
      workspaceRoot: ws,
      additionalWritableRoots: [extra],
    })[1] as string
    expect(profile).toContain(`(subpath "${realpathSync.native(extra)}")`)
  })

  it('bwrap home-write: binds home and workspace, and rebinds each exclusion read-only', () => {
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-home-')))
    const ws = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-ws-')))
    const excluded = join(home, 'protected')
    mkdirSync(excluded)
    tempDirs.push(home, ws)
    const policy: SandboxPolicy = {
      mode: 'home-write',
      workspaceRoot: ws,
      homeWriteRoots: [home],
      excludePaths: [excluded],
    }
    const args = bwrapProfileArgs(policy)
    expect(args.slice(0, 7)).toEqual(['--ro-bind', '/', '/', '--dev', '/dev', '--unshare-pid', '--proc'])
    expect(args).toContain('--die-with-parent')
    expect(args).toContain(home)
    expect(args).toContain(ws)
    expect(args.slice(-3)).toEqual(['--ro-bind', excluded, excluded])
    expect(args).not.toContain('--tmpfs')
  })

  it('landlock home-write: refuses exclusions, otherwise grants home and workspace', () => {
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-home-')))
    const ws = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-ws-')))
    const excluded = join(home, 'protected')
    mkdirSync(excluded)
    tempDirs.push(home, ws)
    expect(() => landlockProfileArgs({
      mode: 'home-write',
      workspaceRoot: ws,
      homeWriteRoots: [home],
      excludePaths: [excluded],
    })).toThrow(/Landlock cannot express excludePaths/u)
    const grants = landlockProfileArgs({
      mode: 'home-write',
      workspaceRoot: ws,
      homeWriteRoots: [home],
    })
    expect(grants.slice(0, 3)).toEqual(['--ro', '/', '--rw'])
    expect(grants).toContain(home)
    expect(grants).toContain(ws)
  })

  it('seatbelt home-write: allows home and workspace, and denies each exclusion', () => {
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-home-')))
    const ws = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-ws-')))
    const excluded = join(home, 'protected')
    mkdirSync(excluded)
    tempDirs.push(home, ws)
    const profile = seatbeltProfileArgs({
      mode: 'home-write',
      workspaceRoot: ws,
      homeWriteRoots: [home],
      excludePaths: [excluded],
    })[1] as string
    // SBPL string literals escape backslashes (Windows paths in this unit test).
    const sbpl = (path: string): string => path.replaceAll('\\', '\\\\')
    expect(profile).toContain('(subpath "' + sbpl(home) + '")')
    expect(profile).toContain('(subpath "' + sbpl(ws) + '")')
    expect(profile).toContain('(deny file-write* (subpath "' + sbpl(excluded) + '"))')
    expect(profile.lastIndexOf('(allow file-write*')).toBeLessThan(profile.lastIndexOf('(deny file-write*'))
  })


  it('seatbelt workspace-write dedups a workspace root that already IS the temp dir', () => {
    const profile = seatbeltProfileArgs({ mode: 'workspace-write', workspaceRoot: tmpdir() })[1] as string
    const grant = `(subpath "${realpathSync(tmpdir())}")`
    expect(profile).toContain(grant)
    expect(profile.split(grant)).toHaveLength(2)
  })
})

describe('runnerCommand config', () => {
  it('a non-empty runnerCommand skips the chain: runner argv + bwrap-shaped profile + -- + caller argv, asserted full', async () => {
    const probeBwrap = vi.fn(() => false)
    const probeLandlock = vi.fn(() => 'unusable' as const)
    const probeSeatbelt = vi.fn(() => false)
    const { sandbox } = await setup({
      runnerCommand: ['fake-runner', '--flag'],
      runnerFailureSignatures: ['fake-runner: profile rejected'],
    }, { probeBwrap, probeLandlock, probeSeatbelt })
    const confined = await sandbox.confine(['bash', '-c', 'echo hi'], WW)
    expect(confined).toEqual({
      argv: ['fake-runner', '--flag', ...bwrapProfileArgs(WW), '--', 'bash', '-c', 'echo hi'],
      enforcement: 'full',
      // An operator runner's kernel mechanism is unknown: both Linux
      // file-denial dialects, never bare EPERM.
      denialSignatures: ['read-only file system', 'permission denied'],
      runnerFailureRules: [{ fatalSignatures: ['fake-runner: profile rejected'] }],
    })
    expect(probeBwrap).not.toHaveBeenCalled()
    expect(probeLandlock).not.toHaveBeenCalled()
    expect(probeSeatbelt).not.toHaveBeenCalled()
  })

  it('an EMPTY runnerCommand means unconfigured: the platform chain still gates the wrap', async () => {
    const probeBwrap = vi.fn(() => false)
    const { sandbox } = await setup({ runnerCommand: [] }, { platform: 'linux', probeBwrap, probeLandlock: () => 'unusable' })
    await expect(sandbox.confine(['true'], RO)).rejects.toThrow(SandboxUnavailableError)
    expect(probeBwrap).toHaveBeenCalledTimes(1)
  })

  it('requires an operator-owned failure dialect for every configured runner', async () => {
    await expect(setup({ runnerCommand: ['fake-runner'] })).rejects.toThrow(
      'runnerCommand requires at least one runnerFailureSignatures entry',
    )
  })

  it('rejects runner failure signatures when no custom runner consumes them', async () => {
    await expect(setup({ runnerFailureSignatures: ['profile rejected'] })).rejects.toThrow(
      'runnerFailureSignatures requires runnerCommand',
    )
  })

  it.each(['  ', 'fatal\ncontinued', 'fatal\rcontinued'])(
    'rejects an unusable configured-runner failure signature %j',
    async (signature) => {
      await expect(setup({ runnerCommand: ['fake-runner'], runnerFailureSignatures: [signature] })).rejects.toThrow(
        'runnerFailureSignatures entries must be non-empty single-line strings',
      )
    },
  )
})

describe('the platform chains', () => {
  it('linux probes bwrap first: a passing probe wraps with the bwrap dialect at full enforcement', async () => {
    const probeBwrap = vi.fn(() => true)
    const probeLandlock = vi.fn(() => 'full' as const)
    const { sandbox } = await setup({}, { platform: 'linux', probeBwrap, probeLandlock })
    const confined = await sandbox.confine(['true'], RO)
    expect(confined).toEqual({
      argv: ['bwrap', ...bwrapProfileArgs(RO), '--', 'true'],
      enforcement: 'full',
      denialSignatures: ['read-only file system'],
      runnerFailureRules: [{ fatalSignatures: ['bwrap: '] }],
    })
    expect(probeLandlock).not.toHaveBeenCalled()
  })

  it('linux falls back to the launcher when the bwrap probe fails, speaking the landlock dialect', async () => {
    const probeBwrap = vi.fn(() => false)
    const probeLandlock = vi.fn(() => 'full' as const)
    const launcher = fakeLauncher()
    const { sandbox } = await setup({}, { platform: 'linux', probeBwrap, probeLandlock, landlockLauncher: launcher })
    const confined = await sandbox.confine(['bash', '-c', 'echo hi'], WW)
    expect(confined).toEqual({
      argv: [launcher, ...landlockProfileArgs(WW), '--', 'bash', '-c', 'echo hi'],
      enforcement: 'full',
      denialSignatures: ['permission denied'],
      runnerFailureRules: [{
        allowedExitCodes: [LAUNCHER_FAILURE_EXIT],
        fatalSignatures: ['landlock-run: '],
        informationalLines: ['landlock-run: partial enforcement (older Landlock ABI)'],
      }],
    })
    expect(probeLandlock).toHaveBeenCalledWith(launcher)
  })

  it('darwin selects its sole candidate WITHOUT probing: nothing to arbitrate', async () => {
    // The safety property moves to execution time: an unusable sandbox-exec
    // refuses to run the command, and the wrap's runnerFailureRules let
    // the consumer classify that as a sandbox failure, not a task failure.
    const probeSeatbelt = vi.fn(() => true)
    const { sandbox } = await setup({}, { platform: 'darwin', probeSeatbelt })
    const confined = await sandbox.confine(['bash', '-c', 'echo hi'], RO)
    expect(confined).toEqual({
      argv: ['sandbox-exec', ...seatbeltProfileArgs(RO), '--', 'bash', '-c', 'echo hi'],
      enforcement: 'full',
      denialSignatures: ['operation not permitted'],
      runnerFailureRules: [{ fatalSignatures: ['sandbox-exec: '] }],
    })
    expect(probeSeatbelt).not.toHaveBeenCalled()
  })

  it('a platform with no chain fails closed without a single probe: the command never runs', async () => {
    const probeBwrap = vi.fn(() => true)
    const probeLandlock = vi.fn(() => 'full' as const)
    const probeSeatbelt = vi.fn(() => true)
    const { sandbox } = await setup({}, { platform: 'freebsd', probeBwrap, probeLandlock, probeSeatbelt })
    await expect(sandbox.confine(['true'], RO)).rejects.toThrow(expect.objectContaining({ name: 'SandboxUnavailableError', code: SANDBOX_UNAVAILABLE }))
    expect(probeBwrap).not.toHaveBeenCalled()
    expect(probeLandlock).not.toHaveBeenCalled()
    expect(probeSeatbelt).not.toHaveBeenCalled()
  })

  // The win32 chain's argv contract, denial dialect, and runner-failure rules
  // live in @deepseek-ai/dsh-sandbox-windows-acl/tests/provider-chain.spec.ts
  // (platform-independent assertions that run in every CI lane, including
  // Windows where this package's POSIX-only suites are excluded).

  it('caches the verdict for the provider lifetime: one chain walk across wraps', async () => {
    const probeBwrap = vi.fn(() => true)
    const { sandbox } = await setup({}, { platform: 'linux', probeBwrap })
    await sandbox.confine(['true'], RO)
    await sandbox.confine(['true'], WW)
    expect(probeBwrap).toHaveBeenCalledTimes(1)
  })

  it('the unavailable verdict is cached too, and the error is structured', async () => {
    const probeBwrap = vi.fn(() => false)
    const probeLandlock = vi.fn(() => 'unusable' as const)
    const { sandbox } = await setup({}, { platform: 'linux', probeBwrap, probeLandlock })
    await expect(sandbox.confine(['true'], RO)).rejects.toThrow(expect.objectContaining({ name: 'SandboxUnavailableError', code: SANDBOX_UNAVAILABLE }))
    await expect(sandbox.confine(['true'], RO)).rejects.toThrow(SandboxUnavailableError)
    expect(probeBwrap).toHaveBeenCalledTimes(1)
    expect(probeLandlock).toHaveBeenCalledTimes(1)
  })

  it('a multi-rung chain probes a seatbelt rung like any other (the walk, not the platform table, decides)', async () => {
    // The product chains reach seatbelt only as darwin's sole (unprobed)
    // candidate; the probe chain exercises the path it would take in
    // a grown chain, keeping the default seatbelt probe honest.
    const exec = fakeSeatbeltExec(0)
    const probeBwrap = vi.fn(() => false)
    const { sandbox } = await setup({}, { chain: ['bwrap', 'seatbelt'], probeBwrap, seatbeltExec: exec })
    const confined = await sandbox.confine(['true'], RO)
    expect(confined.argv[0]).toBe(exec)
    expect(confined.enforcement).toBe('full')
    expect(probeBwrap).toHaveBeenCalledTimes(1)
  })

  it('a rogue chain entry throws via the probe walk\'s exhaustiveness guard (closed union)', async () => {
    // Same convention as the wrap switch below: the union is closed, so a runner added later
    // fails to compile at the probe switch instead of silently selecting without a probe.
    const { sandbox } = await setup({}, { chain: ['chroot', 'bwrap'] as unknown as readonly ['bwrap'] })
    await expect(sandbox.confine(['true'], RO)).rejects.toThrow('unreachable variant')
  })

  it('a rogue cached runner tag throws via the exhaustiveness guard (closed union)', async () => {
    // Only a cast can create this rogue closed-union tag. It must hit `assertNever`, ensuring a new
    // runner cannot silently use another runner's wrap or denial dialect.
    const { sandbox } = await setup()
    ;(sandbox as unknown as { selectedRunner: unknown }).selectedRunner = { runner: 'chroot', enforcement: 'full' }
    await expect(sandbox.confine(['true'], RO)).rejects.toThrow('unreachable variant')
  })

  it('runs the real default probes on the linux chain when none are injected (usable here or fail closed there)', async () => {
    // Pinning the platform (not the probes) makes the REAL defaultProbeBwrap
    // spawn run on every host: bwrap answers on a Linux box, ENOENT reads as
    // an unusable rung anywhere else — either way the walk is genuine.
    const { sandbox } = await setup({}, { platform: 'linux' })
    const verdict = await (async () => {
      try {
        await sandbox.confine(['true'], RO)
        return 'usable'
      } catch (error: unknown) {
        if (error instanceof SandboxUnavailableError) return 'unavailable'
        throw error
      }
    })()
    expect(['usable', 'unavailable']).toContain(verdict)
  })

  it('refuses the built-in Windows ACL runner before it mutates a user directory', async () => {
    const { sandbox } = await setup({}, { platform: 'win32' })
    await expect(sandbox.confine(['true'], RO)).rejects.toThrow(SandboxUnavailableError)
    await expect(sandbox.confine(['true'], WW)).rejects.toThrow(SandboxUnavailableError)
  })

  it('walks the real platform chain when nothing is injected (usable here or fail closed there)', async () => {
    const { sandbox } = await setup({}, {})
    const verdict = await (async () => {
      try {
        await sandbox.confine(['true'], RO)
        return 'usable'
      } catch (error: unknown) {
        if (error instanceof SandboxUnavailableError) return 'unavailable'
        throw error
      }
    })()
    expect(['usable', 'unavailable']).toContain(verdict)
  })
})

describe('windows ACL home-write policy', () => {
  it('refuses to grant home-write roots or exclusions through the ACL backend', async () => {
    // uitstalie-deepseek-flash, 2026/11/06, DH-902, home-write disabled (Low-integrity whole-tree relabel; no auto-rollback)
    const { sandbox } = await setup({}, {
      chain: ['windows-acl'],
      windowsAclRunnerArgs: ['node', 'windows-acl-runner.js'],
    })
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-home-')))
    const ws = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-ws-')))
    const secret = join(home, '.ssh')
    mkdirSync(secret)
    tempDirs.push(home, ws)
    await expect(sandbox.confine(['true'], {
      mode: 'home-write',
      workspaceRoot: ws,
      homeWriteRoots: [home],
      excludePaths: [secret],
    })).rejects.toThrow(/home-write (?:confinement )?is disabled/)
  })

  it('refuses a home-write policy before the missing-roots check', async () => {
    // uitstalie-deepseek-flash, 2026/11/06, DH-902, home-write disabled
    const { sandbox } = await setup({}, {
      chain: ['windows-acl'],
      windowsAclRunnerArgs: ['node', 'windows-acl-runner.js'],
    })
    const ws = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-ws-')))
    tempDirs.push(ws)
    await expect(sandbox.confine(['true'], {
      mode: 'home-write',
      workspaceRoot: ws,
    })).rejects.toThrow(/home-write (?:confinement )?is disabled/)
  })
})

describe('the default landlock probe (launcher CLI contract)', () => {
  it('parses a fully-enforced probe report as full enforcement', async () => {
    const { sandbox } = await setup({}, { platform: 'linux', probeBwrap: () => false, landlockLauncher: fakeLauncher() })
    expect((await sandbox.confine(['true'], RO)).enforcement).toBe('full')
  })

  it('parses a partially-enforced (older-ABI) probe report as partial enforcement', async () => {
    const launcher = fakeLauncher('landlock: partially enforced (older ABI)')
    const { sandbox } = await setup({}, { platform: 'linux', probeBwrap: () => false, landlockLauncher: launcher })
    expect((await sandbox.confine(['true'], RO)).enforcement).toBe('partial')
  })

  it('reads a failing launcher as unusable: the chain ends and fails closed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-fake-landlock-'))
    tempDirs.push(dir)
    const launcher = join(dir, 'landlock-run')
    writeFileSync(launcher, `#!/bin/sh\nexit ${LAUNCHER_FAILURE_EXIT}\n`, { mode: 0o755 })
    const { sandbox } = await setup({}, { platform: 'linux', probeBwrap: () => false, landlockLauncher: launcher })
    await expect(sandbox.confine(['true'], RO)).rejects.toThrow(expect.objectContaining({ code: SANDBOX_UNAVAILABLE }))
  })
})

describe('probeTimeoutMs config', () => {
  it('rejects 0 at construction: Node treats a 0 spawnSync timeout as UNBOUNDED, the opposite of the field', async () => {
    const ctx = new Context()
    await expect(ctx.plugin(LocalSandboxProvider, { probeTimeoutMs: 0 }))
      .rejects.toThrow(/probeTimeoutMs must be a positive finite number/)
  })

  it('bounds the default probes: a launcher slower than the configured timeout reads as unusable', async () => {
    // The same 1s launcher reads usable under a generous budget and unusable
    // under a 250ms one — the config demonstrably reaches spawnSync. Both bounds
    // keep a wide margin from the launcher's 1s runtime so a loaded host (where
    // spawnSync blocks the worker and fork/exec latency inflates wall-clock)
    // cannot flip either verdict; the vitest timeout clears the patient budget.
    const dir = mkdtempSync(join(tmpdir(), 'dsh-slow-landlock-'))
    tempDirs.push(dir)
    const launcher = join(dir, 'landlock-run')
    writeFileSync(launcher, '#!/bin/sh\nsleep 1\necho "landlock: fully enforced"\nexit 0\n', { mode: 0o755 })

    const patient = await setup(
      { probeTimeoutMs: 15_000 },
      { platform: 'linux', probeBwrap: () => false, landlockLauncher: launcher },
    )
    expect((await patient.sandbox.confine(['true'], RO)).enforcement).toBe('full')

    const impatient = await setup(
      { probeTimeoutMs: 250 },
      { platform: 'linux', probeBwrap: () => false, landlockLauncher: launcher },
    )
    await expect(impatient.sandbox.confine(['true'], RO)).rejects.toThrow(expect.objectContaining({ code: SANDBOX_UNAVAILABLE }))
  }, 30_000)
})

describe('the default seatbelt probe (sandbox-exec contract)', () => {
  // The product chains reach seatbelt only unprobed (darwin's sole
  // candidate), so the default probe's contract is pinned through the provider
  // chain: a grown chain must probe it like any other rung.
  it('selects the rung when the executable applies the read-only profile and exits 0', async () => {
    const exec = fakeSeatbeltExec(0)
    const { sandbox } = await setup({}, { chain: ['bwrap', 'seatbelt'], probeBwrap: () => false, seatbeltExec: exec })
    const confined = await sandbox.confine(['true'], RO)
    expect(confined).toEqual({
      argv: [exec, ...seatbeltProfileArgs(RO), '--', 'true'],
      enforcement: 'full',
      denialSignatures: ['operation not permitted'],
      runnerFailureRules: [{ fatalSignatures: ['sandbox-exec: '] }],
    })
  })

  it('reads a failing executable as unusable: the chain ends and fails closed', async () => {
    const { sandbox } = await setup({}, { chain: ['bwrap', 'seatbelt'], probeBwrap: () => false, seatbeltExec: fakeSeatbeltExec(1) })
    await expect(sandbox.confine(['true'], RO)).rejects.toThrow(expect.objectContaining({ code: SANDBOX_UNAVAILABLE }))
  })
})

describe('the windows-acl probe (runner invocation contract)', () => {
  it.each([RO, WW])('ignores extra directory grants in $mode runner arguments', async (policy) => {
    const { ctx, sandbox } = await setup({}, {
      chain: ['windows-acl'],
      probeWindowsAcl: () => true,
      windowsAclRunnerArgs: ['node', 'windows-acl-runner.js'],
    })
    const extra = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-extra-acl-')))
    tempDirs.push(extra)
    const file = join(extra, 'file.txt')
    writeFileSync(file, 'file')
    try {
      const original = await sandbox.confine(['true'], policy)
      await expect(sandbox.confine(['true'], {
        ...policy, additionalWritableRoots: [extra, join(extra, 'missing'), file],
      })).resolves.toEqual(original)
    } finally {
      await ctx.fiber.dispose()
      rmSync(extra, { recursive: true, force: true })
    }
  })
  // This branch keeps the Windows chain empty, so the rung's wrap, probe, and
  // runner-entry resolution are pinned through the chain seam, mirroring the
  // seatbelt default-probe contract.
  it('selects the rung when the injected probe passes, speaking the ACL dialect', async () => {
    const probeWindowsAcl = vi.fn(() => true)
    const { sandbox } = await setup({}, {
      chain: ['windows-acl', 'bwrap'],
      probeWindowsAcl,
      probeBwrap: () => false,
      windowsAclRunnerArgs: ['node', 'windows-acl-runner.js'],
    })
    const confined = await sandbox.confine(['true'], RO)
    expect(probeWindowsAcl).toHaveBeenCalledTimes(1)
    expect(confined.argv.slice(-4)).toEqual(['--mode', 'read-only', '--', 'true'])
    expect(confined.enforcement).toBe('partial')
    // uitstalie-k3, 2026/10/12, task26, 追溯补标记：task12 把 windows-acl 的拒绝短语收窄为确实带路径证据的两条
    // uitstalie-k3, 2026/10/12, task37, 同 task37：两条通用短语按方言恢复（只读路径无路径证据可依）。
    expect(confined.denialSignatures).toEqual(['access is denied', 'access to the path', 'permission denied', 'operation not permitted'])
    expect(confined.runnerFailureRules).toEqual([{ allowedExitCodes: [127], fatalSignatures: ['windows-acl-run: '] }])
  })

  it('reads a failing probe as unusable and walks to the next rung', async () => {
    const probeWindowsAcl = vi.fn(() => false)
    const { sandbox } = await setup({}, { chain: ['windows-acl', 'bwrap'], probeWindowsAcl, probeBwrap: () => true })
    const confined = await sandbox.confine(['true'], RO)
    expect(confined.argv[0]).toBe('bwrap')
    expect(probeWindowsAcl).toHaveBeenCalledTimes(1)
  })

  it('resolves the package runner export and gates the rung on that file existing', async () => {
    // Nothing injected: the provider resolves the entry exactly as an installed
    // launch does. The verdict belongs to that file — present means the real
    // probe spawns it (it refuses to initialize off win32, so the walk falls
    // through), absent means preparation fails before anything spawns. Neither
    // arm may reach the TypeScript source.
    const builtEntry = fileURLToPath(import.meta.resolve('@deepseek-ai/dsh-sandbox-windows-acl/runner'))
    const { sandbox } = await setup({}, { chain: ['windows-acl', 'bwrap'], probeBwrap: () => true })
    if (!existsSync(builtEntry)) {
      await expect(sandbox.confine(['true'], RO)).rejects.toThrow(SandboxPreparationError)
      return
    }
    expect((await sandbox.confine(['true'], RO)).argv[0]).toBe('bwrap')
  }, 30_000)

  it('fails preparation when the built runner entry is missing, naming the entry and the build step', async () => {
    const entry = absentRunnerEntry()
    // Both callers of the resolution fail loudly: the sole-rung wrap and the
    // default probe behind a larger chain.
    const soleRung = await setup({}, { chain: ['windows-acl'], windowsAclRunnerEntry: entry })
    const probed = await setup({}, { chain: ['windows-acl', 'bwrap'], windowsAclRunnerEntry: entry, probeBwrap: () => true })
    for (const { sandbox } of [soleRung, probed]) {
      const error = await sandbox.confine(['true'], RO).catch((failure: unknown) => failure)
      expect(error).toBeInstanceOf(SandboxPreparationError)
      expect(error).toMatchObject({ code: 'SANDBOX_PREPARATION_FAILED' })
      const message = (error as SandboxPreparationError).message
      expect(message).toContain(entry)
      expect(message).toContain('pnpm run build:artifacts')
      // No silent dev-loader fallback hides behind the failure.
      expect(message).not.toContain('--import')
    }
  })

  it('loads the source runner only through the internals source hook', async () => {
    const { sandbox } = await setup({}, {
      chain: ['windows-acl', 'bwrap'],
      probeWindowsAcl: () => true,
      windowsAclRunnerSource: sourceRunnerEntry(),
    })
    const confined = await sandbox.confine(['true'], RO)
    expect(confined.argv.slice(0, 2)).toEqual([process.execPath, '--import'])
    expect(confined.argv[2]).toMatch(/^data:text\/javascript,/)
    expect(confined.argv[3]).toBe(sourceRunnerEntry())
  })

  it('loads the full source runner independently of cwd and ambient tsconfig', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'dsh-acl-source-cwd-'))
    tempDirs.push(cwd)
    writeFileSync(join(cwd, 'tsconfig.json'), '{ invalid workspace configuration')
    const { sandbox } = await setup({}, {
      chain: ['windows-acl', 'bwrap'],
      probeWindowsAcl: () => true,
      windowsAclRunnerSource: sourceRunnerEntry(),
    })
    const { argv } = await sandbox.confine(['true'], RO)
    for (const ambientConfig of [undefined, join(cwd, 'absent-ambient-tsconfig.json')]) {
      const result = spawnSync(argv[0]!, argv.slice(1, 4), {
        cwd,
        encoding: 'utf8',
        timeout: 5000,
        env: { ...process.env, NODE_OPTIONS: undefined, TSX_TSCONFIG_PATH: ambientConfig },
      })
      expect(result.error).toBeUndefined()
      expect(result.signal).toBeNull()
      expect(result.status, result.stderr).toBe(127)
      // The source runner loads and refuses before argument validation while the backend is disabled (DH-902).
      expect(result.stderr).toMatch(/^windows-acl-run: Windows ACL sandboxing is disabled/)
    }
  }, 10_000)

  it('reads an empty runner invocation as unusable (the probe\'s empty-argv guard)', async () => {
    // windowsAclRunnerInvocation always yields [node, ...] in product; an
    // override returning [] exercises the default probe's empty-argv guard.
    const { sandbox } = await setup({}, { chain: ['windows-acl', 'bwrap'], probeBwrap: () => true, windowsAclRunnerArgs: [] })
    const confined = await sandbox.confine(['true'], RO)
    expect(confined.argv[0]).toBe('bwrap')
  })

  it('prefers the built lib/runner.js entry when the resolved file exists', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-fake-acl-entry-'))
    tempDirs.push(dir)
    const builtEntry = join(dir, 'runner.js')
    writeFileSync(builtEntry, '')
    const { sandbox } = await setup({}, {
      chain: ['windows-acl', 'bwrap'],
      probeWindowsAcl: () => true,
      windowsAclRunnerEntry: builtEntry,
    })
    const confined = await sandbox.confine(['true'], RO)
    expect(confined.argv.slice(0, 2)).toEqual([process.execPath, builtEntry])
  })
})
describe('backend description', () => {
  it('reports the selected Linux runner after confinement without starting more probes', async () => {
    const probeBwrap = vi.fn(() => false)
    const probeLandlock = vi.fn(() => 'partial' as const)
    const { sandbox } = await setup({}, { platform: 'linux', probeBwrap, probeLandlock, landlockLauncher: fakeLauncher() })
    expect(await sandbox.describe()).toBeUndefined()
    expect(probeBwrap).not.toHaveBeenCalled()
    expect(probeLandlock).not.toHaveBeenCalled()
    await sandbox.confine(['true'], RO)
    expect(await sandbox.describe()).toEqual({ runner: 'landlock', enforcement: 'partial' })
    expect(await sandbox.describe()).toEqual({ runner: 'landlock', enforcement: 'partial' })
    expect(probeBwrap).toHaveBeenCalledTimes(1)
    expect(probeLandlock).toHaveBeenCalledTimes(1)
  })

  it('reports the sole macOS runner without probing', async () => {
    const probeSeatbelt = vi.fn(() => false)
    const { sandbox } = await setup({}, { platform: 'darwin', probeSeatbelt, seatbeltExec: fakeSeatbeltExec(1) })
    expect(await sandbox.describe()).toEqual({ runner: 'seatbelt', enforcement: 'full' })
    expect(probeSeatbelt).not.toHaveBeenCalled()
  })

  it('returns no description when the platform has no chain', async () => {
    const { sandbox } = await setup({}, { platform: 'aix' })
    expect(await sandbox.describe()).toBeUndefined()
  })

  it('returns no description when the chain is unavailable and leaves confinement failing closed', async () => {
    const { sandbox } = await setup({}, { platform: 'linux', probeBwrap: () => false, probeLandlock: () => 'unusable' })
    expect(await sandbox.describe()).toBeUndefined()
    await expect(sandbox.confine(['true'], RO)).rejects.toBeInstanceOf(SandboxUnavailableError)
    expect(await sandbox.describe()).toBeUndefined()
  })

  it('reports no runner for an operator-supplied runnerCommand', async () => {
    const { sandbox } = await setup({ runnerCommand: ['fake-runner'], runnerFailureSignatures: ['fake-runner failed'] }, { platform: 'linux', probeBwrap: () => true })
    expect(await sandbox.describe()).toBeUndefined()
  })

  it('reports an injected Windows ACL runner as partial while the built-in Windows chain is absent', async () => {
    const injected = await setup({}, {
      chain: ['windows-acl'],
      windowsAclRunnerArgs: ['node', 'runner.js'],
      windowsAclRunnerEntry: absentRunnerEntry(),
    })
    expect(await injected.sandbox.describe()).toEqual({ runner: 'windows-acl', enforcement: 'partial' })
    const builtIn = await setup({}, { platform: 'win32' })
    expect(await builtIn.sandbox.describe()).toBeUndefined()
  })

  it('rejects an aborted description without selecting a runner', async () => {
    const probeBwrap = vi.fn(() => true)
    const { sandbox } = await setup({}, { platform: 'linux', probeBwrap })
    const reason = new Error('cancel description')
    await expect(sandbox.describe(AbortSignal.abort(reason))).rejects.toBe(reason)
    expect(probeBwrap).not.toHaveBeenCalled()
  })
})
