/**
 * Text extraction for non-code delivery documents before `writing_lint` runs.
 *
 * Markdown, HTML, and plain text go unchanged to the zero-dependency checker.
 * OOXML containers (.docx, .pptx, .xlsx) are unzipped with `fflate` and reduced
 * to their visible text; unsupported or unreadable inputs fail explicitly.
 * @module @deepseek-ai/dsh-tool-writing-lint/extract
 */

import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { errorMessage, HarnessError } from '@deepseek-ai/dsh-error'
import { strFromU8, unzipSync, type Unzipped } from 'fflate'

/** Input format recognized by the writing_lint extractor. */
export type DocumentFormat = 'md' | 'html' | 'text' | 'docx' | 'pptx' | 'xlsx'

/** OOXML formats whose text is extracted before the checker runs. */
export type ExtractableFormat = 'docx' | 'pptx' | 'xlsx'

/** Checker mode used for one input. */
export type DocumentKind = 'html' | 'md' | 'text'

/** One validated input path with its format and checker mode. */
export interface DocumentInput {
  readonly path: string
  readonly format: DocumentFormat
  readonly kind: DocumentKind
}

/** Supported extension list named in refusal messages. */
export const SUPPORTED_FORMAT_LIST = '.md, .markdown, .html, .htm, .txt, .docx, .pptx, .xlsx'

/** Extension-to-format table; unknown extensions stay unsupported. */
const FORMATS: Readonly<Record<string, DocumentFormat>> = {
  md: 'md',
  markdown: 'md',
  html: 'html',
  htm: 'html',
  txt: 'text',
  docx: 'docx',
  pptx: 'pptx',
  xlsx: 'xlsx',
}

/** Failure messages raised by extraction; the tool surfaces them unchanged. */
export type DocumentExtractionErrorCode = 'WRITING_LINT_EXTRACTION_FAILED'

/** Typed failure for an unreadable or textless OOXML document. */
export class DocumentExtractionError extends HarnessError {
  override readonly code: DocumentExtractionErrorCode

  /**
   * @param message - model-facing failure naming the file and the reason.
   * @param options - standard cause chaining.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(message, 'WRITING_LINT_EXTRACTION_FAILED', options)
    this.name = 'DocumentExtractionError'
    this.code = 'WRITING_LINT_EXTRACTION_FAILED'
  }
}

/**
 * Classify one path by extension.
 * @param path - file path supplied to the tool.
 * @returns format metadata, or undefined when the extension is unsupported.
 */
export function documentInput(path: string): DocumentInput | undefined {
  const format = FORMATS[extname(path).slice(1).toLowerCase()]
  if (format === undefined) return undefined
  let kind: DocumentKind = 'text'
  if (format === 'html') kind = 'html'
  else if (format === 'md') kind = 'md'
  return { path, format, kind }
}

/**
 * Whether the input needs text extraction before the checker reads it.
 * @param format - validated input format.
 * @returns true for OOXML containers.
 */
export function isExtractable(format: DocumentFormat): format is ExtractableFormat {
  return format === 'docx' || format === 'pptx' || format === 'xlsx'
}

/**
 * Extract text from one OOXML document.
 * @param path - file path of the document.
 * @param format - OOXML container format selected by extension.
 * @returns extracted text; line numbers reported by the checker refer to this text.
 * @throws DocumentExtractionError when the archive is unreadable, lacks its required parts, or contains no text.
 */
export async function extractDocumentText(path: string, format: ExtractableFormat): Promise<string> {
  let bytes: Uint8Array
  try {
    bytes = await readFile(path)
  } catch (error: unknown) {
    throw new DocumentExtractionError(`writing_lint: cannot read ${path}: ${errorMessage(error)}`, { cause: error })
  }
  let archive: Unzipped
  try {
    archive = unzipSync(bytes, { filter: entry => wantedEntry(format, entry.name) })
  } catch (error: unknown) {
    throw new DocumentExtractionError(`writing_lint: cannot extract text from ${path}: unreadable ${format} archive`, { cause: error })
  }
  const parts = Object.entries(archive).map(([name, content]) => [name, strFromU8(content)] as const)
  let text: string
  if (format === 'docx') text = extractWordText(path, parts)
  else if (format === 'pptx') text = extractPresentationText(path, parts)
  else text = extractWorkbookText(path, parts)
  if (text.trim().length === 0) {
    throw new DocumentExtractionError(
      `writing_lint: cannot extract text from ${path}: no text found in the ${format} document; `
      + 'if it is an image-only or empty document, provide the text directly or convert it to .txt or .md',
    )
  }
  return text
}

/** Parts the checker needs from one OOXML archive. */
function wantedEntry(format: ExtractableFormat, name: string): boolean {
  if (format === 'docx') return /^word\/(?:document|header\d*|footer\d*|footnotes|endnotes)\.xml$/iu.test(name)
  if (format === 'pptx') return /^ppt\/slides\/slide\d+\.xml$/iu.test(name)
  return /^xl\/(?:sharedStrings|worksheets\/sheet\d+)\.xml$/iu.test(name)
}

/** Decode XML character and named entities in extracted text. */
function decodeEntities(text: string): string {
  const pattern = /&(?:#[xX]([0-9a-fA-F]+)|#(\d+)|(amp|lt|gt|quot|apos));/gu
  return text.replace(pattern, (match, hex: string | undefined, decimal: string | undefined, named: string | undefined) => {
    if (hex !== undefined) return codePoint(Number.parseInt(hex, 16), match)
    if (decimal !== undefined) return codePoint(Number.parseInt(decimal, 10), match)
    switch (named) {
      case 'amp': return '&'
      case 'lt': return '<'
      case 'gt': return '>'
      case 'quot': return '"'
      case 'apos': return "'"
      default: return match
    }
  })
}

/** Render one parsed code point, keeping the original entity when out of range. */
function codePoint(value: number, fallback: string): string {
  return Number.isInteger(value) && value >= 0 && value <= 0x10FFFF ? String.fromCodePoint(value) : fallback
}

/** Extract paragraphs from the main Word part, headers, footers, footnotes, and endnotes. */
function extractWordText(path: string, parts: readonly (readonly [string, string])[]): string {
  const selected = parts.filter(([name]) => wantedEntry('docx', name))
  if (!selected.some(([name]) => name.toLowerCase() === 'word/document.xml')) {
    throw new DocumentExtractionError(`writing_lint: cannot extract text from ${path}: missing word/document.xml`)
  }
  selected.sort(([left], [right]) => {
    if (left.toLowerCase() === 'word/document.xml') return -1
    if (right.toLowerCase() === 'word/document.xml') return 1
    if (left < right) return -1
    if (left > right) return 1
    return 0
  })
  const paragraphs: string[] = []
  for (const [, xml] of selected) {
    for (const paragraph of xml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/gu)) {
      paragraphs.push(extractWordParagraph(paragraph[1] ?? ''))
    }
  }
  return paragraphs.join('\n')
}

/** Extract one Word paragraph from text runs, tabs, and line breaks. */
function extractWordParagraph(inner: string): string {
  let text = ''
  for (const token of inner.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/gu)) {
    const literal = token[1]
    if (literal !== undefined) text += decodeEntities(literal)
    else if (token[0].startsWith('<w:tab')) text += '\t'
    else text += '\n'
  }
  return text
}

/** Extract slide paragraphs in slide-file order. */
function extractPresentationText(path: string, parts: readonly (readonly [string, string])[]): string {
  const slides = parts
    .map(([name, xml]) => {
      const match = /^ppt\/slides\/slide(\d+)\.xml$/iu.exec(name)
      return match === null ? undefined : { index: Number(match[1]), xml }
    })
    .filter((slide): slide is { readonly index: number; readonly xml: string } => slide !== undefined)
  if (slides.length === 0) {
    throw new DocumentExtractionError(`writing_lint: cannot extract text from ${path}: no slides found`)
  }
  slides.sort((left, right) => left.index - right.index)
  const paragraphs: string[] = []
  for (const slide of slides) {
    for (const paragraph of slide.xml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/gu)) {
      let text = ''
      for (const run of (paragraph[1] ?? '').matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/gu)) {
        text += decodeEntities(run[1] ?? '')
      }
      paragraphs.push(text)
    }
  }
  return paragraphs.join('\n')
}

/** Extract used cell text from worksheets in sheet-file order. */
function extractWorkbookText(path: string, parts: readonly (readonly [string, string])[]): string {
  const sharedXml = parts.find(([name]) => name.toLowerCase() === 'xl/sharedstrings.xml')?.[1]
  const shared = sharedXml === undefined ? [] : parseSharedStrings(sharedXml)
  const sheets = parts
    .map(([name, xml]) => {
      const match = /^xl\/worksheets\/sheet(\d+)\.xml$/iu.exec(name)
      return match === null ? undefined : { index: Number(match[1]), xml }
    })
    .filter((sheet): sheet is { readonly index: number; readonly xml: string } => sheet !== undefined)
  if (sheets.length === 0) {
    throw new DocumentExtractionError(`writing_lint: cannot extract text from ${path}: no worksheets found`)
  }
  sheets.sort((left, right) => left.index - right.index)
  const lines: string[] = []
  for (const sheet of sheets) {
    for (const cell of sheet.xml.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gu)) {
      const attrs = cell[1] ?? ''
      const inner = cell[2] ?? ''
      const type = /\bt\s*=\s*"([^"]*)"/u.exec(attrs)?.[1]
      if (type === 's') {
        const raw = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/u.exec(inner)?.[1]
        if (raw === undefined) continue
        const trimmed = raw.trim()
        const index = Number(trimmed)
        if (trimmed === '' || !Number.isInteger(index) || index < 0 || index >= shared.length) {
          throw new DocumentExtractionError(`writing_lint: cannot extract text from ${path}: invalid shared string index ${trimmed}`)
        }
        const value = shared[index]
        if (value !== undefined && value !== '') lines.push(value)
      } else if (type === 'inlineStr') {
        let text = ''
        for (const run of inner.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gu)) text += decodeEntities(run[1] ?? '')
        if (text !== '') lines.push(text)
      } else if (type === 'str') {
        const raw = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/u.exec(inner)?.[1]
        if (raw !== undefined) lines.push(decodeEntities(raw))
      }
    }
  }
  return lines.join('\n')
}

/** Read shared strings, preserving rich-text runs in order. */
function parseSharedStrings(xml: string): string[] {
  const strings: string[] = []
  for (const item of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gu)) {
    let text = ''
    for (const run of (item[1] ?? '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gu)) {
      text += decodeEntities(run[1] ?? '')
    }
    strings.push(text)
  }
  return strings
}
