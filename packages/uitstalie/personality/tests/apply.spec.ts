/** Unit coverage for server-issued candidates, proposal lifecycle, and the guarded batch atom. */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { FsError } from '@deepseek-ai/dsh-fs'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import * as SystemEnvironmentPlugin from '@deepseek-ai/dsh-system-environment'
import {
  applyPersonalityEntryBatch,
  createPersonalityDocument,
  globalPersonalityPath,
  parsePersonalityDocument,
  renderPersonalityDocument,
  upsertGlobalPersonalityEntry,
} from '../src/global-store.ts'
import {
  PersonalityProposalError,
  PersonalityProposalStore,
} from '../src/proposals.ts'
import type { PersonalityCandidate } from '../src/analyze.ts'

let project: string
let ctx: Context

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-personality-apply-'))
  await mkdir(join(project, '.git'), { recursive: true })
  ctx = new Context()
  await ctx.plugin(LocalFileSystem, { cwd: project })
  await ctx.plugin(SystemEnvironmentPlugin, { env: { DSH_HOME: join(project, 'home') } })
})

afterEach(async () => {
  vi.restoreAllMocks()
  await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
})

/** One analyze-shaped candidate fixture. */
function candidate(overrides: Partial<PersonalityCandidate> = {}): PersonalityCandidate {
  return {
    candidateId: 'content-hash',
    kind: 'style',
    name: 'language',
    text: '用中文回答。',
    evidence: [{ sessionId: 's1', seq: 1, quote: '用中文回答。' }],
    occurrences: 1,
    confidence: 'medium',
    ...overrides,
  }
}

test('server candidate ids are opaque tokens bound to scope, user, and session', () => {
  const store = new PersonalityProposalStore({ now: () => 1000 })
  const issued = store.issueAnalysis({
    userId: 'owner', sessionId: 's1', scope: { kind: 'current' }, candidates: [candidate()],
  })
  expect(issued.candidates[0]?.candidateId).toMatch(/^pc_/u)
  expect(issued.candidates[0]?.candidateId).not.toBe('content-hash')
  expect(() => store.prepareCandidates({ userId: 'owner', sessionId: 's1', candidateIds: ['pc_forged'] }))
    .toThrow(PersonalityProposalError)
  expect(() => store.prepareCandidates({ userId: 'owner', sessionId: 's2', candidateIds: [issued.candidates[0]!.candidateId] }))
    .toThrow(/different user or session/u)
  expect(() => store.prepareCandidates({ userId: 'other', sessionId: 's1', candidateIds: [issued.candidates[0]!.candidateId] }))
    .toThrow(/different user or session/u)
  const id = issued.candidates[0]!.candidateId
  const proposal = store.prepareCandidates({ userId: 'owner', sessionId: 's1', candidateIds: [id] })
  expect(proposal.state).toBe('pending')
  expect(proposal.digest).toMatch(/^[0-9a-f]{64}$/u)
  expect(proposal.candidates[0]).toMatchObject({ kind: 'style', name: 'language', text: '用中文回答。' })
  expect(() => store.prepareCandidates({ userId: 'owner', sessionId: 's1', candidateIds: [id] }))
    .toThrow(/already used/u)
})

test('proposal lifecycle records user approval, refuses tampering/replay, and expires', () => {
  let now = 1000
  const store = new PersonalityProposalStore({ now: () => now, candidateTtlMs: 100, proposalTtlMs: 200 })
  const issued = store.issueAnalysis({
    userId: 'owner', sessionId: 's1', scope: { kind: 'current' }, candidates: [candidate()],
  })
  const id = issued.candidates[0]!.candidateId
  now = 1200
  expect(() => store.prepareCandidates({ userId: 'owner', sessionId: 's1', candidateIds: [id] }))
    .toThrow(/expired/u)

  const second = store.issueAnalysis({
    userId: 'owner', sessionId: 's1', scope: { kind: 'current' }, candidates: [candidate()],
  })
  const proposal = store.prepareCandidates({ userId: 'owner', sessionId: 's1', candidateIds: [second.candidates[0]!.candidateId] })
  expect(() => store.approve({ proposalId: proposal.proposalId, channel: 'slash-command', userId: 'owner', sessionId: 's2' }))
    .toThrow(/same session/u)
  const approved = store.approve({ proposalId: proposal.proposalId, channel: 'slash-command', userId: 'owner', sessionId: 's1' })
  expect(approved.approval).toMatchObject({
    channel: 'slash-command', userId: 'owner', sessionId: 's1', proposalId: proposal.proposalId,
    digest: proposal.digest, version: 1,
  })
  expect(approved.approval?.approvedAt).toBe(new Date(1200).toISOString())
  expect(() => store.approve({ proposalId: proposal.proposalId, channel: 'slash-command', userId: 'owner', sessionId: 's1' }))
    .toThrow(/not pending/u)
  store.beginApply({ proposalId: proposal.proposalId, channel: 'slash-command', userId: 'owner', sessionId: 's1' })
  expect(() => store.beginApply({ proposalId: proposal.proposalId, channel: 'slash-command', userId: 'owner', sessionId: 's1' }))
    .toThrow(/no usable user approval/u)

  const third = store.issueAnalysis({
    userId: 'owner', sessionId: 's1', scope: { kind: 'current' }, candidates: [candidate()],
  })
  const pending = store.prepareCandidates({ userId: 'owner', sessionId: 's1', candidateIds: [third.candidates[0]!.candidateId] })
  now = 2000
  expect(store.getForSession('owner', 's1', pending.proposalId).state).toBe('expired')
  expect(() => store.approve({ proposalId: pending.proposalId, channel: 'slash-command', userId: 'owner', sessionId: 's1' }))
    .toThrow(/expired/u)

  const fourth = store.issueAnalysis({
    userId: 'owner', sessionId: 's1', scope: { kind: 'current' }, candidates: [candidate()],
  })
  const rejected = store.prepareCandidates({ userId: 'owner', sessionId: 's1', candidateIds: [fourth.candidates[0]!.candidateId] })
  expect(store.reject({ proposalId: rejected.proposalId, channel: 'slash-command', userId: 'owner', sessionId: 's1' }).state).toBe('rejected')
  expect(() => store.approve({ proposalId: rejected.proposalId, channel: 'slash-command', userId: 'owner', sessionId: 's1' }))
    .toThrow(/not pending/u)
})

test('identity and duplicate candidate batches fail before any I/O', async () => {
  const store = new PersonalityProposalStore()
  expect(() => store.issueAnalysis({
    userId: 'owner', sessionId: 's1', scope: { kind: 'current' },
    candidates: [candidate({ kind: 'identity' as never })],
  })).toThrow(/identity/u)
  const issued = store.issueAnalysis({
    userId: 'owner', sessionId: 's1', scope: { kind: 'current' }, candidates: [candidate(), candidate()],
  })
  const ids = issued.candidates.map(item => item.candidateId)
  expect(() => store.prepareCandidates({ userId: 'owner', sessionId: 's1', candidateIds: [ids[0]!, ids[0]!] }))
    .toThrow(/duplicate target/u)
  await expect(applyPersonalityEntryBatch(ctx, [
    { kind: 'style', name: 'one', text: '一。' },
    { kind: 'identity', name: 'role', text: '角色。' },
  ])).rejects.toThrow(/identity entries are manual-only/u)
  await expect(applyPersonalityEntryBatch(ctx, [
    { kind: 'style', name: 'dup', text: '一。' },
    { kind: 'style', name: 'dup', text: '二。' },
  ])).rejects.toThrow(/duplicate target/u)
  await expect(readFile(globalPersonalityPath(ctx.systemEnvironment), 'utf8')).rejects.toThrow()
})

test('the batch atom writes once and a concurrent update has exactly one winner', async () => {
  await mkdir(dirname(globalPersonalityPath(ctx.systemEnvironment)), { recursive: true })
  await writeFile(globalPersonalityPath(ctx.systemEnvironment), renderPersonalityDocument(createPersonalityDocument([
    { id: 'style.language', kind: 'style', text: '旧内容。' },
  ])), 'utf8')
  const originalRead = ctx.fs.readText.bind(ctx.fs)
  let reads = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  vi.spyOn(ctx.fs, 'readText').mockImplementation(async (...args) => {
    const result = await originalRead(...args)
    reads += 1
    if (reads >= 2) release()
    await gate
    return result
  })
  const [left, right] = await Promise.allSettled([
    applyPersonalityEntryBatch(ctx, [{ kind: 'style', name: 'language', text: '甲内容。' }]),
    applyPersonalityEntryBatch(ctx, [{ kind: 'style', name: 'language', text: '乙内容。' }]),
  ])
  const fulfilled = [left, right].filter(result => result.status === 'fulfilled')
  const rejected = [left, right].filter((result): result is PromiseRejectedResult => result.status === 'rejected')
  expect(fulfilled).toHaveLength(1)
  expect(rejected).toHaveLength(1)
  expect(rejected[0]?.reason).toBeInstanceOf(FsError)
  expect((rejected[0]?.reason as FsError).code).toMatch(/^FS_(STALE_VERSION|NOT_OBSERVED)$/u)
  const stored = parsePersonalityDocument(await readFile(globalPersonalityPath(ctx.systemEnvironment), 'utf8'))
  expect(stored.entries).toHaveLength(1)
  expect(['甲内容。', '乙内容。']).toContain(stored.entries[0]?.text)
  expect(stored.version).toBe(2)
})

test('the bottom upsert atom remains independently callable', async () => {
  const written = await upsertGlobalPersonalityEntry(ctx, { kind: 'preference', name: 'short', text: '回答简短。' })
  expect(written.revision).toBe(1)
  expect(written.entry.id).toBe('preference.short')
  const stored = parsePersonalityDocument(await readFile(globalPersonalityPath(ctx.systemEnvironment), 'utf8'))
  expect(stored.entries[0]?.text).toBe('回答简短。')
})
