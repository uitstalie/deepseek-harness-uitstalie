/**
 * Tests for the sandbox-policy home: the deployment default (mode +
 * workspaceRoot) the service exposes, and the per-session `sandbox/mode`
 * override kit (fold + write path) every enforcing capability reads.
 */

import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { SESSION_FORMAT_VERSION, Session, type SessionId } from '@deepseek-ai/dsh-session'
import SandboxPolicyService, { SANDBOX_MODES, setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt, { renderContextSnapshot, renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import type { ExecHostPolicyService } from '@deepseek-ai/dsh-exec-host-policy'
import type { WorkingDirectoryService } from '@deepseek-ai/dsh-working-directory'
import { brandString } from '@deepseek-ai/dsh-brand'
import { checkpointRowsOf, createDetachedSession } from '@deepseek-ai/dsh-agent-loop-testkit'

async function mounted(config: { mode?: 'read-only' | 'workspace-write' | 'home-write' | 'danger-full-access'; workspaceRoot?: string; additionalWritableRoots?: string[]; homeWriteRoot?: string; homeWriteRoots?: string[]; excludePaths?: string[]; nonCriticalRoots?: string[]; homeWriteReadOnlyRoots?: string[]; homeWriteTempRoots?: string[]; homeWriteAllowSymlinkedRoots?: boolean } = {}) {
  const ctx = new Context()
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SandboxPolicyService, config)
  return ctx
}

function session(id: string, cwd?: string): Session {
  const sessionId = brandString<SessionId>(id)
  return createDetachedSession(sessionId, undefined, {
    version: SESSION_FORMAT_VERSION,
    id: sessionId,
    createdAt: 0,
    isSeeded: false,
    ...cwd === undefined ? {} : { cwd },
  })
}

function agentFor(activeSession: Session): Agent {
  return { session: activeSession } as Agent
}

async function policyContext(ctx: Context, activeSession: Session): Promise<string | undefined> {
  return (await ctx.systemPrompt.assemble({ agent: agentFor(activeSession) }))
    .contexts.find(context => context.name === 'sandbox:policy')?.text
}

describe('SandboxPolicyService', () => {
  it('defaults to read-only under the process cwd', async () => {
    const ctx = await mounted()
    expect(ctx.sandboxPolicy.defaultMode).toBe('read-only')
    expect(ctx.sandboxPolicy.workspaceRoot).toBe(resolve(process.cwd()))
  })

  it('preserves an absolute execution-world root without host path normalization', async () => {
    const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/ws/../ws/./sub' })
    expect(ctx.sandboxPolicy.defaultMode).toBe('workspace-write')
    expect(ctx.sandboxPolicy.workspaceRoot).toBe('/ws/../ws/./sub')
  })

  it.each(['relative/workspace', '/invalid\0root'])('rejects an invalid deployment workspace root at load: %j', async (workspaceRoot) => {
    const ctx = new Context()
    try {
      await ctx.plugin(PersistedSessionDataService)
      await ctx.plugin(SessionProjectionRegistry)
      await expect(ctx.plugin(SandboxPolicyService, { workspaceRoot }))
        .rejects.toThrow('sandbox-policy: workspace root must be an absolute execution-world path')
      expect(ctx.get('sandboxPolicy')).toBeUndefined()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('rejects a session cwd containing a NUL byte with SANDBOX_INVALID_ROOT', async () => {
    const cwd = '/invalid\0session'
    const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/ws' })
    try {
      expect(() => ctx.sandboxPolicy.resolve({ session: session('sess-invalid-cwd', cwd) })).toThrow(expect.objectContaining({
        name: 'SandboxInvalidRootError',
        code: 'SANDBOX_INVALID_ROOT',
        message: `Invalid sandbox workspace root ${JSON.stringify(cwd)}: the Session working directory must be an absolute execution-world path without NUL bytes`,
      }))
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('resolves the deployment policy for an agentless call', async () => {
    const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/fallback' })
    expect(ctx.sandboxPolicy.resolve()).toEqual({
      mode: 'workspace-write',
      workspaceRoot: '/fallback',
    })
  })

  it('carries a frozen detached copy of the configured extra writable roots in execution-world spelling', async () => {
    const configured = ['/projects/shared/.git', '/projects/shared/../shared/worktrees']
    const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/fallback', additionalWritableRoots: configured })
    configured.push('/late/mutation')
    const policy = ctx.sandboxPolicy.resolve()
    expect(policy.additionalWritableRoots).toEqual(['/projects/shared/.git', '/projects/shared/../shared/worktrees'])
    expect(Object.isFrozen(policy.additionalWritableRoots)).toBe(true)
    expect(Object.isFrozen(ctx.sandboxPolicy.additionalWritableRoots)).toBe(true)
  })

  it('adds a capability fs-only grant for the session its provider names, and removes it on dispose', async () => {
    const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/fallback' })
    const superSession = session('sess-super', '/projects/super')
    const other = session('sess-other', '/projects/other')
    const dispose = ctx.sandboxPolicy.registerFsWritableRoots(current =>
      current.header.cwd === '/projects/super' ? ['/workspaces/a', '/workspaces/b'] : undefined)
    expect(ctx.sandboxPolicy.resolve({ session: superSession }).fsAdditionalWritableRoots)
      .toEqual(['/workspaces/a', '/workspaces/b'])
    expect(ctx.sandboxPolicy.resolve({ session: other }).fsAdditionalWritableRoots).toBeUndefined()
    dispose()
    expect(ctx.sandboxPolicy.resolve({ session: superSession }).fsAdditionalWritableRoots).toBeUndefined()
  })

  it('fails resolution instead of dropping the grant when a provider throws', async () => {
    const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/fallback' })
    const broken = session('sess-broken', '/projects/broken')
    ctx.sandboxPolicy.registerFsWritableRoots(() => { throw new Error('grant lookup failed') })

    expect(() => ctx.sandboxPolicy.resolve({ session: broken })).toThrow(
      expect.objectContaining({ name: 'SandboxPreparationError', code: 'SANDBOX_PREPARATION_FAILED' }),
    )
  })

  it('rejects a relative additional writable root at load', async () => {
    const ctx = new Context()
    try {
      await ctx.plugin(PersistedSessionDataService)
      await ctx.plugin(SessionProjectionRegistry)
      await expect(ctx.plugin(SandboxPolicyService, { additionalWritableRoots: ['relative/extra'] }))
        .rejects.toThrow('sandbox-policy: writable directories must be absolute execution-world paths without NUL bytes')
      expect(ctx.get('sandboxPolicy')).toBeUndefined()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('resolves each session mode and cwd together without changing the fallback', async () => {
    const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/fallback' })
    const first = session('sess-first', '/projects/first')
    const second = session('sess-second', '/projects/second')
    setSandboxMode(second, 'read-only')

    expect(ctx.sandboxPolicy.resolve({ session: first })).toEqual({
      mode: 'workspace-write',
      workspaceRoot: '/projects/first',
      sessionId: 'sess-first',
    })
    expect(ctx.sandboxPolicy.resolve({ session: second })).toEqual({
      mode: 'read-only',
      workspaceRoot: '/projects/second',
      sessionId: 'sess-second',
    })
    expect(ctx.sandboxPolicy.overrideOf(first)).toBeUndefined()
    expect(ctx.sandboxPolicy.overrideOf(second)).toBe('read-only')
    expect(ctx.sandboxPolicy.resolve()).toEqual({
      mode: 'workspace-write',
      workspaceRoot: '/fallback',
    })
  })

  it.skipIf(process.platform === 'win32')('preserves symlink-sensitive session cwd for its enforcing provider', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-policy-cwd-'))
    try {
      const lexical = join(root, 'lexical')
      const physical = join(root, 'physical')
      const child = join(physical, 'child')
      mkdirSync(lexical)
      mkdirSync(child, { recursive: true })
      const link = join(lexical, 'link')
      symlinkSync(child, link, 'dir')
      const cwd = `${link}${sep}..`
      const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/fallback' })

      expect(ctx.sandboxPolicy.resolve({ session: session('sess-symlink-parent', cwd) })).toEqual({
        mode: 'workspace-write',
        workspaceRoot: cwd,
        sessionId: 'sess-symlink-parent',
      })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('lets an approved mode outrank the session mode while retaining its root', async () => {
    const ctx = await mounted({ workspaceRoot: '/fallback' })
    const active = session('sess-approved', '/projects/approved')
    setSandboxMode(active, 'read-only')
    expect(ctx.sandboxPolicy.resolve({ session: active, mode: 'danger-full-access' })).toEqual({
      mode: 'danger-full-access',
      workspaceRoot: '/projects/approved',
      sessionId: 'sess-approved',
    })
  })

  it('refuses a live session without a recorded cwd instead of substituting the deployment root', async () => {
    const ctx = await mounted({ workspaceRoot: '/fallback' })
    try {
      expect(() => ctx.sandboxPolicy.resolve({ session: session('sess-no-cwd') })).toThrow(expect.objectContaining({
        name: 'SandboxSessionCwdError',
        code: 'SANDBOX_SESSION_CWD_MISSING',
        message: 'Session "sess-no-cwd" has no recorded working directory, so the sandbox policy cannot choose a workspace root. Set the working directory for that Session or start a new Session.',
      }))
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('refuses the disabled home-write mode at load, including the folded alias and its root keys', async () => {
    // uitstalie-deepseek-flash, 2026/11/06, DH-902, home-write disabled (Low-integrity whole-tree relabel; no auto-rollback)
    const root = mkdtempSync(join(tmpdir(), 'dsh-home-write-'))
    try {
      const home = join(root, 'home')
      mkdirSync(join(home, '.ssh'), { recursive: true })
      await expect(mounted({ mode: 'home-write', homeWriteRoots: [home] }))
        .rejects.toThrow(/home-write is disabled/)
      await expect(mounted({ mode: 'non-critical-write' as never, homeWriteRoots: [home] }))
        .rejects.toThrow(/home-write is disabled/)
      await expect(mounted({ mode: 'home-write', nonCriticalRoots: [home] }))
        .rejects.toThrow(/home-write is disabled/)
      await expect(mounted({ mode: 'home-write', homeWriteRoot: home }))
        .rejects.toThrow(/home-write is disabled/)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('refuses an explicit home-write override at resolve', async () => {
    // uitstalie-deepseek-flash, 2026/11/06, DH-902, home-write disabled (Low-integrity whole-tree relabel; no auto-rollback)
    const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/fallback' })
    expect(() => ctx.sandboxPolicy.resolve({ mode: 'home-write' })).toThrow(/home-write is disabled/)
  })

  it('refuses a persisted home-write session override at resolve', async () => {
    // uitstalie-deepseek-flash, 2026/11/06, DH-902, home-write disabled
    const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/fallback' })
    const active = session('sess-persisted-home', '/projects/home')
    active.append('sandbox/mode', { mode: 'home-write' })
    expect(() => ctx.sandboxPolicy.resolve({ session: active })).toThrow(/home-write is disabled/)
  })

  it('rejects a mode outside the closed vocabulary at load', async () => {
    const ctx = new Context()
    // Config validation runs when the fiber activates, and the policy seam
    // requires the projection registry (mandatory injection) to activate.
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    // schemastery rejects the union violation when the plugin loads.
    await expect(ctx.plugin(SandboxPolicyService, { mode: 'yolo' as never })).rejects.toThrow()
  })

  it('disposes the service and context contribution from a child fiber (HMR safety)', async () => {
    const ctx = new Context()
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    const fiber = await ctx.plugin(SandboxPolicyService, {})
    expect(ctx.sandboxPolicy).toBeDefined()
    expect(await policyContext(ctx, session('sess-hmr', '/workspace'))).toContain('read-only')
    await fiber.dispose()
    expect(ctx.get('sandboxPolicy')).toBeUndefined()
    expect((await ctx.systemPrompt.assemble()).contexts.find(context => context.name === 'sandbox:policy')).toBeUndefined()
  })
})

describe('session writable-root registrations', () => {
  it('isolates live Sessions, preserves configured roots, and detaches resolved policies', async ({ onTestFinished }) => {
    const ctx = await mounted({ mode: 'workspace-write', additionalWritableRoots: ['/shared'] })
    onTestFinished(() => ctx.fiber.dispose())
    const first = session('first', '/workspace')
    const second = session('second', '/workspace')
    const before = ctx.sandboxPolicy.resolve({ session: first })
    const remove = ctx.sandboxPolicy.registerWritableRoot(first, '/memory')
    const granted = ctx.sandboxPolicy.resolve({ session: first })

    expect(granted.additionalWritableRoots).toEqual(['/shared', '/memory'])
    expect(Object.isFrozen(granted.additionalWritableRoots)).toBe(true)
    expect(before.additionalWritableRoots).toEqual(['/shared'])
    expect(ctx.sandboxPolicy.resolve({ session: second }).additionalWritableRoots).toEqual(['/shared'])
    expect(ctx.sandboxPolicy.resolve().additionalWritableRoots).toEqual(['/shared'])
    const resumed = createDetachedSession(first.id, first.snapshotEvents(), first.header)
    expect(ctx.sandboxPolicy.resolve({ session: resumed }).additionalWritableRoots).toEqual(['/shared'])

    remove()
    expect(ctx.sandboxPolicy.resolve({ session: first }).additionalWritableRoots).toEqual(['/shared'])
    expect(granted.additionalWritableRoots).toEqual(['/shared', '/memory'])
  })

  it('keeps duplicate grants independently owned across plugin unload and explicit disposal', async ({ onTestFinished }) => {
    const ctx = await mounted({ mode: 'workspace-write', additionalWritableRoots: ['/shared'] })
    onTestFinished(() => ctx.fiber.dispose())
    const active = session('duplicates', '/workspace')
    const fiber = await ctx.plugin({
      inject: ['sandboxPolicy'],
      apply(scope: Context) {
        scope.sandboxPolicy.registerWritableRoot(active, '/memory')
        scope.sandboxPolicy.registerWritableRoot(active, '/plugin-only')
        scope.sandboxPolicy.registerWritableRoot(active, '/shared')
      },
    })
    const remove = ctx.sandboxPolicy.registerWritableRoot(active, '/memory')
    expect(ctx.sandboxPolicy.resolve({ session: active }).additionalWritableRoots).toEqual(['/shared', '/memory', '/plugin-only'])
    await fiber.dispose()
    expect(ctx.sandboxPolicy.resolve({ session: active }).additionalWritableRoots).toEqual(['/shared', '/memory'])
    remove()
    const replacement = ctx.sandboxPolicy.registerWritableRoot(active, '/replacement')
    remove()
    expect(ctx.sandboxPolicy.resolve({ session: active }).additionalWritableRoots).toEqual(['/shared', '/replacement'])
    replacement()
    expect(ctx.sandboxPolicy.resolve({ session: active }).additionalWritableRoots).toEqual(['/shared'])
  })

  it.each(['relative/memory', '/memory\0invalid'])('rejects an invalid directory without installing a grant: %j', async (directory) => {
    const ctx = await mounted()
    try {
      const active = session('invalid', '/workspace')
      expect(() => ctx.sandboxPolicy.registerWritableRoot(active, directory)).toThrow('absolute execution-world paths')
      expect(ctx.sandboxPolicy.resolve({ session: active }).additionalWritableRoots).toBeUndefined()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('updates request context without changing read-only policy or the stable prompt', async ({ onTestFinished }) => {
    const ctx = await mounted({ mode: 'workspace-write' })
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(SystemPrompt)
    const active = session('context', '/workspace')
    const before = await ctx.systemPrompt.assemble({ agent: agentFor(active) })
    const remove = ctx.sandboxPolicy.registerWritableRoot(active, '/memory')
    const after = await ctx.systemPrompt.assemble({ agent: agentFor(active) })
    expect(renderPrompt(after)).toBe(renderPrompt(before))
    expect(renderContextSnapshot(after)).toContain('Additional writable directories: ["/memory"]')
    setSandboxMode(active, 'read-only')
    expect(ctx.sandboxPolicy.resolve({ session: active }).mode).toBe('read-only')
    expect(await policyContext(ctx, active)).not.toContain('/memory')
    setSandboxMode(active, 'workspace-write')
    remove()
    expect(ctx.sandboxPolicy.resolve({ session: active }).additionalWritableRoots).toBeUndefined()
    expect(await policyContext(ctx, active)).not.toContain('/memory')
  })
})

describe('sandbox:policy request context', () => {
  async function promptMounted(config: { mode?: 'read-only' | 'workspace-write' | 'home-write' | 'danger-full-access'; workspaceRoot?: string; additionalWritableRoots?: string[]; homeWriteRoots?: string[]; excludePaths?: string[] } = {}): Promise<Context> {
    const ctx = new Context()
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(SandboxPolicyService, config)
    return ctx
  }

  it.each(['read-only', 'workspace-write', 'danger-full-access'] as const)('renders the exact %s policy without a capability inventory', async (mode) => {
    const ctx = await promptMounted({ mode, workspaceRoot: '/fallback' })
    const workspaceRoot = '/projects/../projects/current'
    const expected = {
      'read-only': 'Current DSH file policy: read-only. Any available operation enforced by the DSH file sandbox cannot modify files in the standing mode. Do not refuse a required modification from this policy alone: try an available tool normally and follow any denial and escalation guidance it returns.',
      'workspace-write': `Current DSH file policy: workspace-write. Any available operation enforced by the DSH file sandbox may modify files under the session workspace: ${JSON.stringify(workspaceRoot)}. Some platform temporary areas may also be writable.`,
      'danger-full-access': 'Current DSH file policy: danger-full-access. The DSH file sandbox does not restrict file modifications by available operations.',
    } as const

    expect(await policyContext(ctx, session(`sess-${mode}`, '/projects/../projects/current'))).toBe(expected[mode])
  })

  it('refuses the disabled home-write mode when assembling the policy context', async () => {
    // uitstalie-deepseek-flash, 2026/11/06, DH-902, home-write disabled (Low-integrity whole-tree relabel; no auto-rollback)
    await expect(promptMounted({
      mode: 'home-write',
      workspaceRoot: '/fallback',
      homeWriteRoots: ['/home/dev'],
      excludePaths: ['~/.ssh', '/home/dev/.dsh'],
    })).rejects.toThrow(/home-write is disabled/)
  })

  it('renders explicit extra writable directories under workspace-write', async () => {
    const ctx = await promptMounted({
      mode: 'workspace-write',
      workspaceRoot: '/fallback',
      additionalWritableRoots: ['/projects/shared/.git', '/projects/shared/worktrees'],
    })
    expect(await policyContext(ctx, session('sess-extra', '/projects/current'))).toBe(
      `Current DSH file policy: workspace-write. Any available operation enforced by the DSH file sandbox may modify files under the session workspace: ${JSON.stringify('/projects/current')}. Additional writable directories: ["/projects/shared/.git","/projects/shared/worktrees"]. On Windows, these additional grants apply to file tools only, not sandboxed processes. Some platform temporary areas may also be writable.`,
    )
  })

  it('does not advertise extra directories under read-only, which grants nothing', async () => {
    const ctx = await promptMounted({
      mode: 'read-only',
      workspaceRoot: '/fallback',
      additionalWritableRoots: ['/projects/shared/.git'],
    })
    expect(await policyContext(ctx, session('sess-readonly-extra', '/projects/current'))).toBe(
      'Current DSH file policy: read-only. Any available operation enforced by the DSH file sandbox cannot modify files in the standing mode. Do not refuse a required modification from this policy alone: try an available tool normally and follow any denial and escalation guidance it returns.',
    )
  })

  it.each([
    ['the model cannot switch hosts', false, { id: 'build', cwd: '/srv/app' }, '/srv/app'],
    ['the model can switch hosts', true, { id: 'build', cwd: '/srv/app' }, '/projects/current'],
    ['this machine is selected', false, undefined, '/projects/current'],
    ['no exec-host-policy service reports the mode', undefined, { id: 'build', cwd: '/srv/app' }, '/projects/current'],
  ] as const)('roots workspace-write at a selected execution host only while it is the only machine (%s)', async (name, canSwitch, selected, root) => {
    const ctx = await promptMounted({ mode: 'workspace-write', workspaceRoot: '/fallback', additionalWritableRoots: ['/projects/shared'] })
    ctx.provide('workingDirectory', { get: () => '/projects/current', host: () => selected } satisfies Pick<WorkingDirectoryService, 'get' | 'host'>)
    if (canSwitch !== undefined) ctx.provide('execHostPolicy', { canSwitchHosts: () => canSwitch } satisfies Pick<ExecHostPolicyService, 'canSwitchHosts'>)
    const text = await policyContext(ctx, session(`sess-host-${name.replaceAll(' ', '-')}`, '/projects/current'))
    expect(text).toContain(`may modify files under the session workspace: ${JSON.stringify(root)}.`)
    // Calls on an execution host carry no extra writable directories of this machine.
    expect(text?.includes('Additional writable directories')).toBe(root !== '/srv/app')
  })

  it('keeps the complete rendered prompt byte-stable across TMPDIR changes', async () => {
    const ctx = await promptMounted({ mode: 'workspace-write' })
    const active = session('sess-tmpdir-stability', '/projects/current')
    const previous = process.env.TMPDIR
    try {
      process.env.TMPDIR = '/tmp/first-host-temp'
      const firstAssembly = await ctx.systemPrompt.assemble({ agent: agentFor(active) })
      const firstPrompt = renderPrompt(firstAssembly)
      const firstContext = renderContextSnapshot(firstAssembly)
      process.env.TMPDIR = '/tmp/second-host-temp'
      const secondAssembly = await ctx.systemPrompt.assemble({ agent: agentFor(active) })
      expect(renderPrompt(secondAssembly)).toBe(firstPrompt)
      expect(renderContextSnapshot(secondAssembly)).toBe(firstContext)
      expect(firstContext).not.toContain('host-temp')
    } finally {
      if (previous === undefined) delete process.env.TMPDIR
      else process.env.TMPDIR = previous
    }
  })

  it('reflects the latest durable switch on the next assembly and stays byte-stable otherwise', async () => {
    const ctx = await promptMounted()
    const active = session('sess-switch', '/projects/current')
    const first = await policyContext(ctx, active)
    expect(await policyContext(ctx, active)).toBe(first)

    setSandboxMode(active, 'danger-full-access')
    const danger = await policyContext(ctx, active)
    expect(danger).toBe('Current DSH file policy: danger-full-access. The DSH file sandbox does not restrict file modifications by available operations.')
    expect(await policyContext(ctx, active)).toBe(danger)

    setSandboxMode(active, 'workspace-write')
    expect(await policyContext(ctx, active)).toBe(`Current DSH file policy: workspace-write. Any available operation enforced by the DSH file sandbox may modify files under the session workspace: ${JSON.stringify('/projects/current')}. Some platform temporary areas may also be writable.`)
  })

  it('reconstructs resumed policy from the session log and omits diagnostics without an agent', async () => {
    const active = session('sess-resume', '/projects/current')
    setSandboxMode(active, 'workspace-write')
    const resumed = createDetachedSession(active.id, active.snapshotEvents(), active.header)
    const ctx = await promptMounted({ mode: 'read-only' })

    expect(await policyContext(ctx, resumed)).toContain('workspace-write')
    expect((await ctx.systemPrompt.assemble()).contexts.find(context => context.name === 'sandbox:policy')?.text).toBe('')
  })
})

describe('the sandbox/mode session kit', () => {
  it('SANDBOX_MODES lists every selectable mode for advertisement and validation', () => {
    // uitstalie-deepseek-flash, 2026/11/06, DH-902, home-write disabled (Low-integrity whole-tree relabel; no auto-rollback)
    expect(SANDBOX_MODES).toEqual(['read-only', 'workspace-write', 'danger-full-access'])
  })

  it('setSandboxMode refuses the disabled home-write mode without logging a switch', () => {
    // uitstalie-deepseek-flash, 2026/11/06, DH-902, home-write disabled
    const disabled = createDetachedSession(brandString<SessionId>('sess-disabled-home-write'))
    expect(() => { setSandboxMode(disabled, 'home-write') }).toThrow(/home-write is disabled/)
    expect(disabled.snapshotEvents()).toHaveLength(0)
  })

  it('the sandboxMode projection folds to the last switch, or null without one', async () => {
    const ctx = await mounted()
    const session = await createDetachedSession(ctx, { id: brandString<SessionId>('sess-fold') })
    expect(checkpointRowsOf(ctx, session).sandboxMode?.val).toBeNull()
    setSandboxMode(session, 'workspace-write')
    setSandboxMode(session, 'read-only')
    expect(checkpointRowsOf(ctx, session).sandboxMode?.val).toBe('read-only')
  })

  it('setSandboxMode appends exactly one sandbox/mode event per switch', () => {
    const session = createDetachedSession(brandString<SessionId>('sess-write'))
    setSandboxMode(session, 'danger-full-access')
    const modeEvents = session.snapshotEvents().filter(e => e.type === 'sandbox/mode')
    expect(modeEvents).toHaveLength(1)
    expect(modeEvents[0]?.data).toEqual({ mode: 'danger-full-access' })
  })
})

describe('execution-scoped sandbox mode inheritance', () => {
  it('inherits execution-scoped mode via parent token, yields to explicit mode, and cleans up on release', async ({ onTestFinished }) => {
    const ctx = await mounted({ mode: 'read-only' })
    onTestFinished(() => ctx.fiber.dispose())
    const active = await session('exec-inherit')
    const parentToken = Symbol('run_code')

    expect(ctx.sandboxPolicy.resolve({ session: active, parent: parentToken }).mode).toBe('read-only')

    const release = ctx.sandboxPolicy.registerExecutionMode(parentToken, 'workspace-write')
    expect(ctx.sandboxPolicy.resolve({ session: active, parent: parentToken }).mode).toBe('workspace-write')
    expect(ctx.sandboxPolicy.resolve({ session: active, parent: parentToken, mode: 'danger-full-access' }).mode).toBe('danger-full-access')

    release()
    expect(ctx.sandboxPolicy.resolve({ session: active, parent: parentToken }).mode).toBe('read-only')
  })

  it('prefers parent execution mode over a non-default session override and restores session mode on release', async ({ onTestFinished }) => {
    const ctx = await mounted({ mode: 'read-only' })
    onTestFinished(() => ctx.fiber.dispose())
    const active = await session('exec-session-override')
    setSandboxMode(active, 'workspace-write')
    const parentToken = Symbol('run_code')

    expect(ctx.sandboxPolicy.resolve({ session: active, parent: parentToken }).mode).toBe('workspace-write')

    const release = ctx.sandboxPolicy.registerExecutionMode(parentToken, 'danger-full-access')
    expect(ctx.sandboxPolicy.resolve({ session: active, parent: parentToken }).mode).toBe('danger-full-access')

    release()
    expect(ctx.sandboxPolicy.resolve({ session: active, parent: parentToken }).mode).toBe('workspace-write')
  })
})
