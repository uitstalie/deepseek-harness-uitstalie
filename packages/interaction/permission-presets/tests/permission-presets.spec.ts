import { describe, expect, it, onTestFinished } from 'vitest'
import {
  checkpointRowsOf, createDetachedSession,
  mountAgentLoopTestDependencies, mountAgentLoopTestHarness,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import { Context } from '@deepseek-ai/cordis'
import SessionStore, { type Session } from '@deepseek-ai/dsh-session-store'
import {
  SessionId,
  SessionSeq,
  type SessionEvent,
  type SessionEventInput,
} from '@deepseek-ai/dsh-session'
import type { SandboxMode } from '@deepseek-ai/dsh-sandbox'
import type { ApprovalPolicy } from '@deepseek-ai/dsh-user-approval'
import PermissionPresetService, {
  AUTO_PRESET, CUSTOM_PRESET,
} from '@deepseek-ai/dsh-permission-presets'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { liveConfig } from '../../../settings/settings/tests/live-config.ts'
import { brandString } from '@deepseek-ai/dsh-brand'

const configurations = new WeakMap<Context, Awaited<ReturnType<typeof liveConfig>>>()

async function mounted(options: {
  config?: NonNullable<Parameters<typeof PermissionPresetService.Config>[0]>
  bashDefault?: SandboxMode | undefined
  approvalDefault?: ApprovalPolicy | undefined
  projection?: boolean
} = {}): Promise<Context> {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  if (options.projection === false) {
    await ctx.use(SessionStore)
  } else {
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)
  }
  ctx.provide('shell', {
    sandboxMode: 'bashDefault' in options ? options.bashDefault : 'workspace-write',
    resolve() { throw new Error('permission tests do not execute bash') },
    run() { throw new Error('permission tests do not execute bash') },
    start() { throw new Error('permission tests do not execute bash') },
  })
  ctx.provide('approval', { config: { policy: 'approvalDefault' in options ? options.approvalDefault : 'ask' } })
  await ctx.use(PermissionPresetService, options.config ?? {})
  return ctx
}

function freshSession(id: string): Session {
  return createDetachedSession(brandString<SessionId>(id))
}

/**
 * Replace one Session's append with a fault injector: a single-event write the
 * callback rejects throws, while batch writes and every accepted write still
 * reach the real method.
 */
function interceptAppend(session: Session, failureOf: (type: string, data: unknown) => string | undefined): void {
  const append = session.append.bind(session) as (
    type: Parameters<Session['append']>[0] | readonly SessionEventInput[],
    data?: unknown,
    ...opts: unknown[]
  ) => SessionEvent | readonly SessionEvent[]
  session.append = ((type: Parameters<Session['append']>[0] | readonly SessionEventInput[], data?: unknown, ...opts: unknown[]) => {
    if (typeof type !== 'string') return append(type)
    const failure = failureOf(type, data)
    if (failure !== undefined) throw new Error(failure)
    return append(type, data, ...opts)
  }) as Session['append']
}

async function seededSession(ctx: Context, id: string, seed: readonly SessionEvent[]) {
  const data = await ctx.sessionData.create(brandString<SessionId>(id), undefined, { seed })
  const { agent } = await ctx.agents.createFromData(data)
  return agent.session
}

async function mountAuto(ctx: Context, admit: () => void = () => {}) {
  return ctx.use(Object.assign((pluginCtx: Context) => {
    pluginCtx.permissionPresets.registerAuto(admit)
  }, { inject: ['permissionPresets'] }))
}

async function mountedStore(options: { approvalDefault?: ApprovalPolicy | undefined } = {}): Promise<Context> {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await mountAgentLoopTestDependencies(ctx)
  await mountAgentLoopTestHarness(ctx)
  ctx.provide('shell', {
    sandboxMode: 'workspace-write',
    resolve() { throw new Error('permission tests do not execute bash') },
    run() { throw new Error('permission tests do not execute bash') },
    start() { throw new Error('permission tests do not execute bash') },
  })
  ctx.provide('approval', {
    config: { policy: 'approvalDefault' in options ? options.approvalDefault : 'ask' },
  })
  configurations.set(ctx, await liveConfig(ctx, PermissionPresetService))
  return ctx
}

describe('permission preset fold', () => {
  it('folds the latest preset selection and steps over unrelated events', async () => {
    const ctx = await mounted()
    const session = await createDetachedSession(ctx, { id: brandString<SessionId>('sess-fold') })
    const presetOf = () => checkpointRowsOf(ctx, session).permissions?.val
    expect(presetOf()).toMatchObject({ preset: null })
    session.append('permission/preset', { preset: 'danger-full-access' })
    session.append('permission/preset', { preset: 'workspace-write' })
    expect(presetOf()).toMatchObject({ preset: 'workspace-write' })
    // The knob fold steps over non-preset events to the latest selection.
    session.append('sandbox/mode', { mode: 'read-only' })
    expect(presetOf()).toMatchObject({ preset: 'workspace-write' })

    // An empty seed without fork lineage is a creation, not a seeded log: it
    // gets no seed boundary, so the fold reports the session as unseeded.
    const createdEmpty = await createDetachedSession(ctx, {
      id: brandString<SessionId>('sess-fold-empty'),
      seed: [],
    })
    expect(checkpointRowsOf(ctx, createdEmpty).permissions?.val).toMatchObject({ seeded: false })

    // A Session created over a seeded log ends it with `session/end-seed`, which marks the knobs seeded.
    const seeded = await createDetachedSession(ctx, {
      id: brandString<SessionId>('sess-fold-seeded'),
      seed: [{ type: 'turn/start', seq: SessionSeq(0), time: 0, data: { turn: 1 } }],
    })
    expect(checkpointRowsOf(ctx, seeded).permissions?.val).toMatchObject({ seeded: true })
  })
})

describe('PermissionPresetService', () => {
  it('does not activate without the required projection registry', async () => {
    const ctx = await mounted({ projection: false })
    expect(ctx.get('permissionPresets')).toBeUndefined()
  })

  it('advertises the preset table in declaration order and resolves bundles', async () => {
    const ctx = await mounted()
    expect(ctx.permissionPresets.names).toEqual(['workspace-write', 'danger-full-access'])
    expect(ctx.permissionPresets.resolve('danger-full-access')).toMatchObject({ sandbox: 'danger-full-access', approval: 'never' })
    expect(() => ctx.permissionPresets.resolve('plan')).toThrow(/unknown preset "plan"/)
  })

  it('publishes an effect-scoped current-session preset and removes it on unload', async () => {
    const ctx = await mounted()
    const fiber = await mountAuto(ctx)
    expect(ctx.permissionPresets.names).toEqual(['workspace-write', 'danger-full-access', AUTO_PRESET])
    expect(ctx.permissionPresets.resolve(AUTO_PRESET)).toEqual({
      sandbox: 'danger-full-access', approval: 'ask',
    })
    // Auto alone carries the mark that keeps a client without its warning from offering it.
    expect(ctx.permissionPresets.optionOf(AUTO_PRESET)).toEqual({
      value: AUTO_PRESET,
      name: AUTO_PRESET,
      requiresConfirmation: true,
    })
    expect(ctx.permissionPresets.optionOf('danger-full-access')).not.toHaveProperty('requiresConfirmation')

    await fiber.dispose()
    expect(ctx.permissionPresets.names).toEqual(['workspace-write', 'danger-full-access'])
    expect(() => ctx.permissionPresets.resolve(AUTO_PRESET)).toThrow(/unknown preset "auto"/)
  })

  it('refuses calls of a Session that still selects Auto after its integration left', async () => {
    const ctx = await mounted()
    const fiber = await mountAuto(ctx)
    let ran = 0
    ctx.tools.register(defineTool({
      name: 'probe', description: 'Probe.', lease: 'read', parameters: {},
      output: { schema: { type: 'json' }, render: () => [] },
      execute: () => { ran += 1; return Promise.resolve(null) },
    }))
    const auto = (await ctx.agents.create({ sessionId: brandString<SessionId>('sess-auto-left') })).agent
    const other = (await ctx.agents.create({ sessionId: brandString<SessionId>('sess-other') })).agent
    ctx.permissionPresets.set(auto.session, AUTO_PRESET)
    const run = async (agent: typeof auto) => (await ctx.tools.execute({
      agent,
      calls: [{ type: 'tool-call', name: 'probe', id: ToolCallId(`call-${agent.session.id}-${ran}`), arguments: '{}' }],
      signal: new AbortController().signal,
    })).results[0]?.result

    expect(await run(auto)).toMatchObject({ isError: false })
    await fiber.dispose()
    expect(await run(auto)).toMatchObject({
      isError: true,
      error: {
        message: 'Auto mode is not available, so this call was not executed.',
        info: { name: 'AutoPresetUnavailableError', code: 'AUTO_PRESET_UNAVAILABLE' },
      },
    })
    expect(await run(other)).toMatchObject({ isError: false })
    const standalone = await ctx.tools.execute({
      calls: [{ type: 'tool-call', name: 'probe', id: ToolCallId('call-standalone'), arguments: '{}' }],
      signal: new AbortController().signal,
    })
    expect(standalone.results[0]?.result).toMatchObject({ isError: false })
    expect(ran).toBe(3)
  })

  it('rejects a duplicate Auto integration', async () => {
    const ctx = await mounted()
    ctx.permissionPresets.registerAuto(() => {})
    expect(() => ctx.permissionPresets.registerAuto(() => {}))
      .toThrow(/already registered/)
  })

  it('runs Auto admission before any write, including a no-op selection', async () => {
    const ctx = await mounted()
    let admissions = 0
    await mountAuto(ctx, () => { admissions += 1 })
    const session = (await ctx.agents.create({ sessionId: brandString<SessionId>('sess-auto-admit') })).agent.session
    const baseline = session.snapshotEvents().length

    ctx.permissionPresets.set(session, AUTO_PRESET)
    expect(admissions).toBe(1)
    expect(session.snapshotEvents().slice(baseline).map(event => [event.type, event.data])).toEqual([
      ['permission/preset', { preset: AUTO_PRESET }],
      ['sandbox/mode', { mode: 'danger-full-access' }],
    ])
    expect(ctx.permissionPresets.current(session)).toBe(AUTO_PRESET)

    ctx.permissionPresets.set(session, AUTO_PRESET)
    expect(admissions).toBe(2)
    expect(session.snapshotEvents()).toHaveLength(baseline + 2)
  })

  it('leaves the session untouched when dynamic admission rejects a selection', async () => {
    const ctx = await mounted()
    await mountAuto(ctx, () => {
      throw new Error('auto mode is closing')
    })
    const session = freshSession('sess-auto-closed')
    expect(() => {
      ctx.permissionPresets.set(session, AUTO_PRESET)
    }).toThrow(/closing/)
    expect(session.snapshotEvents()).toEqual([])
  })

  it('switches between Auto and Full access through identity and approval policy', async () => {
    const config = { presets: {
      'read-only': { sandbox: 'read-only', approval: 'ask' },
      'workspace-write': { sandbox: 'workspace-write', approval: 'ask' },
      'danger-full-access': { sandbox: 'danger-full-access', approval: 'never' },
    } } satisfies NonNullable<Parameters<typeof PermissionPresetService.Config>[0]>
    const ctx = await mounted({ config })
    await mountAuto(ctx)
    const session = freshSession('shared-bundle-switch')
    ctx.permissionPresets.set(session, AUTO_PRESET)
    const baselineLength = session.snapshotEvents().length

    ctx.permissionPresets.set(session, 'danger-full-access')
    expect(session.snapshotEvents().slice(baselineLength).map(event => [event.type, event.data])).toEqual([
      ['permission/preset', { preset: 'danger-full-access' }],
      ['approval/policy', { policy: 'never' }],
    ])
    expect(ctx.permissionPresets.current(session)).toBe('danger-full-access')

    ctx.permissionPresets.set(session, AUTO_PRESET)
    expect(session.snapshotEvents().slice(baselineLength + 2).map(event => [event.type, event.data])).toEqual([
      ['permission/preset', { preset: AUTO_PRESET }],
      ['approval/policy', { policy: 'ask' }],
    ])
    expect(ctx.permissionPresets.current(session)).toBe(AUTO_PRESET)

    session.append('approval/policy', { policy: 'never' })
    expect(ctx.permissionPresets.current(session)).toBe(AUTO_PRESET)
  })

  it('records a switch reason and restores effective knobs when a later write fails', async () => {
    const ctx = await mounted()
    const session = freshSession('sess-permission-audit')
    ctx.permissionPresets.set(session, 'danger-full-access', 'run the trusted toolchain')
    expect(session.snapshotEvents().map(event => [event.type, event.data])).toEqual([
      ['permission/preset', { preset: 'danger-full-access', reason: 'run the trusted toolchain' }],
      ['sandbox/mode', { mode: 'danger-full-access' }],
      ['approval/policy', { policy: 'never' }],
    ])
    expect(ctx.permissionPresets.selection(session)).toEqual({
      currentValue: 'danger-full-access', sandboxMode: 'danger-full-access', approvalPolicy: 'never', needsRepair: false,
    })

    interceptAppend(session, (type, data) =>
      type === 'approval/policy' && (data as { policy?: string }).policy === 'ask' ? 'approval write failed' : undefined)
    expect(() => { ctx.permissionPresets.set(session, 'workspace-write', 'restore confinement') })
      .toThrow(/previous permission was restored through compensating events/)
    expect(ctx.permissionPresets.selection(session)).toEqual({
      currentValue: 'danger-full-access', sandboxMode: 'danger-full-access', approvalPolicy: 'never', needsRepair: false,
    })
    expect(session.snapshotEvents().map(event => event.type)).toEqual([
      'permission/preset', 'sandbox/mode', 'approval/policy',
      'permission/preset', 'sandbox/mode', 'permission/preset', 'sandbox/mode',
    ])

    interceptAppend(session, (type, data) => {
      if (type === 'approval/policy') return 'approval write failed'
      if (type === 'sandbox/mode' && (data as { mode?: string }).mode === 'danger-full-access') return 'sandbox restoration failed'
      return undefined
    })
    expect(() => { ctx.permissionPresets.set(session, 'workspace-write', 'retry') })
      .toThrow(/compensation failed/)
    expect(session.snapshotEvents().at(-1)?.type).toBe('permission/preset')
  })

  it('reports an unpinned Session as a repair state, then the switched preset', async () => {
    const ctx = await mounted()
    const session = freshSession('sess-current')
    expect(ctx.permissionPresets.current(session)).toBe(CUSTOM_PRESET)
    expect(ctx.permissionPresets.selection(session)).toEqual({ currentValue: CUSTOM_PRESET, needsRepair: true })
    ctx.permissionPresets.set(session, 'danger-full-access')
    expect(ctx.permissionPresets.current(session)).toBe('danger-full-access')
  })

  it('a knob state matching no table entry derives custom — a state, not an error', async () => {
    const ctx = await mounted()
    const session = freshSession('sess-custom')
    session.append('sandbox/mode', { mode: 'read-only' })
    expect(ctx.permissionPresets.current(session)).toBe(CUSTOM_PRESET)
    ctx.permissionPresets.set(session, 'danger-full-access')
    expect(ctx.permissionPresets.current(session)).toBe('danger-full-access')
    expect(() => ctx.permissionPresets.resolve(CUSTOM_PRESET)).toThrow(/unknown preset/)
  })

  it('composition defaults outside the table still derive custom when an explicit new-session default is configured', async () => {
    const ctx = await mounted({
      approvalDefault: 'never',
      config: { defaultPreset: 'workspace-write' },
    })
    const session = freshSession('sess-defaults-custom')
    expect(ctx.permissionPresets.current(session)).toBe(CUSTOM_PRESET)
  })

  it('the fold breaks bundle ties; a stale fold no longer matching falls back to table order', async () => {
    const ctx = await mounted({ config: { presets: {
      'workspace-write': { sandbox: 'workspace-write', approval: 'ask' },
      agentish: { sandbox: 'workspace-write', approval: 'ask' },
      'danger-full-access': { sandbox: 'danger-full-access', approval: 'never' },
    } } })
    const session = freshSession('sess-tie')
    ctx.permissionPresets.set(session, 'agentish')
    expect(ctx.permissionPresets.current(session)).toBe('agentish')
    session.append('approval/policy', { policy: 'never' })
    session.append('sandbox/mode', { mode: 'danger-full-access' })
    expect(ctx.permissionPresets.current(session)).toBe('danger-full-access')
  })

  it('set() writes through: one preset event plus both knob events', async () => {
    const ctx = await mounted()
    const session = freshSession('sess-set')
    ctx.permissionPresets.set(session, 'danger-full-access')
    expect(session.snapshotEvents().map(e => [e.type, e.data])).toEqual([
      ['permission/preset', { preset: 'danger-full-access' }],
      ['sandbox/mode', { mode: 'danger-full-access' }],
      ['approval/policy', { policy: 'never' }],
    ])
  })

  it('set() to the current preset is a no-op when the knobs already match (clicks are not switches)', async () => {
    const ctx = await mounted()
    const session = (await ctx.agents.create({ sessionId: brandString<SessionId>('sess-noop') })).agent.session
    const baseline = session.snapshotEvents().length
    ctx.permissionPresets.set(session, 'workspace-write')
    expect(session.snapshotEvents()).toHaveLength(baseline)
  })

  it('re-asserting a preset from a drifted (custom) state re-records the choice and repairs the knob', async () => {
    const ctx = await mounted()
    const session = freshSession('sess-drift')
    ctx.permissionPresets.set(session, 'danger-full-access')
    // Re-selecting from a drifted state records the choice and repairs only
    // the changed knob.
    session.append('sandbox/mode', { mode: 'read-only' })
    ctx.permissionPresets.set(session, 'danger-full-access')
    const tail = session.snapshotEvents().slice(4)
    expect(tail.map(e => [e.type, e.data])).toEqual([
      ['permission/preset', { preset: 'danger-full-access' }],
      ['sandbox/mode', { mode: 'danger-full-access' }],
    ])
  })

  it('rejects composition over a non-confining executor at load', async () => {
    await expect(mounted({ bashDefault: undefined }))
      .rejects.toThrow(/does not confine/)
  })

  it('optionOf() presents shipped labels/descriptions, falls back to the raw key, and fixes custom', async () => {
    const ctx = await mounted()
    expect(ctx.permissionPresets.optionOf('danger-full-access')).toEqual({ value: 'danger-full-access', name: 'danger-full-access', description: 'Full file access without approval prompts.' })
    expect(ctx.permissionPresets.optionOf('custom')).toEqual({ value: 'custom', name: 'Custom', description: 'Current sandbox and approval settings do not match a preset.' })
    const bare = await mounted({ config: { presets: { plain: { sandbox: 'workspace-write', approval: 'ask' } } } })
    expect(bare.permissionPresets.optionOf('plain')).toEqual({ value: 'plain', name: 'plain' })
    expect(() => ctx.permissionPresets.optionOf('plan')).toThrow(/unknown preset/)
  })

  it('rejects a configured preset whose sandbox mode is outside the vocabulary', async () => {
    await expect(mounted({
      config: { presets: { plain: { sandbox: 'yolo' as never, approval: 'ask' } } },
    })).rejects.toThrow()
  })

  it('rejects a table entry named custom (reserved for the derived state)', async () => {
    await expect(mounted({ config: { presets: { custom: { sandbox: 'read-only', approval: 'ask' } } } }))
      .rejects.toThrow(/reserved for the derived not-a-preset state/)
  })

  it('reserves auto for an integration contribution instead of configured defaults', async () => {
    await expect(mounted({ config: { presets: { auto: { sandbox: 'danger-full-access', approval: 'never' } } } }))
      .rejects.toThrow(/"auto" is reserved/)
  })

  it('requires an explicit default when composition defaults match no preset', async () => {
    await expect(mounted({ approvalDefault: 'never' }))
      .rejects.toThrow(/configure defaultPreset explicitly/)
  })

  it('reads a schema-less approval stand-in as the ask default', async () => {
    const ctx = await mounted({ approvalDefault: undefined })
    const session = (await ctx.agents.create({ sessionId: brandString<SessionId>('sess-standin') })).agent.session
    const baseline = session.snapshotEvents().length
    ctx.permissionPresets.set(session, 'workspace-write')
    expect(session.snapshotEvents()).toHaveLength(baseline)
    expect(ctx.permissionPresets.current(session)).toBe('workspace-write')
  })
})

describe('new-session default', () => {
  it('rejects persisted Auto before publication when its integration is absent', async () => {
    const ctx = await mounted()
    const source = freshSession('auto-source')
    source.append('permission/preset', { preset: AUTO_PRESET })
    source.append('sandbox/mode', { mode: 'danger-full-access' })
    source.append('approval/policy', { policy: 'never' })

    const id = brandString<SessionId>('auto-without-integration')
    await expect(seededSession(ctx, id, source.snapshotEvents())).rejects.toThrow(/cannot restore preset "auto"/)
    expect(ctx.sessions.get(id)).toBeUndefined()
    expect(source.snapshotEvents().at(-1)).toMatchObject({ type: 'approval/policy' })
  })

  it('admits persisted Auto through the live integration without rewriting it', async () => {
    const ctx = await mounted()
    let admissions = 0
    await mountAuto(ctx, () => { admissions += 1 })
    const source = freshSession('auto-source-present')
    source.append('permission/preset', { preset: AUTO_PRESET })
    source.append('sandbox/mode', { mode: 'danger-full-access' })
    source.append('approval/policy', { policy: 'never' })

    const resumed = await seededSession(ctx, 'auto-with-integration', source.snapshotEvents())
    expect(admissions).toBe(1)
    expect(ctx.permissionPresets.current(resumed)).toBe(AUTO_PRESET)
    expect(resumed.snapshotEvents().filter(event => event.type === 'permission/preset')).toHaveLength(1)
  })

  it('pins the current setting into each new session without changing earlier sessions', async () => {
    const ctx = await mountedStore()
    const observed: string[][] = []
    ctx.on('session/created', (session) => {
      observed.push(session.snapshotEvents().map(event => event.type))
    })
    ctx.on('agent/created', ({ agent }) => {
      observed.push(agent.session.snapshotEvents().map(event => event.type))
    })
    const first = (await ctx.agents.create({ sessionId: brandString<SessionId>('first') })).agent.session
    expect(observed).toEqual([
      [],
      ['permission/preset', 'sandbox/mode', 'approval/policy'],
    ])
    expect(first.snapshotEvents().map(event => [event.type, event.data])).toEqual([
      ['permission/preset', { preset: 'workspace-write', source: 'default' }],
      ['sandbox/mode', { mode: 'workspace-write', source: 'default' }],
      ['approval/policy', { policy: 'ask', source: 'default' }],
    ])

    await configurations.get(ctx)!.update({
      defaultPreset: 'danger-full-access',
    })
    expect(ctx.permissionPresets.defaultPreset).toBe('danger-full-access')
    const second = (await ctx.agents.create({ sessionId: brandString<SessionId>('second') })).agent.session
    expect(ctx.permissionPresets.current(first)).toBe('workspace-write')
    expect(ctx.permissionPresets.current(second)).toBe('danger-full-access')
    expect(second.snapshotEvents().map(event => event.type)).toEqual([
      'permission/preset', 'sandbox/mode', 'approval/policy',
    ])
  })

  it('preserves a seeded legacy session instead of applying the latest user default', async () => {
    const ctx = await mountedStore()
    await configurations.get(ctx)!.update({
      defaultPreset: 'danger-full-access',
    })
    const legacy = freshSession('legacy-source')
    legacy.append('turn/start', { turn: 1 })
    legacy.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    const resumed = await seededSession(ctx, 'legacy-resumed', legacy.snapshotEvents())
    expect(ctx.permissionPresets.current(resumed)).toBe('workspace-write')
    expect(resumed.snapshotEvents().slice(-3).map(event => event.type)).toEqual([
      'permission/preset', 'sandbox/mode', 'approval/policy',
    ])
  })

  it('pins the configured default when a creation starts from an empty stored log', async () => {
    const ctx = await mountedStore()
    await configurations.get(ctx)!.update({
      defaultPreset: 'danger-full-access',
    })
    const created = await seededSession(ctx, 'empty-seed', [])
    expect(ctx.permissionPresets.current(created)).toBe('danger-full-access')
    expect(created.snapshotEvents().map(event => event.type)).toEqual([
      'permission/preset', 'sandbox/mode', 'approval/policy',
    ])
  })

  it('pins sessions that already exist when the service remounts', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)
    ctx.provide('shell', {
      sandboxMode: 'workspace-write',
      resolve() { throw new Error('permission tests do not execute bash') },
      run() { throw new Error('permission tests do not execute bash') },
      start() { throw new Error('permission tests do not execute bash') },
    })
    ctx.provide('approval', { config: { policy: 'ask' } })
    const existing = (await ctx.agents.create({ sessionId: brandString<SessionId>('existing-before-permission') })).agent.session
    expect(existing.snapshotEvents()).toEqual([])

    configurations.set(ctx, await liveConfig(ctx, PermissionPresetService))
    expect(existing.snapshotEvents().map(event => event.type)).toEqual([
      'permission/preset', 'sandbox/mode', 'approval/policy',
    ])
    expect(ctx.permissionPresets.current(existing)).toBe('workspace-write')
  })

  it('preserves existing knob overrides when the service remounts over a knob-bearing session', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)
    ctx.provide('shell', {
      sandboxMode: 'workspace-write',
      resolve() { throw new Error('permission tests do not execute bash') },
      run() { throw new Error('permission tests do not execute bash') },
      start() { throw new Error('permission tests do not execute bash') },
    })
    ctx.provide('approval', { config: { policy: 'ask' } })
    const existing = (await ctx.agents.create({ sessionId: brandString<SessionId>('existing-knobs') })).agent.session
    existing.append('sandbox/mode', { mode: 'read-only' })
    existing.append('approval/policy', { policy: 'never' })

    configurations.set(ctx, await liveConfig(ctx, PermissionPresetService))
    // The remount sweep must read the folded knob events instead of treating
    // the session as fresh; no default preset events may overwrite the
    // overrides (read-only + never matches no preset table entry).
    expect(existing.snapshotEvents().map(event => event.type)).toEqual([
      'sandbox/mode', 'approval/policy',
    ])
    expect(ctx.permissionPresets.current(existing)).toBe(CUSTOM_PRESET)
  })

  it('distinguishes the pinned deployment default from an explicit user selection', async () => {
    const ctx = await mountedStore()
    const session = (await ctx.agents.create({ sessionId: SessionId('permission-selection') })).agent.session
    // The initial pin records where its values came from, so it is not an explicit choice.
    expect(ctx.permissionPresets.hasExplicitSelection(session)).toBe(false)
    expect(session.snapshotEvents().map(event => event.data)).toEqual([
      { preset: 'workspace-write', source: 'default' },
      { mode: 'workspace-write', source: 'default' },
      { policy: 'ask', source: 'default' },
    ])

    // The user command / composer switch writes the same events without a
    // source: that selection now outranks every deployment default.
    ctx.permissionPresets.set(session, 'danger-full-access')
    expect(ctx.permissionPresets.hasExplicitSelection(session)).toBe(true)
    expect(session.snapshotEvents().slice(-3).map(event => [event.type, event.data])).toEqual([
      ['permission/preset', { preset: 'danger-full-access' }],
      ['sandbox/mode', { mode: 'danger-full-access' }],
      ['approval/policy', { policy: 'never' }],
    ])
  })

  it('preserves an explicit preset when the service mounts over an existing session', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)
    ctx.provide('shell', {
      sandboxMode: 'workspace-write',
      resolve() { throw new Error('permission tests do not execute bash') },
      run() { throw new Error('permission tests do not execute bash') },
      start() { throw new Error('permission tests do not execute bash') },
    })
    ctx.provide('approval', { config: { policy: 'ask' } })
    const existing = (await ctx.agents.create({ sessionId: SessionId('existing-explicit') })).agent.session
    // The durable shape a previous mount left after the user switched preset.
    existing.append('permission/preset', { preset: 'danger-full-access' })
    existing.append('sandbox/mode', { mode: 'danger-full-access' })
    existing.append('approval/policy', { policy: 'never' })

    configurations.set(ctx, await liveConfig(ctx, PermissionPresetService))
    expect(existing.snapshotEvents().map(event => event.type)).toEqual([
      'permission/preset', 'sandbox/mode', 'approval/policy',
    ])
    expect(ctx.permissionPresets.current(existing)).toBe('danger-full-access')
    expect(ctx.permissionPresets.hasExplicitSelection(existing)).toBe(true)
  })

  it('fills only missing legacy facts and preserves an unmatched seeded combination', async () => {
    const ctx = await mountedStore()
    const partial = freshSession('partial-source')
    partial.append('sandbox/mode', { mode: 'workspace-write' })
    partial.append('approval/policy', { policy: 'ask' })
    const resumed = await seededSession(ctx, 'partial-resumed', partial.snapshotEvents())
    expect(resumed.snapshotEvents().at(-1)).toMatchObject({
      type: 'permission/preset',
      data: { preset: 'workspace-write' },
    })

    const custom = freshSession('custom-source')
    custom.append('sandbox/mode', { mode: 'read-only' })
    custom.append('approval/policy', { policy: 'never' })
    const unmatched = await seededSession(ctx, 'custom-resumed', custom.snapshotEvents())
    expect(ctx.permissionPresets.current(unmatched)).toBe(CUSTOM_PRESET)
    expect(unmatched.snapshotEvents().at(-1)?.type).toBe('session/end-seed')
  })

  it('materializes ask when a legacy seed and approval stand-in omit the policy', async () => {
    const ctx = await mountedStore({ approvalDefault: undefined })
    const partial = freshSession('approval-fallback-source')
    partial.append('sandbox/mode', { mode: 'workspace-write' })
    const resumed = await seededSession(ctx, 'approval-fallback-resumed', partial.snapshotEvents())
    expect(resumed.snapshotEvents().at(-1)).toMatchObject({
      type: 'approval/policy',
      data: { policy: 'ask' },
    })
  })

  it('allows a live dynamic preset such as Auto as default and falls back when absent', async () => {
    const ctx = await mountedStore()
    let admissions = 0
    const fiber = await mountAuto(ctx, () => { admissions += 1 })
    expect(ctx.permissionPresets.catalog().defaultOptions.map(option => option.value))
      .toEqual(['workspace-write', 'danger-full-access', AUTO_PRESET])

    await configurations.get(ctx)!.update({ defaultPreset: AUTO_PRESET })
    expect(ctx.permissionPresets.defaultPreset).toBe(AUTO_PRESET)
    expect(ctx.permissionPresets.catalog().defaultPreset).toBe(AUTO_PRESET)

    const session = (await ctx.agents.create({ sessionId: brandString<SessionId>('auto-default') })).agent.session
    expect(admissions).toBe(1)
    expect(ctx.permissionPresets.current(session)).toBe(AUTO_PRESET)

    // Uninstalling Auto falls back to the composed default rather than breaking catalog reads.
    await fiber.dispose()
    expect(ctx.permissionPresets.catalog().defaultOptions.map(option => option.value))
      .toEqual(['workspace-write', 'danger-full-access'])
    expect(ctx.permissionPresets.defaultPreset).toBe('workspace-write')
    expect(ctx.permissionPresets.catalog().defaultPreset).toBe('workspace-write')

    // A bogus configured preset still fails loud until repaired.
    await configurations.get(ctx)!.update({ defaultPreset: 'nonexistent' })
    expect(() => ctx.permissionPresets.defaultPreset).toThrow(/unknown default preset/)
    await configurations.get(ctx)!.update({ defaultPreset: 'workspace-write' })
    expect(ctx.permissionPresets.defaultPreset).toBe('workspace-write')
  })

  it('defers validating a configured Auto default at startup until its integration mounts', async () => {
    const ctx = await mounted({ config: { defaultPreset: AUTO_PRESET } })
    expect(ctx.permissionPresets.defaultPreset).toBe('workspace-write')
    await mountAuto(ctx)
    expect(ctx.permissionPresets.defaultPreset).toBe(AUTO_PRESET)
  })

  it('rejects a static unknown defaultPreset or custom at startup and fails when no fallback exists', async () => {
    await expect(mounted({ config: { defaultPreset: 'custom' } }))
      .rejects.toThrow(/unknown default preset "custom"/)
    await expect(mounted({ config: { defaultPreset: 'plan' } }))
      .rejects.toThrow(/unknown preset "plan"/)
    const noFallback = await mounted({ approvalDefault: 'never', config: { defaultPreset: AUTO_PRESET } })
    expect(() => noFallback.permissionPresets.defaultPreset).toThrow(/unknown default preset "auto"/)
  })
})

describe('PermissionPresetService.setPreset', () => {
  it('switches a live Session and reports the selection it reads back', async () => {
    const ctx = await mountedStore()
    const session = (await ctx.agents.create({ sessionId: brandString<SessionId>('set-preset-live') })).agent.session
    expect(ctx.permissionPresets.current(session)).toBe('workspace-write')

    expect(ctx.permissionPresets.setPreset({ sessionId: session.id, preset: 'danger-full-access' }))
      .toEqual({
        currentValue: 'danger-full-access', sandboxMode: 'danger-full-access', approvalPolicy: 'never', needsRepair: false,
      })
    expect(ctx.permissionPresets.current(session)).toBe('danger-full-access')
    expect(session.snapshotEvents().at(-1)).toMatchObject({ type: 'approval/policy', data: { policy: 'never' } })
  })

  it('selecting the preset already in effect writes nothing', async () => {
    const ctx = await mountedStore()
    const session = (await ctx.agents.create({ sessionId: brandString<SessionId>('set-preset-same') })).agent.session
    const before = session.snapshotEvents().length

    expect(ctx.permissionPresets.setPreset({ sessionId: session.id, preset: 'workspace-write' }))
      .toEqual({
        currentValue: 'workspace-write', sandboxMode: 'workspace-write', approvalPolicy: 'ask', needsRepair: false,
      })
    expect(session.snapshotEvents()).toHaveLength(before)
  })

  it('refuses an unknown preset with a bad-request Remote error and writes nothing', async () => {
    const ctx = await mountedStore()
    const session = (await ctx.agents.create({ sessionId: brandString<SessionId>('set-preset-unknown') })).agent.session
    const before = session.snapshotEvents().length

    expect(() => ctx.permissionPresets.setPreset({ sessionId: session.id, preset: 'plan' }))
      .toThrow(expect.objectContaining({ code: 'gateway/bad-request' }))
    expect(session.snapshotEvents()).toHaveLength(before)
  })

  it('refuses a Session this process does not hold live', async () => {
    const ctx = await mountedStore()
    expect(() => ctx.permissionPresets.setPreset({ sessionId: brandString<SessionId>('set-preset-absent'), preset: 'workspace-write' }))
      .toThrow(expect.objectContaining({ code: 'gateway/bad-request' }))
  })

  it('a wire call names only the Session, so no Agent notice is queued', async () => {
    const ctx = await mountedStore()
    const { agent } = await ctx.agents.create({ sessionId: brandString<SessionId>('set-preset-wire') })

    ctx.permissionPresets.setPreset({ sessionId: agent.session.id, preset: 'danger-full-access' })
    expect(ctx.permissionPresets.current(agent.session)).toBe('danger-full-access')
    expect(agent.session.snapshotEvents().some(event =>
      JSON.stringify(event).includes('changed the approval policy'))).toBe(false)
  })
})
