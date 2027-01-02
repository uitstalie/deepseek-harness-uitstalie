/**
 * Delivery and stop governance: steer interrupts, queue merging and TTL,
 * acknowledgement loop breaking, per-workspace pileup, and stop scopes.
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import {
  callTool,
  createRoot,
  mountWorkspaceTools,
  registerWorkspace,
  textOf,
  valueOf,
} from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'
import { listMessages, writeMessage } from '../src/store.ts'
import { isAckOnly, queueMessageExpired } from '../src/message-governance.ts'

interface RecordedPrompt {
  readonly requestId: string
  readonly sessionId: string
  readonly mode: 'queue' | 'steer'
  readonly text: string
}

class GovernanceController {
  readonly prompts: RecordedPrompt[] = []
  readonly cancelled: string[] = []
  readonly rows = new Map<string, { running: boolean; cwd: string; updatedAt: number }>()
  private counter = 0

  async create(_request: { readonly workspaceId?: string }): Promise<{ readonly sessionId: string }> {
    this.counter += 1
    const sessionId = `governance-session-${String(this.counter)}`
    this.rows.set(sessionId, { running: true, cwd: '', updatedAt: Date.now() + this.counter })
    return { sessionId }
  }

  async prompt(request: {
    readonly requestId: string
    readonly sessionId: string
    readonly mode: 'queue' | 'steer'
    readonly content: readonly { readonly type: 'text'; readonly text: string }[]
  }): Promise<{ readonly accepted: boolean }> {
    this.prompts.push({
      requestId: request.requestId,
      sessionId: request.sessionId,
      mode: request.mode,
      text: request.content.map(part => part.type === 'text' ? part.text : '').join(''),
    })
    return { accepted: true }
  }

  async list(): Promise<{ readonly items: readonly { sessionId: string; running: boolean; cwd: string; updatedAt: number }[] }> {
    return {
      items: [...this.rows.entries()].map(([sessionId, row]) => ({ sessionId, ...row })),
    }
  }

  async cancel(request: { readonly sessionId: string }): Promise<{ readonly accepted: boolean }> {
    this.cancelled.push(request.sessionId)
    const row = this.rows.get(request.sessionId)
    if (row !== undefined) row.running = false
    return { accepted: true }
  }
}

class FakeJobs {
  jobs = [{ id: 'job-1', owner: SessionId('target'), kind: 'bash', label: 'coverage', status: 'running' as string }]
  readonly kills: string[][] = []

  list(caller?: SessionId): readonly { id: string; owner?: SessionId; kind: string; label: string; status: string }[] {
    return this.jobs
      .filter(job => caller === undefined || String(job.owner) === String(caller))
      .map(job => ({ ...job }))
  }

  kill(id: string, caller?: SessionId, reason?: string): 'requested' | 'already-finished' {
    this.kills.push([id, String(caller ?? ''), reason ?? ''])
    const exists = this.jobs.some(job => job.id === id)
    this.jobs = this.jobs.filter(job => job.id !== id)
    return exists ? 'requested' : 'already-finished'
  }
}

let project: string
let home: string
let contexts: Context[]
let mounted: WorkspaceToolsHarness
let controller: GovernanceController
let jobs: FakeJobs

function installController(mountedValue: WorkspaceToolsHarness): GovernanceController {
  const created = new GovernanceController()
  mountedValue.ctx.provide('sessionController' as never, {
    create: created.create.bind(created),
    prompt: created.prompt.bind(created),
    list: created.list.bind(created),
    cancel: created.cancel.bind(created),
  } as never)
  return created
}

async function setup(mountOptions: { readonly config?: Record<string, unknown> } = {}): Promise<TestWorkspace> {
  mounted = await mountWorkspaceTools(new Context(), home, mountOptions)
  contexts.push(mounted.ctx)
  controller = installController(mounted)
  jobs = new FakeJobs()
  mounted.ctx.provide('jobs' as never, jobs as never)
  const workspace = await registerWorkspace(mounted.registry, project, 'governance')
  return workspace
}

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-workspace-governance-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-workspace-governance-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

test('steer on a running target cancels its current step and reports used interrupt; idle falls back to queue', async () => {
  const workspace = await setup()
  const sender = await createRoot(mounted, 'sender', project)
  const target = await createRoot(mounted, 'target', project)
  await workspace.attachSession(sender.session.id)
  await workspace.attachSession(target.session.id)
  controller.rows.set('target', { running: true, cwd: project, updatedAt: 1 })

  const steered = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: 'target', text: 'change direction now', mode: 'steer', requestId: 'steer-1',
  })
  expect(steered.isError).toBe(false)
  const sent = (valueOf(steered) as { sent: { used: string; status: string; deliverySeq: number } }).sent
  expect(sent).toMatchObject({ used: 'interrupt', status: 'delivered', deliverySeq: 1 })
  expect(controller.cancelled).toEqual(['target'])
  expect(controller.prompts).toHaveLength(1)
  expect(controller.prompts[0]).toMatchObject({ sessionId: 'target', mode: 'steer' })
  expect(controller.prompts[0]?.text).toContain('change direction now')
  expect(controller.prompts[0]?.text).toContain('seq 1')
  expect(controller.prompts[0]?.text).toContain('message ')

  controller.rows.set('target', { running: false, cwd: project, updatedAt: 2 })
  const idle = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: 'target', text: 'later addition', mode: 'steer', requestId: 'steer-2',
  })
  expect(idle.isError).toBe(false)
  expect((valueOf(idle) as { sent: { used: string; fallback: boolean; deliverySeq: number } }).sent)
    .toMatchObject({ used: 'queue', fallback: true, deliverySeq: 2 })
  expect(controller.prompts[1]).toMatchObject({ sessionId: 'target', mode: 'queue' })
})

test('queue limit merges overflow into one digest and writes originals to spill', async () => {
  const workspace = await setup({ config: { queueLimit: 2 } })
  const sender = await createRoot(mounted, 'sender', project)
  const target = await createRoot(mounted, 'target', project)
  await workspace.attachSession(sender.session.id)
  await workspace.attachSession(target.session.id)
  controller.rows.set('target', { running: true, cwd: project, updatedAt: 1 })

  const first = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: 'target', text: 'first queued note', requestId: 'q-1',
  })
  const second = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: 'target', text: 'second queued note', requestId: 'q-2',
  })
  const third = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: 'target', text: 'third queued note', requestId: 'q-3',
    replyTo: (valueOf(first) as { sent: { messageId: string } }).sent.messageId,
  })
  expect(first.isError).toBe(false)
  expect(second.isError).toBe(false)
  expect(third.isError).toBe(false)
  expect(controller.prompts).toHaveLength(0)
  const firstId = (valueOf(first) as { sent: { messageId: string } }).sent.messageId
  const secondId = (valueOf(second) as { sent: { messageId: string } }).sent.messageId
  const thirdSent = (valueOf(third) as { sent: { messageId: string; mergedMessageIds?: string[]; spillPath?: string } }).sent
  expect(thirdSent.mergedMessageIds).toEqual([firstId, secondId])
  expect(thirdSent.spillPath).toMatch(/messages\/spill\/.+\.txt$/u)

  const records = await listMessages(mounted.ctx, workspace.id)
  const digest = records.find(record => record.messageId === thirdSent.messageId)
  expect(digest?.text.startsWith('[workspace_message digest]')).toBe(true)
  expect(digest?.text).toContain(firstId)
  expect(digest?.text).toContain(secondId)
  const original = records.find(record => record.messageId === firstId)
  expect(original?.mergedInto).toBe(thirdSent.messageId)
  const spill = await mounted.ctx.dshStore.readFile(undefined, thirdSent.spillPath ?? '', { scope: 'global' })
  expect(spill.text).toContain('third queued note')
})

test('final messages keep their lane while progress coalesces and expires', async () => {
  const workspace = await setup({ config: { queueLimit: 1, queueMessageTtlMs: 1 } })
  const sender = await createRoot(mounted, 'sender', project)
  const target = await createRoot(mounted, 'target', project)
  await workspace.attachSession(sender.session.id)
  await workspace.attachSession(target.session.id)
  controller.rows.set('target', { running: true, cwd: project, updatedAt: 1 })

  const final1 = valueOf(await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: 'target', text: 'final one', channel: 'final', requestId: 'final-1',
  })) as { sent: { messageId: string; channel: string } }
  await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: 'target', text: 'progress one', requestId: 'progress-1',
  })
  const final2 = valueOf(await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: 'target', text: 'final two', channel: 'final', requestId: 'final-2',
  })) as { sent: { messageId: string; channel: string } }
  await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: 'target', text: 'progress two', requestId: 'progress-2',
  })

  const queued = await listMessages(mounted.ctx, workspace.id)
  const finals = queued.filter(message => message.channel === 'final')
  expect(finals).toHaveLength(2)
  expect(finals.every(message => message.queuePending === true && message.mergedInto === undefined)).toBe(true)
  const progressDigest = queued.find(message => message.channel === 'progress' && message.mergedMessageIds !== undefined)
  expect(progressDigest?.mergedMessageIds).toHaveLength(1)

  const old = new Date(Date.now() - 60_000).toISOString()
  for (const final of finals) await writeMessage(mounted.ctx, workspace.id, { ...final, createdAt: old })
  controller.rows.set('target', { running: false, cwd: project, updatedAt: 2 })
  target.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  await vi.waitFor(async () => {
    const refreshed = await listMessages(mounted.ctx, workspace.id)
    expect(refreshed.filter(message => message.channel === 'final' && message.status === 'delivered')).toHaveLength(2)
  })
  expect(final1.sent.channel).toBe('final')
  expect(final2.sent.channel).toBe('final')
})

test('control channel requires urgent priority and uses steer delivery', async () => {
  const workspace = await setup()
  const sender = await createRoot(mounted, 'sender', project)
  const target = await createRoot(mounted, 'target', project)
  await workspace.attachSession(sender.session.id)
  await workspace.attachSession(target.session.id)
  controller.rows.set('target', { running: true, cwd: project, updatedAt: 1 })

  const invalid = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: 'target', text: 'stop now', channel: 'control',
  })
  expect(invalid.isError).toBe(true)
  expect(textOf(invalid)).toContain('must be used together')

  const valid = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: 'target', text: 'stop now', channel: 'control',
    priority: 'urgent', urgentReason: 'stop-order', requestId: 'control-1',
  })
  expect(valid.isError).toBe(false)
  expect(controller.prompts).toMatchObject([{ mode: 'steer' }])
  expect((valueOf(valid) as { sent: { channel: string } }).sent.channel).toBe('control')
})

test('a durable final message retries when its target Agent is created', async () => {
  const workspace = await setup()
  const createdAt = new Date(Date.now() - 60_000).toISOString()
  await workspace.attachSession(SessionId('target'))
  const message = {
    messageId: 'message-restart-final', workspaceId: String(workspace.id), targetSessionId: 'target',
    sourceSessionId: 'sender', sourceRole: 'agent' as const, text: 'final after restart',
    kind: 'message' as const, priority: 'normal' as const, channel: 'final' as const,
    references: [], requestId: 'restart-final', status: 'queued' as const, createdAt, attempts: 0,
    deliverySeq: 1, mode: 'queue' as const, queuePending: true,
    receipts: [{ at: createdAt, status: 'queued' as const }],
  }
  await writeMessage(mounted.ctx, workspace.id, message)
  const target = await createRoot(mounted, 'target', project)
  await vi.waitFor(() => { expect(controller.prompts).toHaveLength(1) })
  expect(controller.prompts[0]).toMatchObject({ sessionId: String(target.session.id), mode: 'queue' })
  const recovered = await listMessages(mounted.ctx, workspace.id)
  expect(recovered.find(candidate => candidate.messageId === message.messageId)).toMatchObject({
    status: 'delivered', channel: 'final', attempts: 1,
  })
})

test('a queued message past the turn TTL degrades to a non-waking inbox record', async () => {
  const workspace = await setup()
  const sender = await createRoot(mounted, 'sender', project)
  const target = await createRoot(mounted, 'target', project)
  await workspace.attachSession(sender.session.id)
  await workspace.attachSession(target.session.id)
  target.session.append('turn/start', { turn: 1 })
  controller.rows.set('target', { running: true, cwd: project, updatedAt: 1 })

  const queued = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: 'target', text: 'stale follow-up', requestId: 'ttl-1',
  })
  expect(queued.isError).toBe(false)
  const messageId = (valueOf(queued) as { sent: { messageId: string } }).sent.messageId
  controller.rows.set('target', { running: false, cwd: project, updatedAt: 2 })
  target.session.append('turn/end', { turn: 3, reason: { kind: 'completed' } })

  await vi.waitFor(async () => {
    const records = await listMessages(mounted.ctx, workspace.id)
    const record = records.find(candidate => candidate.messageId === messageId)
    expect(record?.downgraded).toBe(true)
  })
  expect(controller.prompts).toHaveLength(0)
  const read = await callTool(mounted.ctx, target, 'workspace_message', { action: 'read', messageId })
  expect(read.isError).toBe(false)
  const view = (valueOf(read) as { messages: { downgraded?: boolean; status: string }[] }).messages[0]
  expect(view).toMatchObject({ downgraded: true, status: 'queued' })
  expect(queueMessageExpired({ createdAt: new Date(0).toISOString(), now: Date.now(), turnDelta: 0, ttlMs: 1, turnTtl: 2 })).toBe(true)
})

test('the third acknowledgement-only message in a thread is recorded without waking unless reply-required: yes', async () => {
  const workspace = await setup()
  const sender = await createRoot(mounted, 'sender', project)
  const target = await createRoot(mounted, 'target', project)
  await workspace.attachSession(sender.session.id)
  await workspace.attachSession(target.session.id)
  controller.rows.set('sender', { running: false, cwd: project, updatedAt: 1 })
  controller.rows.set('target', { running: false, cwd: project, updatedAt: 1 })

  const initial = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: 'target', text: 'conclusion: done; evidence: tests pass; next: review', requestId: 'ack-0',
  })
  const initialId = (valueOf(initial) as { sent: { messageId: string } }).sent.messageId
  const ack1 = await callTool(mounted.ctx, target, 'workspace_message', {
    action: 'send', targetSessionId: 'sender', text: '收到', replyTo: initialId, requestId: 'ack-1',
  })
  const ack1Id = (valueOf(ack1) as { sent: { messageId: string } }).sent.messageId
  expect(controller.prompts.at(-1)?.text).toContain(`re: ${initialId}`)
  const ack2 = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: 'target', text: 'ok', replyTo: ack1Id, requestId: 'ack-2',
  })
  const ack2Id = (valueOf(ack2) as { sent: { messageId: string } }).sent.messageId
  const ack3 = await callTool(mounted.ctx, target, 'workspace_message', {
    action: 'send', targetSessionId: 'sender', text: 'thanks', replyTo: ack2Id, requestId: 'ack-3',
  })
  expect(ack3.isError).toBe(false)
  expect((valueOf(ack3) as { sent: { suppressed?: boolean; suppressedReason?: string } }).sent)
    .toMatchObject({ suppressed: true, suppressedReason: 'ack-thread-limit' })
  expect(controller.prompts).toHaveLength(3)
  const forced = await callTool(mounted.ctx, sender, 'workspace_message', {
    action: 'send', targetSessionId: 'target', text: 'ok\nreply-required: yes', replyTo: ack2Id, requestId: 'ack-4',
  })
  expect(forced.isError).toBe(false)
  expect((valueOf(forced) as { sent: { status: string; suppressed?: boolean } }).sent)
    .toMatchObject({ status: 'delivered' })
  expect(controller.prompts).toHaveLength(4)
  expect(isAckOnly('收到')).toBe(true)
  expect(isAckOnly('the tests passed and the report is at artifact-1')).toBe(false)
})

test('default maxRunningSessions=5 admits a fifth running Session and refuses a sixth', async () => {
  const workspace = await setup()
  const caller = await createRoot(mounted, 'caller', project)
  await workspace.attachSession(caller.session.id)
  for (const id of ['busy-1', 'busy-2', 'busy-3', 'busy-4']) {
    await workspace.attachSession(SessionId(id))
    controller.rows.set(id, { running: true, cwd: project, updatedAt: 1 })
  }

  const admitted = await callTool(mounted.ctx, caller, 'workspace_sessions', {
    action: 'run', workspace: String(workspace.id), text: 'fifth running session', title: 'fill fifth slot',
  })
  expect(admitted.isError).toBe(false)

  await workspace.attachSession(SessionId('busy-5'))
  controller.rows.set('busy-5', { running: true, cwd: project, updatedAt: 2 })
  const refused = await callTool(mounted.ctx, caller, 'workspace_sessions', {
    action: 'run', workspace: String(workspace.id), text: 'sixth running session', title: 'over limit',
  })
  expect(refused.isError).toBe(true)
  const refusedText = refused.content.map(block => block.type === 'text' ? block.text : '').join('')
  expect(refusedText).toContain('WORKSPACE_PILEUP')
  expect(refusedText).toContain('maxRunningSessions=5')
})

test('run and append over maxRunningSessions return WORKSPACE_PILEUP with disposition options', async () => {
  const workspace = await setup({ config: { maxRunningSessions: 2 } })
  const caller = await createRoot(mounted, 'caller', project)
  await workspace.attachSession(caller.session.id)
  for (const id of ['busy-1', 'busy-2']) {
    await workspace.attachSession(SessionId(id))
    controller.rows.set(id, { running: true, cwd: project, updatedAt: 1 })
  }
  await workspace.attachSession(SessionId('idle-1'))
  controller.rows.set('idle-1', { running: false, cwd: project, updatedAt: 1 })

  const run = await callTool(mounted.ctx, caller, 'workspace_sessions', {
    action: 'run', workspace: String(workspace.id), text: 'new work', title: 'pile up',
  })
  expect(run.isError).toBe(true)
  expect(run.content.map(block => block.type === 'text' ? block.text : '').join('')).toContain('WORKSPACE_PILEUP')
  expect(run.content.map(block => block.type === 'text' ? block.text : '').join('')).toContain('stop one')

  const append = await callTool(mounted.ctx, caller, 'workspace_sessions', {
    action: 'append', workspace: String(workspace.id), sessionId: 'idle-1', text: 'more work',
  })
  expect(append.isError).toBe(true)
  expect(append.content.map(block => block.type === 'text' ? block.text : '').join('')).toContain('WORKSPACE_PILEUP')
})

test('stop scope turn bounds jobs without killing them; work reaps them; job_kill and job_adopt control bound work', async () => {
  const workspace = await setup()
  const caller = await createRoot(mounted, 'caller', project)
  const target = await createRoot(mounted, 'target', project)
  await workspace.attachSession(caller.session.id)
  await workspace.attachSession(target.session.id)
  controller.rows.set('target', { running: true, cwd: project, updatedAt: 1 })
  const activity = mounted.ctx.on('workspace/session-activity', async ({ sessionId }, next) => {
    if (String(sessionId) !== 'target') return await next()
    return [
      { kind: 'job' as const, items: [{ id: 'job-1', label: 'coverage' }] },
      { kind: 'subagent' as const, items: [{ id: 'child-a', label: 'child' }] },
      ...await next(),
    ]
  })
  try {
    const stopped = await callTool(mounted.ctx, caller, 'workspace_sessions', {
      action: 'stop', workspace: String(workspace.id), sessionId: 'target',
    })
    expect(stopped.isError).toBe(false)
    const stoppedValue = (valueOf(stopped) as {
      stopped: {
        scope: string
        boundWork: { kind: string; id: string; state: string }[]
        reaped: unknown[]
        escaped: unknown[]
      }
    }).stopped
    expect(stoppedValue.scope).toBe('turn')
    expect(stoppedValue.boundWork.map(item => `${item.kind}:${item.id}`)).toEqual(['job:job-1', 'subagent:child-a'])
    expect(stoppedValue.boundWork.every(item => item.state === 'owned-by-stopped-turn')).toBe(true)
    expect(stoppedValue.reaped).toEqual([])
    expect(jobs.kills).toEqual([])

    const killed = await callTool(mounted.ctx, caller, 'workspace_sessions', {
      action: 'job_kill', workspace: String(workspace.id), sessionId: 'target', jobId: 'job-1',
    })
    expect(killed.isError).toBe(false)
    expect((valueOf(killed) as { jobControl: { outcome: string } }).jobControl.outcome).toBe('killed')
    expect(jobs.kills[0]?.slice(0, 2)).toEqual(['job-1', 'target'])

    controller.rows.set('target', { running: true, cwd: project, updatedAt: 2 })
    const work = await callTool(mounted.ctx, caller, 'workspace_sessions', {
      action: 'stop', workspace: String(workspace.id), sessionId: 'target', scope: 'work',
    })
    expect(work.isError).toBe(false)
    const workValue = (valueOf(work) as {
      stopped: { boundWork: unknown[]; reaped: { kind: string; id: string; state: string }[]; escaped: unknown[] }
    }).stopped
    expect(workValue.boundWork).toEqual([])
    expect(workValue.reaped.map(item => `${item.kind}:${item.id}`)).toContain('subagent:child-a')
    expect(workValue.reaped.every(item => item.state === 'cancelled')).toBe(true)
  } finally {
    activity()
  }
})

test.skipIf(process.platform !== 'linux')('stop scope all terminates a token-scanned detached process', async () => {
  const workspace = await setup()
  const caller = await createRoot(mounted, 'caller', project)
  await workspace.attachSession(caller.session.id)
  await workspace.attachSession(SessionId('escaped-session'))
  controller.rows.set('escaped-session', { running: true, cwd: project, updatedAt: 1 })
  const { spawn } = await import('node:child_process')
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, DSH_SESSION_TOKEN: 'escaped-session/1' },
  })
  child.unref()
  await vi.waitFor(async () => {
    const scan = await import('../src/process-scan.ts').then(module => module.scanTokenProcesses('escaped-session/', 'prefix'))
    expect(scan.pids).toContain(child.pid)
  })
  const stopped = await callTool(mounted.ctx, caller, 'workspace_sessions', {
    action: 'stop', workspace: String(workspace.id), sessionId: 'escaped-session', scope: 'all',
  })
  expect(stopped.isError).toBe(false)
  const escaped = (valueOf(stopped) as { stopped: { escaped: { pid?: number; state: string }[] } }).stopped.escaped
  expect(escaped.some(item => item.pid === child.pid)).toBe(true)
  await vi.waitFor(() => {
    expect(() => { process.kill(child.pid as number, 0) }).toThrow()
  })
})
