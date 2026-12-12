/** The SQLite provider runs the stored event-type pass over the legacy JSONL root before importing. @module */
import { describe, expect, it } from 'vitest'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SESSION_FORMAT_VERSION, type SessionId } from '@deepseek-ai/dsh-session'
import { RETIRED_SESSION_EVENT_TYPES } from '@deepseek-ai/dsh-session-format-catalog'
import { generationLogPath } from '@deepseek-ai/dsh-session-persistence-jsonl/src/format.ts'
import { persistenceFixture } from './fixtures/persistence.ts'

const id = brandString<SessionId>('legacy-import-target')
const header = {
  type: 'session',
  version: SESSION_FORMAT_VERSION,
  id,
  createdAt: 1000,
  isSeeded: false,
  delegationDepth: 0,
}
const startRow = { type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } }
const reportName = '.vocabulary-migration.json'
/**
 * A type a released generation declared and this build no longer does. The name
 * has to be one the format catalog knows as retired: a type no generation
 * declared is refused rather than marked ignorable, which the second case covers.
 */
const retiredType = 'assistant/chunk'
if (!RETIRED_SESSION_EVENT_TYPES.has(retiredType)) {
  throw new Error(`fixture type "${retiredType}" is no longer retired; pick another released type`)
}
const retiredRow = { type: retiredType, seq: 1, time: 2, data: { note: 'retired' } }

describe('SQLite legacy import', () => {
  it('backs up and migrates an old v4 log before importing it', async () => {
    const fixture = await persistenceFixture()
    const path = generationLogPath(fixture.root, undefined, id, SESSION_FORMAT_VERSION, 'none')
    const bytes = Buffer.from([header, startRow, retiredRow].map(row => `${JSON.stringify(row)}\n`).join(''))
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, bytes)

    const { persistence } = await fixture.mount('sqlite')

    // Loading the provider ran the pass over the legacy root: the log was backed
    // up byte for byte and only the retired row gained the ignorable marker.
    const backups = (await readdir(dirname(path))).filter(name => name.endsWith('.vocab-backup'))
    expect(backups).toHaveLength(1)
    const [backupName] = backups
    if (backupName === undefined) throw new Error('expected one migration backup')
    expect(await readFile(join(dirname(path), backupName))).toEqual(bytes)
    const migrated = (await readFile(path, 'utf8')).split('\n').filter(line => line.length > 0)
    expect(migrated[1]).toBe(JSON.stringify(startRow))
    expect(migrated[2]).toBe(JSON.stringify({ ...retiredRow, ignorable: true }))

    // The import then reads the migrated log instead of refusing the session.
    const handle = await persistence.open(id, 'read')
    try {
      const read = await handle.read()
      expect(read.events.map(event => event.type)).toEqual(['turn/start', retiredType])
      expect(read.events).toHaveLength(2)
    } finally {
      await handle.close()
    }
  })

  it('refuses a type no released generation declared, leaving the log alone', async () => {
    const futureRow = { type: 'future/event', seq: 1, time: 2, data: { note: 'newer build' } }
    const fixture = await persistenceFixture()
    const path = generationLogPath(fixture.root, undefined, id, SESSION_FORMAT_VERSION, 'none')
    const bytes = Buffer.from([header, startRow, futureRow].map(row => `${JSON.stringify(row)}\n`).join(''))
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, bytes)

    const { persistence } = await fixture.mount('sqlite')

    // The writer's bytes are the only copy of a record this build cannot claim:
    // the pass records the refusal and neither backs up nor rewrites it.
    expect(await readFile(path)).toEqual(bytes)
    expect((await readdir(dirname(path))).filter(name => name.endsWith('.vocab-backup'))).toEqual([])
    await expect(persistence.open(id, 'read')).rejects.toThrow('not marked ignorable')

    const report = JSON.parse(await readFile(join(fixture.root, reportName), 'utf8')) as {
      runs: Array<{ refused: Array<Record<string, unknown>> }>
    }
    const runs = report.runs
    expect(runs[runs.length - 1]?.refused).toEqual([{
      sessionId: id,
      path,
      types: [{ type: 'future/event', count: 1, firstSeq: 1, lastSeq: 1 }],
    }])
  })
})
