/**
 * The edges the composition spec does not reach: a self-dispatch answers before
 * the store is read, a records root that is not a directory is not a workspace
 * list, and the walk keeps only direct child directories.
 */
import type { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { findDispatchRelation } from '../src/dispatch-relations.ts'
import { recordsRoot } from '../src/store.ts'

const root = recordsRoot()

function store(entries: readonly { kind: string; path: string }[], kind: 'directory' | 'file' = 'directory'): {
  ctx: Context
  reads: string[]
  options: { scope: string; signal?: AbortSignal }[]
} {
  const reads: string[] = []
  const options: { scope: string; signal?: AbortSignal }[] = []
  const ctx = {
    dshStore: {
      query: async (_session: unknown, _path: string, queryOptions: { scope: string; signal?: AbortSignal }) => {
        options.push(queryOptions)
        return { kind, entries }
      },
      readFile: async (_session: unknown, path: string, readOptions: { scope: string; signal?: AbortSignal }) => {
        reads.push(path)
        options.push(readOptions)
        return { text: undefined }
      },
    },
  } as Partial<Context> as Context
  return { ctx, reads, options }
}

describe('dispatch relation edges', () => {
  it('answers a self-dispatch without reading the store', async () => {
    const { ctx, reads } = store([{ kind: 'directory', path: `${root}/workspace-1` }])

    await expect(findDispatchRelation(ctx, 'session-1', 'session-1')).resolves.toBe(false)
    expect(reads).toEqual([])
  })

  it('treats a records root that is not a directory as no relations', async () => {
    const { ctx, reads } = store([{ kind: 'directory', path: `${root}/workspace-1` }], 'file')

    await expect(findDispatchRelation(ctx, 'session-1', 'session-2')).resolves.toBe(false)
    expect(reads).toEqual([])
  })

  it('reads only the direct child directories as workspaces', async () => {
    const { ctx, reads } = store([
      { kind: 'directory', path: `${root}/workspace-1` },
      { kind: 'file', path: `${root}/index.md` },
      { kind: 'directory', path: `${root}/workspace-1/nested` },
      { kind: 'directory', path: `${root}` },
    ])

    await expect(findDispatchRelation(ctx, 'session-1', 'session-2')).resolves.toBe(false)
    expect(reads).toHaveLength(1)
    expect(reads[0]).toContain('workspace-1')
  })

  it('forwards cancellation to the directory query and the relation read', async () => {
    const controller = new AbortController()
    const { ctx, options } = store([{ kind: 'directory', path: `${root}/workspace-1` }])

    await findDispatchRelation(ctx, 'session-1', 'session-2', controller.signal)

    expect(options).toEqual([
      { scope: 'global', signal: controller.signal },
      { scope: 'global', signal: controller.signal },
    ])
  })
})
