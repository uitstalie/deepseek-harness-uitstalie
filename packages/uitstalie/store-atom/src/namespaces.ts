/**
 * Authoring checks for the `.dsh` namespaces whose content other plugins
 * consume: `rules`, read by the workspace-instruction loader, and `skills`, read
 * by the project skill root. Both refuse at write time, so a file that the
 * consumer would ignore — or that duplicates one already loaded — never reaches
 * the store. The same module names the `memory` area the memory capability owns
 * and other store callers must not modify.
 * @module @deepseek-ai/dsh-store-atom/namespaces
 */

import { parse as parseYaml } from 'yaml'
import { isSkillName } from '@deepseek-ai/dsh-skill'
import { createHash } from 'node:crypto'

/** A rule file: Markdown anywhere under `rules/`, nested directories included. */
export const RULES_NAMESPACE_PATTERN = /^rules\/(?:[^/]+\/)*[^/]+\.md$/u
/** A skill document: `skills/<name>.md` or `skills/<name>/SKILL.md`, the two shapes the skill root discovers. */
export const SKILLS_NAMESPACE_PATTERN = /^skills\/(?:[^/]+\.md|[^/]+\/SKILL\.md)$/u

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

/** Frontmatter keys the skill loader rejects, with the canonical spelling it requires instead. */
const LEGACY_SKILL_KEYS: ReadonlyArray<readonly [string, string]> = [
  ['disableModelInvocation', 'disable-model-invocation'],
  ['modelInvocable', 'disable-model-invocation'],
  ['userInvocable', 'user-invocable'],
]

/**
 * Whether a `.dsh`-relative path names a rule file.
 * @param displayPath - the `.dsh`-relative target path.
 * @returns `true` for `rules` itself and every path below it.
 */
export function isRulesPath(displayPath: string): boolean {
  return displayPath === 'rules' || displayPath.startsWith('rules/')
}

/**
 * Whether a `.dsh`-relative path names something inside the skill namespace.
 * @param displayPath - the `.dsh`-relative target path.
 * @returns `true` for `skills` itself and every path below it.
 */
export function isSkillsPath(displayPath: string): boolean {
  return displayPath === 'skills' || displayPath.startsWith('skills/')
}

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
  if (isRulesPath(displayPath)) {
    if (!RULES_NAMESPACE_PATTERN.test(displayPath)) {
      throw /* plain-error: legacy */ new Error('invalid rule: a rule file is Markdown under `rules/`, for example `rules/api.md`')
    }
    if (content.trim().length === 0) throw /* plain-error: legacy */ new Error('invalid rule: rule text must not be empty')
    return
  }
  if (isSkillsPath(displayPath)) validateSkillDocument(displayPath, content)
  if (isProjectsPath(displayPath)) validateProjectDocument(displayPath, content)
}

/**
 * Read the `name` field of a skill document's frontmatter.
 * @param content - skill document text.
 * @returns the trimmed name, or the empty string when no name line is present.
 */
export function skillFrontmatterName(content: string): string {
  const normalized = content.startsWith('\uFEFF') ? content.slice(1) : content
  const block = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(normalized)?.[1] ?? ''
  const line = /^name:[ \t]*(.*)$/mu.exec(block)?.[1] ?? ''
  return line.trim().replace(/^['"]|['"]$/gu, '')
}

/**
 * The name a skill path requires, from either skill shape.
 * @param displayPath - the `.dsh`-relative skill path.
 * @returns the required skill name, or `undefined` for a path outside either skill shape.
 */
export function pathSkillName(displayPath: string): string | undefined {
  const flat = /^skills\/([^/]+)\.md$/u.exec(displayPath)
  if (flat !== null) return flat[1]
  return /^skills\/([^/]+)\/SKILL\.md$/u.exec(displayPath)?.[1]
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

/** Validate one skill document against the fields the skill root requires. */
function validateSkillDocument(displayPath: string, content: string): void {
  if (!SKILLS_NAMESPACE_PATTERN.test(displayPath)) {
    throw /* plain-error: legacy */ new Error('invalid skill: a skill is `skills/<name>.md` or `skills/<name>/SKILL.md`')
  }
  const data = frontmatterData(displayPath, content)
  if (data === undefined) {
    throw /* plain-error: legacy */ new Error('invalid skill: a skill document starts with a YAML frontmatter block between `---` lines')
  }
  const name = data['name']
  if (typeof name !== 'string' || name.length === 0) throw /* plain-error: legacy */ new Error('invalid skill: frontmatter requires `name`')
  if (!isSkillName(name)) {
    throw /* plain-error: legacy */ new Error(`invalid skill: name ${JSON.stringify(name)} must be lowercase words joined by single hyphens`)
  }
  const expected = pathSkillName(displayPath)
  if (expected !== undefined && name !== expected) {
    throw /* plain-error: legacy */ new Error(
      `invalid skill: skill path ${JSON.stringify(displayPath)} names ${JSON.stringify(expected)} but frontmatter name is ${JSON.stringify(name)}`,
    )
  }
  const description = data['description']
  if (typeof description !== 'string' || description.trim().length === 0) {
    throw /* plain-error: legacy */ new Error('invalid skill: frontmatter requires a non-empty `description`')
  }
  for (const [legacy, canonical] of LEGACY_SKILL_KEYS) {
    if (Object.hasOwn(data, legacy)) {
      throw /* plain-error: legacy */ new Error(`invalid skill: frontmatter field ${JSON.stringify(legacy)} is unsupported; use ${JSON.stringify(canonical)}`)
    }
  }
}

/**
 * Read the leading frontmatter block as a mapping.
 *
 * No `---` block at all means missing frontmatter and returns undefined. A
 * block that exists but is not readable YAML is reported with its parse error:
 * calling a syntax error "missing frontmatter" sends the author to fix the
 * wrong thing.
 * @param displayPath - the skill document being validated, named in the failure.
 * @param content - the document text about to be written.
 * @returns the frontmatter mapping, or undefined when no block exists.
 * @throws Error naming the document and the YAML failure.
 */
function frontmatterData(displayPath: string, content: string): Record<string, unknown> | undefined {
  const normalized = content.startsWith('\uFEFF') ? content.slice(1) : content
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(normalized)
  if (match === null) return undefined
  let parsed: unknown
  try {
    parsed = parseYaml(match[1] as string)
  } catch (error: unknown) {
    throw /* plain-error: legacy */ new Error(
      `invalid skill: ${displayPath} frontmatter is not valid YAML: ${String(error)}`,
    )
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw /* plain-error: legacy */ new Error(`invalid skill: ${displayPath} frontmatter must be a YAML mapping`)
  }
  return parsed as Record<string, unknown>
}
