import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent } from '@deepseek-ai/dsh-agent'
import FeatureService from '@deepseek-ai/dsh-feature'
import { createLiveSession, registerTestAgent } from '@deepseek-ai/dsh-agent-loop-testkit'
import { agentPresetProjectionDefinition } from '@deepseek-ai/dsh-agent-preset-registry'
import { SESSION_FORMAT_VERSION, type SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import type { SessionHeader } from '@deepseek-ai/dsh-session'
import { SessionAlreadyOwnedError } from '@deepseek-ai/dsh-session-persistence'
import type { SessionObservation } from '@deepseek-ai/dsh-session-query'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ApiSessionAgentController,
  ApiSessionCwdConflict,
} from '../src/agent.ts'
import { attachStoredSession, installSessionReadTestServices, mountTestPersistence, storeSession } from './test-remote.ts'
import { brandString } from '@deepseek-ai/dsh-brand'

const roots: Context[] = []

/** Session cwd roots created per test, removed after their context settles. */
const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(ctx => ctx.fiber.dispose()))
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function harness(
  options: { fs?: boolean; workspaceRole?: boolean } = {},
): Promise<{ ctx: Context; agents: ApiSessionAgentController }> {
  const ctx = new Context()
  roots.push(ctx)
  await ctx.plugin(TypertRegistry)
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(FeatureService, { workspaceRole: options.workspaceRole ?? true })
  await mountTestPersistence(ctx)
  await installSessionReadTestServices(ctx)
  if (options.fs !== false) {
    ctx.provide('fs', {
      resolve: async (path: string) => path,
      processPath: (path: string) => path,
    } as never)
  }
  ctx.provide('workspaceRegistry', { resolveByPath: async () => undefined } as never)
  await ctx.sessionProjections.register(agentPresetProjectionDefinition)
  ctx.provide('agentDefaultModel', {
    currentSelection: () => ({ provider: 'fixture', model: 'fixture-model' }),
    saveSelection: () => Promise.resolve(),
  } as never)
  const agents = new ApiSessionAgentController(ctx)
  agents.initialize()
  return { ctx, agents }
}

function header(id: string, cwd: string | null = '/workspace'): SessionHeader {
  return {
    version: SESSION_FORMAT_VERSION,
    id: brandString<SessionId>(id),
    createdAt: 1,
    isSeeded: false,
    ...(cwd === null ? {} : { cwd }),
  }
}

/** An Agent over a Session created live on the mounted provider, which stores it. */
async function agent(ctx: Context, meta: SessionHeader): Promise<Agent> {
  const session = await createLiveSession(ctx, { id: meta.id, meta })
  return { id: meta.id, session, status: 'idle', ctx } as Agent
}

/** A retained observation of an ordinary stored Session, as the Host hands one to a resume. */
function observationOf(meta: SessionHeader): SessionObservation {
  return {
    source: 'prepared',
    header: meta,
    events: [],
    cursor: -1,
    projections: { asOfSeq: -1, values: {} },
    retain: vi.fn(),
    [Symbol.dispose]: vi.fn(),
  } as unknown as SessionObservation
}

function unpublishedAgent(ctx: Context, meta: SessionHeader): Agent {
  return {
    id: meta.id,
    session: { id: meta.id, header: meta, events: [] },
    status: 'idle',
    ctx,
  } as unknown as Agent
}

describe('ApiSession identity failures', () => {
  it('describes cwd conflicts with and without a recorded cwd', () => {
    expect(new ApiSessionCwdConflict(brandString<SessionId>('missing-cwd'), '/wanted', undefined).message)
      .toContain('records no cwd')
    expect(new ApiSessionCwdConflict(brandString<SessionId>('wrong-cwd'), '/wanted', '/existing').message)
      .toContain('belongs to "/existing"')
  })
})

describe('ApiSession Agent lookup and recovery', () => {
  it('resumes directly from a retained observation and rejects an invalid observed header', async () => {
    const { ctx, agents } = await harness()
    const meta = header('observed-resume')
    const resumed = unpublishedAgent(ctx, meta)
    const resume = vi.spyOn(ctx.agents, 'resume').mockResolvedValue({
      agent: resumed,
      dispose: () => Promise.resolve(),
    })
    const observed = observationOf(meta)

    await expect(agents.resolveObservedAgent(observed)).resolves.toEqual({ agent: resumed })
    expect(resume).toHaveBeenCalledWith(expect.objectContaining({ resumeSessionId: meta.id }))

    const invalid = {
      ...observed,
      header: header('observed-without-cwd', null),
    } as SessionObservation
    await expect(agents.resolveObservedAgent(invalid)).resolves.toMatchObject({
      error: { code: 'session/not-found' },
    })
  })

  it('projects live Agent contexts and maps missing cold identities through Typert lookup failures', async () => {
    const { ctx } = await harness()
    const live = await agent(ctx, header('live'))
    await registerTestAgent(ctx, live)
    const host = ctx.typert.contexts.getHost('agent')
    if (host === undefined) throw new Error('Agent Context resolver was not registered')

    await expect(host.resolve(live.id)).resolves.toBe(live.ctx)
    await expect(host.resolve(brandString<SessionId>('missing'))).rejects.toMatchObject({ code: 'session/not-found' })
  })

  it('returns raced ordinary Agents and ownership failures after resume throws', async () => {
    const ordinary = await harness()
    const ordinaryMeta = await storeSession(ordinary.ctx, header('ordinary-race'))
    // The raced winner publishes the stored log live, as another resume of the same Session would.
    vi.spyOn(ordinary.ctx.agents, 'resume').mockImplementation(async () => {
      const session = await attachStoredSession(ordinary.ctx, ordinaryMeta.id)
      await registerTestAgent(ordinary.ctx, { id: session.id, session, status: 'idle', ctx: ordinary.ctx } as Agent)
      throw new Error('raced publication')
    })
    const resolved = await ordinary.agents.resolveAgent(ordinaryMeta.id)
    expect(resolved).toEqual({ agent: ordinary.ctx.agents.get(ordinaryMeta.id) })

    // A retained observation of an ordinary Session races with a subagent child created under its id.
    const child = await harness()
    const childMeta = header('child-race')
    vi.spyOn(child.ctx.agents, 'resume').mockImplementation(async () => {
      await agent(child.ctx, { ...childMeta, parentSession: brandString<SessionId>('parent'), origin: 'subagent' })
      throw new Error('raced child publication')
    })
    await expect(child.agents.resolveObservedAgent(observationOf(childMeta))).resolves.toMatchObject({
      error: { code: 'session/agent-busy' },
    })
  })

  it('reports not-found and ordinary resume failures without fabricating an Agent', async () => {
    const missing = await harness()
    await expect(missing.agents.resolveAgent(brandString<SessionId>('missing'))).resolves.toMatchObject({
      error: { code: 'session/not-found' },
    })

    const failed = await harness()
    const meta = await storeSession(failed.ctx, header('failed'))
    vi.spyOn(failed.ctx.agents, 'resume').mockRejectedValue(new Error('factory unavailable'))
    await expect(failed.agents.resolveAgent(meta.id)).resolves.toMatchObject({
      error: { code: 'gateway/internal', message: expect.stringContaining('factory unavailable') as string },
    })
  })

  it('identifies a held Session writer without classifying other resume failures as contention', async () => {
    const { ctx, agents } = await harness()
    const meta = await storeSession(ctx, header('owned-session'))
    const resume = vi.spyOn(ctx.agents, 'resume').mockRejectedValue(new SessionAlreadyOwnedError(meta.id))
    await expect(agents.resolveAgent(meta.id)).resolves.toMatchObject({
      error: { code: 'session/writer-held', details: { sessionId: meta.id } },
    })
    resume.mockRejectedValue(Object.assign(new Error('another module copy'), { name: 'SessionAlreadyOwnedError' }))
    await expect(agents.resolveAgent(meta.id)).resolves.toMatchObject({
      error: { code: 'session/writer-held', details: { sessionId: meta.id } },
    })
    resume.mockRejectedValue(new Error('unrelated failure'))
    await expect(agents.resolveAgent(meta.id)).resolves.toMatchObject({
      error: { code: 'gateway/internal' },
    })
  })

  it('retains resume diagnostics for a Session the backend stores', async () => {
    const { ctx, agents } = await harness()
    const meta = header('stored-resume')
    await createLiveSession(ctx, { id: meta.id, meta })
    vi.spyOn(ctx.agents, 'resume').mockRejectedValue(new Error('factory unavailable'))
    await expect(agents.resolveAgent(meta.id)).resolves.toMatchObject({
      error: { code: 'gateway/internal', message: expect.stringContaining('factory unavailable') as string },
    })
  })

  it('requires projected observations before activation', async () => {
    const { agents } = await harness()
    const meta = header('unprojected-observation')
    const observed = {
      source: 'prepared',
      header: meta,
      events: [],
      cursor: -1,
      retain: vi.fn(),
      [Symbol.dispose]: vi.fn(),
    } as unknown as SessionObservation

    expect(() => agents.presetForObservation(observed)).toThrow(
      'Agent activation requires a projected Session observation',
    )
  })
})

describe('ApiSession creation', () => {
  it('rejects a resume that subagent routing adopts before publication', async () => {
    const child = await harness()
    const childMeta = header('resume-child-race')
    // The preset resolution of a retained observation overlaps with a subagent child created under its id.
    child.ctx.provide('agentPresets', {
      resolve: async () => {
        await agent(child.ctx, { ...childMeta, parentSession: brandString<SessionId>('parent'), origin: 'subagent' })
        return Promise.resolve({ id: 'standard' })
      },
      mount: () => Promise.resolve(),
    } as never)
    await expect(child.agents.resolveObservedAgent(observationOf(childMeta))).resolves.toMatchObject({
      error: { code: 'session/agent-busy' },
    })
  })

  it('resolves the configured super workspace to role super and ignores a spoofed ordinary cwd', async () => {
    const { ctx, agents } = await harness()
    const superDir = mkdtempSync(join(tmpdir(), 'dsh-role-super-'))
    const ordinaryDir = mkdtempSync(join(tmpdir(), 'dsh-role-agent-'))
    tempDirs.push(superDir, ordinaryDir)
    const roles = new Map<string, { role: string }>([[superDir, { role: 'super' }]])
    const registry = ctx.get('workspaceRegistry')
    if (registry === undefined) throw new Error('workspace registry fixture missing')
    registry.resolveByPath = (async (path: string) => roles.get(path)) as never
    vi.spyOn(ctx.agents, 'create').mockImplementation(async (request = {}) => ({
      agent: {
        ...unpublishedAgent(ctx, header(request.sessionId ?? 'unknown-session', request.meta?.cwd ?? '/workspace')),
        options: request.agentOptions ?? {},
      },
      dispose: () => Promise.resolve(),
    }))

    expect((await agents.createSession({ cwd: superDir, reusable: () => true })).agent.options.role).toBe('super')
    expect((await agents.createSession({ cwd: ordinaryDir, reusable: () => true })).agent.options.role).toBeUndefined()
    expect((await agents.createSession({ cwd: ordinaryDir, role: 'super', reusable: () => true } as never)).agent.options.role).toBeUndefined()
    roles.set(ordinaryDir, { role: 'not-a-role' })
    await expect(agents.createSession({ cwd: ordinaryDir, reusable: () => true })).rejects.toMatchObject({
      code: 'gateway/internal',
      message: expect.stringContaining('unrecognized role') as string,
    })
  })

  it('keeps upstream role-less Agent composition when workspaceRole is disabled', async () => {
    const { ctx, agents } = await harness({ workspaceRole: false })
    const dir = mkdtempSync(join(tmpdir(), 'dsh-role-disabled-'))
    tempDirs.push(dir)
    const registry = ctx.get('workspaceRegistry')
    if (registry === undefined) throw new Error('workspace registry fixture missing')
    registry.resolveByPath = async () => { throw new Error('disabled workspaceRole must not resolve a Workspace role') }
    vi.spyOn(ctx.agents, 'create').mockImplementation(async (request = {}) => ({
      agent: {
        ...unpublishedAgent(ctx, header(request.sessionId ?? 'unknown-session', request.meta?.cwd ?? '/workspace')),
        options: request.agentOptions ?? {},
      },
      dispose: () => Promise.resolve(),
    }))

    expect((await agents.createSession({ cwd: dir, reusable: () => true })).agent.options.role).toBeUndefined()
  })

  it('fails loudly when the filesystem service is missing instead of recording an uncanonicalized cwd', async () => {
    const { agents } = await harness({ fs: false })
    const dir = mkdtempSync(join(tmpdir(), 'dsh-role-no-fs-'))
    tempDirs.push(dir)
    await expect(agents.createSession({ cwd: dir, reusable: () => true })).rejects.toMatchObject({
      code: 'gateway/internal',
      message: expect.stringContaining('no filesystem service') as string,
    })
  })

  it('surfaces directory creation failure', async () => {
    const { agents } = await harness()
    const parent = mkdtempSync(join(tmpdir(), 'dsh-session-controller-file-'))
    tempDirs.push(parent)
    const file = join(parent, 'file')
    writeFileSync(file, 'not a directory')
    await expect(agents.createSession({ cwd: join(file, 'child'), reusable: () => true }))
      .rejects.toThrow('failed to ensure project directory')
  })
})
