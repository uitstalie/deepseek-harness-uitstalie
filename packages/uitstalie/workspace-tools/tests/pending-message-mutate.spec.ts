/**
 * Pending next-turn message mutations: an agent may edit or retract only its
 * own still-pending queued message. Steered, fallback, consumed, digest-merged,
 * expired, already-retracted, and non-sender cases are refused without state
 * changes; works for both the workspace-held queue and a live target inbox item.
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { listMessages, writeMessage } from '../src/store.ts'
import type { MessageRecord } from '../src/records.ts'
import {
  callTool,
  createRoot,
  mountWorkspaceTools,
  objectValue,
  registerWorkspace,
  textOf,
  valueOf,
} from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'

interface RecordedPrompt {
  readonly requestId: string
  readonly sessionId: string
  readonly mode: 'queue' | 'steer'
  readonly content: readonly { readonly type: string; readonly text: string }[]
  readonly text: string
}

class PendingController {
  readonly prompts: RecordedPrompt[] = []
  readonly rows = new Map<string, { running: boolean; cwd: string; updatedAt: number }>()
  private counter = 0

  async prompt(request: {
    readonly requestId: string
    readonly sessionId: string
    readonly mode: 'queue' | 'steer'
    readonly content: readonly { readonly type: string; readonly text: string }[]
  }): Promise<{ readonly accepted: boolean }> {
    this.prompts.push({
      requestId: request.requestId,
      sessionId: request.sessionId,
      mode: request.mode,
      content: request.content,
      text: request.content.map(part => part.text).join('\n'),
    })
    return { accepted: true }
  }

  async list(): Promise<{ readonly items: readonly { sessionId: string; running: boolean; cwd: string; updatedAt: number }[] }> {
    return {
      items: [...this.rows.entries()].map(([sessionId, row]) => ({ sessionId, ...row })),
    }
  }

  async cancel(request: { readonly sessionId: string }): Promise<{ readonly accepted: boolean }> {
    const row = this.rows.get(request.sessionId)
    if (row !== undefined) row.running = false
    return { accepted: true }
  }

  async create(request: { readonly workspaceId?: string }): Promise<{ readonly sessionId: string }> {
    this.counter += 1
    const sessionId = `pending-session-${String(this.counter)}`
    const workspace = mounted.registry.list().find(candidate => String(candidate.id) === request.workspaceId)
    if (workspace !== undefined) await workspace.attachSession(SessionId(sessionId))
    return { sessionId }
  }
}

interface SentView {
  readonly messageId: string
  readonly status: string
  readonly deliverySeq?: number
  readonly used?: string
  readonly fallback?: boolean
  readonly mergedMessageIds?: string[]
}

interface MessageViewShape {
  readonly messageId: string
  readonly text: string
  readonly status: string
  readonly deliverySeq?: number
  readonly sourceSessionId: string
  readonly sourceRole?: string
  readonly targetSessionId: string
  readonly receipts: { readonly at: string; readonly status: string }[]
}

let projectA: string
let projectB: string
let home: string
let contexts: Context[]
let mounted: WorkspaceToolsHarness
let controller: PendingController
let workspaceA: TestWorkspace
let sender: Awaited<ReturnType<typeof createRoot>>
let target: Awaited<ReturnType<typeof createRoot>>
let other: Awaited<ReturnType<typeof createRoot>>

beforeEach(async () => {
  projectA = await mkdtemp(join(tmpdir(), 'dsh-pending-message-a-'))
  projectB = await mkdtemp(join(tmpdir(), 'dsh-pending-message-b-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-pending-message-home-'))
  await mkdir(join(projectA, '.git'), { recursive: true })
  await mkdir(join(projectB, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home, { config: { queueLimit: 1 } })
  controller = new PendingController()
  ctx.provide('sessionController' as never, controller as never)
  workspaceA = await registerWorkspace(mounted.registry, projectA, 'pending-a')
  sender = await createRoot(mounted, 'sender', projectA)
  target = await createRoot(mounted, 'target', projectA)
  other = await createRoot(mounted, 'other', projectA, 'super')
  await workspaceA.attachSession(sender.session.id)
  await workspaceA.attachSession(target.session.id)
  await workspaceA.attachSession(other.session.id)
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(projectA, { recursive: true, force: true })
  await rm(projectB, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

function setRunning(sessionId: string, running: boolean): void {
  controller.rows.set(sessionId, { running, cwd: projectA, updatedAt: Date.now() })
}

async function sendQueue(text: string, options: { readonly mode?: 'queue' | 'steer'; readonly targetId?: string } = {}): Promise<SentView> {
  const targetId = options.targetId ?? 'target'
  const sent = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send',
    targetSessionId: targetId,
    text,
    ...options.mode === undefined ? {} : { mode: options.mode },
  })
  expect(sent.isError, textOf(sent)).toBe(false)
  return objectValue<{ sent: SentView }>(valueOf(sent)).sent
}

async function readMessageView(messageId: string): Promise<MessageViewShape> {
  const read = await callTool(mounted.ctx, sender, 'workspace_message', { action: 'read', messageId })
  expect(read.isError, textOf(read)).toBe(false)
  return objectValue<{ messages: MessageViewShape[] }>(valueOf(read)).messages[0]!
}

test('edit rewrites a pending workspace queue body and keeps id, position, and header through delivery', async () => {
  setRunning('target', true)
  const sent = await sendQueue('old queued body')
  expect(sent).toMatchObject({ status: 'queued', deliverySeq: 1 })

  const edited = await callTool(mounted.ctx, sender, 'workspace_message_edit', {
    messageId: sent.messageId,
    text: 'new queued body',
  })
  expect(edited.isError, textOf(edited)).toBe(false)
  const editedView = objectValue<{ message: MessageViewShape }>(valueOf(edited)).message
  expect(editedView).toMatchObject({
    messageId: sent.messageId,
    text: 'new queued body',
    status: 'queued',
    deliverySeq: 1,
    sourceSessionId: 'sender',
    sourceRole: 'agent',
    targetSessionId: 'target',
  })
  expect(await readMessageView(sent.messageId)).toMatchObject({
    messageId: sent.messageId,
    text: 'new queued body',
    status: 'queued',
    deliverySeq: 1,
  })

  setRunning('target', false)
  target.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  await vi.waitFor(() => { expect(controller.prompts).toHaveLength(1) })
  const delivered = controller.prompts[0]!
  expect(delivered).toMatchObject({
    sessionId: 'target',
    mode: 'queue',
    requestId: `workspace-message-${sent.messageId}`,
  })
  expect(delivered.text).toContain('new queued body')
  expect(delivered.text).not.toContain('old queued body')
  expect(delivered.text).toContain(`message ${sent.messageId}`)
  expect(delivered.text).toContain('seq 1')
  expect(delivered.text).toMatch(/^\[workspace_message\] from agent sender in /)
  await vi.waitFor(async () => {
    expect((await readMessageView(sent.messageId)).status).toBe('delivered')
  })
})

test('retract removes a pending workspace queue item, keeps its audit record, and is never flushed', async () => {
  setRunning('target', true)
  const sent = await sendQueue('withdraw this body')

  const retracted = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'retract',
    messageId: sent.messageId,
  })
  expect(retracted.isError, textOf(retracted)).toBe(false)
  const retractedView = objectValue<{ message: MessageViewShape }>(valueOf(retracted)).message
  expect(retractedView).toMatchObject({
    messageId: sent.messageId,
    status: 'retracted',
    text: 'withdraw this body',
    deliverySeq: 1,
    sourceSessionId: 'sender',
    targetSessionId: 'target',
  })
  expect(retractedView.receipts.at(-1)?.status).toBe('retracted')
  expect(await readMessageView(sent.messageId)).toMatchObject({ status: 'retracted', text: 'withdraw this body' })

  const records = await listMessages(mounted.ctx, workspaceA.id)
  const audit = records.find(record => record.messageId === sent.messageId)
  expect(audit).toMatchObject({ status: 'retracted', queuePending: false, text: 'withdraw this body' })
  expect(audit?.receipts.at(-1)?.status).toBe('retracted')

  setRunning('target', false)
  target.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  await new Promise(resolve => setTimeout(resolve, 30))
  expect(controller.prompts).toHaveLength(0)
  expect(await readMessageView(sent.messageId)).toMatchObject({ status: 'retracted' })

  const again = await callTool(mounted.ctx, sender, 'workspace_message_retract', { messageId: sent.messageId })
  expect(again.isError).toBe(true)
  expect(textOf(again)).toContain('already retracted')
  const editAgain = await callTool(mounted.ctx, sender, 'workspace_message_edit', {
    messageId: sent.messageId,
    text: 'cannot rewrite a retracted message',
  })
  expect(editAgain.isError).toBe(true)
  expect(textOf(editAgain)).toContain('already retracted')
  expect(await readMessageView(sent.messageId)).toMatchObject({ status: 'retracted', text: 'withdraw this body' })
})

test('steered and steer-fallback messages cannot be edited or retracted', async () => {
  setRunning('target', true)
  const steered = await sendQueue('change direction now', { mode: 'steer' })
  expect(steered).toMatchObject({ status: 'delivered', used: 'interrupt' })
  for (const call of [
    { name: 'workspace_message_edit', args: { messageId: steered.messageId, text: 'changed' } },
    { name: 'workspace_message_retract', args: { messageId: steered.messageId } },
  ]) {
    const refused = await callTool(mounted.ctx, sender, call.name, call.args)
    expect(refused.isError).toBe(true)
    expect(textOf(refused)).toContain('steered into the next step')
  }
  expect(await readMessageView(steered.messageId)).toMatchObject({ status: 'delivered', text: 'change direction now' })

  setRunning('target', false)
  const fallback = await sendQueue('later addition', { mode: 'steer' })
  expect(fallback).toMatchObject({ status: 'delivered', used: 'queue', fallback: true })
  for (const call of [
    { name: 'workspace_message_edit', args: { messageId: fallback.messageId, text: 'changed' } },
    { name: 'workspace_message_retract', args: { messageId: fallback.messageId } },
  ]) {
    const refused = await callTool(mounted.ctx, sender, call.name, call.args)
    expect(refused.isError).toBe(true)
    expect(textOf(refused)).toContain('steer fallback')
  }
  expect(await readMessageView(fallback.messageId)).toMatchObject({ status: 'delivered', text: 'later addition' })
})

test('non-sender and invalid edit requests are refused without state changes', async () => {
  setRunning('target', true)
  const sent = await sendQueue('owned by sender')

  for (const call of [
    { name: 'workspace_message_edit', args: { messageId: sent.messageId, text: 'hijacked' } },
    { name: 'workspace_message_retract', args: { messageId: sent.messageId } },
  ]) {
    const refused = await callTool(mounted.ctx, other, call.name, call.args)
    expect(refused.isError).toBe(true)
    expect(textOf(refused)).toContain('only the original sender session sender')
  }
  expect(await readMessageView(sent.messageId)).toMatchObject({ status: 'queued', text: 'owned by sender' })

  const blank = await callTool(mounted.ctx, sender, 'workspace_message_edit', { messageId: sent.messageId, text: '   ' })
  expect(blank.isError).toBe(true)
  expect(textOf(blank)).toContain('requires non-empty text')
  const long = await callTool(mounted.ctx, sender, 'workspace_message_edit', {
    messageId: sent.messageId, text: 'x'.repeat(601),
  })
  expect(long.isError).toBe(true)
  expect(textOf(long)).toContain('at most 600 characters')
  const missing = await callTool(mounted.ctx, sender, 'workspace_message_retract', {})
  expect(missing.isError).toBe(true)
  expect(textOf(missing)).toContain('requires messageId')
  expect(await readMessageView(sent.messageId)).toMatchObject({ status: 'queued', text: 'owned by sender' })
})

test('digest-merged and expired messages are refused without state changes', async () => {
  setRunning('target', true)
  const first = await sendQueue('first queued note')
  const second = await sendQueue('second queued note')
  expect(second.mergedMessageIds).toEqual([first.messageId])

  for (const id of [first.messageId, second.messageId]) {
    const edited = await callTool(mounted.ctx, sender, 'workspace_message_edit', { messageId: id, text: 'rewrite' })
    expect(edited.isError).toBe(true)
    expect(textOf(edited)).toContain('merged into a queue digest')
    const retracted = await callTool(mounted.ctx, sender, 'workspace_message_retract', { messageId: id })
    expect(retracted.isError).toBe(true)
    expect(textOf(retracted)).toContain('merged into a queue digest')
  }
  expect(await readMessageView(first.messageId)).toMatchObject({ status: 'queued', text: 'first queued note' })
  const digestView = await readMessageView(second.messageId)
  expect(digestView.status).toBe('queued')
  expect(digestView.text).toContain('[workspace_message digest]')

  // A fresh pending message aged past its TTL is expired before the flusher runs.
  setRunning('target', false)
  target.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  await new Promise(resolve => setTimeout(resolve, 30))
  setRunning('target', true)
  const third = await sendQueue('expire me')
  const records = await listMessages(mounted.ctx, workspaceA.id)
  const record = records.find(candidate => candidate.messageId === third.messageId)!
  await writeMessage(mounted.ctx, workspaceA.id, {
    ...record,
    createdAt: new Date(Date.now() - 3_600_000).toISOString(),
  } satisfies MessageRecord)
  const expiredEdit = await callTool(mounted.ctx, sender, 'workspace_message_edit', {
    messageId: third.messageId, text: 'too late',
  })
  expect(expiredEdit.isError).toBe(true)
  expect(textOf(expiredEdit)).toContain('expired')
  const expiredRetract = await callTool(mounted.ctx, sender, 'workspace_message_retract', { messageId: third.messageId })
  expect(expiredRetract.isError).toBe(true)
  expect(textOf(expiredRetract)).toContain('expired')
  expect(await readMessageView(third.messageId)).toMatchObject({ status: 'queued', text: 'expire me' })
})

test('delivered messages with no pending next-turn inbox item are refused', async () => {
  setRunning('target', false)
  const delivered = await sendQueue('already delivered')
  expect(delivered.status).toBe('delivered')
  for (const call of [
    { name: 'workspace_message_edit', args: { messageId: delivered.messageId, text: 'cannot' } },
    { name: 'workspace_message_retract', args: { messageId: delivered.messageId } },
  ]) {
    const refused = await callTool(mounted.ctx, sender, call.name, call.args)
    expect(refused.isError).toBe(true)
    expect(textOf(refused)).toContain('not pending in the target Session\'s next-turn inbox')
  }
  expect(await readMessageView(delivered.messageId)).toMatchObject({ status: 'delivered', text: 'already delivered' })
})

test('edit and retract operate on a live target next-turn inbox item, preserving its header and position', async () => {
  setRunning('target', false)
  const sent = await sendQueue('inbox body before')
  const header = controller.prompts.find(prompt => prompt.sessionId === 'target')?.content[0]?.text
  expect(header).toContain('[workspace_message]')
  const pending = createUserMessage({
    content: [{ type: 'text', text: header ?? '' }, { type: 'text', text: 'inbox body before' }],
    source: { kind: 'user', rpcId: `workspace-message-${sent.messageId}` } as never,
  })
  const unrelated = createUserMessage({
    content: [{ type: 'text', text: 'another queued item' }],
    source: { kind: 'user' },
  })
  target.inbox.append('next-turn', pending)
  target.inbox.append('next-turn', unrelated)
  expect(target.inbox.nextTurn.map(item => item.id)).toEqual([pending.id, unrelated.id])

  const edited = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'edit',
    messageId: sent.messageId,
    text: 'inbox body after',
  })
  expect(edited.isError, textOf(edited)).toBe(false)
  expect(objectValue<{ message: MessageViewShape }>(valueOf(edited)).message).toMatchObject({
    messageId: sent.messageId,
    status: 'delivered',
    text: 'inbox body after',
    deliverySeq: sent.deliverySeq,
  })
  expect(target.inbox.nextTurn.map(item => item.id)).toEqual([pending.id, unrelated.id])
  const editedItem = target.inbox.nextTurn[0]!
  expect(editedItem.content).toEqual([pending.content[0], { type: 'text', text: 'inbox body after' }])
  expect(await readMessageView(sent.messageId)).toMatchObject({ status: 'delivered', text: 'inbox body after' })

  const retracted = await callTool(mounted.ctx, sender, 'workspace_message_retract', { messageId: sent.messageId })
  expect(retracted.isError, textOf(retracted)).toBe(false)
  expect(objectValue<{ message: MessageViewShape }>(valueOf(retracted)).message.status).toBe('retracted')
  expect(target.inbox.nextTurn.map(item => item.id)).toEqual([unrelated.id])
  expect(await readMessageView(sent.messageId)).toMatchObject({ status: 'retracted', text: 'inbox body after' })
})

test('a claimed inbox item or a next-step item is refused and left untouched', async () => {
  setRunning('target', false)
  const sent = await sendQueue('claim race body')
  const header = controller.prompts.find(prompt => prompt.sessionId === 'target')?.content[0]?.text ?? ''
  const pending = createUserMessage({
    content: [{ type: 'text', text: header }, { type: 'text', text: 'claim race body' }],
    source: { kind: 'user', rpcId: `workspace-message-${sent.messageId}` } as never,
  })
  target.inbox.append('next-turn', pending)
  // A turn claim removes the item from next-turn before the model reads it.
  target.inbox.splice('next-turn', 0, 1, [])
  expect(target.inbox.nextTurn).toHaveLength(0)
  for (const call of [
    { name: 'workspace_message_edit', args: { messageId: sent.messageId, text: 'stale edit' } },
    { name: 'workspace_message_retract', args: { messageId: sent.messageId } },
  ]) {
    const refused = await callTool(mounted.ctx, sender, call.name, call.args)
    expect(refused.isError).toBe(true)
    expect(textOf(refused)).toContain('not pending in the target Session\'s next-turn inbox')
  }
  expect(await readMessageView(sent.messageId)).toMatchObject({ status: 'delivered', text: 'claim race body' })

  // An item that sits in next-step is a steered input, not a next-turn pending item.
  const nextStep = createUserMessage({
    content: [{ type: 'text', text: header }, { type: 'text', text: 'claim race body' }],
    source: { kind: 'user', rpcId: `workspace-message-${sent.messageId}` } as never,
  })
  target.inbox.append('next-step', nextStep)
  const stepEdit = await callTool(mounted.ctx, sender, 'workspace_message_edit', {
    messageId: sent.messageId, text: 'cannot edit next-step',
  })
  expect(stepEdit.isError).toBe(true)
  expect(textOf(stepEdit)).toContain('not pending in the target Session\'s next-turn inbox')
  expect(target.inbox.nextStep.map(item => item.id)).toEqual([nextStep.id])
  expect(await readMessageView(sent.messageId)).toMatchObject({ status: 'delivered', text: 'claim race body' })
})

test('cross-workspace edit and retract keep the original sender authorization rule', async () => {
  const workspaceB = await registerWorkspace(mounted.registry, projectB, 'pending-b')
  const superSender = await createRoot(mounted, 'cross-sender', projectA, 'super')
  const targetB = await createRoot(mounted, 'cross-target', projectB)
  await workspaceA.attachSession(superSender.session.id)
  await workspaceB.attachSession(targetB.session.id)
  controller.rows.set('cross-target', { running: true, cwd: projectB, updatedAt: Date.now() })

  const sent = await callTool(mounted.ctx, superSender, 'workspace_message', {
    action: 'send', targetSessionId: String(targetB.id), text: 'cross old body',
  })
  expect(sent.isError, textOf(sent)).toBe(false)
  const messageId = objectValue<{ sent: SentView }>(valueOf(sent)).sent.messageId
  expect((await listMessages(mounted.ctx, workspaceB.id)).some(record => record.messageId === messageId)).toBe(true)

  const edited = await callTool(mounted.ctx, superSender, 'workspace_message_edit', {
    messageId, text: 'cross new body',
  })
  expect(edited.isError, textOf(edited)).toBe(false)
  expect(valueOf(edited)).toMatchObject({ workspace: String(workspaceB.id) })
  const storedAfterEdit = await callTool(mounted.ctx, superSender, 'workspace_message', {
    action: 'read', workspace: String(workspaceB.id), messageId,
  })
  expect(objectValue<{ messages: MessageViewShape[] }>(valueOf(storedAfterEdit)).messages[0]).toMatchObject({
    text: 'cross new body', status: 'queued',
  })
  const retracted = await callTool(mounted.ctx, superSender, 'workspace_message_retract', { messageId })
  expect(retracted.isError, textOf(retracted)).toBe(false)
  expect(valueOf(retracted)).toMatchObject({ workspace: String(workspaceB.id) })

  // A non-super sender with a matching sourceSessionId still needs a task or
  // recorded inbound delivery; the sender check alone does not authorize it.
  const plain = await createRoot(mounted, 'plain-sender', projectA)
  await workspaceA.attachSession(plain.session.id)
  const seededId = 'message-seeded-cross'
  const now = new Date().toISOString()
  await writeMessage(mounted.ctx, workspaceB.id, {
    messageId: seededId,
    workspaceId: String(workspaceB.id),
    targetSessionId: 'cross-target',
    sourceSessionId: 'plain-sender',
    sourceRole: 'agent',
    text: 'seeded pending body',
    kind: 'message',
    priority: 'normal',
    references: [],
    status: 'queued',
    createdAt: now,
    deliverySeq: 2,
    mode: 'queue',
    queuePending: true,
    receipts: [{ at: now, status: 'queued' }],
  } satisfies MessageRecord)
  const refused = await callTool(mounted.ctx, plain, 'workspace_message_edit', {
    workspace: String(workspaceB.id), messageId: seededId, text: 'unauthorized rewrite',
  })
  expect(refused.isError).toBe(true)
  expect(textOf(refused)).toContain('requires a task')
  const stored = await listMessages(mounted.ctx, workspaceB.id)
  expect(stored.find(record => record.messageId === seededId)).toMatchObject({
    status: 'queued', queuePending: true, text: 'seeded pending body',
  })
})
