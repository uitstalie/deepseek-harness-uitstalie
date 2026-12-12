import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  WEB_SNAPSHOT_SERIAL_FILES,
  WEB_SNAPSHOT_SLICE_COUNTS,
  missingWebSnapshotSpecs,
  resolveWebSnapshotLane,
  sliceOfTest,
  sliceProjectName,
  webSnapshotProjects,
} from './web-snapshot-projects.ts'

describe('web snapshot test slices', () => {
  it('assigns tests to slices round-robin by depth-first index', () => {
    expect(Array.from({ length: 7 }, (_, index) => sliceOfTest(index, 3))).toEqual([1, 2, 3, 1, 2, 3, 1])
  })

  it('names one project per slice by file stem', () => {
    expect(sliceProjectName('apps/web/tests/document-preview.e2e.ts', 2)).toBe('web-slice:document-preview:2')
  })

  // The slice setup file checks at runtime that each slice receives a test.
  it('plans only existing, non-serial files, each with at least two slices', () => {
    const plans = Object.entries(WEB_SNAPSHOT_SLICE_COUNTS)

    expect(plans.length).toBeGreaterThan(0)
    for (const [file, count] of plans) {
      expect(existsSync(file), file).toBe(true)
      expect(WEB_SNAPSHOT_SERIAL_FILES, file).not.toContain(file)
      expect(Number.isSafeInteger(count) && count >= 2, file).toBe(true)
    }
  })

  it('runs each sliced file only in its slice projects', () => {
    const projects = webSnapshotProjects(['apps/web/tests/**/*.e2e.ts'], ['**/node_modules/**'])
    const main = projects.find(project => project.test.name === 'web')

    for (const [file, count] of Object.entries(WEB_SNAPSHOT_SLICE_COUNTS)) {
      expect(main?.test.exclude, file).toContain(file)
      const slices = projects.filter(project => project.test.include.includes(file)).map(project => project.test.name)
      expect(slices, file).toEqual(Array.from({ length: count }, (_, index) => sliceProjectName(file, index + 1)))
    }
  })
})

describe('web snapshot shards', () => {
  it('parses an in-range shard', () => {
    expect(resolveWebSnapshotLane('1/4')).toEqual({ mode: 'pool', shard: { index: 1, count: 4 } })
    expect(resolveWebSnapshotLane('4/4')).toEqual({ mode: 'pool', shard: { index: 4, count: 4 } })
  })

  it.each(['5/4', '0/2', 'a/b', 'Serial'])('rejects shard %s', (raw) => {
    expect(() => resolveWebSnapshotLane(raw)).toThrow(
      `DSH_WEB_SNAPSHOT_SHARD must be serial or <index>/<count> with 1 <= index <= count, got ${JSON.stringify(raw)}.`,
    )
  })

  it('runs the serial files and the whole pool when unset', () => {
    expect(resolveWebSnapshotLane(undefined)).toEqual({ mode: 'full' })
    expect(resolveWebSnapshotLane('')).toEqual({ mode: 'full' })
  })

  it('separates the serial owners from every pool shard', () => {
    expect(resolveWebSnapshotLane('serial')).toEqual({ mode: 'serial' })
    for (let index = 1; index <= 4; index++) {
      expect(resolveWebSnapshotLane(`${String(index)}/4`), String(index)).toMatchObject({ mode: 'pool' })
    }
  })

  it('names the specs a lane collected but never ran', () => {
    expect(missingWebSnapshotSpecs([], [])).toEqual([])
    expect(missingWebSnapshotSpecs(['a.e2e.ts', 'b.e2e.ts'], ['a.e2e.ts', 'b.e2e.ts'])).toEqual([])
    // A sliced file collected twice and executed once leaves one missing slice.
    expect(missingWebSnapshotSpecs(['a.e2e.ts', 'a.e2e.ts'], ['a.e2e.ts'])).toEqual(['a.e2e.ts'])
    // Executions the lane never collected are not a shortfall of its own specs.
    expect(missingWebSnapshotSpecs(['a.e2e.ts'], ['a.e2e.ts', 'b.e2e.ts'])).toEqual([])
    expect(missingWebSnapshotSpecs(['a.e2e.ts', 'b.e2e.ts'], [])).toEqual(['a.e2e.ts', 'b.e2e.ts'])
  })
})

describe('web perf inventory', () => {
  it('collects only the perf files, without the browser lane projects or sequencer', async () => {
    // A runtime URL keeps the root Vitest configs outside the scripts type program.
    const perfConfigUrl = pathToFileURL(resolve(import.meta.dirname, '../vitest.web.perf.config.ts')).href
    const { default: webPerfConfig } = await import(perfConfigUrl) as { default: { test?: Record<string, unknown> } }
    expect(webPerfConfig.test).not.toHaveProperty('projects')
    expect(webPerfConfig.test).not.toHaveProperty('sequence')
    expect(webPerfConfig.test?.include).toEqual([
      'apps/web/tests/**/*.perf.ts',
      'packages/client/ui-conversation/tests/**/*.perf.client.ts',
      'packages/experimental/client-ui-stats/tests/**/*.perf.client.ts',
    ])
  })
})
