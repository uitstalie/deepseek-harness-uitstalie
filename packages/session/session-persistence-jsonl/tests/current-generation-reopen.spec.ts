import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { generationLogPath } from '../src/format.ts'
import { compressZstdFrame } from '../src/zstd.ts'

const roots: string[] = []
const contexts: Context[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

/**
 * Reopening a published current generation must not decode or migrate the
 * released predecessor that stays beside it: reading the predecessor would put
 * its whole body back on every reopen, which is the cost the Session-open
 * benchmark measures for a fresh-process reopen.
 */
describe.each(['none', 'zstd'] as const)('current-generation reopen beside a released predecessor (%s)', (compression) => {
  async function publishSuccessor() {
    const root = await mkdtemp(join(tmpdir(), 'dsh-reopen-select-'))
    roots.push(root)
    const id = brandString<SessionId>('reopen-select')
    const historicalPath = generationLogPath(root, undefined, id, 3, compression)
    const message = {
      id: 'assistant-1',
      role: 'assistant',
      source: { kind: 'model', provider: 'test', model: 'test' },
      content: [{ type: 'text', text: 'answer' }],
    }
    const rows = [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'step/start', data: { turn: 1, step: 1 } },
      { type: 'user/message', data: { ...message, id: 'user-1', role: 'user', content: [{ type: 'text', text: 'question' }], source: { kind: 'user' } }, surfaceOp: 'append' },
      { type: 'assistant/message', data: { turn: 1, step: 1, message, stream: [] }, surfaceOp: 'append' },
      { type: 'step/end', data: { turn: 1, step: 1 } },
      { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
    ].map((event, seq) => ({ ...event, seq, time: seq + 10 }))
    const header = { type: 'session', version: 3, id, createdAt: 1, isSeeded: false, delegationDepth: 0 }
    const first = JSON.stringify(header) + '\n'
    const body = rows.map(row => JSON.stringify(row) + '\n').join('')
    await mkdir(dirname(historicalPath), { recursive: true })
    await writeFile(historicalPath, compression === 'none'
      ? first + body
      : Buffer.concat([await compressZstdFrame(first), await compressZstdFrame(body)]))
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(JsonlSessionPersistence, { root, compression })
    const writer = await ctx.sessionPersistence.open(id, 'write')
    let published: readonly SessionEvent[]
    try { published = (await writer.read()).events } finally { await writer.close() }
    const currentPath = generationLogPath(root, undefined, id, 4, compression)
    return { id, root, historicalPath, currentPath, published, mount: async () => {
      const fresh = new Context()
      contexts.push(fresh)
      await fresh.plugin(JsonlSessionPersistence, { root, compression })
      return fresh
    } }
  }

  it('serves the published successor while the predecessor is unreadable', async () => {
    const f = await publishSuccessor()
    // A released generation stays in place; a later reopen owes it no read.
    // Undecodable bytes prove the reopen would fail loudly if it did read it.
    await writeFile(f.historicalPath, 'released predecessor is not read on reopen\n')

    const reopened = await (await f.mount()).sessionPersistence.open(f.id, 'read')
    try {
      expect((await reopened.read()).events).toEqual(f.published)
      expect(reopened.header.version).toBe(4)
    } finally {
      await reopened.close()
    }
    expect(await readFile(f.historicalPath, 'utf8')).toBe('released predecessor is not read on reopen\n')
    expect((await readdir(dirname(f.currentPath))).filter(name => name !== 'session.lock').sort()).toEqual([
      compression === 'none' ? 'session.v3.jsonl' : 'session.v3.jsonl.zstd',
      compression === 'none' ? 'session.v4.jsonl' : 'session.v4.jsonl.zstd',
    ])
    // Negative control: the predecessor bytes really are undecodable, so the
    // reopen above could only have succeeded by not reading them.
    await rm(f.currentPath)
    await expect((await f.mount()).sessionPersistence.open(f.id, 'read')).rejects.toThrow()
  })
})
