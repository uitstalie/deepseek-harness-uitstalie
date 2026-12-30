/**
 * Agent-facing tool builder shared by `refresh` and `refresh_global`.
 *
 * The tool exposes only `scan`, `propose`, and `apply`. It never accepts a raw
 * path, wildcard, parent segment, or cross-workspace selector.
 * @module @deepseek-ai/dsh-refresh-core/tool
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-dafeiyu'
import {
  RefreshError,
  errorMessageOf,
} from './errors.ts'
import { resolveCallerWorkspace, requireRefreshSession } from './context.ts'
import type { ResolvedWorkspace } from './context.ts'
import { RefreshEngine } from './engine.ts'
import type { RefreshEngineOptions, RefreshProposeInput } from './engine.ts'
import type {
  RefreshApplyValue,
  RefreshDomainAdapter,
  RefreshEvidenceRef,
  RefreshPreview,
  RefreshProposeValue,
  RefreshScanValue,
} from './types.ts'

/** Specification for one refresh tool instance. */
export interface RefreshToolSpec {
  /** Tool name: refresh or refresh_global. */
  readonly name: 'refresh' | 'refresh_global'
  /** Model-facing description. */
  readonly description: string
  /** Build the owning domain adapter for one caller session and workspace. */
  readonly adapterFor: (ctx: Context, session: Parameters<RefreshDomainAdapter['isWritable']>[0], workspace: ResolvedWorkspace) => RefreshDomainAdapter
  /** Whether scan requires a resolved caller workspace (refresh does; refresh_global does not). */
  readonly requireWorkspaceForScan: boolean
  /** Engine options such as candidate TTL. */
  readonly engineOptions?: RefreshEngineOptions
}

/** A registered tool plus its candidate-store disposer. */
export interface RefreshToolHandle {
  /** Tool definition to register on the owning plugin contribution. */
  readonly tool: ToolDefinition
  /** Drop live candidates; called when the owning plugin unloads. */
  dispose(): void
}

/** JSON schema for an evidence reference argument. */
const evidenceInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    sessionId: { type: 'string', required: true },
    seq: { type: 'integer', required: true },
    excerpt: { type: 'string', required: true },
    time: { type: 'string' },
    role: { type: 'string' },
    sourceKind: { type: 'string' },
  },
} as const

/** JSON schema for one resolved evidence record in output. */
const resolvedEvidenceSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    sessionId: { type: 'string', required: true },
    seq: { type: 'integer', required: true },
    time: { type: 'string', required: true },
    role: { type: 'string', required: true },
    sourceKind: { type: 'string', required: true },
    excerpt: { type: 'string', required: true },
    kind: { type: 'string', required: true },
    toolName: { type: 'string' },
  },
} as const

/** Build the output schema for either refresh tool. */
function outputSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      action: { type: 'string', required: true },
      scope: { type: 'string' },
      domains: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            domain: { type: 'string', required: true },
            status: { type: 'string', required: true },
            reason: { type: 'string' },
          },
        },
      },
      targets: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ref: { type: 'string', required: true },
            domain: { type: 'string', required: true },
            version: { type: 'string', required: true },
            sha256: { type: 'string', required: true },
            effectiveAt: { oneOf: [{ type: 'string' }, { type: 'null' }] },
            summary: { type: 'string', required: true },
            kind: { type: 'string', required: true },
            key: { type: 'string' },
            topic: { type: 'string' },
            path: { type: 'string' },
          },
        },
      },
      candidateId: { type: 'string' },
      expiresAt: { type: 'string' },
      preview: {
        type: 'object',
        additionalProperties: false,
        properties: {
          targetRef: { type: 'string', required: true },
          domain: { type: 'string', required: true },
          version: { type: 'string', required: true },
          sha256: { type: 'string', required: true },
          effectiveAt: { oneOf: [{ type: 'string' }, { type: 'null' }] },
          category: { type: 'string', required: true },
          text: { type: 'string', required: true },
          reason: { type: 'string', required: true },
          reasonAuthor: { type: 'string', required: true },
          evidence: { type: 'array', required: true, items: resolvedEvidenceSchema },
          newKnowledge: { type: 'string' },
          archivePath: { type: 'string', required: true },
          retention: { type: 'string', required: true },
          restore: { type: 'string', required: true },
        },
      },
      runId: { type: 'string' },
      auditPath: { type: 'string' },
      results: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            candidateId: { type: 'string', required: true },
            targetRef: { type: 'string', required: true },
            status: { type: 'string', required: true },
            activeChanged: { type: 'boolean', required: true },
            archivePath: { type: 'string' },
            activePath: { type: 'string' },
            restore: {
              type: 'object',
              additionalProperties: false,
              properties: {
                tool: { type: 'string', required: true },
                path: { type: 'string', required: true },
                sha256: { type: 'string', required: true },
                instruction: { type: 'string', required: true },
              },
            },
            completedStep: { type: 'string' },
            detail: { type: 'string' },
            code: { type: 'string' },
            auditPath: { type: 'string' },
          },
        },
      },
      summary: {
        type: 'object',
        additionalProperties: false,
        properties: {
          retired: { type: 'integer', required: true },
          stale: { type: 'integer', required: true },
          failed: { type: 'integer', required: true },
          not_attempted: { type: 'integer', required: true },
        },
      },
    },
  } as const
}

/**
 * Render one scan result as readable text.
 * @param value - scan value.
 * @returns model-facing lines.
 */
export function renderRefreshScan(value: RefreshScanValue): string {
  const domains = value.domains.map(domain =>
    `- ${domain.domain}: ${domain.status}${domain.reason === undefined ? '' : ` — ${domain.reason}`}`)
  const targets = value.targets.length === 0
    ? ['- (no managed active entries in available domains)']
    : value.targets.map(target =>
      `- ${target.ref} [${target.domain}] v=${target.version} sha256=${target.sha256}`
      + ` effectiveAt=${target.effectiveAt ?? 'unknown'} — ${target.summary}`)
  return [`Read-only scan (${value.scope}). Domains:`, ...domains, '', 'Managed targets:', ...targets].join('\n')
}

/**
 * Render one propose preview as readable text.
 * @param value - propose value.
 * @returns model-facing lines.
 */
export function renderRefreshPropose(value: RefreshProposeValue): string {
  const preview: RefreshPreview = value.preview
  const lines = [
    `Candidate ${value.candidateId} expires at ${value.expiresAt}.`,
    `Target: ${preview.targetRef} (${preview.domain}) version ${preview.version} sha256 ${preview.sha256}`
      + ` effective ${preview.effectiveAt ?? 'unknown'}`,
    `Declared category: ${preview.category}`,
    `Reason (${preview.reasonAuthor}): ${preview.reason}`,
    `Text that would leave the active set:\n${preview.text}`,
    `Archive location: ${preview.archivePath}`,
    `Retention: ${preview.retention}`,
    `Restore: ${preview.restore}`,
  ]
  for (const evidence of preview.evidence) {
    lines.push(
      `Evidence ${evidence.sessionId}#${String(evidence.seq)} at ${evidence.time} role=${evidence.role}`
      + ` source=${evidence.sourceKind} kind=${evidence.kind}${evidence.toolName === undefined ? '' : ` tool=${evidence.toolName}`}: ${evidence.excerpt}`,
    )
  }
  if (preview.newKnowledge !== undefined) lines.push(`Newer current knowledge: ${preview.newKnowledge}`)
  return lines.join('\n')
}

/**
 * Render one apply report as readable text.
 * @param value - apply value.
 * @returns model-facing lines.
 */
export function renderRefreshApply(value: RefreshApplyValue): string {
  const lines = [
    `Apply run ${value.runId}; audit at ${value.auditPath}.`,
    `Counts: retired=${String(value.summary.retired)} stale=${String(value.summary.stale)}`
      + ` failed=${String(value.summary.failed)} not_attempted=${String(value.summary.not_attempted)}.`,
  ]
  for (const result of value.results) {
    const parts = [
      `- ${result.candidateId} ${result.targetRef}: ${result.status}`,
      result.activeChanged ? 'active changed' : 'active unchanged',
      ...result.archivePath === undefined ? [] : [`archive=${result.archivePath}`],
      ...result.activePath === undefined ? [] : [`active=${result.activePath}`],
      ...result.completedStep === undefined ? [] : [`lastStep=${result.completedStep}`],
      ...result.detail === undefined ? [] : [`detail=${result.detail}`],
      ...result.restore === undefined ? [] : [`restore=${result.restore.tool} ${result.restore.path} sha256=${result.restore.sha256}`],
    ]
    lines.push(parts.join(' | '))
  }
  return lines.join('\n')
}

/**
 * Parse the model's evidence argument list into typed references.
 * @param raw - tool argument array.
 * @returns validated evidence references.
 */
function evidenceInputs(raw: readonly unknown[] | undefined): RefreshEvidenceRef[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ToolArgsError(['propose requires a non-empty `evidence` array'])
  }
  const refs: RefreshEvidenceRef[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) {
      throw new ToolArgsError(['each evidence entry must be an object'])
    }
    const record = item as Record<string, unknown>
    const sessionId = record['sessionId']
    const seq = record['seq']
    const excerpt = record['excerpt']
    if (typeof sessionId !== 'string' || typeof seq !== 'number' || !Number.isInteger(seq) || typeof excerpt !== 'string') {
      throw new ToolArgsError(['evidence entries require string sessionId, integer seq, and string excerpt'])
    }
    const time = record['time']
    const role = record['role']
    const sourceKind = record['sourceKind']
    refs.push({
      sessionId,
      seq,
      excerpt,
      ...typeof time === 'string' ? { time } : {},
      ...typeof role === 'string' ? { role } : {},
      ...typeof sourceKind === 'string' ? { sourceKind } : {},
    })
  }
  return refs
}

/**
 * Build one refresh tool and its candidate-store disposer.
 * @param ctx - plugin context carrying the organizer, tools, and optional services.
 * @param spec - tool name, description, adapter factory, and engine options.
 * @returns the tool definition handle.
 */
export function createRefreshTool(ctx: Context, spec: RefreshToolSpec): RefreshToolHandle {
  const engine = new RefreshEngine(ctx, (session, workspace) => spec.adapterFor(ctx, session, workspace), spec.engineOptions)
  const tool = defineTool({
    lease: 'exempt',
    name: spec.name,
    description: spec.description,
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['scan', 'propose', 'apply'],
        description: '`scan` lists managed active entries read-only, `propose` previews one retirement candidate, `apply` executes selected candidate ids.',
      },
      target: { type: 'string', description: '`propose`: stable target reference returned by scan (never a raw path or wildcard).' },
      reason: { type: 'string', description: '`propose`: short agent judgment explaining why the target is obsolete (labelled agent judgment).' },
      category: { type: 'string', enum: ['fact', 'convention', 'preference'], description: '`propose`: declared category of the target knowledge.' },
      evidence: {
        type: 'array',
        items: evidenceInputSchema,
        description: '`propose`: host session events supporting retirement (sessionId, seq, exact excerpt; optional claimed time/role/sourceKind).',
      },
      newKnowledge: { type: 'string', description: '`propose`: optional stable reference to newer current knowledge.' },
      candidateIds: {
        type: 'array',
        items: { type: 'string' },
        description: '`apply`: selected candidate ids from this same user, session, and workspace; each id works once.',
      },
    },
    output: {
      schema: outputSchema(),
      render: (_args, value) => {
        if (value.action === 'scan') return [{ type: 'text', text: renderRefreshScan(value as RefreshScanValue) }]
        if (value.action === 'propose') return [{ type: 'text', text: renderRefreshPropose(value as RefreshProposeValue) }]
        return [{ type: 'text', text: renderRefreshApply(value as RefreshApplyValue) }]
      },
    },
    async execute(args, exec) {
      const session = requireRefreshSession(exec.agent?.session, spec.name)
      if (args.action === 'scan') {
        const workspace = await resolveCallerWorkspace(ctx, session, exec.signal)
        if (workspace === undefined && spec.requireWorkspaceForScan) {
          throw new RefreshError(
            `session ${String(session.id)} belongs to no registered workspace; ${spec.name} never falls back to another workspace or global root`,
            'REFRESH_WORKSPACE_UNAVAILABLE',
          )
        }
        return await engine.scan(session, workspace ?? { id: 'unresolved', path: '' }, exec.signal)
      }
      const workspace = await resolveCallerWorkspace(ctx, session, exec.signal)
      if (workspace === undefined) {
        throw new RefreshError(
          `session ${String(session.id)} belongs to no registered workspace; ${spec.name} cannot bind a candidate without a workspace id`,
          'REFRESH_WORKSPACE_UNAVAILABLE',
        )
      }
      if (args.action === 'propose') {
        if (args.target === undefined) throw new ToolArgsError(['target is required for propose'])
        if (args.reason === undefined) throw new ToolArgsError(['reason is required for propose'])
        if (args.category === undefined) throw new ToolArgsError(['category is required for propose'])
        const input: RefreshProposeInput = {
          target: args.target,
          reason: args.reason,
          category: args.category,
          evidence: evidenceInputs(args.evidence),
          ...args.newKnowledge === undefined ? {} : { newKnowledge: args.newKnowledge },
        }
        return await engine.propose(session, workspace, input, exec.signal)
      }
      if (!Array.isArray(args.candidateIds)) throw new ToolArgsError(['candidateIds array is required for apply'])
      return await engine.apply(session, workspace, args.candidateIds, exec.signal)
    },
  })
  return { tool, dispose: () => { engine.dispose() } }
}

/** Re-export the preview error formatter for plugin error rendering. */
export { errorMessageOf as formatRefreshError }
