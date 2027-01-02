/**
 * The dispatch-task service is the trusted in-process caller's path to the same
 * task record the `workspace_tasks` tool writes. It carries no role check of
 * its own, so what it must guarantee is that it records under `authorized: true`
 * and forwards the caller's session and cancellation only when they exist.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const createDispatchTask = vi.fn(async () => ({ taskId: 'task-1', created: true }))
const cancelDispatchTask = vi.fn(async () => true)

vi.mock('../src/tasks.ts', () => ({ createDispatchTask, cancelDispatchTask }))

const { createWorkspaceTasksService } = await import('../src/service.ts')

const input = { workspaceId: 'workspace-1', taskId: 'task-1' } as never

describe('the dispatch-task service', () => {
  beforeEach(() => {
    createDispatchTask.mockClear()
    cancelDispatchTask.mockClear()
  })

  it('records a task under an authorized caller', async () => {
    const service = createWorkspaceTasksService({} as Context)

    await expect(service.createDispatchTask(input)).resolves.toEqual({ taskId: 'task-1', created: true })
    expect(createDispatchTask).toHaveBeenCalledWith({}, input, { authorized: true })
  })

  it('forwards the session and cancellation it was given', async () => {
    const service = createWorkspaceTasksService({} as Context)
    const controller = new AbortController()
    const session = { id: 'session-1' } as Session

    await service.createDispatchTask(input, controller.signal, session)

    expect(createDispatchTask).toHaveBeenCalledWith({}, input, {
      authorized: true,
      session,
      signal: controller.signal,
    })
  })

  it('cancels through the same record rules', async () => {
    const service = createWorkspaceTasksService({} as Context)
    const cancelInput = { workspaceId: 'workspace-1', taskId: 'task-1', reason: 'superseded' }

    await expect(service.cancelDispatchTask(cancelInput)).resolves.toBe(true)
    expect(cancelDispatchTask).toHaveBeenCalledWith({}, cancelInput, undefined, undefined)
  })

  it('publishes a frozen service value', () => {
    const service = createWorkspaceTasksService({} as Context)
    expect(Object.isFrozen(service)).toBe(true)
  })
})
