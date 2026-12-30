/**
 * Deterministic read-only mechanical format lint for `AGENTS.md` and
 * `.dsh/workspace/index.md` (rules P1-P9). It reads supplied bytes and reports
 * diagnostics; it never writes files.
 * @module @deepseek-ai/dsh-refresh/lint
 */

/** Owned document paths checked by project_overview. */
export type ProjectOverviewPath = 'AGENTS.md' | '.dsh/workspace/index.md'

/** One stable lint rule id. */
export type LintRuleId = 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6' | 'P7' | 'P8' | 'P9'

/** One lint diagnostic for one document. */
export interface LintDiagnostic {
  /** Stable lint rule id. */
  readonly ruleId: LintRuleId
  /** Workspace-relative document path. */
  readonly path: string
  /** One-based line number when the rule is line-addressable. */
  readonly line?: number
  /** Concrete violation message naming the rule. */
  readonly message: string
  /** Actionable correction guidance for the agent. */
  readonly guidance: string
}

/** Input for one deterministic lint pass. */
export interface LintInput {
  /** Target document path; P1 rejects paths other than the two owned paths. */
  readonly path: string
  /** Exact file bytes. */
  readonly bytes: Uint8Array
  /** Whether a workspace-relative path is an existing regular file inside the workspace. */
  readonly fileExists: (relativePath: string) => Promise<boolean>
}

/** Result of strict UTF-8 decoding. */
type DecodeOutcome = { readonly ok: true; readonly text: string } | { readonly ok: false }

const decoder = new TextDecoder('utf-8', { fatal: true })

/** Decode bytes with strict UTF-8 validation. */
function decodeUtf8(bytes: Uint8Array): DecodeOutcome {
  try {
    return { ok: true, text: decoder.decode(bytes) }
  } catch {
    return { ok: false }
  }
}

/** Find a one-based line for a character offset. */
function lineAt(text: string, offset: number): number {
  let line = 1
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text[i] === '\n') line++
  }
  return line
}

/** One line record for structural checks. */
interface LineRecord {
  readonly number: number
  readonly raw: string
}

/** State of a fenced code block while scanning. */
interface FenceState {
  readonly char: string
  readonly length: number
  readonly line: number
}

/** Whether a line opens a fenced code block. */
function openingFence(line: string): { char: string; length: number } | undefined {
  const match = /^(?: {0,3})(`{3,}|~{3,})/u.exec(line)
  if (match === null) return undefined
  const marker = match[1] ?? ''
  return { char: marker[0] ?? '', length: marker.length }
}

/** Whether a line closes an open fence. */
function closesFence(line: string, fence: FenceState): boolean {
  const match = /^(?: {0,3})(`{3,}|~{3,})[ \t]*$/u.exec(line)
  if (match === null) return false
  const marker = match[1] ?? ''
  return marker[0] === fence.char && marker.length >= fence.length
}

/** Parse line records preserving physical line numbers. */
function lineRecords(text: string): LineRecord[] {
  const lines = text.split('\n')
  return lines.map((raw, index) => ({ number: index + 1, raw }))
}

/** Strip inline code spans from a line before Markdown link scanning. */
function stripInlineCode(line: string): string {
  return line.replace(/`+[^`]*`+/gu, '')
}

/** One parsed inline Markdown link. */
interface MarkdownLink {
  readonly target: string
  readonly line: number
}

/** Read one inline Markdown link destination from text. */
function linkDestination(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (trimmed.startsWith('<') && trimmed.includes('>')) {
    return trimmed.slice(1, trimmed.indexOf('>')).trim()
  }
  const space = trimmed.search(/[ \t]/u)
  return space === -1 ? trimmed : trimmed.slice(0, space)
}

/** Parse inline Markdown links, ignoring fenced blocks and code spans. */
function extractLinks(records: readonly LineRecord[]): MarkdownLink[] {
  const links: MarkdownLink[] = []
  let fence: FenceState | undefined
  for (const record of records) {
    if (fence !== undefined) {
      if (closesFence(record.raw, fence)) fence = undefined
      continue
    }
    const opened = openingFence(record.raw)
    if (opened !== undefined) {
      fence = { ...opened, line: record.number }
      continue
    }
    const visible = stripInlineCode(record.raw)
    const pattern = /!?\[[^\]]*\]\(([^)]*)\)/gu
    let match: RegExpExecArray | null
    while ((match = pattern.exec(visible)) !== null) {
      const rawDestination = match[1] ?? ''
      const target = linkDestination(rawDestination)
      if (target !== undefined && target.length > 0) links.push({ target, line: record.number })
    }
  }
  return links
}

/** Whether a link target is external rather than a workspace-relative local path. */
function isExternalLink(target: string): boolean {
  return /^[A-Za-z][A-Za-z0-9+.-]*:/u.test(target)
}

/** Strip fragment and query from a local link target. */
function localPathPart(target: string): string {
  const noFragment = target.split('#')[0] ?? ''
  return noFragment.split('?')[0] ?? ''
}

/** Safe percent-decoding of a local link path. */
function decodePath(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** Normalize a workspace-relative POSIX path from a base directory and target, or undefined when it escapes. */
function resolveWorkspacePath(baseDir: string, target: string): string | undefined {
  if (target.startsWith('/') || target.includes('\\')) return undefined
  const segments = baseDir === '' ? [] : baseDir.split('/')
  const stack: string[] = []
  for (const segment of [...segments, ...target.split('/')]) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (stack.length === 0) return undefined
      stack.pop()
      continue
    }
    stack.push(segment)
  }
  return stack.join('/')
}

/** Check P2 line endings and exactly one trailing newline. */
function checkLineEndings(records: readonly LineRecord[], text: string, path: string): LintDiagnostic[] {
  const out: LintDiagnostic[] = []
  const crIndex = text.indexOf('\r')
  if (crIndex !== -1) {
    out.push({
      ruleId: 'P2',
      path,
      line: lineAt(text, crIndex),
      message: 'line endings must use LF only; CRLF or CR characters are not allowed',
      guidance: 'Convert the file line endings to LF (no carriage returns).',
    })
  }
  if (!text.endsWith('\n')) {
    out.push({
      ruleId: 'P2',
      path,
      line: records.length,
      message: 'the file must end with exactly one trailing newline',
      guidance: 'Add a single trailing LF at the end of the file.',
    })
  } else if (text.endsWith('\n\n')) {
    const lines = text.split('\n')
    out.push({
      ruleId: 'P2',
      path,
      line: Math.max(1, lines.length - 1),
      message: 'the file must end with exactly one trailing newline',
      guidance: 'Remove extra trailing blank lines and keep a single final LF.',
    })
  }
  return out
}

/** Whether a line is exempt from paragraph wrapping checks. */
function isStructuralLine(line: string): boolean {
  if (/^\s*$/u.test(line)) return true
  if (/^ {0,3}#{1,6}(?:[ \t]|$)/u.test(line)) return true
  if (/^ {0,3}(?:[-+*]|\d+[.)])[ \t]+/u.test(line)) return true
  if (/^ {0,3}\|/u.test(line) || /\|\s*$/u.test(line)) return true
  if (/^\s*<!--/u.test(line)) return true
  if (/^\s{2,}/u.test(line)) return true
  if (/^ {0,3}(-{3,}|\*{3,}|_{3,})[ \t]*$/u.test(line)) return true
  return false
}

/** Check P3 one physical line per prose paragraph. */
function checkParagraphs(records: readonly LineRecord[], text: string, path: string): LintDiagnostic[] {
  const out: LintDiagnostic[] = []
  let fence: FenceState | undefined
  let previousProse = false
  for (const record of records) {
    if (fence !== undefined) {
      if (closesFence(record.raw, fence)) fence = undefined
      previousProse = false
      continue
    }
    const opened = openingFence(record.raw)
    if (opened !== undefined) {
      fence = { ...opened, line: record.number }
      previousProse = false
      continue
    }
    if (/^\s*$/u.test(record.raw)) {
      previousProse = false
      continue
    }
    if (isStructuralLine(record.raw)) {
      previousProse = false
      continue
    }
    if (previousProse) {
      out.push({
        ruleId: 'P3',
        path,
        line: record.number,
        message: 'each prose paragraph must occupy one physical line; adjacent prose lines form one paragraph',
        guidance: 'Join the wrapped prose lines into one physical line, or separate distinct paragraphs with a blank line.',
      })
    }
    previousProse = true
  }
  void text
  return out
}

/** Check P4 heading structure. */
function checkHeadings(records: readonly LineRecord[], path: string): LintDiagnostic[] {
  const out: LintDiagnostic[] = []
  let fence: FenceState | undefined
  let seenContent = false
  let h1Count = 0
  let previousLevel = 0
  for (const record of records) {
    if (fence !== undefined) {
      if (closesFence(record.raw, fence)) fence = undefined
      continue
    }
    const opened = openingFence(record.raw)
    if (opened !== undefined) {
      fence = { ...opened, line: record.number }
      continue
    }
    if (/^\s*$/u.test(record.raw)) continue
    const heading = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/u.exec(record.raw)
    if (!seenContent) {
      seenContent = true
      if (heading === null || (heading[1] ?? '').length !== 1) {
        out.push({
          ruleId: 'P4',
          path,
          line: record.number,
          message: 'the first non-blank content must be exactly one H1 heading',
          guidance: 'Start the document with one H1 heading (a single # followed by a space).',
        })
      }
    }
    if (heading === null) continue
    const hashes = heading[1] ?? ''
    const level = hashes.length
    const rawText = heading[2] ?? ''
    const headingText = rawText.replace(/[ \t]+#+[ \t]*$/u, '').trim()
    if (headingText.length === 0) {
      out.push({
        ruleId: 'P4',
        path,
        line: record.number,
        message: 'heading text must not be empty',
        guidance: 'Add heading text after the heading marker.',
      })
    }
    if (level === 1) {
      h1Count += 1
      if (h1Count > 1) {
        out.push({
          ruleId: 'P4',
          path,
          line: record.number,
          message: 'the document must contain exactly one H1 heading',
          guidance: 'Keep a single H1 heading and use lower heading levels for sections.',
        })
      }
    }
    if (previousLevel > 0 && level > previousLevel + 1) {
      out.push({
        ruleId: 'P4',
        path,
        line: record.number,
        message: `heading level skips from H${String(previousLevel)} to H${String(level)}`,
        guidance: 'Increase heading levels by at most one at a time; do not skip levels.',
      })
    }
    previousLevel = level
  }
  if (!seenContent) {
    out.push({
      ruleId: 'P4',
      path,
      line: 1,
      message: 'the document must start with an H1 heading',
      guidance: 'Start the document with one H1 heading (a single # followed by a space).',
    })
  }
  return out
}

/** Check P5 balanced fenced code blocks. */
function checkFences(records: readonly LineRecord[], path: string): LintDiagnostic[] {
  const out: LintDiagnostic[] = []
  let fence: FenceState | undefined
  for (const record of records) {
    if (fence === undefined) {
      const opened = openingFence(record.raw)
      if (opened !== undefined) fence = { ...opened, line: record.number }
      continue
    }
    if (closesFence(record.raw, fence)) {
      fence = undefined
    }
  }
  if (fence !== undefined) {
    out.push({
      ruleId: 'P5',
      path,
      line: fence.line,
      message: `fenced code block opened with ${fence.char.repeat(fence.length)} is not closed`,
      guidance: 'Add a closing fence with the same marker character and at least the same length.',
    })
  }
  return out
}

/** Check P6 AGENTS.md links to the workspace index. */
function checkAgentsIndexLink(records: readonly LineRecord[], path: string): LintDiagnostic[] {
  const links = extractLinks(records)
  for (const link of links) {
    if (isExternalLink(link.target)) continue
    const target = decodePath(localPathPart(link.target))
    const resolved = resolveWorkspacePath('', target)
    if (resolved === '.dsh/workspace/index.md') return []
  }
  return [{
    ruleId: 'P6',
    path,
    message: 'AGENTS.md must contain a Markdown link whose resolved workspace-relative target is .dsh/workspace/index.md',
    guidance: 'Add a Markdown link to .dsh/workspace/index.md, for example [Workspace index](.dsh/workspace/index.md).',
  }]
}

/** Check P7 legacy FWK managed guide markers. */
function checkLegacyMarkers(records: readonly LineRecord[], path: string): LintDiagnostic[] {
  const out: LintDiagnostic[] = []
  for (const record of records) {
    if (record.raw.includes('<!-- workspace-index:begin -->') || record.raw.includes('<!-- workspace-index:end -->')) {
      out.push({
        ruleId: 'P7',
        path,
        line: record.number,
        message: 'legacy FWK managed guide region markers must not appear',
        guidance: 'Remove the legacy workspace-index:begin/end marker block and write AGENTS.md as one whole document.',
      })
    }
  }
  return out
}

/** Check P8 index local links resolve to existing files under .dsh/workspace/docs/. */
async function checkIndexLinks(
  records: readonly LineRecord[],
  path: string,
  fileExists: (relativePath: string) => Promise<boolean>,
): Promise<LintDiagnostic[]> {
  const out: LintDiagnostic[] = []
  for (const link of extractLinks(records)) {
    if (isExternalLink(link.target)) continue
    const rawPath = localPathPart(link.target).trim()
    if (rawPath === '') continue
    const target = decodePath(rawPath)
    const resolved = resolveWorkspacePath('.dsh/workspace', target)
    if (resolved === undefined) {
      out.push({
        ruleId: 'P8',
        path,
        line: link.line,
        message: `local link "${link.target}" escapes the workspace`,
        guidance: 'Use a relative link to an existing document under .dsh/workspace/docs/.',
      })
      continue
    }
    if (!resolved.startsWith('.dsh/workspace/docs/')) {
      out.push({
        ruleId: 'P8',
        path,
        line: link.line,
        message: `local link "${link.target}" does not resolve under .dsh/workspace/docs/`,
        guidance: 'Link to an existing workspace document under .dsh/workspace/docs/ with a relative path.',
      })
      continue
    }
    const exists = await fileExists(resolved)
    if (!exists) {
      out.push({
        ruleId: 'P8',
        path,
        line: link.line,
        message: `local link "${link.target}" points to missing file ${resolved}`,
        guidance: 'Create the linked document under .dsh/workspace/docs/ or correct the link target.',
      })
    }
  }
  return out
}

/** One Markdown list item with its collected text and first line. */
interface ListItem {
  readonly line: number
  readonly text: string
}

/** Collect Markdown list items outside fenced blocks, including indented continuations. */
function collectListItems(records: readonly LineRecord[]): ListItem[] {
  const items: ListItem[] = []
  let fence: FenceState | undefined
  let current: { line: number; parts: string[]; indent: number } | undefined
  const flush = (): void => {
    if (current === undefined) return
    items.push({ line: current.line, text: current.parts.join(' ') })
    current = undefined
  }
  for (const record of records) {
    if (fence !== undefined) {
      if (closesFence(record.raw, fence)) fence = undefined
      continue
    }
    const opened = openingFence(record.raw)
    if (opened !== undefined) {
      flush()
      fence = { ...opened, line: record.number }
      continue
    }
    const marker = /^( *)(?:[-+*]|\d+[.)])[ \t]+(.*)$/u.exec(record.raw)
    if (marker !== null) {
      flush()
      current = { line: record.number, parts: [marker[2] ?? ''], indent: (marker[1] ?? '').length }
      continue
    }
    if (current !== undefined) {
      const indentMatch = /^( *)\S/u.exec(record.raw)
      const indent = indentMatch === null ? 0 : (indentMatch[1] ?? '').length
      if (/^\s*$/u.test(record.raw)) {
        flush()
        continue
      }
      if (indent > current.indent) {
        current.parts.push(record.raw.trim())
        continue
      }
      flush()
    }
  }
  flush()
  return items
}

/** Check P9 each index list item has a link and descriptive text. */
function checkIndexListItems(records: readonly LineRecord[], path: string): LintDiagnostic[] {
  const out: LintDiagnostic[] = []
  for (const item of collectListItems(records)) {
    const links = extractLinks([{ number: item.line, raw: item.text }])
    if (links.length === 0) {
      out.push({
        ruleId: 'P9',
        path,
        line: item.line,
        message: 'index list item must contain a Markdown link',
        guidance: 'Add a Markdown link to an existing workspace document and a short description of when to read it.',
      })
      continue
    }
    const remainder = item.text
      .replace(/!?\[[^\]]*\]\([^)]*\)/gu, ' ')
      .replace(/^[\s:：\-—–|]+/u, '')
      .trim()
    if (remainder.length === 0) {
      out.push({
        ruleId: 'P9',
        path,
        line: item.line,
        message: 'index list item must include non-empty descriptive text in the same item',
        guidance: 'Add a short description of the linked document and when to read it after the link.',
      })
    }
  }
  return out
}

/**
 * Run deterministic P1-P9 lint on one document.
 * @param input - target path, exact bytes, and link-existence probe.
 * @returns all lint diagnostics in rule order; empty means the document is valid.
 */
export async function lintDocument(input: LintInput): Promise<LintDiagnostic[]> {
  const { path, bytes, fileExists } = input
  if (path !== 'AGENTS.md' && path !== '.dsh/workspace/index.md') {
    return [{
      ruleId: 'P1',
      path,
      message: `target path "${path}" is not an owned project_overview path`,
      guidance: 'Validate only AGENTS.md or .dsh/workspace/index.md.',
    }]
  }
  if (bytes.includes(0)) {
    const text = new TextDecoder('utf-8').decode(bytes)
    const offset = text.indexOf('\0')
    return [{
      ruleId: 'P1',
      path,
      line: lineAt(text, offset === -1 ? 0 : offset),
      message: 'content must be valid UTF-8 text without NUL bytes',
      guidance: 'Remove NUL bytes and save the document as UTF-8 text.',
    }]
  }
  const decoded = decodeUtf8(bytes)
  if (!decoded.ok) {
    return [{
      ruleId: 'P1',
      path,
      message: 'content must be valid UTF-8 text without NUL bytes',
      guidance: 'Save the document as valid UTF-8 text.',
    }]
  }
  const text = decoded.text
  const records = lineRecords(text)
  const out: LintDiagnostic[] = []
  out.push(...checkLineEndings(records, text, path))
  out.push(...checkParagraphs(records, text, path))
  out.push(...checkHeadings(records, path))
  out.push(...checkFences(records, path))
  if (path === 'AGENTS.md') {
    out.push(...checkAgentsIndexLink(records, path))
    out.push(...checkLegacyMarkers(records, path))
  } else {
    out.push(...await checkIndexLinks(records, path, fileExists))
    out.push(...checkIndexListItems(records, path))
  }
  return out
}
