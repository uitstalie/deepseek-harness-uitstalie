/**
 * Cross-workspace dispatch relation writing and reply authorization: a
 * delivery is recorded only when it crossed workspaces, and the receiver's
 * reply is authorized by exactly that record.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { mountWorkspaceTools, registerWorkspace } from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'
import { hasInboundDelivery, noteDispatch, workspaceOfSession } from '../src/dispatch.ts'
import { readDispatchRelation, recordDispatchRelation } from '../src/store.ts'

let mounted: WorkspaceToolsHarness
let project: string
let home: string
let sender: TestWorkspace
let receiver: TestWorkspace

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-dispatch-batch-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-dispatch-batch-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  const ctx = new Context()
  mounted = await mountWorkspaceTools(ctx, home)
  const senderDirectory = join(project, 'sender')
  const receiverDirectory = join(project, 'receiver')
  await mkdir(senderDirectory, { recursive: true })
  await mkdir(receiverDirectory, { recursive: true })
  sender = await registerWorkspace(mounted.registry, senderDirectory, 'sender')
  receiver = await registerWorkspace(mounted.registry, receiverDirectory, 'receiver')
})

afterEach(async () => {
  await mounted.ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

test('a workspace is found only through the sessions it accounts for', async () => {
  sender.sessionIds.push(SessionId('super-session'))

  expect(workspaceOfSession(mounted.ctx, 'super-session')).toBe(sender)
  expect(workspaceOfSession(mounted.ctx, 'unaccounted-session')).toBeUndefined()
})

test('a same-workspace delivery records nothing', async () => {
  sender.sessionIds.push(SessionId('super-session'))

  const recorded = await noteDispatch(mounted.ctx, sender, {
    sourceSessionId: 'super-session',
    targetSessionId: 'dev-session',
    action: 'run',
  })

  expect(recorded).toBeUndefined()
  expect(await readDispatchRelation(mounted.ctx, sender.id, 'super-session', 'dev-session')).toBeUndefined()
})

test('a delivery across workspaces records the sender side and authorizes the reply', async () => {
  sender.sessionIds.push(SessionId('super-session'))

  const recorded = await noteDispatch(mounted.ctx, receiver, {
    sourceSessionId: 'super-session',
    targetSessionId: 'dev-session',
    sourceRole: 'super',
    action: 'prompt',
  }, new AbortController().signal)

  expect(recorded).toMatchObject({
    workspaceId: String(receiver.id),
    sourceSessionId: 'super-session',
    targetSessionId: 'dev-session',
    sourceWorkspaceId: String(sender.id),
    sourceRole: 'super',
    lastAction: 'prompt',
    deliveries: 1,
  })
  expect(await hasInboundDelivery(mounted.ctx, receiver, 'dev-session', 'super-session')).toBe(true)
  // Receiving is not dispatching: the reverse pair never authorizes a reply.
  expect(await hasInboundDelivery(mounted.ctx, receiver, 'super-session', 'dev-session', new AbortController().signal)).toBe(false)
})

test('a delivery from an unregistered sender omits the workspace and role', async () => {
  const recorded = await noteDispatch(mounted.ctx, receiver, {
    sourceSessionId: 'unregistered-sender',
    targetSessionId: 'dev-session',
    action: 'message',
  }, new AbortController().signal)

  expect(recorded).toMatchObject({
    workspaceId: String(receiver.id),
    sourceSessionId: 'unregistered-sender',
    targetSessionId: 'dev-session',
    lastAction: 'message',
    deliveries: 1,
  })
  expect(recorded?.firstAt).toBe(recorded?.lastAt)
  expect(recorded?.firstAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  expect(recorded).not.toHaveProperty('sourceWorkspaceId')
  expect(recorded).not.toHaveProperty('sourceRole')
})

test('a repeat delivery merges into the recorded relation without recording a second one', async () => {
  sender.sessionIds.push(SessionId('super-session'))
  await recordDispatchRelation(mounted.ctx, receiver.id, {
    sourceSessionId: 'super-session',
    targetSessionId: 'dev-session',
    sourceRole: 'super',
    lastAction: 'run',
  })

  const recorded = await noteDispatch(mounted.ctx, receiver, {
    sourceSessionId: 'super-session',
    targetSessionId: 'dev-session',
    sourceRole: 'super',
    action: 'append',
  })

  expect(recorded).toMatchObject({ lastAction: 'append', deliveries: 2 })
  expect(await readDispatchRelation(mounted.ctx, receiver.id, 'super-session', 'dev-session')).toMatchObject({
    lastAction: 'append',
    deliveries: 2,
  })
})

test('a reply is unauthorized when the receiver recorded no delivery', async () => {
  expect(await hasInboundDelivery(mounted.ctx, receiver, 'dev-session', 'super-session')).toBe(false)
})
