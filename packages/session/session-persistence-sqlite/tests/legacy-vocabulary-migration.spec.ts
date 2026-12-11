/** The SQLite provider runs the stored event-type pass over the legacy JSONL root before importing. @module */
import { describe, expect, it } from 'vitest'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SESSION_FORMAT_VERSION, type SessionId } from '@deepseek-ai/dsh-session'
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
/** A type this build no longer declares, stored by an earlier build. */
const retiredRow = { type: 'intent/spec', seq: 1, time: 2, data: { note: 'retired' } }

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
      expect(read.events.map(event => event.type)).toEqual(['turn/start', 'intent/spec'])
      expect(read.events).toHaveLength(2)
    } finally {
      await handle.close()
    }
  })
})
