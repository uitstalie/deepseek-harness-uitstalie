/**
 * FWK refresh: the single model-facing `refresh` tool and the owner
 * contribution registry it composes its prompt and reconciliation from.
 * @module @deepseek-ai/dsh-refresh/api
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-workspace'
import { defineTool, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { executeRefresh } from './engine.ts'
import type { WorkspaceLocks } from './engine.ts'
import { RefreshError } from './errors.ts'
import { createGuideOwner } from './guide.ts'
import { createIndexOwner } from './index-owner.ts'
import { patternsOverlap } from './paths.ts'
import type {
  FwkRefreshService,
  RefreshItemResult,
  RefreshOwner,
  RefreshResultValue,
} from './types.ts'
import type { Session } from '@deepseek-ai/dsh-session'

export const name = 'refresh'

/** Services the refresh tool reads; the workspace registry is resolved per call. */
export const inject = ['tools', 'fs']

/** Core model-facing instruction of the refresh tool. */
export const REFRESH_CORE_INSTRUCTION =
  'Call `refresh` to keep this workspace\'s FWK guidance in line with the workspace as it is now. Call it when the '
  + 'guide or index is missing and when conventions, layout, workflow, rules, or documents change, because agents need '
  + 'a current short guide and one index to find applicable rules. Create only missing FWK files from what the '
  + 'workspace actually contains; regenerate only FWK-managed output that differs. Keep the guide and index brief, use '
  + 'headings and subheadings, and state instructions as imperatives with their reason. Leave detailed rules in '
  + 'referenced workspace documents, do not invent rules, and do not overwrite content outside FWK-managed output.'

/** Compose the model-visible tool description from the core instruction and owner prompts. */
function composeDescription(service: FwkRefreshService): string {
  const prompts = service.listOwners().map(owner => `- ${owner.id} (${owner.ownedFiles.join(', ')}): ${owner.prompt}`)
  if (prompts.length === 0) return REFRESH_CORE_INSTRUCTION
  return `${REFRESH_CORE_INSTRUCTION}\n\nRegistered file owners:\n${prompts.join('\n')}`
}

/** Render item results as model-visible text. */
export function renderRefreshResult(value: RefreshResultValue): string {
  const counts = new Map<string, number>()
  for (const item of value.items) counts.set(item.outcome, (counts.get(item.outcome) ?? 0) + 1)
  const header = `refresh: ${[...counts.entries()].map(([outcome, count]) => `${String(count)} ${outcome}`).join(', ') || 'no owners'}`
  const lines = value.items.map((item: RefreshItemResult) => {
    const suffix = item.reason === undefined ? '' : `: ${item.reason}`
    const archive = item.archivePath === undefined ? '' : ` (archive: ${item.archivePath})`
    return `- [${item.owner}] ${item.path}: ${item.outcome}${archive} — ${item.summary}${suffix}`
  })
  return [header, ...lines].join('\n')
}

/** Concrete refresh service returned to the tool closure. */
interface InternalRefreshService extends FwkRefreshService {
  refresh(session: Session, signal: AbortSignal): Promise<RefreshResultValue>
}

/** Validate and store one owner contribution. */
function registerOwner(owners: Map<string, RefreshOwner>, owner: RefreshOwner): () => void {
  if (owner.id.trim() === '') {
    throw new RefreshError('REFRESH_OWNER_INVALID', 'refresh owner id must be non-empty')
  }
  if (owner.ownedFiles.length === 0) {
    throw new RefreshError('REFRESH_OWNER_INVALID', `refresh owner ${owner.id} must declare at least one owned file`)
  }
  if (owner.prompt.trim() === '') {
    throw new RefreshError('REFRESH_OWNER_INVALID', `refresh owner ${owner.id} must declare a non-empty prompt`)
  }
  if (owners.has(owner.id)) {
    throw new RefreshError('REFRESH_OWNER_CONFLICT', `refresh owner ${owner.id} is already registered`)
  }
  for (const existing of owners.values()) {
    for (const mine of owner.ownedFiles) {
      for (const theirs of existing.ownedFiles) {
        if (patternsOverlap(mine, theirs)) {
          throw new RefreshError(
            'REFRESH_OWNER_CONFLICT',
            `refresh owner ${owner.id} claims ${mine}, which overlaps owner ${existing.id}'s ${theirs}`,
          )
        }
      }
    }
  }
  owners.set(owner.id, owner)
  return () => {
    if (owners.get(owner.id) === owner) owners.delete(owner.id)
  }
}

/** Build the refresh tool definition. */
function createTool(service: InternalRefreshService): ToolDefinition {
  const tool = defineTool({
    lease: 'write',
    name: 'refresh',
    description: REFRESH_CORE_INSTRUCTION,
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          items: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                owner: { type: 'string', required: true },
                path: { type: 'string', required: true },
                outcome: { type: 'string', required: true, enum: ['created', 'updated', 'unchanged', 'removed', 'blocked'] },
                summary: { type: 'string', required: true },
                reason: { type: 'string' },
                archivePath: { type: 'string' },
              },
            },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderRefreshResult(value) }],
    },
    async execute(_args, exec) {
      const session = exec.agent?.session
      if (session === undefined) throw new ToolContextUnavailableError('refresh requires an owning agent session')
      const result = await service.refresh(session, exec.signal)
      return { items: result.items.map(item => ({ ...item })) }
    },
    presentCall: () => ({ card: 'generic', title: 'refresh workspace guidance', kind: 'other', rawInput: {} }),
  })
  Object.defineProperty(tool, 'description', {
    enumerable: true,
    configurable: true,
    get: () => composeDescription(service),
  })
  return tool
}

/**
 * Register the FWK refresh tool, its owner registry service, and the built-in
 * guide and index owners.
 * @param ctx - plugin context carrying the tool registry and filesystem.
 */
export function apply(ctx: Context): void {
  const owners = new Map<string, RefreshOwner>()
  const locks: WorkspaceLocks = new Map()
  const service: InternalRefreshService = {
    registerOwner: owner => registerOwner(owners, owner),
    listOwners: () => [...owners.values()],
    refresh: async (session, signal) => await executeRefresh(ctx, [...owners.values()], session, signal, locks),
  }
  ctx.provide('fwkRefresh', service)
  ctx.effect(() => service.registerOwner(createGuideOwner()), 'refresh.guideOwner()')
  ctx.effect(() => service.registerOwner(createIndexOwner()), 'refresh.indexOwner()')
  const tool = createTool(service)
  Object.defineProperty(tool, 'minRole', { value: 'agent', enumerable: true, configurable: true })
  const disposeTool = ctx.tools.register(tool)
  ctx.effect(() => disposeTool, 'refresh.tool()')
}
