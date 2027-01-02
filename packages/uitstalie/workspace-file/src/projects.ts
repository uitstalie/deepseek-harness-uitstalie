/** Read and validate workspace project documents without write operations. */
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Workspace } from '@deepseek-ai/dsh-workspace'
import { PROJECTS_DIRECTORY, TERMS_ENTRY_PATTERN, validateNamespaceContent } from '@deepseek-ai/dsh-store-atom'
import { WorkspaceFileError } from './errors.ts'
import { workspaceMainDirectory } from './workspace-root.ts'

/** One term parsed from the workspace terminology file. */
export interface TermEntry {
  readonly term: string
  readonly target: string
  readonly evidence: string
  readonly confirmed: string
}

/** Result of one project document read. */
export interface ProjectReadResult {
  readonly file: 'terms' | 'decisions' | 'state' | 'outputs'
  readonly path: string
  readonly exists: boolean
  readonly text: string
}

/**
 * Read a workspace project document with the store namespace validator.
 * @param ctx - context carrying the filesystem.
 * @param workspace - registered workspace that owns the document.
 * @param name - document to read.
 * @param signal - cancellation for filesystem reads.
 * @returns existence and text from the current file.
 * @throws WorkspaceFileError when the target is not a regular file.
 */
export async function readProjectDocument(
  ctx: Context,
  workspace: Workspace,
  name: ProjectReadResult['file'],
  signal: AbortSignal,
): Promise<ProjectReadResult> {
  const relativePath = `${PROJECTS_DIRECTORY}/${name}.md`
  const target = await ctx.fs.resolve(join(workspaceMainDirectory(ctx, workspace), '.dsh', relativePath), { signal })
  const info = await ctx.fs.stat(target, signal)
  if (info === undefined) return { file: name, path: relativePath, exists: false, text: '' }
  if (info.type !== 'file') throw new WorkspaceFileError(`.dsh/${relativePath} is not a regular file`, 'WORKSPACE_FILE_RECORD_CORRUPT')
  const text = await ctx.fs.readText(target, signal)
  validateNamespaceContent(relativePath, text)
  return { file: name, path: relativePath, exists: true, text }
}

/**
 * Parse the validated terms document in document order.
 * @param text - complete validated terms document.
 * @returns parsed term entries.
 */
export function parseTermEntries(text: string): TermEntry[] {
  validateNamespaceContent(`${PROJECTS_DIRECTORY}/terms.md`, text)
  const entries: TermEntry[] = []
  for (const line of text.split('\n')) {
    const matched = TERMS_ENTRY_PATTERN.exec(line)
    if (matched === null) continue
    const suffix = matched[5] === undefined ? '' : ` ${matched[5].trim()}`
    entries.push({
      term: (matched[1] as string).trim(),
      target: (matched[2] as string).trim(),
      evidence: (matched[3] as string).trim(),
      confirmed: `${matched[4] as string}${suffix}`,
    })
  }
  return entries
}

/**
 * Format a thrown value for a read_inputs problem line.
 * @param error - Value thrown while reading workspace records.
 * @returns The error message or the string representation of a non-Error value.
 */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
