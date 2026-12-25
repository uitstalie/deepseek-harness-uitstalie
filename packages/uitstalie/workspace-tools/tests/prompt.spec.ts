/**
 * The two system-prompt sections the toolset contributes: the workspace
 * directory pointer (which depends only on the workspace count) and the static
 * routing rules.
 */
import { expect, test } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { WorkspaceId as brandWorkspaceId } from '@deepseek-ai/dsh-workspace'
import {
  WORKSPACE_DIRECTORY_SECTION_NAME,
  WORKSPACE_DIRECTORY_SECTION_ORDER,
  WORKSPACE_ROUTING_SECTION_NAME,
  WORKSPACE_ROUTING_SECTION_ORDER,
  workspaceDirectoryText,
  workspaceRoutingText,
} from '../src/prompt.ts'
import {
  WORKSPACE_DISPATCH_CONTEXT_GATE_PERCENT,
  WORKSPACE_SESSION_REUSE_TURN_LIMIT,
} from '../src/sessions.ts'
import { TestWorkspace, TestWorkspaceRegistry } from './harness.ts'

/** One context carrying the given registry, when the caller mounts one. */
function contextWith(registry?: TestWorkspaceRegistry): Context {
  const ctx = new Context()
  if (registry !== undefined) ctx.provide('workspaceRegistry', registry)
  return ctx
}

/** One registered workspace; the pointer reads only its presence. */
function workspace(id: string, title: string): TestWorkspace {
  return new TestWorkspace(brandWorkspaceId(id), `/fixtures/${id}`, title, [])
}

test('the section identities stay in their declared order', () => {
  expect(WORKSPACE_DIRECTORY_SECTION_NAME).toBe('workspace-directory')
  expect(WORKSPACE_ROUTING_SECTION_NAME).toBe('workspace-routing')
  expect(WORKSPACE_DIRECTORY_SECTION_ORDER).toBe(700)
  expect(WORKSPACE_ROUTING_SECTION_ORDER).toBe(701)
})

test('no mounted registry renders no pointer', () => {
  expect(workspaceDirectoryText(contextWith())).toBe('')
})

test('a registry with no workspace renders no pointer', () => {
  expect(workspaceDirectoryText(contextWith(new TestWorkspaceRegistry()))).toBe('')
})

test('the pointer names the workspace count and the action that lists them', () => {
  const registry = new TestWorkspaceRegistry()
  registry.add(workspace('ws-a', 'A'))
  const ctx = contextWith(registry)

  const one = workspaceDirectoryText(ctx)
  expect(one).toContain('1 registered workspace (')
  expect(one).toContain('a subdirectory is not a workspace')
  expect(one).toContain('`workspace_sessions_list_workspaces`')

  registry.add(workspace('ws-b', 'B'))
  expect(workspaceDirectoryText(ctx)).toContain('2 registered workspaces (')
})

test('the routing rules state the reply, question, and dispatch rules', () => {
  const text = workspaceRoutingText()

  expect(text).toContain('[workspace_message]')
  expect(text).toContain('Reply at most once per request')
  expect(text).toContain(`\`contextUsage.percent\` is ${String(WORKSPACE_DISPATCH_CONTEXT_GATE_PERCENT)}%`)
  expect(text).toContain('WORKSPACE_SESSION_CONTEXT_GATE')
  expect(text).toContain(`more than ${String(WORKSPACE_SESSION_REUSE_TURN_LIMIT)} turns`)
  expect(text).toContain('WORKSPACE_SESSION_TURN_LIMIT')
  expect(text).toContain('compacted first when idle and then reused')
  expect(text).toContain('wait for that turn to end')
  expect(text).toContain('do not use a queued message as a substitute for an interrupt')
  expect(text).toContain('`admitted` and `accepted` mean the host accepted the delivery, not that the target read it')
  expect(text).toContain('workspace_sessions_abort` cancels the running turn')
  expect(text).toContain('mode: "steer"')
  expect(text).toContain('neither the user nor an agent can retract or overwrite a steered input')
  expect(text).toContain('Only your own still-pending next-turn queued `workspace_message`')
  expect(text).toContain('steered messages, steer fallbacks, digest-merged messages, expired messages')
  expect(text).toContain('When the user does not name a workspace')
  expect(text).toContain('automatically recommend suitable existing workspace(s) or the option to create a new workspace')
  expect(text).toContain('show the candidates to the user and confirm before dispatching or creating')
  expect(text).toContain('never silently default to a workspace')
  for (const name of [
    'workspace_message_send', 'workspace_sessions_run', 'workspace_sessions_start', 'workspace_sessions_get',
    'workspace_sessions_stop', 'workspace_sessions_abort', 'workspace_message_edit', 'workspace_message_retract',
  ]) expect(text).toContain(`\`${name}\``)
  expect(text).not.toContain('workspace_message.send')
  expect(text).not.toContain('workspace_sessions get')
  expect(text).not.toContain('workspace_sessions.run')
})

test('the static supervision rules name the overview, explicit access, conflicts, receipts, delivery facts, and no polling', () => {
  const text = workspaceRoutingText()
  expect(text).toContain('`workspace_overview`')
  expect(text).toContain('explicit `access` of `"read"` or `"write"`')
  expect(text).toContain('`WORKSPACE_WRITE_RESERVED`')
  expect(text).toContain('do not start another writer')
  expect(text).toContain('executor receipt is evidence, not proof that overall delivery is complete')
  expect(text).toContain('commits pushed and a clean worktree')
  expect(text).toContain('delivery facts')
  expect(text).toContain('do not sleep or poll for messages')
  expect(text).toContain('expect no per-turn status injection')
})
