/**
 * Fine-grained projection internals: a projection keeps only its action's
 * parameters, passes the fixed action through to the composite, and refuses a
 * table entry the composite does not declare.
 *
 * The package's composition spec (`split.spec.ts`) covers the registered
 * projections end to end; these cases call `actionTools` directly so the
 * parameter narrowing and its refusals are exercised without a tool runtime.
 */
import { expect, test } from 'vitest'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import {
  WORKSPACE_INTENTS_SPLITS,
  WORKSPACE_MESSAGE_SPLITS,
  WORKSPACE_SESSIONS_SPLITS,
  WORKSPACE_TASKS_SPLITS,
  actionTools,
} from '../src/split.ts'

const exec = { signal: new AbortController().signal } as ToolRunContext

/** One composite tool over three declared parameters. */
function composite(parameters: Record<string, unknown> = {
  type: 'object',
  properties: {
    workspace: { type: 'string', description: 'workspace id' },
    sessionId: { type: 'string' },
    text: { type: 'string' },
  },
  required: ['workspace'],
}): ToolDefinition {
  return {
    name: 'workspace_sessions',
    description: 'composite sessions tool',
    lease: 'read',
    parameters,
    output: { schema: { type: 'object' }, render: () => [] },
    execute: async (args: unknown) => args,
  }
}

test('a projection fixes its action, role floor, and deferral', () => {
  const [projected] = actionTools(composite(), [{
    action: 'run',
    suffix: 'run',
    description: 'Start a session.',
    fields: ['workspace', 'sessionId'],
    minRole: 'agent',
  }])

  expect(projected).toMatchObject({
    name: 'workspace_sessions_run',
    description: 'Start a session.',
    minRole: 'agent',
    deferLoading: true,
    lease: 'exempt',
  })
})

test('a projection keeps only the action\'s declared parameters', () => {
  const [projected] = actionTools(composite(), [{
    action: 'get',
    suffix: 'get',
    description: 'Read one session.',
    fields: ['workspace', 'sessionId'],
    minRole: 'subagent',
  }])

  expect(projected?.parameters).toEqual({
    type: 'object',
    properties: {
      workspace: { type: 'string', description: 'workspace id' },
      sessionId: { type: 'string' },
    },
  })
})

test('executing a projection passes the fixed action to the composite', async () => {
  const [projected] = actionTools(composite(), [{
    action: 'prompt',
    suffix: 'prompt',
    description: 'Send text.',
    fields: ['workspace', 'text'],
    minRole: 'agent',
  }])

  expect(await projected?.execute({ workspace: 'ws-1', text: 'hi' }, exec)).toEqual({
    workspace: 'ws-1',
    text: 'hi',
    action: 'prompt',
  })
})

test('a non-object argument is forwarded without an action', async () => {
  const [projected] = actionTools(composite(), [{
    action: 'list',
    suffix: 'list',
    description: 'List sessions.',
    fields: ['workspace'],
    minRole: 'subagent',
  }])

  expect(await projected?.execute(null, exec)).toBeNull()
  expect(await projected?.execute('opaque', exec)).toBe('opaque')
})

test('a split that names an undeclared parameter is refused', () => {
  expect(() => actionTools(composite(), [{
    action: 'get',
    suffix: 'get',
    description: 'Read one session.',
    fields: ['workspace', 'missing'],
    minRole: 'subagent',
  }])).toThrow('workspace tool split: workspace_sessions declares no "missing" parameter')
})

test('a composite with no declared properties refuses every named parameter', () => {
  expect(() => actionTools(composite({}), [{
    action: 'list',
    suffix: 'list',
    description: 'List sessions.',
    fields: ['workspace'],
    minRole: 'subagent',
  }])).toThrow(/declares no "workspace" parameter/u)
})

test('every published split names a unique projection', () => {
  const tables = [WORKSPACE_SESSIONS_SPLITS, WORKSPACE_TASKS_SPLITS, WORKSPACE_MESSAGE_SPLITS, WORKSPACE_INTENTS_SPLITS]

  for (const splits of tables) {
    expect(new Set(splits.map(split => split.suffix)).size).toBe(splits.length)
    for (const split of splits) expect(split.suffix).toBe(split.action)
  }
})
