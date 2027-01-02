/** Read the existing append-only decision ledger without task services. */
import type { Context } from '@deepseek-ai/cordis'
import { LEGACY_RECORDS_ROOT, WORKSPACE_RECORDS_ROOT, resolveWorkspaceStorageMode } from '@deepseek-ai/dsh-workspace-storage/api'
import { z } from 'zod'
import { WorkspaceFileError } from './errors.ts'

/** The reader retains unknown future fields but validates every current field. */
const decisionSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['dispatch', 'judgment']).optional(),
  at: z.string(),
  request: z.string(),
  judgment: z.enum(['approved', 'rejected', 'noted']),
  target: z.string().min(1),
  result: z.string(),
  pointer: z.object({
    sessionId: z.string().min(1),
    seqFrom: z.number().int().nonnegative().optional(),
    seqTo: z.number().int().nonnegative().optional(),
    taskId: z.string().min(1).optional(),
  }).optional(),
  conclusion: z.string().min(1).optional(),
  reason: z.string().min(1).optional(),
  dispatcherSessionId: z.string().min(1).optional(),
  dispatcherTurn: z.number().int().nonnegative().optional(),
}).passthrough()

type DecisionRecord = z.infer<typeof decisionSchema>

/** One recorded decision segment boundary. */
interface DecisionSegment {
  readonly path: string
}

/** One merged ledger read. */
export interface DecisionLedgerRead {
  readonly records: readonly DecisionRecord[]
  readonly segments: readonly DecisionSegment[]
  readonly skipped: readonly { readonly line: number; readonly reason: string }[]
}

/**
 * Read a workspace's whole decision ledger, segments before the active log.
 * @param ctx - context carrying the read-only `.dsh` store.
 * @param workspaceId - workspace whose decision ledger is read.
 * @param signal - cancellation for store reads.
 * @returns merged rows, recorded segments, and malformed lines.
 * @throws WorkspaceFileError when a recorded segment index is corrupt or names an unreadable file.
 */
export async function readDecisionLedger(ctx: Context, workspaceId: string, signal?: AbortSignal): Promise<DecisionLedgerRead> {
  const records: DecisionRecord[] = []
  const skipped: { line: number; reason: string }[] = []
  const seen = new Set<string>()
  const base = `${resolveWorkspaceStorageMode() === 'unified' ? WORKSPACE_RECORDS_ROOT : LEGACY_RECORDS_ROOT}/${workspaceId}/decisions`
  const indexPath = `${base}/index.json`
  const indexRead = await ctx.dshStore.readFile(undefined, indexPath, { scope: 'global', ...(signal === undefined ? {} : { signal }) })
  let segments: readonly DecisionSegment[] = []
  if (indexRead.text !== undefined) {
    let raw: unknown
    try {
      raw = JSON.parse(indexRead.text)
    } catch (error: unknown) {
      throw new WorkspaceFileError(`${indexPath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, 'WORKSPACE_FILE_RECORD_CORRUPT')
    }
    if (typeof raw !== 'object' || raw === null || !('unit' in raw) || !('segments' in raw)) {
      throw new WorkspaceFileError(`${indexPath} is not a workspace-decision-segments index`, 'WORKSPACE_FILE_RECORD_CORRUPT')
    }
    const candidate = raw as { readonly unit?: { readonly name?: unknown; readonly version?: unknown }; readonly segments?: unknown }
    if (candidate.unit?.name !== 'workspace-decision-segments' || candidate.unit.version !== 1 || !Array.isArray(candidate.segments)) {
      throw new WorkspaceFileError(`${indexPath} is not a workspace-decision-segments v1 index`, 'WORKSPACE_FILE_RECORD_CORRUPT')
    }
    segments = candidate.segments.map((segment: unknown) => {
      if (typeof segment !== 'object' || segment === null || !('path' in segment) || typeof segment.path !== 'string') {
        throw new WorkspaceFileError(`${indexPath} contains a segment without a path`, 'WORKSPACE_FILE_RECORD_CORRUPT')
      }
      return { path: segment.path }
    })
  }
  const keep = (record: DecisionRecord): void => {
    if (seen.has(record.id)) return
    seen.add(record.id)
    records.push(record)
  }
  for (const segment of segments) {
    const read = await readDecisionFile(ctx, segment.path, signal)
    if (read.absent) throw new WorkspaceFileError(`${segment.path} is recorded in ${indexPath} but cannot be read`, 'WORKSPACE_FILE_RECORD_CORRUPT')
    read.records.forEach(keep)
    skipped.push(...read.skipped)
  }
  const active = await readDecisionFile(ctx, `${base}/log.jsonl`, signal)
  active.records.forEach(keep)
  skipped.push(...active.skipped)
  return { records, segments, skipped }
}

/** Summary of the JSONL lines a decision-file read accepted or skipped. */
interface DecisionFileRead {
  readonly records: DecisionRecord[]
  readonly absent: boolean
  readonly skipped: { readonly line: number; readonly reason: string }[]
}

/** Read and validate one active or segment JSONL file. */
async function readDecisionFile(ctx: Context, path: string, signal?: AbortSignal): Promise<DecisionFileRead> {
  const read = await ctx.dshStore.readFile(undefined, path, { scope: 'global', ...(signal === undefined ? {} : { signal }) })
  const records: DecisionRecord[] = []
  const skipped: { line: number; reason: string }[] = []
  for (const [index, line] of (read.text ?? '').split('\n').entries()) {
    if (line.trim() === '') continue
    let raw: unknown
    try {
      raw = JSON.parse(line)
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error)
      ctx.logger.warn('workspace-file: skipping unreadable decision line %d in %s: %s', index + 1, path, reason)
      skipped.push({ line: index + 1, reason })
      continue
    }
    const parsed = decisionSchema.safeParse(raw)
    if (parsed.success) {
      records.push(parsed.data)
      continue
    }
    const reason = parsed.error.issues.map(issue => `${issue.path.join('.') || '<root>'}: ${issue.message}`).join('; ')
    ctx.logger.warn('workspace-file: decision line %d in %s does not match the ledger schema and was skipped: %s', index + 1, path, reason)
    skipped.push({ line: index + 1, reason })
  }
  return { records, absent: read.text === undefined, skipped }
}
