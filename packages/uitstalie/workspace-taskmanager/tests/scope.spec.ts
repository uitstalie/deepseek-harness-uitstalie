/**
 * Scope resolution decides which workspace a call addresses: the caller's own
 * by account or by canonical path, or another one the caller named. A path, a
 * subdirectory, or an unknown id must take the registration refusal instead of
 * becoming a workspace by being addressed.
 */
import type { Context } from '@deepseek-ai/cordis'
import { SESSION_FORMAT_VERSION, SessionId, type Session, type SessionHeader } from '@deepseek-ai/dsh-session'
import type { EnvironmentId, Workspace } from '@deepseek-ai/dsh-workspace'
import { WorkspaceId, realpathNormalize } from '@deepseek-ai/dsh-workspace'
import { describe, expect, it, vi } from 'vitest'
import { resolveWorkspace, workspaceDirectory, workspaceOwningSession } from '../src/scope.ts'
import { WorkspaceScopeError } from '../src/errors.ts'

vi.mock('@deepseek-ai/dsh-workspace', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@deepseek-ai/dsh-workspace')>()
  return { ...actual, realpathNormalize: vi.fn(actual.realpathNormalize) }
})

function workspaceOf(id: string, path: string, sessionIds: string[] = []): Workspace {
  return {
    id: WorkspaceId(id),
    defaultEnvironmentId: path as EnvironmentId,
    title: path,
    role: 'agent',
    createdAt: '2026-07-24T00:00:00.000Z',
    updatedAt: '2026-07-24T00:00:00.000Z',
    sessionIds: sessionIds.map(sessionId => SessionId(sessionId)),
    getSessionHeaders: () => [],
    setTitle: async () => {},
    setRole: async () => {},
    attachSession: async () => {},
    insertSessionBefore: async () => {},
    detachSession: async () => {},
  }
}

function sessionOf(id: string, cwd?: string): Session {
  const sessionId = SessionId(id)
  const header: SessionHeader = {
    version: SESSION_FORMAT_VERSION,
    id: sessionId,
    createdAt: 0,
    isSeeded: false,
    ...cwd === undefined ? {} : { cwd },
  }
  return { id: sessionId, header } as Session
}

function contextOf(registry: unknown): { ctx: Context; info: ReturnType<typeof vi.fn> } {
  const info = vi.fn()
  const wrapped = registry === undefined || typeof (registry as { list?: unknown }).list !== 'function'
    ? registry
    : 'environments' in (registry as object) ? registry : {
      ...(registry as object),
      environments: { mainDirectory: (environmentId: unknown) => String(environmentId) },
    }
  const ctx = {
    get: (name: string) => (name === 'workspaceRegistry' ? wrapped : undefined),
    logger: { info },
  } as never
  return { ctx, info }
}

describe('the workspace directory', () => {
  it('requires a mounted registry', () => {
    const { ctx } = contextOf(undefined)

    expect(() => workspaceDirectory(ctx)).toThrow(WorkspaceScopeError)
    expect(() => workspaceDirectory(ctx)).toThrow('mount the workspace plugin in this profile')
  })

  it('returns the mounted registry operations', () => {
    const registry = {
      list: () => [],
      archivedSessionIds: () => [],
      archiveSession: async () => true,
      environments: { mainDirectory: (environmentId: unknown) => String(environmentId) },
    }
    const { ctx } = contextOf(registry)

    expect(workspaceDirectory(ctx)).toBe(registry)
  })
})

describe('resolving the addressed workspace', () => {
  const home = workspaceOf('workspace-1', '/tmp/one', ['session-1'])
  const other = workspaceOf('workspace-2', '/tmp/two')

  it('defaults to the workspace whose account lists the caller', async () => {
    const { ctx, info } = contextOf({ list: () => [home, other] })

    await expect(resolveWorkspace(ctx, sessionOf('session-1'), 'tasks.list')).resolves.toEqual({
      workspace: home,
      crossWorkspace: false,
    })
    expect(info).not.toHaveBeenCalled()
  })

  it('matches the caller by canonical path when no account lists it', async () => {
    const canonical = await realpathNormalize(process.cwd())
    const directory = { list: () => [workspaceOf('workspace-3', canonical)] }
    const { ctx } = contextOf(directory)

    const scope = await resolveWorkspace(ctx, sessionOf('session-9', process.cwd()), 'tasks.list')

    expect(String(scope.workspace.id)).toBe('workspace-3')
    expect(scope.crossWorkspace).toBe(false)
  })

  it('treats a session without a directory as belonging to no workspace', async () => {
    const { ctx } = contextOf({ list: () => [home, other] })

    await expect(resolveWorkspace(ctx, sessionOf('session-9'), 'tasks.list')).rejects.toThrow('belongs to no registered workspace')
  })

  it('treats a directory that no longer resolves as belonging to no workspace', async () => {
    const { ctx } = contextOf({ list: () => [home, other] })

    await expect(resolveWorkspace(ctx, sessionOf('session-9', '/definitely/not/here'), 'tasks.list')).rejects.toThrow('belongs to no registered workspace')
  })

  it('propagates a rejection that is not an Error instead of reporting no workspace', async () => {
    const { ctx } = contextOf({ list: () => [home, other] })
    vi.mocked(realpathNormalize).mockRejectedValueOnce('transport down')

    await expect(resolveWorkspace(ctx, sessionOf('session-9', '/tmp/gone'), 'tasks.list')).rejects.toBe('transport down')
  })

  it('records a named cross-workspace read and reports it', async () => {
    const { ctx, info } = contextOf({ list: () => [home, other] })

    await expect(resolveWorkspace(ctx, sessionOf('session-1'), 'tasks.get', ' workspace-2 ')).resolves.toEqual({
      workspace: other,
      crossWorkspace: true,
    })
    expect(info).toHaveBeenCalledWith(
      'workspace-tools: cross-workspace %s from session %s into workspace %s',
      'tasks.get',
      'session-1',
      'workspace-2',
    )
  })

  it('names another workspace without recording it when the caller has no account', async () => {
    const { ctx, info } = contextOf({ list: () => [home, other] })

    const scope = await resolveWorkspace(ctx, sessionOf('session-9'), 'tasks.get', 'workspace-2')

    expect(scope.crossWorkspace).toBe(true)
    expect(info).toHaveBeenCalled()
  })

  it('does not record a named workspace that is the caller\'s own', async () => {
    const { ctx, info } = contextOf({ list: () => [home, other] })

    await expect(resolveWorkspace(ctx, sessionOf('session-1'), 'tasks.get', 'workspace-1')).resolves.toEqual({
      workspace: home,
      crossWorkspace: false,
    })
    expect(info).not.toHaveBeenCalled()
  })

  it('refuses an unregistered id with the registration step', async () => {
    const { ctx } = contextOf({ list: () => [home, other] })
    const error = await resolveWorkspace(ctx, sessionOf('session-1'), 'tasks.get', 'workspace-9').catch((thrown: unknown) => thrown)

    expect(error).toBeInstanceOf(WorkspaceScopeError)
    expect(error).toMatchObject({ code: 'WORKSPACE_NOT_REGISTERED' })
    expect((error as WorkspaceScopeError).message).toContain('a subdirectory of a registered workspace is not a workspace')
  })

  it('ignores a blank requested id and falls back to the caller scope', async () => {
    const { ctx } = contextOf({ list: () => [home, other] })

    await expect(resolveWorkspace(ctx, sessionOf('session-1'), 'tasks.list', '   ')).resolves.toEqual({
      workspace: home,
      crossWorkspace: false,
    })
  })
})

describe('the workspace that lists a session', () => {
  it('names the account from the id alone', () => {
    const { ctx } = contextOf({ list: () => [workspaceOf('workspace-1', '/tmp/one', ['session-1']), workspaceOf('workspace-2', '/tmp/two')] })

    expect(String(workspaceOwningSession(ctx, 'session-1')?.id)).toBe('workspace-1')
    expect(workspaceOwningSession(ctx, 'session-9')).toBeUndefined()
  })
})
