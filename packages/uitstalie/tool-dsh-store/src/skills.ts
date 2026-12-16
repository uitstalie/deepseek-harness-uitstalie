/**
 * `manage_skills`: list, read, write, and delete workspace skill documents
 * under `.dsh/skills/`. Writes enforce the frontmatter fields the skill root
 * requires and require the path name to match the frontmatter `name`; every
 * write names its `create` or `replace` intent explicitly.
 * @module @deepseek-ai/dsh-tool-dsh-store/skills
 */

import type { Session } from '@deepseek-ai/dsh-session'
import { defineTool, ToolArgsError, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { isSkillsPath, validateNamespaceContent } from '@deepseek-ai/dsh-store-atom/src/api.ts'
import { DOMAIN_OUTPUT_PROPERTIES, domainPath, parseExpect } from './domain.ts'
import type { DomainToolOptions } from './rules.ts'

/** One listed skill entry. */
export interface SkillEntry {
  /** Store-relative path. */
  readonly path: string
  /** Entry kind the store reported for this child. */
  readonly kind: string
}

/** Value returned by `manage_skills`. */
export interface ManageSkillsValue {
  /** Action this call performed. */
  readonly action: 'list' | 'read' | 'write' | 'delete'
  /** Target path relative to `.dsh`, when the action names one. */
  readonly path?: string
  /** Skill files for `list`. */
  readonly entries?: readonly SkillEntry[]
  /** Document text for `read`. */
  readonly text?: string
  /** Whether a read target exists. */
  readonly exists?: boolean
  /** Whether a write created the document. */
  readonly created?: boolean
  /** Whether a write replaced the document. */
  readonly updated?: boolean
  /** Whether a delete removed the document. */
  readonly deleted?: boolean
}

/** Require one caller session to resolve the workspace store policy. */
function requireSession(session: Session | undefined): Session {
  if (session === undefined) throw new ToolArgsError(['manage_skills requires an owning agent session'])
  return session
}

/** Walk the skills tree and collect skill documents in path order. */
async function listSkills(
  options: DomainToolOptions,
  session: Session,
  signal: AbortSignal,
): Promise<SkillEntry[]> {
  const queue: string[] = ['skills']
  const files: SkillEntry[] = []
  while (queue.length > 0) {
    const directory = queue.shift() as string
    const queried = await options.store.query(session, directory, { signal })
    if (queried.kind === 'missing') continue
    if (queried.kind !== 'directory') throw new ToolArgsError([`.dsh/${directory} is not a directory`])
    for (const entry of queried.entries) {
      if (entry.kind === 'directory') queue.push(entry.path)
      else files.push({ path: entry.path, kind: entry.kind })
    }
  }
  return files.sort((left, right) => left.path.localeCompare(right.path))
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

/** The name the path itself requires, from either skill shape. */
function pathSkillName(path: string): string | undefined {
  const flat = /^skills\/([^/]+)\.md$/u.exec(path)
  if (flat !== null) return flat[1]
  return /^skills\/([^/]+)\/SKILL\.md$/u.exec(path)?.[1]
}

/** Validate one skill document and its path/name agreement. */
function validateSkill(path: string, text: string): void {
  validateNamespaceContent(path, text)
  const declared = skillFrontmatterName(text)
  const expected = pathSkillName(path)
  if (expected !== undefined && declared !== expected) {
    throw new ToolArgsError([
      `skill path ${JSON.stringify(path)} names ${JSON.stringify(expected)} but frontmatter name is ${JSON.stringify(declared)}`,
    ])
  }
}

/**
 * Render one `manage_skills` result as model-visible text.
 * @param value - the structured result value.
 * @returns the text the model sees.
 */
export function renderSkillsValue(value: {
  readonly action: string
  readonly path?: string
  readonly entries?: readonly { readonly path: string; readonly kind: string }[]
  readonly text?: string
  readonly exists?: boolean
  readonly created?: boolean
}): string {
  if (value.action === 'list') {
    const entries = value.entries ?? []
    if (entries.length === 0) return 'No skills found under .dsh/skills/.'
    return [`Skills (${String(entries.length)}):`, ...entries.map(entry => `- .dsh/${entry.path}`)].join('\n')
  }
  const target = `.dsh/${value.path ?? ''}`
  if (value.action === 'read') {
    if (value.exists !== true) return `Not found: ${target}.`
    return `${target}:\n${value.text ?? ''}`
  }
  if (value.action === 'write') {
    return value.created === true ? `Created file ${target}.` : `Replaced file ${target}.`
  }
  return `Deleted file ${target}.`
}

/**
 * Build `manage_skills`.
 * @param options - the store service the tool drives.
 * @returns the tool definition.
 */
export function defineSkillsTool(options: DomainToolOptions): ToolDefinition {
  return defineTool({
    lease: 'write',
    name: 'manage_skills',
    description:
      'List, read, write, or delete workspace skill documents under `.dsh/skills/` (`skills/<name>.md` or '
      + '`skills/<name>/SKILL.md`). Writes require `expect` of `create` or `replace` and a YAML frontmatter with '
      + '`name` and `description`; the path name must match the frontmatter `name`. Use this tool instead of generic '
      + 'file tools for `.dsh/skills` content; use `manage_rules` for rules and `workspace_records` for project records.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['list', 'read', 'write', 'delete'],
        description: '`list` skills, `read` one skill, `write` a skill, or `delete` a skill.',
      },
      path: {
        type: 'string',
        description: 'Target skill path relative to `.dsh`, for example `skills/review.md`.',
      },
      text: { type: 'string', description: '`write`: complete skill document text.' },
      expect: { type: 'string', enum: ['create', 'replace'], description: '`write`: whether the document must be new or already exist.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: DOMAIN_OUTPUT_PROPERTIES,
      },
      render: (_args, value) => [{ type: 'text', text: renderSkillsValue(value) }],
    },
    async execute(args, exec) {
      const session = requireSession(exec.agent?.session)
      if (args.action === 'list') {
        return { action: 'list', entries: await listSkills(options, session, exec.signal) }
      }
      if (args.path === undefined) throw new ToolArgsError([`manage_skills with action "${args.action}" requires path`])
      const path = domainPath(path => options.store.normalizePath(path), args.path, isSkillsPath, 'skills')
      if (args.action === 'read') {
        const queried = await options.store.query(session, path, { signal: exec.signal })
        if (queried.kind === 'missing') return { action: 'read', path, exists: false }
        if (queried.kind !== 'file') throw new ToolArgsError([`.dsh/${path} is not a skill document`])
        /* v8 ignore next -- a queried regular file always carries its text */
        if (queried.text === undefined) throw new ToolArgsError([`.dsh/${path} has no readable text`])
        return { action: 'read', path, exists: true, text: queried.text }
      }
      if (args.action === 'write') {
        if (args.text === undefined) throw new ToolArgsError(['`text` is required for a skill write'])
        const expect = parseExpect(args.expect)
        const existing = await options.store.query(session, path, { signal: exec.signal })
        if (existing.kind !== 'missing' && existing.kind !== 'file') {
          throw new ToolArgsError([`.dsh/${path} is not a skill document`])
        }
        if (expect === 'create' && existing.kind !== 'missing') {
          throw new ToolArgsError([`.dsh/${path} already exists; use expect "replace" to change it`])
        }
        if (expect === 'replace' && existing.kind !== 'file') {
          throw new ToolArgsError([`.dsh/${path} does not exist; use expect "create" to add it`])
        }
        validateSkill(path, args.text)
        if (expect === 'create') {
          await options.store.createFile(session, path, args.text, { signal: exec.signal })
          return { action: 'write', path, created: true }
        }
        const read = await options.store.readFile(session, path, { signal: exec.signal })
        /* v8 ignore next -- an existing regular file always carries a store version */
        if (read.version === undefined) throw new ToolArgsError([`.dsh/${path} has no store version; cannot replace it safely`])
        await options.store.writeFile(session, path, args.text, {
          expected: read.version,
          signal: exec.signal,
        })
        return { action: 'write', path, updated: true }
      }
      const existing = await options.store.query(session, path, { signal: exec.signal })
      if (existing.kind === 'missing') throw new ToolArgsError([`not found: .dsh/${path}`])
      if (existing.kind !== 'file') throw new ToolArgsError([`.dsh/${path} is not a skill document`])
      await options.store.remove(session, path, { signal: exec.signal })
      return { action: 'delete', path, deleted: true }
    },
    presentCall: args => ({ card: 'generic', title: `skills: ${args.action}`, kind: 'other', rawInput: args }),
  })
}
