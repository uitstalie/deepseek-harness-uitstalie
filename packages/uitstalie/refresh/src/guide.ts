/**
 * Built-in guide owner: render, locate, and update the short FWK guide region
 * in `AGENTS.md`, preserving every byte outside the region.
 * @module @deepseek-ai/dsh-refresh/guide
 */

import { RefreshError } from './errors.ts'
import type { RefreshFileProposal, RefreshOwner, RefreshWorkspaceContext } from './types.ts'

/** Start marker of the FWK-managed guide region. */
export const GUIDE_BEGIN = '<!-- fwk:guide:begin -->'
/** End marker of the FWK-managed guide region. */
export const GUIDE_END = '<!-- fwk:guide:end -->'

/** Guide owner id shown in results and the composed tool prompt. */
export const GUIDE_OWNER_ID = 'guide'

/** Guide owner prompt registered with the refresh tool. */
export const GUIDE_PROMPT =
  'Write brief conventions, layout, and workflow under headings and subheadings using imperatives with reasons; '
  + 'point to `.dsh/workspace/index.md` and do not copy detailed rules. '
  + 'Derive the content from the workspace\'s actual conventions, layout, workflow, and existing project instruction '
  + 'content around the managed region.'

/** Parse result of the managed region markers in one AGENTS.md text. */
type MarkerSpan =
  | { readonly kind: 'missing' }
  | { readonly kind: 'valid'; readonly start: number; readonly end: number }
  | { readonly kind: 'invalid'; readonly reason: string }

/** Compute the line-start offsets of one text. */
function lineOffsets(text: string): { readonly offsets: number[]; readonly lines: string[] } {
  const lines = text.split('\n')
  const offsets: number[] = []
  let cursor = 0
  for (const line of lines) {
    offsets.push(cursor)
    cursor += line.length + 1
  }
  return { offsets, lines }
}

/** Locate the single begin/end marker pair, preserving the end line's own bytes. */
function markerSpan(text: string): MarkerSpan {
  if (text.includes('<!-- fwk:agents-managed:begin') || text.includes('<!-- workspace-index:begin')) {
    return {
      kind: 'invalid',
      reason: 'legacy FWK or workspace-index managed markers cannot be adopted without overwriting content',
    }
  }
  const { offsets, lines } = lineOffsets(text)
  const begins: number[] = []
  const ends: number[] = []
  for (const [index, line] of lines.entries()) {
    const clean = line.replace(/\r$/u, '').trim()
    if (clean === GUIDE_BEGIN) begins.push(index)
    if (clean === GUIDE_END) ends.push(index)
  }
  if (begins.length === 0 && ends.length === 0) return { kind: 'missing' }
  if (begins.length !== 1 || ends.length !== 1) {
    return {
      kind: 'invalid',
      reason: `expected exactly one guide begin/end marker pair, found ${String(begins.length)} begin and ${String(ends.length)} end`,
    }
  }
  const beginLine = begins[0] as number
  const endLine = ends[0] as number
  if (beginLine > endLine) return { kind: 'invalid', reason: 'guide end marker precedes begin marker' }
  const start = offsets[beginLine] as number
  const endLineText = lines[endLine] as string
  const end = (offsets[endLine] as number) + endLineText.length
  return { kind: 'valid', start, end }
}

/** Render the guide region from workspace layout facts. */
function renderGuideBlock(directories: readonly string[], newline: string): string {
  const layout = directories.length === 0
    ? 'The workspace root currently has no subdirectories; create a directory and call `refresh` when the layout changes, because this guide must match the workspace as it is now.'
    : `The workspace root holds ${directories.map(name => `\`${name}/\``).join(', ')}; read a directory's own instructions before changing it, because local rules apply within that directory.`
  const lines = [
    GUIDE_BEGIN,
    '## Conventions',
    'Read `.dsh/workspace/index.md` before changing conventions or running checks, because it identifies each detailed rule and the tool that applies.',
    '',
    '## Layout',
    layout,
    'Keep detailed rules in their dedicated workspace documents under `.dsh/workspace/docs/`, because this file carries only what every task needs.',
    '',
    '## Workflow',
    'Call `refresh` after adding, moving, or removing workspace documents or changing conventions, because the guide and index must match the workspace as it is now.',
    GUIDE_END,
  ]
  return lines.join(newline)
}

/** Apply one rendered guide block to an existing AGENTS.md text. */
function applyGuide(oldText: string | undefined, block: string): string {
  if (oldText === undefined || oldText.length === 0) {
    return ['# AGENTS', '', block, ''].join('\n')
  }
  const span = markerSpan(oldText)
  if (span.kind === 'invalid') {
    throw new RefreshError('REFRESH_PATH_REJECTED', `AGENTS.md: ${span.reason}`)
  }
  const fileNewline = oldText.includes('\r\n') ? '\r\n' : '\n'
  const normalizedBlock = fileNewline === '\n' ? block : block.replaceAll('\n', fileNewline)
  if (span.kind === 'valid') {
    return oldText.slice(0, span.start) + normalizedBlock + oldText.slice(span.end)
  }
  const separator = oldText.endsWith('\n') ? '' : fileNewline
  const needsBlank = oldText.endsWith('\n') && !oldText.endsWith('\n\n')
  return oldText + separator + (needsBlank ? fileNewline : '') + normalizedBlock + fileNewline
}

/** Guide owner contribution. */
export function createGuideOwner(): RefreshOwner {
  return {
    id: GUIDE_OWNER_ID,
    ownedFiles: ['AGENTS.md'],
    prompt: GUIDE_PROMPT,
    async reconcile(context: RefreshWorkspaceContext): Promise<{ readonly files: readonly RefreshFileProposal[] }> {
      const rootEntries = await context.listDirectory('')
      const directories = rootEntries
        .filter(entry => entry.type === 'directory' && !entry.name.startsWith('.') && entry.name !== 'node_modules')
        .map(entry => entry.name)
      const oldText = await context.readText('AGENTS.md')
      const newline = oldText?.includes('\r\n') === true ? '\r\n' : '\n'
      const block = renderGuideBlock(directories, newline)
      try {
        const content = applyGuide(oldText, block)
        return {
          files: [{
            path: 'AGENTS.md',
            summary: directories.length === 0
              ? 'derived from the workspace root layout with no subdirectories'
              : `derived from the workspace root layout and ${String(directories.length)} top-level directories`,
            content,
          }],
        }
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error)
        return {
          files: [{
            path: 'AGENTS.md',
            summary: 'existing AGENTS.md cannot adopt the FWK guide region',
            blocked: message,
          }],
        }
      }
    },
  }
}

export { markerSpan, applyGuide, renderGuideBlock }
