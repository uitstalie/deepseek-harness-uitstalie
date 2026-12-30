/**
 * Workspace archive writer shared by rules, skills, and terms.
 *
 * The exact active text and a manifest are created under
 * `.dsh/refresh/archive/<runId>/<candidateId>/`, read back, and SHA-256
 * verified before a domain may remove the active target.
 * @module @deepseek-ai/dsh-refresh-core/archive
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { sha256Hex } from './context.ts'
import { RefreshError, errorMessageOf } from './errors.ts'
import { createVerifiedRefreshFile, renderJson } from './file-store.ts'
import type {
  CandidateSnapshot,
  RefreshArchiveOutcome,
  RefreshTargetDetail,
} from './types.ts'

/**
 * Archive directory for one run candidate.
 * @param runId - apply run id.
 * @param candidateId - candidate id.
 * @returns the `.dsh`-relative archive directory path.
 */
export function workspaceArchiveDir(runId: string, candidateId: string): string {
  return `.dsh/refresh/archive/${runId}/${candidateId}`
}

/**
 * Create and verify the immutable workspace archive for one target.
 * @param ctx - context carrying `dshStore`.
 * @param session - calling session whose policy gates writes.
 * @param runId - apply run id.
 * @param candidateId - candidate id.
 * @param target - freshly re-read target.
 * @param candidate - original candidate snapshot whose reason/evidence go in the manifest.
 * @param signal - cancellation.
 * @returns the archive location, content digest, and restore details.
 */
export async function archiveWorkspaceTarget(
  ctx: Context,
  session: Session,
  runId: string,
  candidateId: string,
  target: RefreshTargetDetail,
  candidate: CandidateSnapshot,
  signal?: AbortSignal,
): Promise<RefreshArchiveOutcome> {
  const displayDir = workspaceArchiveDir(runId, candidateId)
  const storeDir = displayDir.replace(/^\.dsh\//u, '')
  const write = async (relative: string, content: string, expectedSha: string | undefined, label: string): Promise<string> => {
    const path = `${storeDir}/${relative}`
    const digest = await createVerifiedRefreshFile(ctx, path, content, {
      scope: 'workspace',
      session,
      ...signal === undefined ? {} : { signal },
      failureCode: 'REFRESH_ARCHIVE_FAILED',
      label: `${label} at ${displayDir}/${relative}`,
    })
    if (expectedSha !== undefined && digest !== expectedSha) {
      throw new RefreshError(
        `${label} at ${displayDir}/${relative} digest ${digest} does not match observed target digest ${expectedSha}`,
        'REFRESH_ARCHIVE_FAILED',
      )
    }
    return digest
  }
  const contents: { readonly file: string; readonly sha256: string }[] = []
  let restoreFile: string
  let restoreInstruction: string
  let restoreTool: string
  if (target.kind === 'rule' || target.kind === 'skill') {
    const document = target.archiveDocument ?? target.text
    const digest = await write('content.md', document, target.sha256, `${target.kind} original`)
    contents.push({ file: 'content.md', sha256: digest })
    restoreFile = `${displayDir}/content.md`
    restoreTool = target.kind === 'rule' ? 'manage_rules' : 'manage_skills'
    restoreInstruction = `Use ${restoreTool} to write back the archived ${target.kind} bytes from ${restoreFile}.`
  } else if (target.kind === 'term') {
    const document = target.archiveDocument
    if (document === undefined || target.documentSha256 === undefined) {
      throw new RefreshError('term target is missing its archived terms document or document digest', 'REFRESH_ARCHIVE_FAILED')
    }
    const documentDigest = await write('terms.md', document, target.documentSha256, 'terms document')
    contents.push({ file: 'terms.md', sha256: documentDigest })
    const line = target.line ?? target.text
    const lineDigest = await write('entry.txt', line, target.sha256, 'term entry line')
    contents.push({ file: 'entry.txt', sha256: lineDigest })
    restoreFile = `${displayDir}/terms.md (+ entry.txt)`
    restoreTool = 'workspace_records'
    restoreInstruction = `Use workspace_records action "append" to re-add the archived term line from ${displayDir}/entry.txt into .dsh/projects/terms.md.`
  } else {
    throw new RefreshError('global entries are archived in GLOBAL.archive.md, not the workspace archive', 'REFRESH_ARCHIVE_FAILED')
  }
  const restore: RefreshArchiveOutcome['restore'] = {
    tool: restoreTool,
    path: restoreFile,
    sha256: target.sha256,
    instruction: restoreInstruction,
  }
  const manifest = {
    runId,
    candidateId,
    targetRef: target.ref,
    domain: target.domain,
    kind: target.kind,
    version: target.version,
    sha256: target.sha256,
    ...target.documentSha256 === undefined ? {} : { documentSha256: target.documentSha256 },
    effectiveAt: target.effectiveAt,
    path: target.path,
    ...target.key === undefined ? {} : { key: target.key },
    category: candidate.category,
    reason: { author: 'agent judgment', text: candidate.reason },
    evidence: candidate.evidence,
    ...candidate.newKnowledge === undefined ? {} : { newKnowledge: candidate.newKnowledge },
    archivedAt: new Date().toISOString(),
    contents,
    restore,
    retention: 'The original active text is preserved in this archive and is not destroyed by retirement.',
  }
  const manifestText = renderJson(manifest)
  let manifestDigest: string
  try {
    manifestDigest = await write('manifest.json', manifestText, sha256Hex(manifestText), 'archive manifest')
  } catch (error: unknown) {
    throw error instanceof RefreshError
      ? error
      : new RefreshError(`archive manifest could not be written: ${errorMessageOf(error)}`, 'REFRESH_ARCHIVE_FAILED')
  }
  return {
    path: displayDir,
    sha256: target.sha256,
    restore: { ...restore, instruction: `${restoreInstruction} Manifest SHA-256 ${manifestDigest}.` },
  }
}
