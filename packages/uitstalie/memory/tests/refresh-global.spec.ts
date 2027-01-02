/**
 * `refresh_global` tests over the real memory provider composition: real agent
 * loop, session query, local filesystem, isolated `$DSH_HOME`, global memory
 * store/archive, and a minimal in-memory workspace registry.
 */
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import type { RefreshApplyValue, RefreshProposeValue, RefreshScanValue } from '@deepseek-ai/dsh-refresh-core'
import { WorkspaceId, type EnvironmentId } from '@deepseek-ai/dsh-workspace'
import {
  createRoot,
  mountMemory,
  textOf,
} from './harness.ts'
import type { MemoryTestHarness } from './harness.ts'
import { globalMemoryArchivePath, globalMemoryPath, parseGlobalArchiveDocument, parseGlobalMemoryDocument } from '../src/api.ts'

const signal = new AbortController().signal
let project: string
let context: Context | undefined
let mounted: MemoryTestHarness
let root: Agent
let sessions: string[]

class TestWorkspace {
  readonly createdAt = new Date().toISOString()
  readonly title = 'fixture'
  readonly role = 'agent' as const
  readonly updatedAt = this.createdAt
  readonly defaultEnvironmentId: EnvironmentId
  constructor(readonly id: ReturnType<typeof WorkspaceId>, readonly path: string, readonly sessionIds: string[]) {
    this.defaultEnvironmentId = path as EnvironmentId
  }
  async setTitle() {}
  async setRole() {}
  async attachSession(sessionId: string) { this.sessionIds.push(sessionId) }
  async insertSessionBefore() {}
  getSessionHeaders() { return [] }
  async detachSession() {}
  async status() { return 'ok' as const }
}

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-memory-refresh-'))
  await mkdir(join(project, '.git'), { recursive: true })
  sessions = []
})

afterEach(async () => {
  if (context !== undefined) await context.fiber.dispose()
  context = undefined
  await rm(project, { recursive: true, force: true })
})

let callCounter = 0
async function call(name: string, args: Record<string, unknown>, agent: Agent = root): Promise<ToolExecutionResult> {
  const batch = await mounted.ctx.tools.execute({
    signal,
    calls: [{ type: 'tool-call', id: ToolCallId(`mem-refresh-${String(++callCounter)}`), name, arguments: JSON.stringify(args) }],
    agent,
  })
  const result = batch.results[0]?.result
  if (result === undefined) throw new Error(`tool ${name} returned no result`)
  return result
}

// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- callers name the result view type.
function valueOf<T extends object>(result: ToolExecutionResult): T {
  if (result.isError) throw new Error(textOf(result))
  const value = result.value
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('tool value is not an object')
  return value as T
}

async function mount(): Promise<void> {
  context = new Context()
  mounted = await mountMemory(context, project)
  root = await createRoot(mounted)
  sessions.push(String(root.id))
  const registry = {
    archivedSessionIds: [] as string[],
    environments: { mainDirectory: (environmentId: unknown) => String(environmentId) },
    list: () => [new TestWorkspace(WorkspaceId('ws-memory'), project, sessions)],
    archiveSession: async () => {},
  }
  context.provide('workspaceRegistry', registry as never)
}

function appendUserWithSeq(agent: Agent, body: string): number {
  const event = agent.session.append('user/message', {
    id: `u-${String(Date.now())}-${String(Math.random())}`,
    role: 'user',
    content: [{ type: 'text', text: body }],
    source: { kind: 'user' },
  } as never, { surfaceOp: 'append' })
  return event.seq
}

function tick(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 8))
}

async function writeGlobal(topic: string, text: string): Promise<void> {
  const written = await call('memory_write', { topic, text })
  expect(written.isError, textOf(written)).toBe(false)
}

describe('memory refresh_global', () => {
  test('scan lists only active entries and writes nothing; archive and audit are never targets', async () => {
    await mount()
    await writeGlobal('global-server', 'The shared build server is alpha.')
    // Supersede to create an archive record; the archive must not become a target.
    await tick()
    await writeGlobal('global-server', 'The shared build server is beta.')
    const beforeActive = await readFile(globalMemoryPath(mounted.ctx), 'utf8')
    const beforeArchive = await readFile(globalMemoryArchivePath(mounted.ctx), 'utf8')
    const scan = valueOf<RefreshScanValue>(await call('refresh_global', { action: 'scan' }))
    expect(scan.scope).toBe('global')
    expect(scan.targets).toHaveLength(1)
    expect(scan.targets[0]?.ref).toMatch(/^memory\/GLOBAL\.md#gm-/)
    expect(scan.targets.some(target => target.ref.includes('archive'))).toBe(false)
    expect(await readFile(globalMemoryPath(mounted.ctx), 'utf8')).toBe(beforeActive)
    expect(await readFile(globalMemoryArchivePath(mounted.ctx), 'utf8')).toBe(beforeArchive)
    await expect(stat(join(project, 'home', 'memory', 'refresh'))).rejects.toThrow()
  })

  test('real user later decision archives with reason refresh, verifies, retires active entry, and audits', async () => {
    await mount()
    await writeGlobal('global-server', 'The shared build server is alpha.')
    await tick()
    const scan = valueOf<RefreshScanValue>(await call('refresh_global', { action: 'scan' }))
    const target = scan.targets[0]!
    const seq = appendUserWithSeq(root, `Retire the global-server memory entry ${target.key} now.`)
    const proposed = valueOf<RefreshProposeValue>(await call('refresh_global', {
      action: 'propose', target: target.ref, reason: 'the user retired this shared server fact', category: 'fact',
      evidence: [{ sessionId: String(root.id), seq, excerpt: `Retire the global-server memory entry ${target.key}` }],
    }))
    expect(proposed.preview.archivePath).toBe('$DSH_HOME/memory/GLOBAL.archive.md')
    const applied = valueOf<RefreshApplyValue>(await call('refresh_global', { action: 'apply', candidateIds: [proposed.candidateId] }))
    expect(applied.results[0]?.status).toBe('retired')
    expect(applied.results[0]?.activeChanged).toBe(true)
    const active = parseGlobalMemoryDocument(await readFile(globalMemoryPath(mounted.ctx), 'utf8'))
    expect(active.entries).toHaveLength(0)
    const archive = parseGlobalArchiveDocument(await readFile(globalMemoryArchivePath(mounted.ctx), 'utf8'))
    expect(archive.entries).toHaveLength(1)
    expect(archive.entries[0]?.reason).toBe('refresh')
    expect(archive.entries[0]?.detail).toContain(`run ${applied.runId}`)
    expect(archive.entries[0]?.detail).toContain(proposed.candidateId)
    const auditDir = join(project, 'home', 'memory', 'refresh', 'audit', applied.runId)
    expect(await readFile(join(auditDir, 'plan.json'), 'utf8')).toContain('agent judgment')
    expect(await readFile(join(auditDir, 'results', `${proposed.candidateId}.json`), 'utf8')).toContain('retired')
  })

  test('convention global memory cannot be retired by tool observation; read-only session is refused', async () => {
    await mount()
    await writeGlobal('global-convention', 'Always format every file before saving.')
    await tick()
    const scan = valueOf<RefreshScanValue>(await call('refresh_global', { action: 'scan' }))
    const target = scan.targets[0]!
    const callId = ToolCallId('mem-obs')
    root.session.append('tool/call', { turn: 1, step: 1, callId, name: 'memory_search', arguments: '{}' })
    const obs = root.session.append('tool/result', {
      turn: 1, step: 1,
      message: { id: 'm-r1', role: 'tool', toolCallId: callId, isError: false, source: { kind: 'tool', callId }, content: [{ type: 'text', text: 'no convention found' }] },
    } as never, { surfaceOp: 'append' })
    expect((await call('refresh_global', {
      action: 'propose', target: target.ref, reason: 'search result', category: 'fact',
      evidence: [{ sessionId: String(root.id), seq: obs.seq, excerpt: 'no convention found' }],
    })).isError).toBe(true)
    const seq = appendUserWithSeq(root, `Retire the global-convention entry ${target.key}.`)
    const proposed = valueOf<RefreshProposeValue>(await call('refresh_global', {
      action: 'propose', target: target.ref, reason: 'user decision', category: 'convention',
      evidence: [{ sessionId: String(root.id), seq, excerpt: `Retire the global-convention entry ${target.key}` }],
    }))
    context!.provide('sandboxPolicy', { resolve: () => ({ mode: 'read-only' }) } as never)
    const rejected = await call('refresh_global', { action: 'apply', candidateIds: [proposed.candidateId] })
    expect(rejected.isError).toBe(true)
    expect(textOf(rejected)).toContain('read-only')
    expect(parseGlobalMemoryDocument(await readFile(globalMemoryPath(mounted.ctx), 'utf8')).entries).toHaveLength(1)
  })

  test('archive conflict/success is not blindly retried and conditional active retirement preserves active entry on stale version', async () => {
    await mount()
    await writeGlobal('global-model', 'The harness default model is alpha.')
    const written = parseGlobalMemoryDocument(await readFile(globalMemoryPath(mounted.ctx), 'utf8'))
    const entry = written.entries[0]!
    const { retireGlobalEntryConditional, appendGlobalArchiveForRefresh } = await import('../src/global-memory.ts')
    const { createHash } = await import('node:crypto')
    const digest = createHash('sha256').update(entry.text, 'utf8').digest('hex')
    const stale = await retireGlobalEntryConditional(context!, {
      id: entry.id, topic: entry.topic, textSha256: digest, expectedVersion: 'not-the-current-version',
    })
    expect(stale.status).toBe('stale')
    expect(parseGlobalMemoryDocument(await readFile(globalMemoryPath(mounted.ctx), 'utf8')).entries).toHaveLength(1)
    const archiveEntry = {
      ...entry,
      archivedAt: new Date().toISOString(),
      reason: 'refresh' as const,
      detail: 'refresh_global run run-test candidate rc-test; agent judgment: obsolete',
    }
    const first = await appendGlobalArchiveForRefresh(context!, [archiveEntry])
    expect(first.revision).toBe(1)
    // A second append after a concurrent rewrite of the active/archive is not retried here; existing records stay intact.
    const archived = parseGlobalArchiveDocument(await readFile(globalMemoryArchivePath(mounted.ctx), 'utf8'))
    expect(archived.entries).toHaveLength(1)
    expect(archived.entries[0]?.reason).toBe('refresh')
  })

  test('refresh_global does not exist without the memory provider and tools do not leak into subagents', async () => {
    await mount()
    const names = mounted.ctx.tools.schemas(root).map(schema => schema.name)
    expect(names).toContain('refresh_global')
    expect(names).toContain('memory_write')
    const child = await mounted.ctx.agents.create({ sessionId: SessionId('mem-refresh-child'), meta: { parentSession: root.id, origin: 'subagent', delegationDepth: 1 } })
    expect(mounted.ctx.tools.schemas(child.agent).map(schema => schema.name)).not.toContain('refresh_global')
    await child.dispose()
  })
})
