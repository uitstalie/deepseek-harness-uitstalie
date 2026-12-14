/**
 * Edge cases of `workspace_message`: refused requests, cross-workspace
 * authorization, archived targets, citations, the urgent steer fallback, and
 * retries that cannot reach the host controller.
 *
 * The composition spec (`delivery.spec.ts`) covers the delivered round trips;
 * these cases pin the refusals and the durable failure lines that keep a send
 * from disappearing when the host declines it.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { readDecisionLog } from '../src/store.ts'
import {
  callTool,
  createRoot,
  mountWorkspaceTools,
  objectValue,
  registerWorkspace,
  seedRecord,
  textOf,
  valueOf,
} from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'

/** One host acknowledgement the recording controller returned. */
interface DeliveryReply {
  readonly accepted: boolean
  readonly error?: string
}

/** One prompt the recording controller received. */
interface RecordedPrompt {
  readonly sessionId: string
  readonly mode: 'queue' | 'steer'
  readonly text: string
}

let projectA: string
let projectB: string
let home: string
let mounted: WorkspaceToolsHarness
let workspaceA: TestWorkspace
let sender: Awaited<ReturnType<typeof createRoot>>
let target: Awaited<ReturnType<typeof createRoot>>
/** Replacement behavior for the next controller calls; accepts by default. */
let behaviour: (mode: 'queue' | 'steer') => DeliveryReply
/** Every prompt handed to the controller, including refused attempts. */
let recorded: RecordedPrompt[]

/**
 * Provide the duck-typed host Session controller.
 * @param ctx - context that receives the controller.
 */
function provideRecordingController(ctx: Context): void {
  ctx.provide('sessionController' as never, {
    prompt: async (request: { sessionId: string; mode: 'queue' | 'steer'; content: readonly { type: string; text: string }[] }) => {
      const prompt: RecordedPrompt = {
        sessionId: request.sessionId,
        mode: request.mode,
        text: request.content.flatMap(part => part.type === 'text' ? [part.text] : []).join(''),
      }
      recorded.push(prompt)
      return behaviour(request.mode)
    },
  } as never)
}

beforeEach(async () => {
  projectA = await mkdtemp(join(tmpdir(), 'dsh-messages-edges-a-'))
  projectB = await mkdtemp(join(tmpdir(), 'dsh-messages-edges-b-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-messages-edges-home-'))
  await mkdir(join(projectA, '.git'), { recursive: true })
  await mkdir(join(projectB, '.git'), { recursive: true })
  recorded = []
  behaviour = () => ({ accepted: true })
  mounted = await mountWorkspaceTools(new Context(), home)
  provideRecordingController(mounted.ctx)
  workspaceA = await registerWorkspace(mounted.registry, projectA, 'messages-a')
  sender = await createRoot(mounted, 'messages-sender', projectA)
  target = await createRoot(mounted, 'messages-target', projectA)
  await workspaceA.attachSession(sender.session.id)
  await workspaceA.attachSession(target.session.id)
})

afterEach(async () => {
  await mounted.ctx.fiber.dispose()
  await rm(projectA, { recursive: true, force: true })
  await rm(projectB, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/** Register the second workspace in `projectB` with the dispatcher Session in it. */
async function secondWorkspace(): Promise<{ workspace: TestWorkspace; dispatcher: Awaited<ReturnType<typeof createRoot>> }> {
  const workspace = await registerWorkspace(mounted.registry, projectB, 'messages-b')
  const dispatcher = await createRoot(mounted, 'messages-dispatcher', projectB, 'super')
  await workspace.attachSession(dispatcher.session.id)
  return { workspace, dispatcher }
}

test('a send without a target, without text, or with an over-long body is refused', async () => {
  const noTarget = await callTool(mounted.ctx, sender, 'workspace_message', { action: 'send', text: 'hello' })
  expect(noTarget.isError).toBe(true)
  expect(textOf(noTarget)).toContain('requires targetSessionId')

  const noText = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: String(target.session.id),
  })
  expect(noText.isError).toBe(true)
  expect(textOf(noText)).toContain('requires non-empty text')

  const blank = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: String(target.session.id), text: '   ',
  })
  expect(blank.isError).toBe(true)
  expect(textOf(blank)).toContain('requires non-empty text')

  const long = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: String(target.session.id), text: 'x'.repeat(601),
  })
  expect(long.isError).toBe(true)
  expect(textOf(long)).toContain('at most 600 characters')

  expect(recorded).toEqual([])
})

test('the urgent priority and its reason must agree', async () => {
  const urgentWithoutReason = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: String(target.session.id), text: 'stop', priority: 'urgent',
  })
  expect(urgentWithoutReason.isError).toBe(true)
  expect(textOf(urgentWithoutReason)).toContain('requires urgentReason')

  const reasonOnNormal = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: String(target.session.id), text: 'note', urgentReason: 'stop-order',
  })
  expect(reasonOnNormal.isError).toBe(true)
  expect(textOf(reasonOnNormal)).toContain('only valid with priority "urgent"')
})

test('a target outside the workspace and a reply to a missing message are refused', async () => {
  const outside = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: 'session-outside', text: 'anyone there?',
  })
  expect(outside.isError).toBe(true)
  expect(textOf(outside)).toContain('is not a session of workspace')

  const unanswered = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: String(target.session.id), text: 'in reply', replyTo: 'message-missing',
  })
  expect(unanswered.isError).toBe(true)
  expect(textOf(unanswered)).toContain('holds no message')
})

test('a reply names the message it answers, and reading it returns the reference', async () => {
  const first = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: String(target.session.id), text: 'the question', requestId: 'reply-first',
  })
  const firstId = objectValue<{ sent: { messageId: string } }>(valueOf(first)).sent.messageId

  const reply = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: String(target.session.id), text: 'the answer', replyTo: firstId, requestId: 'reply-second',
  })
  expect(reply.isError).toBe(false)
  const replyId = objectValue<{ sent: { messageId: string } }>(valueOf(reply)).sent.messageId

  const read = await callTool(mounted.ctx, sender, 'workspace_message', { action: 'read', messageId: replyId })
  const view = objectValue<{ messages: { replyTo?: string }[] }>(valueOf(read)).messages[0]
  expect(view?.replyTo).toBe(firstId)
})

test('a cross-workspace send with a task that does not exist or does not bind is refused', async () => {
  const { workspace: workspaceB, dispatcher } = await secondWorkspace()

  const missing = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send',
    workspace: String(workspaceB.id),
    targetSessionId: String(dispatcher.session.id),
    taskId: 'task-missing',
    text: 'unbound return',
  })
  expect(missing.isError).toBe(true)
  expect(textOf(missing)).toContain('does not bind')

  // A task that exists in the caller's workspace but binds another pair is no more a binding.
  const created = await callTool(mounted.ctx, sender, 'workspace_tasks', {
    action: 'create', workspace: String(workspaceA.id), requestId: 'unbound-task', goal: 'a task that binds nobody',
  })
  const taskId = objectValue<{ taskId: string }>(valueOf(created)).taskId
  const mismatched = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send',
    workspace: String(workspaceB.id),
    targetSessionId: String(dispatcher.session.id),
    taskId,
    text: 'mismatched return',
  })
  expect(mismatched.isError).toBe(true)
  expect(textOf(mismatched)).toContain('does not bind')
})

test('a retry without a messageId is refused before any store read', async () => {
  const local = await callTool(mounted.ctx, sender, 'workspace_message', { action: 'retry' })
  expect(local.isError).toBe(true)
  expect(textOf(local)).toContain('requires messageId')

  // Naming the caller's own workspace is still a same-workspace retry.
  const named = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'retry', workspace: String(workspaceA.id),
  })
  expect(named.isError).toBe(true)
  expect(textOf(named)).toContain('requires messageId')

  const { workspace: workspaceB } = await secondWorkspace()
  const cross = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'retry', workspace: String(workspaceB.id),
  })
  expect(cross.isError).toBe(true)
  expect(textOf(cross)).toContain('requires messageId')
  expect(recorded).toEqual([])
})

test('a same-workspace send with an unknown task is refused', async () => {
  const result = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: String(target.session.id), text: 'report', taskId: 'task-nowhere',
  })
  expect(result.isError).toBe(true)
  expect(textOf(result)).toContain('holds no task')
})

test('an archived target keeps the message without delivering it', async () => {
  mounted.registry.archivedSessionIds.push(target.session.id)

  const sent = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: String(target.session.id), text: 'too late',
  })

  expect(sent.isError).toBe(false)
  expect(objectValue<{ sent: { status: string } }>(valueOf(sent)).sent.status).toBe('target_archived')
  expect(recorded).toEqual([])

  const read = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'read', messageId: objectValue<{ sent: { messageId: string } }>(valueOf(sent)).sent.messageId,
  })
  expect(objectValue<{ messages: { status: string }[] }>(valueOf(read)).messages[0]?.status).toBe('target_archived')
})

test('citations are resolved against the published versions', async () => {
  await writeFile(join(projectA, 'report.md'), '# report\n')
  const published = await callTool(mounted.ctx, sender, 'workspace_artifacts', {
    action: 'publish', path: 'report.md', kind: 'report', requestId: 'cite-publish',
  })
  const artifact = objectValue<{ artifact: { artifactId: string; version: number; sha256: string } }>(valueOf(published)).artifact

  const missing = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: String(target.session.id), text: 'cite', references: [{ artifactId: 'artifact-missing' }],
  })
  expect(missing.isError).toBe(true)
  expect(textOf(missing)).toContain('holds no artifact')

  const missingVersion = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send',
    targetSessionId: String(target.session.id),
    text: 'cite',
    references: [{ artifactId: artifact.artifactId, version: 9 }],
  })
  expect(missingVersion.isError).toBe(true)
  expect(textOf(missingVersion)).toContain('version 9')

  const matching = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send',
    targetSessionId: String(target.session.id),
    text: 'cite',
    requestId: 'cite-matching',
    references: [{ artifactId: artifact.artifactId, version: artifact.version, sha256: artifact.sha256 }],
  })
  expect(matching.isError).toBe(false)
  expect(objectValue<{ sent: { status: string } }>(valueOf(matching)).sent.status).toBe('delivered')

  const stale = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send',
    targetSessionId: String(target.session.id),
    text: 'cite',
    references: [{ artifactId: artifact.artifactId, version: artifact.version, sha256: '0'.repeat(64) }],
  })
  expect(stale.isError).toBe(true)
  expect(textOf(stale)).toContain('not the cited')
})

test('a refused urgent steer falls back to the queue and the message stays urgent', async () => {
  behaviour = (mode) => mode === 'steer'
    ? { accepted: false, error: 'the target step already finished' }
    : { accepted: true }

  const sent = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send',
    targetSessionId: String(target.session.id),
    text: 'stop the release',
    priority: 'urgent',
    urgentReason: 'stop-order',
    requestId: 'urgent-fallback',
  })

  expect(sent.isError).toBe(false)
  const sentValue = objectValue<{ sent: { status: string; messageId: string } }>(valueOf(sent)).sent
  expect(sentValue.status).toBe('delivered')
  expect(recorded.map(prompt => prompt.mode)).toEqual(['steer', 'queue'])

  const read = await callTool(mounted.ctx, sender, 'workspace_message', { action: 'read', messageId: sentValue.messageId })
  const view = objectValue<{ messages: { priority: string; urgentReason?: string }[] }>(valueOf(read)).messages[0]
  expect(view).toMatchObject({ priority: 'urgent', urgentReason: 'stop-order' })

  // A steer declined with no reason still falls back to the queue.
  behaviour = (mode) => mode === 'steer' ? { accepted: false } : { accepted: true }
  const silent = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send',
    targetSessionId: String(target.session.id),
    text: 'stop the deploy',
    priority: 'urgent',
    urgentReason: 'stop-order',
    requestId: 'urgent-fallback-silent',
  })
  expect(silent.isError).toBe(false)
  expect(objectValue<{ sent: { status: string } }>(valueOf(silent)).sent.status).toBe('delivered')
})

test('a cross-workspace retry of a message the named workspace does not hold is refused', async () => {
  const { workspace: workspaceB } = await secondWorkspace()

  const retried = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'retry', workspace: String(workspaceB.id), messageId: 'message-missing',
  })

  expect(retried.isError).toBe(true)
  expect(textOf(retried)).toContain('holds no message')
})

test('a retry of a failed legacy record without attempts advances from one', async () => {
  const createdAt = new Date().toISOString()
  await seedRecord(mounted, `workspaces/${String(workspaceA.id)}/messages/message-no-attempts.json`, {
    messageId: 'message-no-attempts',
    workspaceId: String(workspaceA.id),
    targetSessionId: String(target.session.id),
    sourceSessionId: String(sender.session.id),
    text: 'legacy failure body',
    kind: 'message',
    priority: 'normal',
    references: [],
    requestId: 'message-no-attempts',
    status: 'failed',
    createdAt,
    error: 'seeded failure',
    receipts: [{ at: createdAt, status: 'failed' }],
  })

  const retried = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'retry', messageId: 'message-no-attempts',
  })

  expect(retried.isError).toBe(false)
  const sent = objectValue<{ sent: { status: string; attempts: number } }>(valueOf(retried)).sent
  expect(sent.status).toBe('delivered')
  expect(sent.attempts).toBe(2)
})

test('a failed send during a turn records both decision rows with the dispatcher', async () => {
  sender.session.append('turn/start', { turn: 3 })
  behaviour = () => ({ accepted: false, error: 'inbox closed' })

  const sent = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send',
    targetSessionId: String(target.session.id),
    text: 'will fail',
    requestId: 'failed-in-turn',
  })

  expect(sent.isError).toBe(false)
  expect(objectValue<{ sent: { status: string } }>(valueOf(sent)).sent.status).toBe('failed')

  // The pending row and the failure row both name the dispatching Session and turn.
  const rows = (await readDecisionLog(mounted.ctx, String(workspaceA.id))).records
    .filter(row => row.request.startsWith('workspace_message'))
  expect(rows).toHaveLength(2)
  expect(rows.map(row => row.result)).toEqual(['pending', 'failed'])
  expect(rows[0]).toMatchObject({
    dispatcherSessionId: String(sender.session.id),
    dispatcherTurn: 3,
  })
  expect(rows[1]).toMatchObject({
    dispatcherSessionId: String(sender.session.id),
    dispatcherTurn: 3,
  })
})

test('a retry refuses a target that left the workspace or was archived', async () => {
  const createdAt = new Date().toISOString()
  const seed = async (messageId: string, targetSessionId: string): Promise<void> => {
    await seedRecord(mounted, `workspaces/${String(workspaceA.id)}/messages/${messageId}.json`, {
      messageId,
      workspaceId: String(workspaceA.id),
      targetSessionId,
      sourceSessionId: String(sender.session.id),
      text: 'seeded failure',
      kind: 'message',
      priority: 'normal',
      references: [],
      requestId: messageId,
      status: 'failed',
      createdAt,
      error: 'seeded failure',
      attempts: 1,
      receipts: [{ at: createdAt, status: 'failed' }],
    })
  }

  await seed('message-departed', 'session-departed')
  const departed = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'retry', messageId: 'message-departed',
  })
  expect(departed.isError).toBe(false)
  const departedSent = objectValue<{ sent: { status: string; attempts: number; error?: string } }>(valueOf(departed)).sent
  expect(departedSent.status).toBe('failed')
  expect(departedSent.attempts).toBe(2)
  expect(departedSent.error).toContain('no longer a session')

  await seed('message-archived', String(target.session.id))
  mounted.registry.archivedSessionIds.push(target.session.id)
  const archived = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'retry', messageId: 'message-archived',
  })
  const archivedSent = objectValue<{ sent: { status: string; error?: string } }>(valueOf(archived)).sent
  expect(archivedSent.status).toBe('failed')
  expect(archivedSent.error).toContain('is archived')
})

test('a retry of a delivered record written before attempts existed returns it unchanged', async () => {
  const createdAt = new Date().toISOString()
  await seedRecord(mounted, `workspaces/${String(workspaceA.id)}/messages/message-legacy.json`, {
    messageId: 'message-legacy',
    workspaceId: String(workspaceA.id),
    targetSessionId: String(target.session.id),
    sourceSessionId: String(sender.session.id),
    text: 'legacy delivery body',
    kind: 'message',
    priority: 'normal',
    references: [],
    requestId: 'message-legacy',
    status: 'delivered',
    createdAt,
    deliveredAt: createdAt,
    receipts: [],
  })

  const retried = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'retry', messageId: 'message-legacy',
  })
  expect(retried.isError).toBe(false)
  const sent = objectValue<{ sent: { status: string; attempts?: number } }>(valueOf(retried)).sent
  expect(sent.status).toBe('delivered')
  expect(sent.attempts).toBeUndefined()
  expect(recorded).toEqual([])

  const read = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'read', messageId: 'message-legacy',
  })
  const text = textOf(read)
  expect(text).toContain('receipts: no receipts')
  expect(text).not.toContain('attempt')
})

test('a read page reports its next cursor and the render names it', async () => {
  for (const body of ['first', 'second']) {
    const sent = await callTool(mounted.ctx, sender, 'workspace_message', {
      action: 'send', targetSessionId: String(target.session.id), text: body, requestId: `page-${body}`,
    })
    expect(sent.isError).toBe(false)
  }

  const page = await callTool(mounted.ctx, sender, 'workspace_message', { action: 'read', limit: 1 })
  expect(page.isError).toBe(false)
  expect(objectValue<{ messages: unknown[] }>(valueOf(page)).messages).toHaveLength(1)
  const pageValue = objectValue<{ nextCursor?: string }>(valueOf(page))
  expect(pageValue.nextCursor).toBe('1')
  expect(textOf(page)).toContain('pass cursor 1')

  const second = await callTool(mounted.ctx, sender, 'workspace_message', { action: 'read', cursor: '1', limit: 1 })
  expect(objectValue<{ messages: unknown[] }>(valueOf(second)).messages).toHaveLength(1)
  expect(objectValue<{ nextCursor?: string }>(valueOf(second)).nextCursor).toBeUndefined()
})

test('a status by target refuses a session that received nothing', async () => {
  const status = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'status', targetSessionId: 'session-never-messaged',
  })
  expect(status.isError).toBe(true)
  expect(textOf(status)).toContain('holds no message for session')
})

test('a composition without a host controller queues an accepted message and refuses a retry', async () => {
  const bareHome = await mkdtemp(join(tmpdir(), 'dsh-messages-edges-bare-'))
  const bare = await mountWorkspaceTools(new Context(), bareHome)
  try {
    const workspace = await registerWorkspace(bare.registry, projectA, 'messages-bare')
    const bareSender = await createRoot(bare, 'bare-sender', projectA)
    const bareTarget = await createRoot(bare, 'bare-target', projectA)
    await workspace.attachSession(bareSender.session.id)
    await workspace.attachSession(bareTarget.session.id)

    const queued = await callTool(bare.ctx, bareSender, 'workspace_message', {
      action: 'send', targetSessionId: String(bareTarget.session.id), text: 'queued without a host', requestId: 'bare-send',
    })
    expect(queued.isError).toBe(false)
    expect(objectValue<{ sent: { status: string } }>(valueOf(queued)).sent.status).toBe('queued')

    const createdAt = new Date().toISOString()
    await seedRecord(bare, `workspaces/${String(workspace.id)}/messages/message-bare-failed.json`, {
      messageId: 'message-bare-failed',
      workspaceId: String(workspace.id),
      targetSessionId: String(bareTarget.session.id),
      sourceSessionId: String(bareSender.session.id),
      text: 'cannot be retried without a host',
      kind: 'message',
      priority: 'normal',
      references: [],
      requestId: 'message-bare-failed',
      status: 'failed',
      createdAt,
      error: 'seeded failure',
      attempts: 1,
      receipts: [{ at: createdAt, status: 'failed' }],
    })
    const retried = await callTool(bare.ctx, bareSender, 'workspace_message', {
      action: 'retry', messageId: 'message-bare-failed',
    })
    expect(retried.isError).toBe(false)
    const retriedSent = objectValue<{ sent: { status: string; error?: string } }>(valueOf(retried)).sent
    expect(retriedSent.status).toBe('failed')
    expect(retriedSent.error).toContain('session controller is not mounted')
  } finally {
    await bare.ctx.fiber.dispose()
    await rm(bareHome, { recursive: true, force: true })
  }
})
