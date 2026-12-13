import { Context } from '@deepseek-ai/cordis'
import { KNOWN_SESSION_EVENT_TYPES, SESSION_FORMAT_VERSION, type SessionId } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { brandString } from '@deepseek-ai/dsh-brand'
import { RETIRED_SESSION_EVENT_TYPES } from '@deepseek-ai/dsh-session-format-catalog'
import { mkdir, mkdtemp, open, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generationLogPath } from '../src/format.ts'
import { SessionWriteLease } from '../src/lease.ts'
import { createZstdFrameDecoder, compressZstdFrame, scanZstdFrames } from '../src/zstd.ts'
import {
  SessionVocabularyMigrationError,
  VOCABULARY_MIGRATION_SKIP_ENV,
  migrateStoredVocabulary,
  vocabularyFingerprint,
  type VocabularyMigrationLogger,
} from '../src/vocabulary-migration.ts'

// Deterministic temporary names let one refusal case pre-place the rewrite target.
vi.mock('node:crypto', async (importOriginal: () => Promise<typeof import('node:crypto')>) => {
  const actual = await importOriginal()
  return { ...actual, randomBytes: (size: number) => Buffer.alloc(size, 7) }
})

type Compression = 'none' | 'zstd'
const modes = ['none', 'zstd'] as const

const id = brandString<SessionId>('vocabulary-target')
const reportName = '.vocabulary-migration.json'
const header = { type: 'session', version: SESSION_FORMAT_VERSION, id, createdAt: 1000, isSeeded: false, delegationDepth: 0 }
const startRow = { type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } }
const retiredRow = { type: 'assistant/chunk', seq: 1, time: 2, data: { note: 'old' } }
const endRow = { type: 'turn/end', seq: 2, time: 3, data: { turn: 1, reason: { kind: 'completed' } } }

async function plaintext(compression: Compression, bytes: Buffer): Promise<string> {
  if (compression === 'none') return bytes.toString('utf8')
  const { frames } = scanZstdFrames(bytes)
  const decoder = createZstdFrameDecoder()
  const parts: string[] = []
  try {
    for (const frame of decoder.decode(bytes, frames)) parts.push(Buffer.from(frame).toString('utf8'))
  } finally {
    decoder.close()
  }
  return parts.join('')
}

describe('stored event-type check at startup', () => {
  let root: string
  const contexts: Context[] = []

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-vocabulary-'))
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    try {
      for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  async function encodeLog(
    compression: Compression,
    rows: readonly object[],
    options: { readonly firstLine?: string; readonly sessionId?: SessionId } = {},
  ): Promise<Buffer> {
    const sessionId = options.sessionId ?? id
    const first = options.firstLine
      ?? `${JSON.stringify({ ...header, id: sessionId })}\n`
    const body = rows.map(row => `${JSON.stringify(row)}\n`).join('')
    if (compression === 'none') return Buffer.from(first + body)
    const parts = [await compressZstdFrame(first)]
    if (body.length > 0) parts.push(await compressZstdFrame(body))
    return Buffer.concat(parts)
  }

  async function store(
    compression: Compression,
    bytes: Buffer,
    sessionId: SessionId = id,
  ): Promise<string> {
    const path = generationLogPath(root, undefined, sessionId, SESSION_FORMAT_VERSION, compression)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, bytes)
    return path
  }

  async function mount(compression: Compression): Promise<Context> {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(JsonlSessionPersistence, { root, compression })
    return ctx
  }

  async function backupNames(sessionId: SessionId = id): Promise<string[]> {
    const directory = dirname(generationLogPath(root, undefined, sessionId, SESSION_FORMAT_VERSION, 'none'))
    return (await readdir(directory)).filter(name => name.endsWith('.vocab-backup'))
  }

  async function readReport(): Promise<Record<string, unknown>> {
    return JSON.parse(await readFile(join(root, reportName), 'utf8')) as Record<string, unknown>
  }

  function logger(): { warn: ReturnType<typeof vi.fn<(message: string) => void>> } {
    return { warn: vi.fn<(message: string) => void>() }
  }

  function passOptions(
    compression: Compression,
    currentGenerations: readonly { sourcePath: string; sourceVersion: number }[],
    knownEventTypes: ReadonlySet<string> = KNOWN_SESSION_EVENT_TYPES,
    sink: VocabularyMigrationLogger = logger(),
    retiredEventTypes: ReadonlySet<string> = RETIRED_SESSION_EVENT_TYPES,
  ) {
    return { root, compression, currentGenerations, knownEventTypes, retiredEventTypes, logger: sink }
  }

  describe.each(modes)('with %s encoding', (compression) => {
    it('marks only the undeclared type and keeps every other row byte-identical', async () => {
      const bytes = await encodeLog(compression, [startRow, retiredRow, endRow])
      const path = await store(compression, bytes)

      const ctx = await mount(compression)
      const handle = await ctx.sessionPersistence.open(id, 'read')
      const read = await handle.read()
      await handle.close()

      expect(read.events.map(event => event.type)).toEqual([
        'turn/start', 'assistant/chunk', 'turn/end',
      ])
      expect(read.skipped).toEqual({ count: 1, types: ['assistant/chunk'] })

      const lines = (await plaintext(compression, await readFile(path))).split('\n')
      expect(lines[0]).toBe(JSON.stringify(header))
      expect(lines[1]).toBe(JSON.stringify(startRow))
      expect(lines[2]).toBe(JSON.stringify({ ...retiredRow, ignorable: true }))
      expect(lines[3]).toBe(JSON.stringify(endRow))
      expect(lines[4]).toBe('')

      const backups = await backupNames()
      expect(backups).toHaveLength(1)
      const [backupName] = backups
      if (backupName === undefined) throw new Error('expected one backup file')
      const backupPath = join(dirname(path), backupName)
      expect(await readFile(backupPath)).toEqual(bytes)

      const report = await readReport()
      const runs = report['runs'] as Array<{ migrated: Array<Record<string, unknown>> }>
      expect(runs).toHaveLength(1)
      expect(runs[0]?.migrated).toEqual([{
        sessionId: id,
        path,
        backupPath,
        types: [{ type: 'assistant/chunk', count: 1, firstSeq: 1, lastSeq: 1 }],
        verification: { rows: 3, unchangedRows: 2 },
      }])
    })

    it('refuses a type no released generation declared and leaves the log untouched', async () => {
      const futureRow = { type: 'future/event', seq: 1, time: 2, data: { note: 'newer build' } }
      const bytes = await encodeLog(compression, [startRow, futureRow, endRow])
      const path = await store(compression, bytes)

      const ctx = await mount(compression)
      // The pass leaves the log for the read path, which refuses it: a type no
      // generation declared may be a required event rather than retired history.
      expect(await readFile(path)).toEqual(bytes)
      expect(await backupNames()).toEqual([])
      // The pass leaves the log for the read path: opening it succeeds, and the
      // read that would deliver the undeclared event refuses it.
      const reader = await ctx.sessionPersistence.open(id, 'read')
      await expect(reader.read()).rejects.toThrow('not marked ignorable')
      await reader.close()

      const report = await readReport()
      const runs = report['runs'] as Array<{ refused: Array<Record<string, unknown>> }>
      expect(runs[0]?.refused).toEqual([{
        sessionId: id,
        path,
        types: [{ type: 'future/event', count: 1, firstSeq: 1, lastSeq: 1 }],
      }])
    })

    it('does not rescan a later session once the vocabulary marker matches', async () => {
      await store(compression, await encodeLog(compression, [startRow, retiredRow]))
      await mount(compression)

      const lateId = brandString<SessionId>('vocabulary-late')
      const lateBytes = await encodeLog(compression, [{ ...retiredRow, seq: 0 }], { sessionId: lateId })
      const latePath = await store(compression, lateBytes, lateId)

      const second = await mount(compression)
      const reader = await second.sessionPersistence.open(lateId, 'read')
      await expect(reader.read()).rejects.toThrow('not marked ignorable')
      await reader.close()
      expect(await readFile(latePath)).toEqual(lateBytes)
    })

    it('reports each undeclared type once with its own sequence range', async () => {
      await store(compression, await encodeLog(compression, [
        { type: 'tool/code-dispatch-start', seq: 0, time: 1, data: {} },
        { type: 'turn/start', seq: 1, time: 2, data: { turn: 1 } },
        { type: 'tool/code-dispatch', seq: 2, time: 3, data: {} },
        { type: 'tool/code-dispatch-start', seq: 3, time: 4, data: {} },
      ]))
      const path = generationLogPath(root, undefined, id, SESSION_FORMAT_VERSION, compression)
      const outcome = await migrateStoredVocabulary(
        passOptions(compression, [{ sourcePath: path, sourceVersion: SESSION_FORMAT_VERSION }]),
      )
      expect(outcome.migrated).toHaveLength(1)
      expect(outcome.migrated[0]?.types).toEqual([
        { type: 'tool/code-dispatch', count: 1, firstSeq: 2, lastSeq: 2 },
        { type: 'tool/code-dispatch-start', count: 2, firstSeq: 0, lastSeq: 3 },
      ])
    })

    it('quarantines a damaged log, keeps its bytes, and lists it as unreadable', async () => {
      const firstLine = `${JSON.stringify(header)}\n`
      const brokenRow = '{"type":"turn/start","seq":0\n'
      const bytes = compression === 'none'
        ? Buffer.from(firstLine + brokenRow)
        : Buffer.concat([await compressZstdFrame(firstLine), await compressZstdFrame(brokenRow)])
      const path = await store(compression, bytes)
      const ctx = await mount(compression)
      // The artifact moves into rejected/ with its bytes intact; startup continues.
      await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' })
      const artifacts = (await readdir(join(dirname(path), 'rejected'))).filter(name => name.endsWith('.rejected'))
      expect(artifacts).toHaveLength(1)
      const [artifact] = artifacts
      if (artifact === undefined) throw new Error('expected one quarantined artifact')
      const quarantinePath = join(dirname(path), 'rejected', artifact)
      expect(await readFile(quarantinePath)).toEqual(bytes)
      // The Session stays in the listing with the decode failure as its reason.
      const snapshots = await ctx.sessionPersistence.list()
      expect(snapshots).toHaveLength(1)
      expect(snapshots[0]?.unreadable).toContain('unparsable committed event')
      expect(await backupNames()).toEqual([])
    })

    it('keeps a legacy format generation with an undeclared type out of the pass', async () => {
      const version = SESSION_FORMAT_VERSION - 1
      const lines = [`${JSON.stringify({ ...header, version })}\n`, `${JSON.stringify(retiredRow)}\n`]
      const bytes = compression === 'none' ? Buffer.from(lines.join(''))
        : Buffer.concat(await Promise.all(lines.map(line => compressZstdFrame(line))))
      const path = generationLogPath(root, undefined, id, version, compression)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, bytes)

      const ctx = await mount(compression)
      // The generation is still the historical source; the pass only inspected current generations.
      expect(await readFile(path)).toEqual(bytes)
      expect((await readdir(dirname(path))).filter(name => name.endsWith('.vocab-backup'))).toEqual([])
      await expect(ctx.sessionPersistence.open(id, 'read')).rejects.toThrow()
    })

    it('leaves a log held by a live writer for the next start', async () => {
      const bytes = await encodeLog(compression, [startRow, retiredRow])
      const path = await store(compression, bytes)
      const lease = await SessionWriteLease.acquire(dirname(path), id)
      try {
        const ctx = new Context()
        contexts.push(ctx)
        const warn = vi.spyOn(ctx.logger, 'warn')
        await ctx.plugin(JsonlSessionPersistence, { root, compression })
        expect(await readFile(path)).toEqual(bytes)
        expect(await backupNames()).toEqual([])
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('held by a live writer'))
        const report = await readReport()
        expect(report['fingerprint']).toBe('')
        const runs = report['runs'] as Array<{ deferred: Array<{ path: string }> }>
        expect(runs[runs.length - 1]?.deferred).toEqual([{ path }])
      } finally {
        await lease.release()
      }

      const second = await mount(compression)
      expect(await backupNames()).toHaveLength(1)
      const handle = await second.sessionPersistence.open(id, 'read')
      try {
        expect((await handle.read()).skipped).toEqual({ count: 1, types: ['assistant/chunk'] })
      } finally {
        await handle.close()
      }
    })

    it('refuses to publish a rewrite it cannot verify', async () => {
      const bytes = await encodeLog(compression, [startRow, { ...retiredRow, seq: 2 }])
      const path = await store(compression, bytes)
      const mounting = mount(compression)
      await expect(mounting).rejects.toBeInstanceOf(SessionVocabularyMigrationError)
      await expect(mounting).rejects.toThrow('the rewritten log failed verification')
      expect(await readFile(path)).toEqual(bytes)
      const backups = await backupNames()
      expect(backups).toHaveLength(1)
      const [backupName] = backups
      if (backupName === undefined) throw new Error('expected one backup file')
      expect(await readFile(join(dirname(path), backupName))).toEqual(bytes)
    })

    it('never treats a backup file as a session artifact', async () => {
      const bytes = await encodeLog(compression, [startRow, retiredRow])
      const path = await store(compression, bytes)
      await writeFile(`${path}.20260101T000000Z.vocab-backup`, 'not a session')
      const orphan = dirname(generationLogPath(
        root, undefined, brandString<SessionId>('backup-only'), SESSION_FORMAT_VERSION, compression,
      ))
      await mkdir(orphan, { recursive: true })
      await writeFile(join(orphan, 'session.v4.jsonl.20260101T000000Z.vocab-backup'), 'not a session')

      const ctx = await mount(compression)
      const snapshots = await ctx.sessionPersistence.list()
      expect(snapshots.map(snapshot => snapshot.header.id)).toEqual([id])
      expect(snapshots[0]?.location?.path).toBe(path)
      const handle = await ctx.sessionPersistence.open(id, 'read')
      try {
        expect((await handle.read()).skipped).toEqual({ count: 1, types: ['assistant/chunk'] })
      } finally {
        await handle.close()
      }
    })
  })

  describe('undecodable logs', () => {
    /**
     * The escape hatch keeps the launch alive and the log untouched; the listing
     * must then show the Session with its reason instead of dropping it.
     */
    it('lists a damaged log as unreadable under the escape hatch', async () => {
      const bytes = Buffer.from(`${JSON.stringify(header)}\n{"broken\n`)
      const path = await store('none', bytes)
      vi.stubEnv(VOCABULARY_MIGRATION_SKIP_ENV, '1')
      const ctx = await mount('none')
      expect(await readFile(path)).toEqual(bytes)
      expect(await backupNames()).toEqual([])
      expect(await readdir(dirname(path))).toEqual(['session.v4.jsonl'])
      const snapshots = await ctx.sessionPersistence.list()
      expect(snapshots).toHaveLength(1)
      expect(snapshots[0]?.unreadable).toContain('unparsable committed event')
      expect(snapshots[0]?.location?.path).toBe(path)
    })

    async function expectQuarantined(
      compression: Compression,
      bytes: Buffer,
      message: string,
      listed: boolean,
    ): Promise<void> {
      const path = await store(compression, bytes)
      const ctx = await mount(compression)
      // The artifact is moved, never deleted, and keeps its exact bytes.
      await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' })
      const artifacts = (await readdir(join(dirname(path), 'rejected'))).filter(name => name.endsWith('.rejected'))
      expect(artifacts).toHaveLength(1)
      const [artifact] = artifacts
      if (artifact === undefined) throw new Error('expected one quarantined artifact')
      const quarantinePath = join(dirname(path), 'rejected', artifact)
      expect(await readFile(quarantinePath)).toEqual(bytes)
      expect(await readFile(`${quarantinePath}.reason`, 'utf8')).toContain(message)
      const runs = (await readReport())['runs'] as Array<{ quarantined: Array<Record<string, unknown>> }>
      const entry = runs[runs.length - 1]?.quarantined[0]
      expect(entry?.['path']).toBe(path)
      expect(entry?.['quarantinePath']).toBe(quarantinePath)
      expect(String(entry?.['reason'])).toContain(message)
      expect(await backupNames()).toEqual([])
      const snapshots = await ctx.sessionPersistence.list()
      if (listed) {
        expect(snapshots).toHaveLength(1)
        expect(snapshots[0]?.unreadable).toContain(message)
      } else {
        // No readable header means no Session identity; the report and the
        // artifact on disk still record the quarantine.
        expect(snapshots).toEqual([])
      }
    }

    it('reports a header that is not JSON', async () => {
      await expectQuarantined('none', Buffer.from('not json\n'), 'header line is not valid JSON', false)
    })

    it('reports a header that is not an object', async () => {
      await expectQuarantined('none', Buffer.from('[]\n'), 'header line is not a session header', false)
    })

    it('reports a header without a session identity', async () => {
      await expectQuarantined('none', Buffer.from('{"type":"session"}\n'), 'header line does not name a session', false)
    })

    it('reports a committed row that is not an object', async () => {
      await expectQuarantined(
        'none',
        await encodeLog('none', []).then(first => Buffer.concat([first, Buffer.from('[]\n')])),
        'is not a JSON object',
        true,
      )
    })

    it('reports a committed row without a type', async () => {
      await expectQuarantined(
        'none',
        await encodeLog('none', []).then(first => Buffer.concat([first, Buffer.from('{"seq":0}\n')])),
        'has no type',
        true,
      )
    })

    it('reports a committed row without a usable seq', async () => {
      await expectQuarantined(
        'none',
        await encodeLog('none', []).then(first => Buffer.concat([first, Buffer.from('{"type":"turn/start","seq":-1}\n')])),
        'has no valid seq',
        true,
      )
    })

    it('reports an empty log', async () => {
      await expectQuarantined('none', Buffer.alloc(0), 'empty or header-less session log', false)
    })

    it('reports a compressed log without frames', async () => {
      await expectQuarantined('zstd', Buffer.alloc(0), 'empty or header-less Zstandard session log', false)
    })

    it('reports a first frame that is not exactly one header line', async () => {
      const frame = await compressZstdFrame(`${JSON.stringify(header)}\n${JSON.stringify(startRow)}\n`)
      await expectQuarantined('zstd', frame, 'first frame is not exactly one header line', false)
    })

    it('reports a complete frame whose last record has no newline', async () => {
      const bytes = Buffer.concat([
        await compressZstdFrame(`${JSON.stringify(header)}\n`),
        await compressZstdFrame(JSON.stringify(startRow)),
      ])
      await expectQuarantined('zstd', bytes, 'missing its newline terminator', true)
    })

    it('refuses a frame whose checksum fails validation', async () => {
      const frame = Buffer.from(await compressZstdFrame(`${JSON.stringify(header)}\n`))
      frame[frame.length - 1] = (frame[frame.length - 1] ?? 0) ^ 0xFF
      await expectQuarantined('zstd', frame, 'corrupt Zstandard session log', false)
    })
  })

  describe('refusals', () => {
    it('reports a generation it cannot read', async () => {
      const path = generationLogPath(root, undefined, id, SESSION_FORMAT_VERSION, 'none')
      await mkdir(path, { recursive: true })
      const mounting = mount('none')
      await expect(mounting).rejects.toBeInstanceOf(SessionVocabularyMigrationError)
      await expect(mounting).rejects.toThrow('unreadable-log')
      await expect(mounting).rejects.toThrow(path)
    })

    it('reports a marker it cannot read and refuses to guess whether the pass ran', async () => {
      await store('none', await encodeLog('none', [startRow]))
      await mkdir(join(root, reportName), { recursive: true })
      const mounting = mount('none')
      await expect(mounting).rejects.toBeInstanceOf(SessionVocabularyMigrationError)
      await expect(mounting).rejects.toThrow('unreadable-report')
    })

    it('refuses when it cannot back the log up, leaving no partial backup behind', async () => {
      await store('none', await encodeLog('none', [startRow, retiredRow]))
      const probe = await open(join(root, 'probe'), 'w')
      const proto = Object.getPrototypeOf(probe) as { writeFile: () => Promise<void> }
      await probe.close()
      const write = vi.spyOn(proto, 'writeFile').mockRejectedValue('disk full')
      const mounting = mount('none')
      await expect(mounting).rejects.toThrow('cannot back up the log before rewriting it')
      expect(await backupNames()).toEqual([])
      write.mockRestore()
    })

    it('refuses when it cannot rewrite the migrated log and names the backup', async () => {
      const path = await store('none', await encodeLog('none', [startRow, retiredRow]))
      await writeFile(join(dirname(path), `.${basename(path)}.070707070707.tmp`), 'occupied')
      const mounting = mount('none')
      await expect(mounting).rejects.toThrow('cannot publish the migrated log')
      const backups = await backupNames()
      expect(backups).toHaveLength(1)
      const [backupName] = backups
      if (backupName === undefined) throw new Error('expected one backup file')
      await expect(mounting).rejects.toThrow(`session "${id}" (${path})`)
      await expect(mounting).rejects.toThrow(backupName)
    })

    it('refuses when it cannot record the marker', async () => {
      await store('none', await encodeLog('none', [startRow]))
      const probe = await open(join(root, 'probe'), 'w')
      const proto = Object.getPrototypeOf(probe) as { writeFile: () => Promise<void> }
      await probe.close()
      const write = vi.spyOn(proto, 'writeFile').mockRejectedValue(new Error('read-only volume'))
      const mounting = mount('none')
      await expect(mounting).rejects.toThrow('cannot record the migration marker')
      write.mockRestore()
    })
  })

  describe('escape hatch', () => {
    it('classifies what it can read and touches nothing', async () => {
      const brokenRow = Buffer.from(`${JSON.stringify(header)}\n{"broken\n`)
      const brokenHeader = Buffer.from('not json\n')
      const path = await store('none', brokenRow)
      const headerPath = await store('none', brokenHeader, brandString<SessionId>('broken-header'))
      const historicalId = brandString<SessionId>('historical')
      const historical = generationLogPath(root, undefined, historicalId, SESSION_FORMAT_VERSION - 1, 'none')
      await mkdir(dirname(historical), { recursive: true })
      await writeFile(historical, `${JSON.stringify({ ...header, id: historicalId, version: SESSION_FORMAT_VERSION - 1 })}\n`)
      vi.stubEnv(VOCABULARY_MIGRATION_SKIP_ENV, '1')
      const ctx = await mount('none')
      const snapshots = await ctx.sessionPersistence.list()
      const byId = new Map(snapshots.map(snapshot => [snapshot.header.id, snapshot]))
      expect([...byId.keys()].sort()).toEqual(['historical', 'vocabulary-target'])
      expect(byId.get(id)?.unreadable).toContain('unparsable committed event')
      expect(byId.get(historicalId)?.unreadable).toBeUndefined()
      // Nothing was rewritten, backed up, or recorded.
      expect(await readFile(path)).toEqual(brokenRow)
      expect(await readFile(headerPath)).toEqual(brokenHeader)
      expect(await backupNames()).toEqual([])
      expect(await readdir(dirname(path))).toEqual(['session.v4.jsonl'])
      await expect(readReport()).rejects.toMatchObject({ code: 'ENOENT' })
    })

    it('classifies a log it cannot read at all without refusing', async () => {
      const unreadableDir = generationLogPath(root, undefined, brandString<SessionId>('unreadable-dir'), SESSION_FORMAT_VERSION, 'none')
      await mkdir(unreadableDir, { recursive: true })
      vi.stubEnv(VOCABULARY_MIGRATION_SKIP_ENV, '1')
      const outcome = await migrateStoredVocabulary(passOptions('none', [
        { sourcePath: unreadableDir, sourceVersion: SESSION_FORMAT_VERSION },
      ]))
      expect(outcome.status).toBe('skipped')
      expect(outcome.unreadable).toHaveLength(1)
      expect(outcome.unreadable[0]?.reason).toContain('cannot read the log')
    })

    it('classifies a frame whose checksum fails without refusing', async () => {
      const frame = Buffer.from(await compressZstdFrame(`${JSON.stringify(header)}\n`))
      frame[frame.length - 1] = (frame[frame.length - 1] ?? 0) ^ 0xFF
      const path = await store('zstd', frame)
      vi.stubEnv(VOCABULARY_MIGRATION_SKIP_ENV, '1')
      const ctx = await mount('zstd')
      expect(await readFile(path)).toEqual(frame)
      // The header does not decode, so there is no Session identity to list.
      expect(await ctx.sessionPersistence.list()).toEqual([])
    })

    it('starts without the pass and leaves the log untouched', async () => {
      const bytes = await encodeLog('none', [startRow, retiredRow])
      const path = await store('none', bytes)
      vi.stubEnv(VOCABULARY_MIGRATION_SKIP_ENV, '1')
      const ctx = new Context()
      contexts.push(ctx)
      const warn = vi.spyOn(ctx.logger, 'warn')
      await ctx.plugin(JsonlSessionPersistence, { root, compression: 'none' })
      expect(await readFile(path)).toEqual(bytes)
      await expect(readFile(join(root, reportName), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('refuses nothing'))
    })
  })

  describe('pass decisions', () => {
    it('reports the same outcome for a root already checked against this vocabulary', async () => {
      await store('none', await encodeLog('none', [startRow]))
      const path = generationLogPath(root, undefined, id, SESSION_FORMAT_VERSION, 'none')
      const first = await migrateStoredVocabulary(passOptions('none', [{ sourcePath: path, sourceVersion: SESSION_FORMAT_VERSION }]))
      expect(first.status).toBe('scanned')
      const second = await migrateStoredVocabulary(passOptions('none', [{ sourcePath: path, sourceVersion: SESSION_FORMAT_VERSION }]))
      expect(second.status).toBe('current')
      expect(second.migrated).toEqual([])
    })

    it('is idempotent when the marker is removed after a migration', async () => {
      await store('none', await encodeLog('none', [startRow, retiredRow]))
      const path = generationLogPath(root, undefined, id, SESSION_FORMAT_VERSION, 'none')
      const generations = [{ sourcePath: path, sourceVersion: SESSION_FORMAT_VERSION }]
      expect((await migrateStoredVocabulary(passOptions('none', generations))).migrated).toHaveLength(1)
      const migrated = await readFile(path)
      await rm(join(root, reportName))
      const again = await migrateStoredVocabulary(passOptions('none', generations))
      expect(again.migrated).toEqual([])
      expect(await readFile(path)).toEqual(migrated)
      expect(await backupNames()).toHaveLength(1)
    })

    it('ignores a generation that vanished during discovery', async () => {
      const missing = join(root, 'absent', 'session.v4.jsonl')
      const outcome = await migrateStoredVocabulary(passOptions('none', [{ sourcePath: missing, sourceVersion: SESSION_FORMAT_VERSION }]))
      expect(outcome.status).toBe('scanned')
      expect(outcome.migrated).toEqual([])
    })

    it('checks nothing and records nothing for a root that does not exist yet', async () => {
      const absent = join(root, 'not-created-yet')
      const outcome = await migrateStoredVocabulary({
        ...passOptions('none', []),
        root: absent,
      })
      expect(outcome.status).toBe('scanned')
      expect(await readdir(root)).toEqual([])
    })

    it('surfaces a root the filesystem cannot inspect', async () => {
      await expect(migrateStoredVocabulary({
        ...passOptions('none', []),
        root: `${root}\0not-a-path`,
      })).rejects.toThrow()
    })

    it('rescans when the marker is unreadable as JSON', async () => {
      await store('none', await encodeLog('none', [startRow]))
      await writeFile(join(root, reportName), '{not json')
      const path = generationLogPath(root, undefined, id, SESSION_FORMAT_VERSION, 'none')
      const outcome = await migrateStoredVocabulary(passOptions('none', [{ sourcePath: path, sourceVersion: SESSION_FORMAT_VERSION }]))
      expect(outcome.status).toBe('scanned')
      expect((await readReport())['fingerprint']).toBe(vocabularyFingerprint(KNOWN_SESSION_EVENT_TYPES))
    })

    it('rescans when the recorded vocabulary fingerprint differs', async () => {
      await store('none', await encodeLog('none', [startRow]))
      await writeFile(join(root, reportName), JSON.stringify({
        schemaVersion: 1, formatVersion: SESSION_FORMAT_VERSION, fingerprint: 'other', completedAt: 'then', runs: [],
      }))
      const path = generationLogPath(root, undefined, id, SESSION_FORMAT_VERSION, 'none')
      const outcome = await migrateStoredVocabulary(passOptions('none', [{ sourcePath: path, sourceVersion: SESSION_FORMAT_VERSION }]))
      expect(outcome.status).toBe('scanned')
    })

    it.each([
      ['a non-object', '"value"'],
      ['a report without decision fields', '{}'],
      ['a numeric fingerprint', JSON.stringify({ fingerprint: 1, formatVersion: SESSION_FORMAT_VERSION, completedAt: 'then' })],
      ['a record without a completion time', JSON.stringify({ fingerprint: 'other', formatVersion: SESSION_FORMAT_VERSION })],
      ['a non-array run list', JSON.stringify({
        fingerprint: 'other', formatVersion: SESSION_FORMAT_VERSION, completedAt: 'then', runs: 'no',
      })],
      ['a run without migration records', JSON.stringify({
        fingerprint: 'other', formatVersion: SESSION_FORMAT_VERSION, completedAt: 'then',
        runs: [{ completedAt: 'then', fingerprint: 'other' }],
      })],
      ['a migration record without type summaries', JSON.stringify({
        fingerprint: 'other', formatVersion: SESSION_FORMAT_VERSION, completedAt: 'then',
        runs: [{
          completedAt: 'then',
          fingerprint: 'other',
          migrated: [{ sessionId: 'old', path: '/old', backupPath: '/old.bak', types: 'no', verification: { rows: 1, unchangedRows: 1 } }],
        }],
      })],
      ['a migration record with a malformed verification', JSON.stringify({
        fingerprint: 'other', formatVersion: SESSION_FORMAT_VERSION, completedAt: 'then',
        runs: [{
          completedAt: 'then',
          fingerprint: 'other',
          migrated: [{
            sessionId: 'old', path: '/old', backupPath: '/old.bak', types: [],
            verification: { rows: 'one', unchangedRows: 1 },
          }],
        }],
      })],
    ])('rescans when the marker holds %s', async (_name, content) => {
      await store('none', await encodeLog('none', [startRow]))
      await writeFile(join(root, reportName), content)
      const path = generationLogPath(root, undefined, id, SESSION_FORMAT_VERSION, 'none')
      const outcome = await migrateStoredVocabulary(passOptions('none', [{ sourcePath: path, sourceVersion: SESSION_FORMAT_VERSION }]))
      expect(outcome.status).toBe('scanned')
      expect((await readReport())['fingerprint']).toBe(vocabularyFingerprint(KNOWN_SESSION_EVENT_TYPES))
    })

    it('keeps only well-formed deferred records of an earlier run', async () => {
      await store('none', await encodeLog('none', [startRow]))
      await writeFile(join(root, reportName), JSON.stringify({
        fingerprint: 'other', formatVersion: SESSION_FORMAT_VERSION, completedAt: 'then',
        runs: [{
          completedAt: 'then', fingerprint: 'other', migrated: [],
          deferred: [null, { path: 1 }, { path: 'kept' }],
        }],
      }))
      const path = generationLogPath(root, undefined, id, SESSION_FORMAT_VERSION, 'none')
      await migrateStoredVocabulary(passOptions('none', [{ sourcePath: path, sourceVersion: SESSION_FORMAT_VERSION }]))
      const runs = (await readReport())['runs'] as Array<{ deferred: unknown[] }>
      expect(runs[0]?.deferred).toEqual([{ path: 'kept' }])
    })

    it('keeps only well-formed unreadable records of an earlier run', async () => {
      await store('none', await encodeLog('none', [startRow]))
      await writeFile(join(root, reportName), JSON.stringify({
        fingerprint: 'other', formatVersion: SESSION_FORMAT_VERSION, completedAt: 'then',
        runs: [{
          completedAt: 'then', fingerprint: 'other', migrated: [],
          unreadable: [null, { path: 1 }, { path: '/kept', reason: 'unparsable', sessionId: 'kept-id' }, { path: '/kept-2', reason: 'unparsable' }],
        }],
      }))
      const path = generationLogPath(root, undefined, id, SESSION_FORMAT_VERSION, 'none')
      await migrateStoredVocabulary(passOptions('none', [{ sourcePath: path, sourceVersion: SESSION_FORMAT_VERSION }]))
      const runs = (await readReport())['runs'] as Array<{ unreadable: unknown[] }>
      expect(runs[0]?.unreadable).toEqual([
        { path: '/kept', reason: 'unparsable', sessionId: 'kept-id' },
        { path: '/kept-2', reason: 'unparsable' },
      ])
    })

    it('keeps only well-formed earlier runs of an existing report', async () => {
      await store('none', await encodeLog('none', [startRow]))
      await writeFile(join(root, reportName), JSON.stringify({
        schemaVersion: 1,
        formatVersion: SESSION_FORMAT_VERSION,
        fingerprint: 'other',
        completedAt: 'then',
        runs: [
          null,
          { completedAt: 1 },
          {
            completedAt: 'then',
            fingerprint: 'other',
            migrated: [
              null,
              { sessionId: 1 },
              {
                sessionId: 'old',
                path: '/old',
                backupPath: '/old.bak',
                types: [null, { type: 't' }, { type: 'tool/code-dispatch', count: 1, firstSeq: 0, lastSeq: 0 }],
                verification: { rows: 2, unchangedRows: 2 },
              },
              {
                sessionId: 'unverified',
                path: '/unverified',
                backupPath: '/unverified.bak',
                types: [],
              },
            ],
          },
        ],
      }))
      const path = generationLogPath(root, undefined, id, SESSION_FORMAT_VERSION, 'none')
      await migrateStoredVocabulary(passOptions('none', [{ sourcePath: path, sourceVersion: SESSION_FORMAT_VERSION }]))
      const runs = (await readReport())['runs'] as Array<Record<string, unknown>>
      expect(runs).toHaveLength(2)
      expect(runs[0]).toEqual({
        completedAt: 'then',
        fingerprint: 'other',
        deferred: [],
        quarantined: [],
        unreadable: [],
        refused: [],
        migrated: [{
          sessionId: 'old',
          path: '/old',
          backupPath: '/old.bak',
          types: [{ type: 'tool/code-dispatch', count: 1, firstSeq: 0, lastSeq: 0 }],
          verification: { rows: 2, unchangedRows: 2 },
        }],
      })
    })

    it('records a run even when no log needed migration', async () => {
      await store('none', await encodeLog('none', [startRow, endRow]))
      const path = generationLogPath(root, undefined, id, SESSION_FORMAT_VERSION, 'none')
      const sink = logger()
      const outcome = await migrateStoredVocabulary(passOptions('none', [{ sourcePath: path, sourceVersion: SESSION_FORMAT_VERSION }], KNOWN_SESSION_EVENT_TYPES, sink))
      expect(outcome.status).toBe('scanned')
      expect(outcome.migrated).toEqual([])
      expect(sink.warn).not.toHaveBeenCalled()
      const runs = (await readReport())['runs'] as Array<{ migrated: unknown[] }>
      expect(runs[0]?.migrated).toEqual([])
    })

    it('reports no unreadable logs when the recorded run had none', async () => {
      await store('none', await encodeLog('none', [startRow]))
      const path = generationLogPath(root, undefined, id, SESSION_FORMAT_VERSION, 'none')
      const generations = [{ sourcePath: path, sourceVersion: SESSION_FORMAT_VERSION }]
      const sink = logger()
      await migrateStoredVocabulary(passOptions('none', generations, KNOWN_SESSION_EVENT_TYPES, sink))
      const report = await readReport()
      // Rewrite the marker's latest run without a quarantine list, as an older
      // report format would have it.
      const runs = report['runs'] as Array<Record<string, unknown>>
      const latest = runs[runs.length - 1]
      if (latest === undefined) throw new Error('expected a recorded run')
      delete latest['unreadable']
      await writeFile(join(root, reportName), JSON.stringify(report))
      const outcome = await migrateStoredVocabulary(passOptions('none', generations, KNOWN_SESSION_EVENT_TYPES, sink))
      expect(outcome.status).toBe('current')
      expect(outcome.unreadable).toEqual([])

      await writeFile(join(root, reportName), JSON.stringify({
        schemaVersion: 1,
        formatVersion: SESSION_FORMAT_VERSION,
        fingerprint: report['fingerprint'],
        completedAt: 'then',
        runs: [],
      }))
      const empty = await migrateStoredVocabulary(passOptions('none', generations, KNOWN_SESSION_EVENT_TYPES, sink))
      expect(empty.status).toBe('current')
      expect(empty.unreadable).toEqual([])
    })


    it('plans nothing for rows the writer already marked ignorable', async () => {
      await store('none', await encodeLog('none', [startRow, { ...retiredRow, ignorable: true }]))
      const path = generationLogPath(root, undefined, id, SESSION_FORMAT_VERSION, 'none')
      const outcome = await migrateStoredVocabulary(passOptions('none', [{ sourcePath: path, sourceVersion: SESSION_FORMAT_VERSION }]))
      expect(outcome.migrated).toEqual([])
    })

    it('fingerprints the installed vocabulary', () => {
      const base = vocabularyFingerprint(new Set(['turn/start']))
      expect(base).toMatch(/^[0-9a-f]{16}$/u)
      expect(vocabularyFingerprint(new Set(['turn/start', 'turn/end']))).not.toBe(base)
      expect(vocabularyFingerprint(new Set(['turn/end', 'turn/start']))).toBe(vocabularyFingerprint(new Set(['turn/start', 'turn/end'])))
    })
  })

  describe('interrupted final frame', () => {
    it('preserves the complete rows it already decoded while migrating', async () => {
      const complete = await encodeLog('zstd', [startRow, retiredRow])
      const path = await store('zstd', Buffer.concat([complete, Buffer.from([0x28, 0xB5, 0x2F, 0xFD])]))
      const ctx = await mount('zstd')
      const handle = await ctx.sessionPersistence.open(id, 'read')
      try {
        expect((await handle.read()).skipped).toEqual({ count: 1, types: ['assistant/chunk'] })
      } finally {
        await handle.close()
      }
      const lines = (await plaintext('zstd', await readFile(path))).split('\n')
      expect(lines[1]).toBe(JSON.stringify(startRow))
      expect(lines[2]).toBe(JSON.stringify({ ...retiredRow, ignorable: true }))
      expect(await backupNames()).toHaveLength(1)
    })

    it('drops an interrupted final record while migrating a raw log', async () => {
      const bytes = Buffer.from(
        `${JSON.stringify(header)}\n${JSON.stringify({ ...retiredRow, seq: 0 })}\n` + '{"type":"turn/end","seq":1',
      )
      const path = await store('none', bytes)
      const ctx = new Context()
      contexts.push(ctx)
      const warn = vi.spyOn(ctx.logger, 'warn')
      await ctx.plugin(JsonlSessionPersistence, { root, compression: 'none' })
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('ended in an interrupted record'))
      const migrated = await readFile(path, 'utf8')
      expect(migrated.endsWith('\n')).toBe(true)
      expect(migrated).not.toContain('turn/end')
      expect(migrated).toContain('"ignorable":true')
      expect(await backupNames()).toHaveLength(1)
    })
  })
})
