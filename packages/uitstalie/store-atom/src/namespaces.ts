/**
 * Shared path names and authoring checks for the `.dsh` areas other plugins
 * consume: the project records and the `memory` area the memory capability owns.
 * @module @deepseek-ai/dsh-store-atom/namespaces
 */

import { createHash } from 'node:crypto'

/** Directory holding the workspace project records under `.dsh/`. */
export const PROJECTS_DIRECTORY = 'projects'
/** The four project record documents; `terms.md` is a truth source and the rest are generated projections. */
export const PROJECT_DOCUMENT_NAMES = ['terms', 'decisions', 'state', 'outputs'] as const
/** One project record document name. */
export type ProjectDocumentName = (typeof PROJECT_DOCUMENT_NAMES)[number]
/** Project record paths: exactly the four named Markdown files under `projects/`. */
export const PROJECTS_NAMESPACE_PATTERN = /^projects\/(terms|decisions|state|outputs)\.md$/u
/** First line of `projects/terms.md`, the workspace terminology truth source. */
export const TERMS_DOCUMENT_HEADER = '<!-- terms.md is the workspace terminology source; one entry per line -->'
/** Longest term entry list `terms.md` may hold before a write is refused. */
export const MAX_TERMS_ENTRIES = 200
/** One term entry line: `- <term> → <target>｜证据：<evidence>｜确认：<date>[ <session/seq>]`. */
export const TERMS_ENTRY_PATTERN = /^- ([^→]+?) → (.+?)｜证据：(.+?)｜确认：(\d{4}-\d{2}-\d{2})(?: (.*))?$/u
/** Header line of one generated projection, keyed by the projection it owns. */
export const PROJECTION_HEADERS = {
  decisions: '<!-- generated from decisions/; edits overwritten -->',
  state: '<!-- generated from state/workspace.md and state/cases/; edits overwritten -->',
  outputs: '<!-- generated from tasks/ and artifacts/; edits overwritten -->',
} as const
/** One generated projection document name. */
export type ProjectionDocumentName = keyof typeof PROJECTION_HEADERS
/** Second line of a generated projection carrying the digest of the body after it. */
export const PROJECTION_DIGEST_PREFIX = '<!-- body-sha256: '
/** Closing suffix of the projection digest line. */
export const PROJECTION_DIGEST_SUFFIX = ' -->'
/** Pattern of a projection digest line. */
export const PROJECTION_DIGEST_PATTERN = /^<!-- body-sha256: ([0-9a-f]{12}) -->$/u

/**
 * Whether a `.dsh`-relative path names the managed-memory area or something
 * under it. The memory capability owns that area; artifact publication refuses
 * it, while the store service stays writable for the memory provider.
 * @param displayPath - the `.dsh`-relative target path.
 * @returns `true` for `memory` itself and every path below it.
 */
export function isMemoryPath(displayPath: string): boolean {
  // Compare case-insensitively: Windows and macOS fold case, so `Memory/x.md`
  // aliases `memory/x.md` there and must be refused too.
  const [segment] = displayPath.split('/', 1)
  return segment?.toLowerCase() === 'memory'
}

/**
 * Whether a `.dsh`-relative path names the project-record area or something
 * under it.
 * @param displayPath - the `.dsh`-relative target path.
 * @returns `true` for `projects` itself and every path below it.
 */
export function isProjectsPath(displayPath: string): boolean {
  return displayPath === PROJECTS_DIRECTORY || displayPath.startsWith(`${PROJECTS_DIRECTORY}/`)
}

/**
 * Digest of one projection body, kept in the projection's second header line so
 * a hand edit that skips the header is visible as drift.
 * @param body - projection text after the generated header and digest line.
 * @returns the first 12 hex digits of the body's SHA-256.
 */
export function projectionBodyDigest(body: string): string {
  return createHash('sha256').update(body).digest('hex').slice(0, 12)
}

/**
 * Render one generated projection document: its fixed generated header, the
 * body digest line, and the body.
 * @param name - which projection document the body belongs to.
 * @param body - deterministic projection body.
 * @returns the complete projection text, ending with one newline.
 */
export function renderProjectionDocument(name: ProjectionDocumentName, body: string): string {
  return `${PROJECTION_HEADERS[name]}\n${PROJECTION_DIGEST_PREFIX}${projectionBodyDigest(body)}${PROJECTION_DIGEST_SUFFIX}\n${body}`
}

/**
 * Validate file content written into a namespace another plugin consumes.
 * The `rules` check covers the shape of a rule; the `skills` check covers the
 * document the skill root needs in order to load the skill at all. Duplicate
 * detection for rules needs the loaded set and stays with the caller.
 * @param displayPath - the `.dsh`-relative target path.
 * @param content - the text about to be written.
 * @throws Error naming the violated authoring rule; nothing is written.
 */
export function validateNamespaceContent(displayPath: string, content: string): void {
  if (isProjectsPath(displayPath)) validateProjectDocument(displayPath, content)
}

/**
 * Validate one project record document against its fixed namespace shape: only
 * the four named files exist, `terms.md` keeps its header and entry-line
 * format, and a projection keeps its generated header and body digest.
 * @param displayPath - the `.dsh`-relative target path.
 * @param content - the text about to be written.
 * @throws Error naming the violated record rule; nothing is written.
 */
function validateProjectDocument(displayPath: string, content: string): void {
  const matched = PROJECTS_NAMESPACE_PATTERN.exec(displayPath)
  if (matched === null) {
    throw /* plain-error: legacy */ new Error(
      'invalid workspace record: a project record is one of '
      + '`projects/terms.md`, `projects/decisions.md`, `projects/state.md`, or `projects/outputs.md`',
    )
  }
  const name = matched[1] as ProjectDocumentName
  if (name === 'terms') {
    validateTermsDocument(content)
    return
  }
  validateProjectionDocument(name, content)
}

/**
 * Validate `projects/terms.md`: its header line, then only headings, blank
 * lines, and well-formed term entries up to the term limit.
 * @param content - the complete terms document.
 * @throws Error naming the malformed line or the entry limit.
 */
function validateTermsDocument(content: string): void {
  const lines = content.split('\n')
  if (lines[0] !== TERMS_DOCUMENT_HEADER) {
    throw /* plain-error: legacy */ new Error(
      `invalid workspace record: projects/terms.md must start with ${TERMS_DOCUMENT_HEADER}`,
    )
  }
  let entries = 0
  for (const [index, line] of lines.entries()) {
    if (index === 0 || line.trim() === '' || line.startsWith('#') || line.startsWith('<!--')) continue
    if (!TERMS_ENTRY_PATTERN.test(line)) {
      throw /* plain-error: legacy */ new Error(
        `invalid workspace record: projects/terms.md line ${String(index + 1)} is not a term entry `
        + '(`- <term> → <target>｜证据：<evidence>｜确认：<YYYY-MM-DD>[ <session/seq>]`)',
      )
    }
    entries += 1
    if (entries > MAX_TERMS_ENTRIES) {
      throw /* plain-error: legacy */ new Error(
        `invalid workspace record: projects/terms.md holds at most ${String(MAX_TERMS_ENTRIES)} terms`,
      )
    }
  }
}

/**
 * Validate one generated projection document: its projection header, its body
 * digest line, and the digest itself matching the body that follows.
 * @param name - which projection file the content belongs to.
 * @param content - the complete projection document.
 * @throws Error naming the mismatch; nothing is written.
 */
function validateProjectionDocument(name: ProjectionDocumentName, content: string): void {
  const [header, digestLine, ...rest] = content.split('\n')
  const expectedHeader = PROJECTION_HEADERS[name]
  if (header !== expectedHeader) {
    throw /* plain-error: legacy */ new Error(
      `invalid workspace record: projects/${name}.md must start with ${expectedHeader}`,
    )
  }
  const digest = digestLine === undefined ? null : PROJECTION_DIGEST_PATTERN.exec(digestLine)
  if (digest === null) {
    throw /* plain-error: legacy */ new Error(
      `invalid workspace record: projects/${name}.md needs a digest line after its generated header`,
    )
  }
  const body = rest.length === 0 ? '' : rest.join('\n')
  if (projectionBodyDigest(body) !== digest[1]) {
    throw /* plain-error: legacy */ new Error(
      `invalid workspace record: projects/${name}.md body digest does not match its body`,
    )
  }
}
