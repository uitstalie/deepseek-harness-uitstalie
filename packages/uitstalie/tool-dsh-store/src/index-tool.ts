/**
 * `workspace_index`: inspect, refresh, and check the global project index and
 * the current workspace's structure snapshot.
 * @module @deepseek-ai/dsh-tool-dsh-store/index-tool
 */

import type { Context } from '@deepseek-ai/cordis'
import type { DshStore } from '@deepseek-ai/dsh-store-atom'
import type { Session } from '@deepseek-ai/dsh-session'
import { defineTool, ToolArgsError, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type {
  WorkspaceIndexAction,
  WorkspaceIndexCheckValue,
  WorkspaceIndexFileChange,
  WorkspaceIndexFileState,
  WorkspaceIndexRefreshValue,
  WorkspaceIndexStatusValue,
  WorkspaceIndexValue,
} from './workspace-index-types.ts'
import {
  runWorkspaceIndex,
  type WorkspaceIndexRuntime,
} from './workspace-index.ts'

/** Inputs of the workspace-index tool definition. */
export interface WorkspaceIndexToolOptions {
  /** Context carrying the filesystem and optional workspace registry. */
  readonly ctx: Context
  /** Store atom providing project-root discovery and the default global root. */
  readonly store: DshStore
  /** Tool-config override of the index root; absent uses `$DSH_HOME`. */
  readonly indexRoot?: string
  /** Clock override used by tests and deterministic builds. */
  readonly now?: () => Date
}

/** Require one owning session for the current workspace. */
function requireSession(session: Session | undefined): Session {
  if (session === undefined) throw new ToolArgsError(['workspace_index requires an owning agent session'])
  return session
}

/** Render one file's change record. */
function renderChange(file: WorkspaceIndexFileChange): string {
  if (!file.changed) return `- ${file.path}: unchanged`
  return `- ${file.path}: +${String(file.added)} -${String(file.removed)} ~${String(file.modified)}`
}

/** Render one check problem. */
function renderProblem(problem: { readonly code: string; readonly path: string; readonly message: string }): string {
  return `- [${problem.code}] ${problem.path}: ${problem.message}`
}

/** Render one target state. */
function renderState(state: WorkspaceIndexFileState): string {
  const details = [
    state.updated === undefined ? undefined : `updated=${state.updated}`,
    state.commit === undefined ? undefined : `commit=${state.commit}`,
    state.entries === undefined ? undefined : `entries=${String(state.entries)}`,
  ].filter(part => part !== undefined)
  return `- ${state.kind} ${state.path}: ${state.freshness}${details.length === 0 ? '' : ` (${details.join(', ')})`}`
}

/**
 * Render one refresh value as model-visible text.
 * @param value - refresh result to render.
 * @returns multi-line model-visible summary.
 */
export function renderWorkspaceIndexRefresh(value: WorkspaceIndexRefreshValue): string {
  const header = `workspace_index refresh (${value.scope}${value.dryRun ? ', dry run' : ''}): ${value.changed ? 'changed' : 'no changes'}`
  const lines = [header, ...value.files.map(renderChange)]
  for (const truncated of value.truncated) {
    lines.push(`- truncated ${truncated.section} in ${truncated.path}: ${String(truncated.omitted)} omitted, full list at ${truncated.fullList}`)
  }
  return lines.join('\n')
}

/**
 * Render one check value as model-visible text.
 * @param value - check result to render.
 * @returns multi-line model-visible summary.
 */
export function renderWorkspaceIndexCheck(value: WorkspaceIndexCheckValue): string {
  const header = `workspace_index check (${value.scope}): ${value.ok ? 'ok' : `failed (${String(value.problems.length)} problems)`}`
  return [header, ...value.state.map(renderState), ...value.problems.map(renderProblem)].join('\n')
}

/**
 * Render one status value as model-visible text.
 * @param value - status result to render.
 * @returns multi-line model-visible summary.
 */
export function renderWorkspaceIndexStatus(value: WorkspaceIndexStatusValue): string {
  const header = `workspace_index status (${value.scope}): ${value.ok ? 'ok' : `failed (${String(value.problems.length)} problems)`}`
  return [header, ...value.state.map(renderState), ...value.problems.map(renderProblem)].join('\n')
}

/**
 * Render any `workspace_index` value.
 * @param value - action result to render.
 * @returns model-visible text for the action.
 */
export function renderWorkspaceIndexValue(value: WorkspaceIndexValue): string {
  if (value.action === 'refresh') return renderWorkspaceIndexRefresh(value)
  if (value.action === 'check') return renderWorkspaceIndexCheck(value)
  return renderWorkspaceIndexStatus(value)
}

/** Typed parameters of the tool. */
export interface WorkspaceIndexToolParameters {
  /** Action to execute. */
  readonly action: WorkspaceIndexAction
  /** File set to address; default `all`. */
  readonly scope?: 'global' | 'workspace' | 'all'
  /** `refresh`: compute only. */
  readonly dryRun?: boolean
  /** Optional per-section cap. */
  readonly maxEntries?: number
}

/**
 * Build `workspace_index`.
 * @param options - context, store, and optional index-root / clock overrides.
 * @returns the registry-ready tool definition.
 */
export function defineWorkspaceIndexTool(options: WorkspaceIndexToolOptions): ToolDefinition {
  const runtime: WorkspaceIndexRuntime = {
    ctx: options.ctx,
    store: options.store,
    ...(options.indexRoot === undefined ? {} : { indexRoot: options.indexRoot }),
    ...(options.now === undefined ? {} : { now: options.now }),
  }
  return defineTool({
    lease: 'write',
    name: 'workspace_index',
    description:
      'Inspect, refresh, or check the workspace index: the global `.dsh/projects/index.md` four-column project index and '
      + 'the current workspace\'s `.dsh/projects/<name>/structure.md` six-section structure snapshot, plus the pointer '
      + 'block in this workspace\'s `AGENTS.md`. `refresh` is idempotent: it writes only changed files, atomically, and '
      + 'writes nothing when content is unchanged; `status` is read-only; `check` validates entries, counts, commits, '
      + 'and the marker block and returns `ok` plus a `problems` list instead of throwing. `scope` defaults to `all`; '
      + 'there is no `path` parameter. Outputs use the tool\'s configured `indexRoot` (default `$DSH_HOME`).',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['status', 'refresh', 'check'],
        description: '`status` reports freshness, `refresh` regenerates targets, `check` returns check problems.',
      },
      scope: {
        type: 'string',
        enum: ['global', 'workspace', 'all'],
        description: 'Which files to address: `global` index only, `workspace` current structure and AGENTS.md block only, or `all` (default) for both.',
      },
      dryRun: {
        type: 'boolean',
        description: '`refresh`: compute and report the changes without writing any file.',
      },
      maxEntries: {
        type: 'integer',
        description: 'Maximum entries per list section; changes only truncation lines, never the declared totals or counts.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string', required: true, enum: ['status', 'refresh', 'check'] },
          scope: { type: 'string', required: true, enum: ['global', 'workspace', 'all'] },
          ok: { type: 'boolean' },
          dryRun: { type: 'boolean' },
          changed: { type: 'boolean' },
          files: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: { type: 'string', required: true },
                changed: { type: 'boolean', required: true },
                added: { type: 'integer', required: true },
                removed: { type: 'integer', required: true },
                modified: { type: 'integer', required: true },
              },
            },
          },
          truncated: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: { type: 'string', required: true },
                section: { type: 'string', required: true },
                shown: { type: 'integer', required: true },
                total: { type: 'integer', required: true },
                omitted: { type: 'integer', required: true },
                fullList: { type: 'string', required: true },
              },
            },
          },
          state: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                kind: { type: 'string', required: true, enum: ['index', 'structure'] },
                path: { type: 'string', required: true },
                exists: { type: 'boolean', required: true },
                updated: { type: 'string' },
                commit: { type: 'string' },
                entries: { type: 'integer' },
                freshness: { type: 'string', required: true, enum: ['fresh', 'stale', 'unknown', 'absent'] },
              },
            },
          },
          problems: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                code: { type: 'string', required: true },
                path: { type: 'string', required: true },
                message: { type: 'string', required: true },
                line: { type: 'integer' },
                source: { type: 'string' },
              },
            },
          },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: renderWorkspaceIndexValue(value as WorkspaceIndexValue),
      }],
    },
    async execute(args, exec) {
      const session = requireSession(exec.agent?.session)
      const result = await runWorkspaceIndex(runtime, session, args, exec.signal)
      if (result.action === 'refresh') {
        return {
          action: result.action,
          scope: result.scope,
          dryRun: result.dryRun,
          changed: result.changed,
          files: result.files.map(file => ({ ...file })),
          truncated: result.truncated.map(item => ({ ...item })),
        }
      }
      return {
        action: result.action,
        scope: result.scope,
        ok: result.ok,
        state: result.state.map(item => ({ ...item })),
        problems: result.problems.map(item => ({ ...item })),
      }
    },
    presentCall: args => ({ card: 'generic', title: `workspace index: ${args.action}`, kind: 'other', rawInput: args }),
  })
}
