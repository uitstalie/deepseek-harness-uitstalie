/**
 * The single model-facing refresh tool: master-command shell with list, help,
 * and item routing plus one short per-workspace serialization.
 * @module @deepseek-ai/dsh-refresh/tool
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { resolveCallerWorkspace } from '@deepseek-ai/dsh-refresh-core'
import { RefreshToolError } from './errors.ts'
import { isRecord } from './state.ts'
import type { RefreshItemRegistration, RefreshWorkspace } from './types.ts'
import type { RefreshItemRegistry } from './registry.ts'

/** Short master-command prompt shown to the model. */
export const REFRESH_DESCRIPTION = 'Use `refresh` to validate this workspace\'s FWK documents and rules. Call `refresh` with `list` to see the workspace\'s sub-maintenance items, their total count, owners, and descriptions; call `refresh` with `help` for an item\'s parameters and description. Write workspace documents with ordinary file tools, then call the owning item to validate them under its owner\'s rules: valid documents pass, invalid content returns the violated rules and correction guidance without writing any document. `project_overview` only validates `AGENTS.md` and `.dsh/workspace/index.md` and never generates or modifies documents. Do not copy detailed rules into `AGENTS.md` or the index.'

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
    `unknown refresh item "${name}"; call refresh with list to see available sub-maintenance items`,
    'REFRESH_ITEM_UNKNOWN',
  )
}

/** Render one list result as model-facing text. */
function renderList(value: JsonValue): string {
  if (!isRecord(value)) return JSON.stringify(value)
  const total = typeof value['total'] === 'number' ? value['total'] : 0
  const lines = [`Sub-maintenance items: ${String(total)}`]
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

/** Render one item-defined result using its renderer or a JSON fallback. */
function renderItemResult(registry: RefreshItemRegistry, itemName: string | undefined, value: JsonValue): string {
  const item: RefreshItemRegistration | undefined = itemName === undefined ? undefined : registry.get(itemName)
  if (item?.render !== undefined) return item.render(value)
  return JSON.stringify(value, null, 2)
}

/** One per-workspace FIFO queue so two calls never interleave item reads and state updates. */
class WorkspaceSerialQueue {
  private readonly tails = new Map<string, Promise<void>>()

  async run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve()
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const tail = previous.then(() => gate)
    this.tails.set(key, tail)
    await previous
    try {
      return await task()
    } finally {
      release()
      if (this.tails.get(key) === tail) this.tails.delete(key)
    }
  }

}

/**
 * Build the single refresh shell tool bound to one item registry.
 * @param ctx - plugin context carrying workspaceRegistry and fs.
 * @param registry - sub-maintenance item registry.
 * @returns the tool definition to register on the dafeiyu contribution.
 */
export function createRefreshTool(ctx: Context, registry: RefreshItemRegistry): ToolDefinition {
  const queue = new WorkspaceSerialQueue()
  const tool = defineTool({
    lease: 'exempt',
    name: 'refresh',
    description: REFRESH_DESCRIPTION,
    parameters: {
      list: { type: 'boolean', description: 'Return the workspace\'s sub-maintenance items, total count, owners, and descriptions.' },
      help: { type: 'boolean', description: 'Return the selected item\'s parameters and description; requires item.' },
      item: { type: 'string', description: 'Registered sub-maintenance item name to call, or to describe with help.' },
      params: { type: 'json', description: 'Item-defined parameters passed unchanged to the selected item; the item validates its own parameters.' },
    },
    output: {
      schema: { type: 'json' },
      render: (args, value) => {
        if (args.list === true) return [{ type: 'text', text: renderList(value) }]
        if (args.help === true) return [{ type: 'text', text: renderHelp(value) }]
        return [{ type: 'text', text: renderItemResult(registry, args.item, value) }]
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
      return await queue.run(workspace.path, async () => await item.execute({
        params: args.params,
        workspace,
        session,
        signal: exec.signal,
      }))
    },
  })
  return tool
}
