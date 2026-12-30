/** Deterministic current-generation Session with many Tool calls for projection coverage. */

import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { freezeMessage } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, MessageId, ToolCallId } from '@deepseek-ai/dsh-llm'
import { SESSION_FORMAT_VERSION, type SessionEvent, type SessionId } from '@deepseek-ai/dsh-session'
import { eventLines, toHeaderLine } from '../../packages/session/session-persistence-jsonl/src/format.ts'
import { compressZstdFrame } from '../../packages/session/session-persistence-jsonl/src/zstd.ts'
import { SYNTHETIC_SESSION_CWD, SYNTHETIC_SESSION_DIRECTORY, SYNTHETIC_SESSION_ID } from './session-open.constants.ts'
import { SYNTHETIC_CURRENT_FILENAME } from './synthetic-released-v0-session.ts'

/** Fixed shape of the Tool-heavy Session. */
export interface SyntheticToolSessionShape {
  /** Completed turns, each with one user prompt, one assistant message, and many Tool calls. */
  readonly turns: number
  /** Read Tool calls issued and answered in every turn. */
  readonly toolCallsPerTurn: number
  /** Emit one durable append frame every N events; omitted writes one frame per turn. */
  readonly frameEvery?: number
}

/** Physical and logical facts of the written Tool-heavy Session. */
export interface SyntheticToolSessionWrite {
  readonly path: string
  readonly events: number
  readonly toolCalls: number
  readonly frames: number
  readonly logicalBytes: number
  readonly compressedBytes: number
}

const TIME_ZERO = 1_700_000_000_000
const COMPRESSION_BATCH = 32

class ToolLog {
  readonly events: SessionEvent[] = []
  readonly frameStarts: number[] = []

  constructor(private readonly frameEvery?: number) {}

  append(type: string, data: object, surface: { readonly surfaceOp?: 'append'; readonly sourceEventSeqs?: readonly number[] } = {}): number {
    if (this.frameEvery !== undefined && this.events.length % this.frameEvery === 0) this.flush()
    const seq = this.events.length
    this.events.push({ type, seq, time: TIME_ZERO + seq, data, ...surface } as SessionEvent)
    return seq
  }

  flush(): void {
    if (this.frameStarts.at(-1) === this.events.length) return
    this.frameStarts.push(this.events.length)
  }
}

function authorEvents(shape: SyntheticToolSessionShape): ToolLog {
  const log = new ToolLog(shape.frameEvery)
  for (let turn = 1; turn <= shape.turns; turn += 1) {
    log.flush()
    log.append('turn/start', { turn })
    log.append('step/start', { turn, step: 1 })
    log.append('user/message', freezeMessage({
      id: brandString<MessageId>(`prompt-${String(turn)}`),
      role: 'user',
      content: [{ type: 'text', text: `Synthetic tool-heavy prompt ${String(turn)}.` }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    const callIds = Array.from({ length: shape.toolCallsPerTurn }, (_, index) =>
      brandString<ToolCallId>(`call-${String(turn)}-${String(index)}`))
    const content: ContentBlock[] = [
      { type: 'text', text: `Synthetic tool-heavy reply ${String(turn)}.` },
      ...callIds.map(callId => ({
        type: 'tool-call' as const, id: callId, name: 'read', arguments: '{}',
      })),
    ]
    const assistant = freezeMessage({
      id: brandString<MessageId>(`assistant-${String(turn)}`),
      role: 'assistant' as const,
      content,
      source: { kind: 'model' as const, provider: 'bench', model: 'bench' },
    })
    log.append('assistant/message', {
      turn, step: 1, message: assistant, stream: [],
    }, { surfaceOp: 'append' })
    const callSeqs = callIds.map(callId => log.append('tool/call', {
      turn, step: 1, callId, name: 'read', arguments: '{}',
    }))
    for (const [index, callId] of callIds.entries()) {
      const result = freezeMessage({
        id: brandString<MessageId>(`result-${String(turn)}-${String(index)}`),
        role: 'tool' as const,
        toolCallId: callId,
        isError: false,
        source: { kind: 'tool' as const, callId },
        content: [{ type: 'text' as const, text: `Synthetic result ${String(turn)}.${String(index)}.` }],
      })
      log.append('tool/result', { turn, step: 1, message: result }, {
        surfaceOp: 'append',
        sourceEventSeqs: [callSeqs[index] as number],
      })
    }
    log.append('step/end', { turn, step: 1 })
    log.append('turn/end', { turn, reason: { kind: 'completed' } })
  }
  return log
}

/**
 * Write one deterministic current-generation Tool-heavy Session.
 * @param root - JSONL persistence root.
 * @param shape - workload size.
 * @returns physical and logical workload facts.
 */
export async function writeSyntheticToolHistory(
  root: string,
  shape: SyntheticToolSessionShape,
): Promise<SyntheticToolSessionWrite> {
  const log = authorEvents(shape)
  const header = toHeaderLine({
    version: SESSION_FORMAT_VERSION,
    id: brandString<SessionId>(SYNTHETIC_SESSION_ID),
    createdAt: TIME_ZERO,
    cwd: SYNTHETIC_SESSION_CWD,
    isSeeded: false,
    delegationDepth: 0,
  })
  const texts = [`${JSON.stringify(header)}\n`]
  for (const [index, start] of log.frameStarts.entries()) {
    texts.push(`${eventLines(log.events.slice(start, log.frameStarts[index + 1]))}\n`)
  }
  const frames: Buffer[] = []
  for (let index = 0; index < texts.length; index += COMPRESSION_BATCH) {
    frames.push(...await Promise.all(texts.slice(index, index + COMPRESSION_BATCH).map(text => compressZstdFrame(text))))
  }
  const physical = Buffer.concat(frames)
  const directory = join(root, SYNTHETIC_SESSION_DIRECTORY)
  await mkdir(directory, { recursive: true })
  const path = join(directory, SYNTHETIC_CURRENT_FILENAME)
  await writeFile(path, physical)
  return {
    path,
    events: log.events.length,
    toolCalls: shape.turns * shape.toolCallsPerTurn,
    frames: texts.length,
    logicalBytes: texts.reduce((total, text) => total + Buffer.byteLength(text), 0),
    compressedBytes: physical.byteLength,
  }
}
