/**
 * Workspace project record matching for `session_search`.
 *
 * The four project documents under `.dsh/projects/` are a read-only search
 * source beside session history: when the `.dsh` store is mounted, a session
 * search also scans `terms.md`, `decisions.md`, `state.md`, and `outputs.md` in
 * the caller's workspace and reports absent or unreadable documents instead of
 * returning a silent empty result.
 * @module @deepseek-ai/dsh-tool-session-query/project-records
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { DSH_STORE_SERVICE } from '@deepseek-ai/dsh-feature/constant'

/** Document names under `.dsh/projects/` this source reads. */
const RECORD_DOCUMENTS = ['terms', 'decisions', 'state', 'outputs'] as const
/** Maximum matched lines one search returns. */
const MAX_RECORD_MATCHES = 20
/** Maximum characters kept from one matched line. */
const MAX_MATCH_LINE = 200

/** The slice of `ctx.dshStore` this source reads, when the store is mounted. */
interface RecordStore {
  projectRootFor(session: Session, signal?: AbortSignal): Promise<string>
  queryAt(
    projectRoot: string,
    path: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<{ readonly kind: string; readonly text?: string }>
}

/** Narrow the optional `.dsh` store without importing the private store atom. */
function recordStoreOf(ctx: Context): RecordStore | undefined {
  const value = ctx.get(DSH_STORE_SERVICE) as RecordStore | undefined
  if (value === undefined || typeof value.projectRootFor !== 'function' || typeof value.queryAt !== 'function') {
    return undefined
  }
  return value
}

/**
 * Search the four workspace project documents for one query.
 * @param ctx - context that may carry the `.dsh` store.
 * @param session - calling session whose workspace owns the documents.
 * @param query - normalized literal query text.
 * @param signal - cancellation for the store reads.
 * @returns the model-facing section, or undefined when no `.dsh` store is mounted.
 */
export async function searchProjectRecords(
  ctx: Context,
  session: Session,
  query: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  const store = recordStoreOf(ctx)
  if (store === undefined) return undefined
  const projectRoot = await store.projectRootFor(session, signal)
  const needle = query.toLowerCase()
  const matches: string[] = []
  const absent: string[] = []
  const problems: string[] = []
  let capped = false
  for (const name of RECORD_DOCUMENTS) {
    const path = `projects/${name}.md`
    try {
      const result = await store.queryAt(projectRoot, path, { signal })
      if (result.kind === 'missing') {
        absent.push(`.dsh/${path}`)
        continue
      }
      if (result.kind !== 'file' || result.text === undefined) {
        problems.push(`.dsh/${path} is not a readable file`)
        continue
      }
      for (const [index, line] of result.text.split('\n').entries()) {
        if (line.trim() === '' || !line.toLowerCase().includes(needle)) continue
        if (matches.length >= MAX_RECORD_MATCHES) {
          capped = true
          break
        }
        matches.push(`- .dsh/${path}:${String(index + 1)}: ${line.trim().slice(0, MAX_MATCH_LINE)}`)
      }
    } catch (error: unknown) {
      problems.push(`.dsh/${path}: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (capped) break
  }
  const lines = ['Workspace project record matches:']
  lines.push(...matches.length === 0 ? ['None found.'] : matches)
  if (capped) lines.push('Record match cap reached; narrow the query or read the documents with workspace_records.')
  if (absent.length > 0) lines.push(`Not recorded (absent): ${absent.join(', ')}.`)
  if (problems.length > 0) lines.push(`Not searched (unreadable): ${problems.join(' ; ')}.`)
  return lines.join('\n')
}
