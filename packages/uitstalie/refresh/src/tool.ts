/**
 * The single model-facing refresh tool: fixed all-rule output, list, help, and
 * validation-item routing for read-only checks.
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

/** Fixed self-review rules returned by refresh all. */
const ALL_RULES_TEXT = [
  '审查所有的面向agent的非结构化文本，包括项目设计文档，AGENTS.md或者CLAUDE.md，.dsh/下面的所有文档，找到那些可以被替换为固定测试项，代码，规范脚本，lint等的内容，然后通过评估证明那些文本是真的必要且符合当前现状的文本，应该被留在相关文档中。',
  '首先列出当前的所有文档的清单。记录其文字数量（而非token数量），并将按照以下方面进行分类',
  '1需要被删除的信息，包括错误引导，过期信息，重复信息，不符合现状的描述文档等',
  '2.可以被转换为测试和脚本的信息，比如代码规范，写作规范，校验规则，固定化动作，等等',
  '3.不可简化的信息，比如文笔规则，这种就无法转化为具体的脚本或者lint,但是是非常重要的信息，等等',
  '4.矛盾信息，比如拧巴的记忆文档，历史和现状冲突的信息，等等',
  '',
  '对于这些信息，列出你认为的判断和做法，然后以表格的形式交付给用户让用户判断是否进行操作。',
].join('\n')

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
    name: 'refresh',
    description: REFRESH_DESCRIPTION,
    parameters: {
      all: { type: 'boolean', description: 'Return the fixed self-review rules. Cannot be combined with list, help, item, or params.' },
      list: { type: 'boolean', description: 'Return the available validation items with their names, owners, and descriptions.' },
      help: { type: 'boolean', description: 'Return the selected validation item\'s name, owner, description, parameters, and writing rules; requires item.' },
      item: { type: 'string', description: 'Registered validation item name to run, or to describe with help.' },
      params: { type: 'json', description: 'Item-defined parameters passed unchanged to the selected item; the item validates its own parameters.' },
    },
    output: {
      schema: { type: 'json' },
      render: (args, value) => {
        if (args.all === true) return [{ type: 'text', text: ALL_RULES_TEXT }]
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

      if (args.all === true) {
        const conflicting: string[] = []
        if (args.list !== undefined) conflicting.push('list')
        if (args.help !== undefined) conflicting.push('help')
        if (args.item !== undefined) conflicting.push('item')
        if (args.params !== undefined) conflicting.push('params')
        if (conflicting.length > 0) {
          throw new ToolArgsError([`all cannot be combined with ${conflicting.join(', ')}`])
        }
        return { kind: 'all', message: ALL_RULES_TEXT }
      }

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
