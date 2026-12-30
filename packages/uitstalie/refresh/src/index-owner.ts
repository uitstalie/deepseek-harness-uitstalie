/**
 * Built-in index owner: render `.dsh/workspace/index.md` from the workspace
 * documents that actually exist under `.dsh/workspace/docs/`.
 * @module @deepseek-ai/dsh-refresh/index-owner
 */

import { RefreshError } from './errors.ts'
import type { RefreshOwner, RefreshOwnerResult, RefreshWorkspaceContext } from './types.ts'

/** Index owner id shown in results and the composed tool prompt. */
export const INDEX_OWNER_ID = 'index'

/** Workspace-relative index path. */
export const INDEX_PATH = '.dsh/workspace/index.md'

/** Workspace-relative document area. */
export const DOCS_DIRECTORY = '.dsh/workspace/docs'

/** Index owner prompt registered with the refresh tool. */
export const INDEX_PROMPT =
  'Organize workspace documents and rules under headings and subheadings; give each entry a short description and when '
  + 'to read it, and link the owning document instead of copying its rule text. '
  + 'Derive the entries from the workspace documents and rules that actually exist under `.dsh/workspace/docs/`, their '
  + 'titles, purposes, headings, and links.'

/** Parsed summary of one workspace document. */
interface DocumentSummary {
  readonly path: string
  readonly title: string
  readonly description: string
  readonly group: string
}

/** Strip a leading BOM and YAML front matter. */
function bodyLines(text: string): string[] {
  const normalized = text.startsWith('\uFEFF') ? text.slice(1) : text
  const lines = normalized.split(/\r?\n/u)
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---')
    if (end > 0) return lines.slice(end + 1)
  }
  return lines
}

/** Collapse whitespace and bound one line. */
function oneLine(text: string, max = 160): string {
  const collapsed = text.trim().replace(/\s+/gu, ' ')
  if (collapsed.length <= max) return collapsed
  return `${collapsed.slice(0, max - 3).trimEnd()}...`
}

/** Group heading for one document path relative to the document area. */
function groupFor(path: string): string {
  const segments = path.split('/')
  if (segments.length <= 1) return 'Documentation'
  const raw = segments[0] as string
  const words = raw.replace(/[-_]+/gu, ' ').trim()
  if (words === '') return 'Documentation'
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Read title and description from one Markdown document under the document area. */
function summarizeDocument(workspacePath: string, text: string): DocumentSummary {
  const path = workspacePath.startsWith(`${DOCS_DIRECTORY}/`)
    ? workspacePath.slice(DOCS_DIRECTORY.length + 1)
    : workspacePath
  const lines = bodyLines(text)
  let title: string | undefined
  let paragraph: string | undefined
  let fenced = false
  const paragraphLines: string[] = []
  const flushParagraph = (): void => {
    if (paragraph === undefined && paragraphLines.length > 0) paragraph = paragraphLines.join(' ')
    paragraphLines.length = 0
  }
  for (const raw of lines) {
    const line = raw.trim()
    if (line.startsWith('```')) {
      fenced = !fenced
      flushParagraph()
      continue
    }
    if (fenced) continue
    if (line === '') {
      flushParagraph()
      continue
    }
    if (line.startsWith('<!--')) continue
    const heading = /^#\s+(.+)$/u.exec(line)
    if (heading !== null) {
      if (title === undefined) title = oneLine(heading[1] as string, 120)
      flushParagraph()
      continue
    }
    if (line.startsWith('#')) {
      flushParagraph()
      continue
    }
    if (line.startsWith('- ') || line.startsWith('* ') || /^\d+\.\s/u.test(line)) {
      flushParagraph()
      if (paragraph === undefined) paragraph = line.replace(/^[-*]\s+/u, '').replace(/^\d+\.\s+/u, '')
      continue
    }
    if (paragraphLines.length === 0 && paragraph !== undefined) continue
    paragraphLines.push(line)
  }
  flushParagraph()
  const fallbackTitle = path.replace(/\.md$/u, '').replace(/[-_]+/gu, ' ')
  const resolvedTitle = title ?? (fallbackTitle === '' ? path : fallbackTitle)
  const description = oneLine(paragraph ?? 'Read this workspace document.')
  return { path, title: resolvedTitle, description, group: groupFor(path) }
}

/** Escape a relative path for a Markdown link target. */
function markdownTarget(path: string): string {
  return encodeURI(path).replaceAll('(', '%28').replaceAll(')', '%29')
}

/** Recursively collect Markdown documents under the document area. */
async function collectDocuments(
  context: RefreshWorkspaceContext,
  directory: string,
  result: string[],
): Promise<void> {
  const entries = await context.listDirectory(directory)
  for (const entry of entries) {
    if (entry.type === 'symlink' || entry.type === 'other') continue
    if (entry.type === 'directory') {
      await collectDocuments(context, entry.relativePath, result)
      continue
    }
    if (entry.name.endsWith('.md')) result.push(entry.relativePath)
  }
}

/** Render the index from actual document summaries. */
function renderIndex(documents: readonly DocumentSummary[]): string {
  const lines = ['# Workspace index', '']
  if (documents.length === 0) {
    lines.push('## Documentation')
    lines.push('No workspace documents exist under `.dsh/workspace/docs/` yet. Add Markdown documents there and call `refresh` to index them.')
    return `${lines.join('\n')}\n`
  }
  const groups = new Map<string, DocumentSummary[]>()
  for (const document of documents) {
    const group = groups.get(document.group) ?? []
    group.push(document)
    groups.set(document.group, group)
  }
  const names = [...groups.keys()].sort((left, right) => {
    if (left === 'Documentation') return -1
    if (right === 'Documentation') return 1
    return left < right ? -1 : left > right ? 1 : 0
  })
  for (const name of names) {
    lines.push(`## ${name}`)
    const entries = groups.get(name) ?? []
    entries.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0)
    for (const entry of entries) {
      lines.push(`- [${entry.title}](${markdownTarget(`docs/${entry.path}`)}): ${entry.description}`)
    }
    lines.push('')
  }
  return `${lines.join('\n').trimEnd()}\n`
}

/** Index owner contribution. */
export function createIndexOwner(): RefreshOwner {
  return {
    id: INDEX_OWNER_ID,
    ownedFiles: [INDEX_PATH],
    prompt: INDEX_PROMPT,
    async reconcile(context: RefreshWorkspaceContext): Promise<RefreshOwnerResult> {
      const paths: string[] = []
      try {
        await collectDocuments(context, DOCS_DIRECTORY, paths)
      } catch (error: unknown) {
        if (error instanceof RefreshError && error.message.includes('workspace path is not a directory')) {
          return {
            files: [{ path: INDEX_PATH, summary: 'workspace document area is not a directory', blocked: error.message }],
          }
        }
        throw error
      }
      paths.sort((left, right) => left < right ? -1 : left > right ? 1 : 0)
      const documents: DocumentSummary[] = []
      for (const path of paths) {
        const text = await context.readText(path)
        if (text === undefined) continue
        documents.push(summarizeDocument(path, text))
      }
      const content = renderIndex(documents)
      return {
        directories: [DOCS_DIRECTORY],
        files: [{
          path: INDEX_PATH,
          summary: documents.length === 0
            ? 'derived from the workspace document area with no Markdown documents'
            : `derived from ${String(documents.length)} workspace documents under ${DOCS_DIRECTORY}`,
          content,
        }],
      }
    },
  }
}

export { summarizeDocument, renderIndex }
