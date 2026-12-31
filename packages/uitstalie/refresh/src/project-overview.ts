/**
 * Built-in project_overview validation item: read-only checks of AGENTS.md and
 * .dsh/workspace/index.md with P1-P9 lint and link-target existence probes.
 * @module @deepseek-ai/dsh-refresh/project-overview
 */

import type { Context } from '@deepseek-ai/cordis'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { RefreshToolError } from './errors.ts'
import { lintDocument } from './lint.ts'
import type { LintDiagnostic, ProjectOverviewPath } from './lint.ts'
import type { RefreshItemInvocation, RefreshItemRegistration, RefreshValidationResult } from './types.ts'
import { openWorkspace, readFileBytes, resolveWorkspaceTarget } from './workspace.ts'

/** Registered item name. */
export const PROJECT_OVERVIEW_ITEM = 'project_overview'

/** Owner shown by list and help. */
export const PROJECT_OVERVIEW_OWNER = 'FWK'

/** Document paths validated by this item. */
export const PROJECT_OVERVIEW_PATHS = ['AGENTS.md', '.dsh/workspace/index.md'] as const

/** Content and organization writing rules for AGENTS.md and the index. */
export const PROJECT_OVERVIEW_WRITING_RULES = [
  'AGENTS.md: keep it short and oriented to every session; organize conventions, layout, and workflow by heading; write instructions in the imperative mood and state the reason when it affects judgment; point to .dsh/workspace/index.md; state only conventions that actually exist in the current workspace.',
  '.dsh/workspace/index.md: write ordinary Markdown organized by headings; each entry briefly states its topic, links an actual workspace document, and says when to read it; keep rule bodies in the linked documents; list only documents that actually exist; it is not automatically injected into every request.',
  'These content and organization requirements are writing guidance; only the mechanical format rules P1-P9 are hard-checked by the validator.',
]

/** Short item description shown by list and help. */
export const PROJECT_OVERVIEW_DESCRIPTION = 'Validate AGENTS.md and .dsh/workspace/index.md as they exist on disk with P1-P9 mechanical format lint and link-target existence probes; never generates, writes, updates, archives, deletes, or modifies documents.'

/** Message returned when both documents exist and pass every check. */
export const PROJECT_OVERVIEW_PASSED_MESSAGE = 'project_overview passed: AGENTS.md and .dsh/workspace/index.md comply with the rules.'

/** Guidance for a missing target document, naming what the agent should write. */
const MISSING_GUIDANCE: Readonly<Record<ProjectOverviewPath, string>> = {
  'AGENTS.md': 'Create AGENTS.md with ordinary workspace file tools: keep it short and oriented to every session, organize conventions, layout, and workflow by heading, write instructions in the imperative mood, state only conventions that actually exist in this workspace, and link to .dsh/workspace/index.md.',
  '.dsh/workspace/index.md': 'Create .dsh/workspace/index.md with ordinary workspace file tools as ordinary Markdown organized by headings: give each entry a brief topic, a link to an existing document under .dsh/workspace/docs/, and when to read it, and list only documents that actually exist.',
}

/** Whether a value is a plain non-array object record. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Check that project_overview received no item-defined parameters. */
function rejectParameters(params: JsonValue | undefined): void {
  if (params === undefined) return
  if (isRecord(params) && Object.keys(params).length === 0) return
  throw new ToolArgsError(['project_overview takes no parameters'])
}

/** Format one lint diagnostic with file, line when available, rule id, and concrete fix. */
function formatDiagnostic(diagnostic: LintDiagnostic): string {
  const line = diagnostic.line === undefined ? '' : ` line ${String(diagnostic.line)}`
  return `- ${diagnostic.path}${line} [${diagnostic.ruleId}]: ${diagnostic.message} Fix: ${diagnostic.guidance}`
}

/** Validate one existing document from disk without writing. */
async function lintExistingDocument(
  workspace: Awaited<ReturnType<typeof openWorkspace>>,
  path: ProjectOverviewPath,
  signal: AbortSignal,
): Promise<LintDiagnostic[] | undefined> {
  const fs = workspace.fs
  const target = await resolveWorkspaceTarget(workspace, path, signal)
  const info = await fs.stat(target, signal)
  if (info === undefined) return undefined
  if (info.type !== 'file') {
    throw new RefreshToolError(`${path} is not a regular file`, 'REFRESH_TARGET_INVALID')
  }
  const bytes = await readFileBytes(fs, target, signal)
  return await lintDocument({
    path,
    bytes,
    fileExists: async (relativePath: string): Promise<boolean> => {
      const fileTarget = await fs.resolve(relativePath, { cwd: workspace.workspacePath, signal })
      if (!fs.contains(workspace.root, fileTarget)) return false
      const fileInfo = await fs.stat(fileTarget, signal)
      return fileInfo?.type === 'file'
    },
  })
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
    async execute(invocation: RefreshItemInvocation): Promise<RefreshValidationResult> {
      rejectParameters(invocation.params)
      const fs = ctx.get('fs')
      if (fs === undefined) {
        throw new RefreshToolError('filesystem service fs is not mounted', 'REFRESH_FS_UNAVAILABLE')
      }
      const workspace = await openWorkspace(fs, invocation.workspace.path, invocation.signal)
      const missing: ProjectOverviewPath[] = []
      const diagnostics: LintDiagnostic[] = []
      for (const path of PROJECT_OVERVIEW_PATHS) {
        const found = await lintExistingDocument(workspace, path, invocation.signal)
        if (found === undefined) {
          missing.push(path)
          continue
        }
        diagnostics.push(...found)
      }
      if (missing.length === 0 && diagnostics.length === 0) {
        return { status: 'ok', message: PROJECT_OVERVIEW_PASSED_MESSAGE }
      }
      const lines = ['project_overview needs changes:']
      for (const path of missing) {
        lines.push(`- ${path}: missing. ${MISSING_GUIDANCE[path]}`)
      }
      for (const diagnostic of diagnostics) {
        lines.push(formatDiagnostic(diagnostic))
      }
      lines.push('Writing rules:')
      for (const rule of PROJECT_OVERVIEW_WRITING_RULES) {
        lines.push(`- ${rule}`)
      }
      return { status: 'needs_changes', message: lines.join('\n') }
    },
  }
}
