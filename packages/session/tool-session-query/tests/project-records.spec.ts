/** Read-only workspace project record matching for `session_search`. */
import { expect, test } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { searchProjectRecords } from '../src/project-records.ts'

const session = { id: 'caller' } as Session
const signal = new AbortController().signal

/** Mount a context carrying one fake `.dsh` store. */
function withStore(queryAt: (root: string, path: string) => Promise<{ kind: string; text?: string }>): Context {
  const ctx = new Context()
  ctx.provide('dshStore' as never, {
    projectRootFor: async () => '/work',
    queryAt: async (root: string, path: string) => await queryAt(root, path),
  } as never)
  return ctx
}

test('returns undefined when no .dsh store is mounted or the service is incomplete', async () => {
  expect(await searchProjectRecords(new Context(), session, 'q', signal)).toBeUndefined()
  const incomplete = new Context()
  incomplete.provide('dshStore' as never, { projectRootFor: async () => '/work' } as never)
  expect(await searchProjectRecords(incomplete, session, 'q', signal)).toBeUndefined()
})

test('matches lines, caps at twenty, and reports absent and unreadable documents', async () => {
  const ctx = withStore(async (_root, path) => {
    if (path === 'projects/terms.md') {
      return {
        kind: 'file',
        text: Array.from({ length: 25 }, (_, index) => `needle line ${String(index)}`).join('\n'),
      }
    }
    if (path === 'projects/decisions.md') return { kind: 'directory' }
    if (path === 'projects/state.md') throw new Error('permission denied')
    return { kind: 'missing' }
  })
  const result = await searchProjectRecords(ctx, session, 'NEEDLE', signal)
  expect(result).toContain('Workspace project record matches:')
  expect(result).toContain('- .dsh/projects/terms.md:20: needle line 19')
  expect(result).toContain('Record match cap reached')
  // The cap stops the scan before later documents are queried.
  expect(result).not.toContain('decisions.md')
  expect(result).not.toContain('absent')

  const ctx2 = withStore(async (_root, path) => {
    if (path === 'projects/decisions.md') return { kind: 'directory' }
    if (path === 'projects/state.md') throw new Error('permission denied')
    if (path === 'projects/terms.md') return { kind: 'file', text: 'no match\n' }
    return { kind: 'missing' }
  })
  const second = await searchProjectRecords(ctx2, session, 'needle', signal)
  expect(second).toContain('None found.')
  expect(second).toContain('Not recorded (absent): .dsh/projects/outputs.md')
  expect(second).toContain('Not searched (unreadable): .dsh/projects/decisions.md is not a readable file ; .dsh/projects/state.md: permission denied')

  const ctx3 = withStore(async () => ({ kind: 'file' }))
  const third = await searchProjectRecords(ctx3, session, 'needle', signal)
  expect(third).toContain('is not a readable file')

  const ctx4 = withStore(async () => { throw 'raw failure' })
  const fourth = await searchProjectRecords(ctx4, session, 'needle', signal)
  expect(fourth).toContain('.dsh/projects/terms.md: raw failure')
})
