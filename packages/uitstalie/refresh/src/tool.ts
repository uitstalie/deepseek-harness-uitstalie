/**
 * The single model-facing refresh tool: a read-only validation shell with list, help,
 * and validation-item routing.
 * @module @deepseek-ai/dsh-refresh/tool
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { RefreshToolError } from './errors.ts'
import type { RefreshWorkspace } from './types.ts'
import type { RefreshItemRegistry } from './registry.ts'
import { resolveCallerWorkspace } from './workspace.ts'

/** Short model-visible description of the read-only refresh validation tool. */
export const REFRESH_DESCRIPTION = 'When you need to add, adjust, or modify content in AGENTS.md or .dsh/, use this tool to check writing rules.'

/** Whether a value is a plain non-array object record. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Require the calling agent session for a refresh call. */
function requireSession(session: Session | undefined): Session {
  if (session === undefined) {
    throw new RefreshToolError('refresh requires an owning agent session', 'REFRESH_SESSION_UNAVAILABLE')
  }
  return session
}

/** Build the explicit failure for an item name that is not registered. */
function unknownItem(name: string): RefreshToolError {
  return new RefreshToolError(
    `unknown refresh item "${name}"; call refresh with list to see available validation items`,
    'REFRESH_ITEM_UNKNOWN',
  )
}

/** Render one list result as model-facing text. */
function renderList(value: JsonValue): string {
  if (!isRecord(value)) return JSON.stringify(value)
  const total = typeof value['total'] === 'number' ? value['total'] : 0
  const lines = [`Validation items: ${String(total)}`]
  const items = value['items']
  if (Array.isArray(items)) {
    for (const item of items) {
      if (!isRecord(item)) continue
      const name = typeof item['name'] === 'string' ? item['name'] : ''
      const owner = typeof item['owner'] === 'string' ? item['owner'] : ''
      const description = typeof item['description'] === 'string' ? item['description'] : ''
      lines.push(`- ${name} [${owner}]: ${description}`)
    }
  }
  return lines.join('\n')
}

/** Render one help result as model-facing text. */
function renderHelp(value: JsonValue): string {
  if (!isRecord(value)) return JSON.stringify(value)
  const item = value['item']
  if (!isRecord(item)) return JSON.stringify(value)
  const name = typeof item['name'] === 'string' ? item['name'] : ''
  const owner = typeof item['owner'] === 'string' ? item['owner'] : ''
  const description = typeof item['description'] === 'string' ? item['description'] : ''
  const lines = [`Item ${name} [${owner}]: ${description}`, 'Parameters:']
  const parameters = item['parameters']
  if (!Array.isArray(parameters) || parameters.length === 0) {
    lines.push('- (none)')
  } else {
    for (const parameter of parameters) {
      if (!isRecord(parameter)) continue
      const paramName = typeof parameter['name'] === 'string' ? parameter['name'] : ''
      const type = typeof parameter['type'] === 'string' ? parameter['type'] : ''
      const required = parameter['required'] === true ? 'required' : 'optional'
      const paramDescription = typeof parameter['description'] === 'string' ? parameter['description'] : ''
      lines.push(`- ${paramName} (${type}, ${required}): ${paramDescription}`)
    }
  }
  const rules = item['writingRules']
  if (Array.isArray(rules) && rules.length > 0) {
    lines.push('Writing rules:')
    for (const rule of rules) {
      if (typeof rule === 'string') lines.push(`- ${rule}`)
    }
  }
  return lines.join('\n')
}

/** Render one validation-item result by displaying its message directly. */
function renderItemMessage(value: JsonValue): string {
  if (isRecord(value) && typeof value['message'] === 'string') return value['message']
  return JSON.stringify(value, null, 2)
}

/**
 * Build the single refresh shell tool bound to one item registry.
 * @param ctx - plugin context carrying workspaceRegistry and fs.
 * @param registry - validation item registry.
 * @returns the tool definition to register on the dafeiyu contribution.
 */
export function createRefreshTool(ctx: Context, registry: RefreshItemRegistry): ToolDefinition {
  const tool = defineTool({
    lease: 'exempt',
    name: 'refresh',
    description: REFRESH_DESCRIPTION,
    parameters: {
      list: { type: 'boolean', description: 'Return the available validation items with their names, owners, and descriptions.' },
      help: { type: 'boolean', description: 'Return the selected validation item\'s name, owner, description, parameters, and writing rules; requires item.' },
      item: { type: 'string', description: 'Registered validation item name to run, or to describe with help.' },
      params: { type: 'json', description: 'Item-defined parameters passed unchanged to the selected item; the item validates its own parameters.' },
    },
    output: {
      schema: { type: 'json' },
      render: (args, value) => {
        if (args.list === true) return [{ type: 'text', text: renderList(value) }]
        if (args.help === true) return [{ type: 'text', text: renderHelp(value) }]
        return [{ type: 'text', text: renderItemMessage(value) }]
      },
    },
    async execute(args, exec) {
      const session = requireSession(exec.agent?.session)
      const resolved = await resolveCallerWorkspace(ctx, session, exec.signal)
      if (resolved === undefined) {
        throw new RefreshToolError(
          `session ${String(session.id)} belongs to no registered workspace; refresh never falls back to another workspace`,
          'REFRESH_WORKSPACE_UNAVAILABLE',
        )
      }
      const workspace: RefreshWorkspace = { id: resolved.id, path: resolved.path }

      if (args.list === true) {
        if (args.help === true || args.item !== undefined || args.params !== undefined) {
          throw new ToolArgsError(['list cannot be combined with help, item, or params'])
        }
        const items = registry.list()
        const itemValues: JsonValue[] = items.map((item): JsonValue => ({
          name: item.name,
          owner: item.owner,
          description: item.description,
        }))
        return { kind: 'list', total: items.length, items: itemValues }
      }

      if (args.help === true) {
        if (args.params !== undefined) throw new ToolArgsError(['params cannot be combined with help'])
        if (args.item === undefined || args.item.trim() === '') {
          throw new ToolArgsError(['help requires a non-empty item name'])
        }
        const item = registry.get(args.item)
        if (item === undefined) throw unknownItem(args.item)
        const parameters: JsonValue[] = (item.parameters ?? []).map((parameter): JsonValue => ({
          name: parameter.name,
          type: parameter.type,
          required: parameter.required,
          description: parameter.description,
        }))
        const writingRules: JsonValue[] = (item.writingRules ?? []).map(rule => rule)
        return {
          kind: 'help',
          item: {
            name: item.name,
            owner: item.owner,
            description: item.description,
            parameters,
            writingRules,
          },
        }
      }

      if (args.item === undefined || args.item.trim() === '') {
        throw new ToolArgsError(['item is required; call refresh with list or help to inspect available items'])
      }
      const item = registry.get(args.item)
      if (item === undefined) throw unknownItem(args.item)
      const result = await item.execute({
        params: args.params,
        workspace,
        session,
        signal: exec.signal,
      })
      return { status: result.status, message: result.message }
    },
  })
  return tool
}
