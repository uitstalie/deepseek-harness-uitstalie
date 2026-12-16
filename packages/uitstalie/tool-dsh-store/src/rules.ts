/**
 * `manage_rules`: list, read, write, and delete workspace rule files under
 * `.dsh/rules/`. Writes enforce the rule namespace rules that the instruction
 * loader relies on: Markdown under `rules/`, non-empty text, no duplicate
 * rule, and explicit `create`/`replace` intent.
 * @module @deepseek-ai/dsh-tool-dsh-store/rules
 */

import type { Session } from '@deepseek-ai/dsh-session'
import { defineTool, ToolArgsError, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { DshStore } from '@deepseek-ai/dsh-store-atom'
import { validateNamespaceContent } from '@deepseek-ai/dsh-store-atom/src/api.ts'
import { DOMAIN_OUTPUT_PROPERTIES, domainPath, parseExpect } from './domain.ts'

/** Inputs of the rules tool definition. */
export interface DomainToolOptions {
  /** The `.dsh` base interface this tool drives. */
  store: DshStore
}

/** One listed rule entry. */
export interface RuleEntry {
  /** Store-relative path, for example `rules/api.md`. */
  readonly path: string
  /** Always `file` for the retained rules scan. */
  readonly kind: 'file'
  /** Content size in bytes. */
  readonly size: number
}

/** Value returned by `manage_rules`. */
export interface ManageRulesValue {
  /** Action this call performed. */
  readonly action: 'list' | 'read' | 'write' | 'delete'
  /** Target path relative to `.dsh`, when the action names one. */
  readonly path?: string
  /** Rule files for `list`. */
  readonly entries?: readonly RuleEntry[]
  /** Rule text for `read`. */
  readonly text?: string
  /** Whether a read target exists. */
  readonly exists?: boolean
  /** Whether a write created the rule. */
  readonly created?: boolean
  /** Whether a write replaced the rule. */
  readonly updated?: boolean
  /** Whether a delete removed the rule. */
  readonly deleted?: boolean
}

/** Require one caller session to resolve the workspace store policy. */
function requireSession(session: Session | undefined): Session {
  if (session === undefined) throw new ToolArgsError(['manage_rules requires an owning agent session'])
  return session
}

/** Scan the workspace rules the loader retains. */
async function listRules(
  options: DomainToolOptions,
  session: Session,
  signal: AbortSignal,
): Promise<RuleEntry[]> {
  const projectRoot = await options.store.projectRootFor(session, signal)
  const scan = await options.store.scanRules(projectRoot, {
    maxSourceBytes: 256 * 1024,
    signal,
  })
  return scan.files.map(file => ({
    path: file.displayPath.slice('.dsh/'.length),
    kind: 'file' as const,
    size: Buffer.byteLength(file.content, 'utf8'),
  }))
}

/** Refuse a rule whose trimmed text duplicates another rule file. */
async function refuseDuplicateRule(
  options: DomainToolOptions,
  session: Session,
  path: string,
  text: string,
  signal: AbortSignal,
): Promise<void> {
  if (text.trim().length === 0) throw new ToolArgsError(['rule text must not be empty'])
  const projectRoot = await options.store.projectRootFor(session, signal)
  const scan = await options.store.scanRules(projectRoot, {
    maxSourceBytes: 256 * 1024,
    signal,
  })
  const trimmed = text.trim()
  const duplicate = scan.files.find((file) => {
    return file.displayPath.slice('.dsh/'.length) !== path && file.content.trim() === trimmed
  })
  if (duplicate !== undefined) {
    throw new ToolArgsError([`duplicate rule: ${duplicate.displayPath} already carries this text; edit that file instead of adding a copy`])
  }
}

/**
 * Render one `manage_rules` result as model-visible text.
 * @param value - the structured result value.
 * @returns the text the model sees.
 */
export function renderRulesValue(value: {
  readonly action: string
  readonly path?: string
  readonly entries?: readonly { readonly path: string; readonly kind: string; readonly size?: number }[]
  readonly text?: string
  readonly exists?: boolean
  readonly created?: boolean
}): string {
  if (value.action === 'list') {
    const entries = value.entries ?? []
    if (entries.length === 0) return 'No rules found under .dsh/rules/.'
    return [`Rules (${String(entries.length)}):`, ...entries.map(entry =>
      `- .dsh/${entry.path} (${String(entry.size)} bytes)`)].join('\n')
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
 * Build `manage_rules`.
 * @param options - the store service the tool drives.
 * @returns the tool definition.
 */
export function defineRulesTool(options: DomainToolOptions): ToolDefinition {
  return defineTool({
    lease: 'write',
    name: 'manage_rules',
    description:
      'List, read, write, or delete workspace rule files under `.dsh/rules/`. Writes require `expect` of `create` or '
      + '`replace`: a rule path must be Markdown under `rules/`, its text must not be empty, and its trimmed text must '
      + 'not repeat another rule. Use this tool instead of generic file tools for `.dsh/rules` content; use '
      + '`manage_skills` for skills and `workspace_records` for project records.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['list', 'read', 'write', 'delete'],
        description: '`list` rules, `read` one rule, `write` a rule, or `delete` a rule.',
      },
      path: {
        type: 'string',
        description: 'Target rule path relative to `.dsh`, for example `rules/api.md`.',
      },
      text: { type: 'string', description: '`write`: complete rule text.' },
      expect: { type: 'string', enum: ['create', 'replace'], description: '`write`: whether the rule must be new or already exist.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: DOMAIN_OUTPUT_PROPERTIES,
      },
      render: (_args, value) => [{ type: 'text', text: renderRulesValue(value) }],
    },
    async execute(args, exec) {
      const session = requireSession(exec.agent?.session)
      if (args.action === 'list') {
        return { action: 'list', entries: await listRules(options, session, exec.signal) }
      }
      if (args.path === undefined) throw new ToolArgsError([`manage_rules with action "${args.action}" requires path`])
      const path = domainPath(
        path => options.store.normalizePath(path),
        args.path,
        path => options.store.isRulesPath(path),
        'rules',
      )
      if (args.action === 'read') {
        const queried = await options.store.query(session, path, { signal: exec.signal })
        if (queried.kind === 'missing') return { action: 'read', path, exists: false }
        if (queried.kind !== 'file') throw new ToolArgsError([`.dsh/${path} is not a rule file`])
        /* v8 ignore next -- a queried regular file always carries its text */
        if (queried.text === undefined) throw new ToolArgsError([`.dsh/${path} has no readable text`])
        return { action: 'read', path, exists: true, text: queried.text }
      }
      if (args.action === 'write') {
        if (args.text === undefined) throw new ToolArgsError(['`text` is required for a rule write'])
        const expect = parseExpect(args.expect)
        const existing = await options.store.query(session, path, { signal: exec.signal })
        if (existing.kind !== 'missing' && existing.kind !== 'file') {
          throw new ToolArgsError([`.dsh/${path} is not a rule file`])
        }
        if (expect === 'create' && existing.kind !== 'missing') {
          throw new ToolArgsError([`.dsh/${path} already exists; use expect "replace" to change it`])
        }
        if (expect === 'replace' && existing.kind !== 'file') {
          throw new ToolArgsError([`.dsh/${path} does not exist; use expect "create" to add it`])
        }
        if (expect === 'create') {
          await options.store.createFile(session, path, args.text, { signal: exec.signal })
          return { action: 'write', path, created: true }
        }
        await refuseDuplicateRule(options, session, path, args.text, exec.signal)
        validateNamespaceContent(path, args.text)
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
      if (existing.kind !== 'file') throw new ToolArgsError([`.dsh/${path} is not a rule file`])
      await options.store.remove(session, path, { signal: exec.signal })
      return { action: 'delete', path, deleted: true }
    },
    presentCall: args => ({ card: 'generic', title: `rules: ${args.action}`, kind: 'other', rawInput: args }),
  })
}
