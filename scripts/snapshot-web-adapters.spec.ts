import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  WEB_SNAPSHOT_INCLUDE,
  planWebSnapshotAdapters,
  webSnapshotAdapterFiles,
} from './snapshot-web-adapters.ts'

const root = fileURLToPath(new URL('..', import.meta.url))

describe('assembled Web snapshot adapters', () => {
  it('finds the adapters the Web snapshot lane owns', () => {
    const files = webSnapshotAdapterFiles(root)
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) expect(file).toMatch(/^apps\/web\/tests\/.*\.snapshot\.ts$/)
    expect(files).toEqual([...files].sort())
    expect(files).toContain('apps/web/tests/code-language.snapshot.ts')
  })

  it('includes the adapters in the lib-mode lane when they are not deferred', () => {
    expect(planWebSnapshotAdapters({ mode: 'lib', skip: false, files: [] }))
      .toEqual({ include: [WEB_SNAPSHOT_INCLUDE] })
    expect(planWebSnapshotAdapters({ mode: 'source', skip: false, files: [] })).toEqual({ include: [] })
  })

  it('names every deferred adapter when a lane hands them to the Web lane', () => {
    const files = ['apps/web/tests/a.snapshot.ts', 'apps/web/tests/b.snapshot.ts']
    const plan = planWebSnapshotAdapters({ mode: 'lib', skip: true, files })
    expect(plan.include).toEqual([])
    expect(plan.notice).toContain('defers 2 assembled Web snapshot file(s)')
    expect(plan.notice).toContain(files[0])
    expect(plan.notice).toContain(files[1])
  })

  it('rejects a skip that defers no file, so a drifted include cannot pass green', () => {
    expect(() => planWebSnapshotAdapters({ mode: 'lib', skip: true, files: [] }))
      .toThrow(/no file matches apps\/web\/tests\/\*\*\/\*\.snapshot\.ts/)
  })

  it('rejects the switch outside the lib-mode lane it describes', () => {
    expect(() => planWebSnapshotAdapters({ mode: 'source', skip: true, files: ['apps/web/tests/a.snapshot.ts'] }))
      .toThrow(/only applies to the assembled Web snapshot lane/)
  })
})
