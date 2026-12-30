/**
 * Built-in project_overview sub-maintenance item: validation-only checks of
 * `AGENTS.md` and `.dsh/workspace/index.md` with P1-P9 lint and the
 * project_overview entry in `.dsh/state.json`. It never writes documents.
 * @module @deepseek-ai/dsh-refresh/project-overview
 */

import type { Context } from '@deepseek-ai/cordis'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { RefreshToolError } from './errors.ts'
import { lintDocument } from './lint.ts'
import type { LintDiagnostic } from './lint.ts'
import {
  compareState,
  computeProjectOverviewDigest,
  isRecord,
  readStateEntry,
  updateStateEntry,
} from './state.ts'
import type { StateComparison } from './state.ts'
import type { RefreshItemRegistration, RefreshItemInvocation } from './types.ts'
import {
  openWorkspace,
  readFileBytes,
  resolveWorkspaceTarget,
} from './workspace.ts'

/** Registered item name. */
export const PROJECT_OVERVIEW_ITEM = 'project_overview'

/** Owner shown by list and help. */
export const PROJECT_OVERVIEW_OWNER = 'FWK'

/** Owned document paths validated by this item. */
export const PROJECT_OVERVIEW_PATHS = ['AGENTS.md', '.dsh/workspace/index.md'] as const

/** One diagnostic returned for a missing document or lint violation. */
export interface ProjectOverviewDiagnostic {
  /** Stable lint rule id; absent for a missing-document diagnostic. */
  ruleId?: string
  /** Workspace-relative document path. */
  path: string
  /** One-based line number when addressable. */
  line?: number
  /** Concrete violation message. */
  message: string
  /** Actionable correction guidance. */
  guidance: string
}

/** One target document validation result. */
export interface ProjectOverviewTargetResult {
  /** Owner of the item. */
  owner: string
  /** Registered item name. */
  item: string
  /** Workspace-relative document path. */
  path: string
  /** Validation outcome for this document. */
  outcome: 'valid' | 'rule-violation' | 'missing'
  /** Diagnostics explaining a failed outcome. */
  diagnostics: ProjectOverviewDiagnostic[]
}

/** State comparison and update report included in validation results. */
export interface ProjectOverviewStateResult {
  /** Comparison against the recorded project_overview entry. */
  comparison: StateComparison
  /** Whether the project_overview state entry was written. */
  updated: boolean
  /** Current coverage digest. */
  sha256: string
}

/** Full project_overview result value. */
export type ProjectOverviewResult = {
  /** Result kind marker. */
  kind: 'validation'
  /** Registered item name. */
  item: string
  /** Owner of the item. */
  owner: string
  /** True only when both documents are valid. */
  valid: boolean
  /** Per-document validation results. */
  targets: ProjectOverviewTargetResult[]
  /** Content and organization writing rules for the agent. */
  writingRules: string[]
  /** State comparison and update report. */
  state: ProjectOverviewStateResult
}

/** Content and organization writing rules for AGENTS.md and the index. */
export const PROJECT_OVERVIEW_WRITING_RULES = [
  'AGENTS.md: keep the whole document brief and for every session; organize conventions, layout, and workflow under headings and subheadings; state each instruction as an imperative and give the reason where it affects judgment; point to .dsh/workspace/index.md; do not copy detailed rules and do not invent rules; state only conventions, layout, and workflow that actually exist in the current workspace; do not use a tail-appended guide region.',
  '.dsh/workspace/index.md: organize workspace documents and rules under headings and subheadings; each entry names the topic briefly, links an existing workspace document or rule, and says when to read it; keep rule text in the linked document instead of copying it; list only documents that actually exist and state plainly when there are none yet.',
  'These content and organization rules are writing guidance; only the mechanical format rules P1-P9 are hard-checked by lint.',
]

/** Short item description shown by list and help. */
export const PROJECT_OVERVIEW_DESCRIPTION = 'Validate AGENTS.md and .dsh/workspace/index.md as they exist on disk with P1-P9 mechanical format lint; never generates, writes, updates, archives, deletes, or modifies documents.'

/** Convert one lint diagnostic into the result diagnostic shape. */
function fromLint(diagnostic: LintDiagnostic): ProjectOverviewDiagnostic {
  return {
    ruleId: diagnostic.ruleId,
    path: diagnostic.path,
    ...diagnostic.line === undefined ? {} : { line: diagnostic.line },
    message: diagnostic.message,
    guidance: diagnostic.guidance,
  }
}

/** Build one missing-document diagnostic. */
function missingDiagnostic(path: string): ProjectOverviewDiagnostic {
  return {
    path,
    message: `${path} is missing`,
    guidance: `Create ${path} with ordinary workspace file tools, then call refresh project_overview again.`,
  }
}

/** Validate one owned document from disk without writing. */
async function validateDocument(
  workspace: Awaited<ReturnType<typeof openWorkspace>>,
  path: (typeof PROJECT_OVERVIEW_PATHS)[number],
  signal: AbortSignal,
): Promise<ProjectOverviewTargetResult> {
  const fs = workspace.fs
  const target = await resolveWorkspaceTarget(workspace, path, signal)
  const info = await fs.stat(target, signal)
  if (info === undefined) {
    return {
      owner: PROJECT_OVERVIEW_OWNER,
      item: PROJECT_OVERVIEW_ITEM,
      path,
      outcome: 'missing',
      diagnostics: [missingDiagnostic(path)],
    }
  }
  if (info.type !== 'file') {
    throw new RefreshToolError(`${path} is not a regular file`, 'REFRESH_TARGET_INVALID')
  }
  const bytes = await readFileBytes(fs, target, signal)
  const diagnostics = await lintDocument({
    path,
    bytes,
    fileExists: async (relativePath: string): Promise<boolean> => {
      const fileTarget = await resolveWorkspaceTarget(workspace, relativePath, signal)
      const fileInfo = await fs.stat(fileTarget, signal)
      return fileInfo?.type === 'file'
    },
  })
  if (diagnostics.length === 0) {
    return {
      owner: PROJECT_OVERVIEW_OWNER,
      item: PROJECT_OVERVIEW_ITEM,
      path,
      outcome: 'valid',
      diagnostics: [],
    }
  }
  return {
    owner: PROJECT_OVERVIEW_OWNER,
    item: PROJECT_OVERVIEW_ITEM,
    path,
    outcome: 'rule-violation',
    diagnostics: diagnostics.map(fromLint),
  }
}

/** Check that project_overview received no item-defined parameters. */
function rejectParameters(params: JsonValue | undefined): void {
  if (params === undefined) return
  if (isRecord(params) && Object.keys(params).length === 0) return
  throw new ToolArgsError(['project_overview takes no parameters'])
}

/** Format one diagnostic line for the model-facing result text. */
function renderDiagnostic(diagnostic: Record<string, unknown>): string {
  const rule = typeof diagnostic['ruleId'] === 'string' ? `${diagnostic['ruleId']} ` : ''
  const line = typeof diagnostic['line'] === 'number' ? `line ${String(diagnostic['line'])}: ` : ''
  const message = typeof diagnostic['message'] === 'string' ? diagnostic['message'] : ''
  const guidance = typeof diagnostic['guidance'] === 'string' ? diagnostic['guidance'] : ''
  return `  - ${rule}${line}${message} Guidance: ${guidance}`
}

/** Render one project_overview result value as model-facing text. */
export function renderProjectOverviewResult(value: JsonValue): string {
  if (!isRecord(value)) return JSON.stringify(value)
  const lines: string[] = []
  const valid = value['valid'] === true
  lines.push(`project_overview validation: ${valid ? 'passed' : 'failed'}`)
  const targets = value['targets']
  if (Array.isArray(targets)) {
    for (const target of targets) {
      if (!isRecord(target)) continue
      const path = typeof target['path'] === 'string' ? target['path'] : ''
      const outcome = typeof target['outcome'] === 'string' ? target['outcome'] : ''
      lines.push(`- ${path}: ${outcome}`)
      const diagnostics = target['diagnostics']
      if (Array.isArray(diagnostics)) {
        for (const diagnostic of diagnostics) {
          if (isRecord(diagnostic)) lines.push(renderDiagnostic(diagnostic))
        }
      }
    }
  }
  const state = value['state']
  if (isRecord(state)) {
    const comparison = typeof state['comparison'] === 'string' ? state['comparison'] : 'unknown'
    const updated = state['updated'] === true
    const sha = typeof state['sha256'] === 'string' ? state['sha256'] : ''
    lines.push(`State: ${comparison}; updated: ${String(updated)}${sha === '' ? '' : `; sha256: ${sha}`}`)
  }
  const rules = value['writingRules']
  if (Array.isArray(rules)) {
    lines.push('Writing rules:')
    for (const rule of rules) {
      if (typeof rule === 'string') lines.push(`- ${rule}`)
    }
  }
  return lines.join('\n')
}

/**
 * Build the built-in project_overview item registration.
 * @param ctx - plugin context carrying the filesystem service.
 * @returns the registration to install in the refresh item registry.
 */
export function createProjectOverviewItem(ctx: Context): RefreshItemRegistration {
  return {
    name: PROJECT_OVERVIEW_ITEM,
    owner: PROJECT_OVERVIEW_OWNER,
    description: PROJECT_OVERVIEW_DESCRIPTION,
    parameters: [],
    writingRules: PROJECT_OVERVIEW_WRITING_RULES,
    ownedPaths: [...PROJECT_OVERVIEW_PATHS],
    async execute(invocation: RefreshItemInvocation): Promise<JsonValue> {
      rejectParameters(invocation.params)
      const fs = ctx.get('fs')
      if (fs === undefined) {
        throw new RefreshToolError('filesystem service fs is not mounted', 'REFRESH_FS_UNAVAILABLE')
      }
      const workspace = await openWorkspace(fs, invocation.workspace.path, invocation.signal)
      const loaded = await readStateEntry(workspace, PROJECT_OVERVIEW_ITEM, invocation.signal)
      const digest = await computeProjectOverviewDigest(workspace, invocation.signal)
      const comparison = compareState(loaded.entry, digest)
      const targets: ProjectOverviewTargetResult[] = []
      for (const path of PROJECT_OVERVIEW_PATHS) {
        targets.push(await validateDocument(workspace, path, invocation.signal))
      }
      const valid = targets.every(target => target.outcome === 'valid')
      let updated = false
      if (valid && comparison !== 'matched') {
        await updateStateEntry(
          workspace,
          PROJECT_OVERVIEW_ITEM,
          digest,
          new Date().toISOString(),
          loaded.raw,
          invocation.signal,
        )
        updated = true
      }
      const targetValues: JsonValue[] = targets.map((target): JsonValue => ({
        owner: target.owner,
        item: target.item,
        path: target.path,
        outcome: target.outcome,
        diagnostics: target.diagnostics.map((diagnostic): JsonValue => ({
          ...diagnostic.ruleId === undefined ? {} : { ruleId: diagnostic.ruleId },
          path: diagnostic.path,
          ...diagnostic.line === undefined ? {} : { line: diagnostic.line },
          message: diagnostic.message,
          guidance: diagnostic.guidance,
        })),
      }))
      const ruleValues: JsonValue[] = PROJECT_OVERVIEW_WRITING_RULES.map(rule => rule)
      return {
        kind: 'validation',
        item: PROJECT_OVERVIEW_ITEM,
        owner: PROJECT_OVERVIEW_OWNER,
        valid,
        targets: targetValues,
        writingRules: ruleValues,
        state: { comparison, updated, sha256: digest },
      }
    },
    render: renderProjectOverviewResult,
  }
}
