/**
 * The model-facing tools of the workspace toolset.
 *
 * Every tool is scoped to the calling session's workspace and is visible to
 * every agent in it, so an ordinary workspace session and the super agent use
 * the same read contract. Mutating actions check the caller's role inside the
 * tool: dispatching and card changes require the super agent, while the target
 * session may report on its own task.
 * @module @deepseek-ai/dsh-workspace-tools/tools
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { workspaceArtifactsTool } from './artifacts.ts'
import { askUserQuestionPlusTool } from './ask.ts'
import { workspaceContextTool } from './context.ts'
import { workspaceJudgmentTool } from './judgment.ts'
import { workspaceIntentsTool } from './intents.ts'
import { workspaceMessageTool } from './messages.ts'
import { readInputsTool } from './read-inputs.ts'
import { workspaceRecordsTool } from './projects.ts'
import { workspaceSessionsTool } from './sessions.ts'
import { workspaceTasksTool } from './tasks.ts'
import { BoundWorkRegistry } from './stop-scope.ts'
import { DEFAULT_BOUND_WORK_WINDOW_MS } from './defaults.ts'
import type { WorkspaceToolOptions } from './defaults.ts'
import {
  actionTools,
  WORKSPACE_INTENTS_SPLITS,
  WORKSPACE_MESSAGE_SPLITS,
  WORKSPACE_SESSIONS_SPLITS,
  WORKSPACE_TASKS_SPLITS,
} from './split.ts'

/** One-line deprecation notice prefixed to a composite alias description. */
export const WORKSPACE_ALIAS_NOTICE =
  'Deprecated alias; use `<name>_<action>` instead. '

/**
 * Build the workspace toolset for one root agent.
 * @param ctx - context carrying the store, session-query, filesystem, and registry.
 * @param options - governance limits and windows; omitted fields take design defaults.
 * @returns the tools, in registration order.
 */
export function workspaceTools(ctx: Context, options: WorkspaceToolOptions = {}): readonly ToolDefinition[] {
  const boundWork = new BoundWorkRegistry(ctx, {
    windowMs: options.boundWorkWindowMs ?? DEFAULT_BOUND_WORK_WINDOW_MS,
  })
  ctx.effect(() => () => { boundWork.dispose() }, 'workspace-tools: bound work')
  const sessions = workspaceSessionsTool(ctx, { ...options, boundWork })
  const tasks = workspaceTasksTool(ctx)
  const message = workspaceMessageTool(ctx, options)
  const intents = workspaceIntentsTool(ctx)
  const alias = (tool: ToolDefinition): ToolDefinition => ({
    ...tool,
    description: `${WORKSPACE_ALIAS_NOTICE}${tool.description}`,
    minRole: 'subagent',
  })
  return [
    ...actionTools(sessions, WORKSPACE_SESSIONS_SPLITS),
    ...actionTools(tasks, WORKSPACE_TASKS_SPLITS),
    ...actionTools(message, WORKSPACE_MESSAGE_SPLITS),
    ...actionTools(intents, WORKSPACE_INTENTS_SPLITS),
    alias(sessions),
    alias(tasks),
    alias(message),
    { ...workspaceArtifactsTool(ctx), minRole: 'subagent' },
    alias(intents),
    { ...askUserQuestionPlusTool(ctx), minRole: 'subagent' },
    { ...workspaceContextTool(ctx), minRole: 'subagent' },
    { ...workspaceRecordsTool(ctx), minRole: 'subagent' },
    { ...readInputsTool(ctx), minRole: 'super' },
    // A judgment is the agent's own explicit act, so it is a tool rather than a
    // hook: only the composing agent can say what it decided and why.
    { ...workspaceJudgmentTool(ctx), minRole: 'subagent' },
  ]
}
