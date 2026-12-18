/**
 * Pure renderer and parser for one workspace's generated `structure.md`.
 * @module @deepseek-ai/dsh-tool-dsh-store/render-structure
 */

import type { WorkspaceIndexTruncation } from '../workspace-index-types.ts'
import { GENERATED_FILE_HEADER, WORKSPACE_INDEX_GENERATOR } from './index.ts'

/** One top-level directory and the number of its direct entries. */
export interface StructureDirectoryEntry {
  /** Directory basename. */
  readonly name: string
  /** Direct-entry count, or `unknown` when the listing failed. */
  readonly count: number | 'unknown'
}

/** One key file / entry anchor. */
export interface StructureKeyFile {
  /** File path relative to the workspace root. */
  readonly path: string
  /** One-based line number of the entry anchor. */
  readonly line: number
}

/** One available package script. */
export interface StructureCommand {
  /** Script name from package.json. */
  readonly name: string
  /** Complete command that runs the script. */
  readonly command: string
}

/** Command section input: an exact list, or an explicit unknown marker. */
export type StructureCommands =
  | { readonly kind: 'list'; readonly items: readonly StructureCommand[]; readonly fullList: string }
  | { readonly kind: 'unknown'; readonly reason: string }

/** Optional caps for one rendered structure. */
export interface StructureLimits {
  /** Maximum directory bullets before the truncation line. */
  readonly directories: number
  /** Maximum key-file bullets before the truncation line. */
  readonly keyFiles: number
  /** Maximum command bullets before the truncation line. */
  readonly commands: number
  /** Maximum not-read bullet patterns before the truncation line. */
  readonly notRead: number
}

/** Default caps from the design's section descriptions. */
export const DEFAULT_STRUCTURE_LIMITS: StructureLimits = Object.freeze({
  directories: 20,
  keyFiles: 8,
  commands: 6,
  notRead: 20,
})

/** Inputs of one structure rendering. */
export interface StructureRenderInput {
  /** Absolute path of the generated file. */
  readonly path: string
  /** Absolute workspace root. */
  readonly root: string
  /** Final key under `projects/` (with the id8 suffix on a duplicate basename). */
  readonly workspace: string
  /** Local timestamp for the `updated` header. */
  readonly updated: string
  /** Twelve-character workspace HEAD, or `unknown`. */
  readonly commit: string
  /** All top-level directories, in stable name order. */
  readonly directories: readonly StructureDirectoryEntry[]
  /** All discovered key files / entry anchors. */
  readonly keyFiles: readonly StructureKeyFile[]
  /** All available package scripts or an explicit unknown marker. */
  readonly commands: StructureCommands
  /** Machine-recomputable verification readings, when known. */
  readonly readings?: readonly string[]
  /** One-line known stale items. */
  readonly stale?: readonly string[]
  /** Directories or patterns the model should not read. */
  readonly notRead: readonly string[]
  /** Caps used for list sections; omitted uses {@link DEFAULT_STRUCTURE_LIMITS}. */
  readonly limits?: Partial<StructureLimits>
}

/** Rendered structure document and its explicit truncation records. */
export interface StructureRenderResult {
  /** Complete file text. */
  readonly text: string
  /** Sections cut by the chosen cap. */
  readonly truncated: readonly WorkspaceIndexTruncation[]
}

/** One parsed section of a structure document. */
export interface ParsedStructureSection {
  /** Heading text without its count suffix. */
  readonly title: string
  /** Declared count, when the heading carries a numeric count. */
  readonly declared: number | 'unknown' | undefined
  /** Raw non-empty bullet lines, with one-based document line numbers. */
  readonly lines: readonly { readonly text: string; readonly line: number }[]
}

/** Structural parse of one generated structure document. */
export interface ParsedStructureDocument {
  /** Header `updated`. */
  readonly updated?: string
  /** Header `commit`. */
  readonly commit?: string
  /** Header `workspace`. */
  readonly workspace?: string
  /** Header `root`. */
  readonly root?: string
  /** Header `generator`. */
  readonly generator?: string
  /** Sections in document order. */
  readonly sections: readonly ParsedStructureSection[]
}

/** One section's accepted list, applying a cap and recording an explicit truncation. */
function capped<T>(
  items: readonly T[],
  cap: number,
  path: string,
  section: string,
  fullList: string,
  truncated: WorkspaceIndexTruncation[],
): T[] {
  if (items.length <= cap) return [...items]
  const shown = items.slice(0, cap)
  truncated.push({ path, section, shown: shown.length, total: items.length, omitted: items.length - shown.length, fullList })
  return shown
}

/** Read one optional header line. */
function headerValue(text: string, key: string): string | undefined {
  const match = new RegExp(`^${key}:[ \\t]*(.*)$`, 'mu').exec(text)?.[1]?.trim()
  return match === undefined || match.length === 0 ? undefined : match
}

/**
 * Render one workspace's structure snapshot.
 * @param input - scan results, header fields, and caps.
 * @returns complete text and the truncations it contains.
 */
export function renderStructureDocument(input: StructureRenderInput): StructureRenderResult {
  const limits: StructureLimits = {
    directories: input.limits?.directories ?? DEFAULT_STRUCTURE_LIMITS.directories,
    keyFiles: input.limits?.keyFiles ?? DEFAULT_STRUCTURE_LIMITS.keyFiles,
    commands: input.limits?.commands ?? DEFAULT_STRUCTURE_LIMITS.commands,
    notRead: input.limits?.notRead ?? DEFAULT_STRUCTURE_LIMITS.notRead,
  }
  const truncated: WorkspaceIndexTruncation[] = []
  const lines: string[] = [
    GENERATED_FILE_HEADER,
    `updated: ${input.updated}`,
    `commit: ${input.commit}`,
    `workspace: ${input.workspace}`,
    `root: ${input.root}`,
    `generator: ${WORKSPACE_INDEX_GENERATOR}`,
    '',
    `## 目录构成（${input.directories.length}）`,
  ]
  if (input.directories.length === 0) lines.push('- 无')
  for (const directory of capped(input.directories, limits.directories, input.path, '目录构成', input.root, truncated)) {
    lines.push(`- ${directory.name}/ (${directory.count === 'unknown' ? 'unknown' : String(directory.count)})`)
  }
  if (truncated.some(entry => entry.section === '目录构成')) {
    const record = truncated.find(entry => entry.section === '目录构成')
    lines.push(`- 其余 ${record?.omitted ?? 0} 个略，完整清单见 \`${input.root}\``)
  }
  lines.push('', `## 关键文件与入口（${input.keyFiles.length}）`)
  if (input.keyFiles.length === 0) lines.push('- 无')
  for (const file of capped(input.keyFiles, limits.keyFiles, input.path, '关键文件与入口', input.root, truncated)) {
    lines.push(`- ${file.path}:${file.line}`)
  }
  if (truncated.some(entry => entry.section === '关键文件与入口')) {
    const record = truncated.find(entry => entry.section === '关键文件与入口')
    lines.push(`- 其余 ${record?.omitted ?? 0} 个略，完整清单见 \`${input.root}\``)
  }
  lines.push('')
  if (input.commands.kind === 'unknown') {
    lines.push('## 常用命令（unknown）', `- ${input.commands.reason}`)
  } else {
    lines.push(`## 常用命令（${input.commands.items.length}）`)
    if (input.commands.items.length === 0) lines.push('- 无')
    for (const command of capped(input.commands.items, limits.commands, input.path, '常用命令', input.commands.fullList, truncated)) {
      lines.push(`- \`${command.name}\`：\`${command.command}\``)
    }
    if (truncated.some(entry => entry.section === '常用命令')) {
      const record = truncated.find(entry => entry.section === '常用命令')
      lines.push(`- 其余 ${record?.omitted ?? 0} 个略，完整清单见 \`${input.commands.fullList}\``)
    }
  }
  lines.push('', '## 最近验证读数')
  for (const reading of input.readings ?? ['unknown']) lines.push(`- ${reading}`)
  lines.push('', '## 已知过期项')
  for (const stale of input.stale ?? ['无']) lines.push(`- ${stale}`)
  lines.push('', '## 不读目录')
  if (input.notRead.length === 0) lines.push('- 无')
  for (const pattern of capped(input.notRead, limits.notRead, input.path, '不读目录', input.root, truncated)) {
    lines.push(`- ${pattern}`)
  }
  if (truncated.some(entry => entry.section === '不读目录')) {
    const record = truncated.find(entry => entry.section === '不读目录')
    lines.push(`- 其余 ${record?.omitted ?? 0} 个略，完整清单见 \`${input.root}\``)
  }
  return { text: `${lines.join('\n')}\n`, truncated }
}

/**
 * Parse a generated structure snapshot into header values and section bullets.
 * @param text - complete file text.
 * @returns parsed header fields and sections.
 */
export function parseStructureDocument(text: string): ParsedStructureDocument {
  const lines = text.split('\n')
  const sections: { title: string; declared: number | 'unknown' | undefined; lines: { text: string; line: number }[] }[] = []
  let current: (typeof sections)[number] | undefined
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]?.replace(/\r$/u, '') ?? ''
    const heading = /^##\s+(.+)$/u.exec(line)
    if (heading !== null) {
      const titleText = heading[1] ?? ''
      const counted = /^(.+?)（(unknown|\d+)）$/u.exec(titleText)
      const title = counted?.[1] ?? titleText
      const rawCount = counted?.[2]
      const declared = rawCount === 'unknown' ? 'unknown' : rawCount === undefined ? undefined : Number.parseInt(rawCount, 10)
      current = { title, declared, lines: [] }
      sections.push(current)
      continue
    }
    if (current !== undefined && line.startsWith('- ')) current.lines.push({ text: line, line: index + 1 })
  }
  const updated = headerValue(text, 'updated')
  const commit = headerValue(text, 'commit')
  const workspace = headerValue(text, 'workspace')
  const root = headerValue(text, 'root')
  const generator = headerValue(text, 'generator')
  return {
    ...(updated === undefined ? {} : { updated }),
    ...(commit === undefined ? {} : { commit }),
    ...(workspace === undefined ? {} : { workspace }),
    ...(root === undefined ? {} : { root }),
    ...(generator === undefined ? {} : { generator }),
    sections,
  }
}
