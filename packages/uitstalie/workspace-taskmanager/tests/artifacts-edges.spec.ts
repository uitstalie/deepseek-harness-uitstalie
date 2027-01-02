/**
 * Edge cases of `workspace_artifacts`: the publish and reference refusals, the
 * version-scoped request/grant flow across workspaces, every resolution status,
 * the list filters and paging, the size bounds, and the model-facing render.
 *
 * The composition specs cover the ordinary publish/list/resolve path; these
 * cases pin the refusals, the cross-workspace handshake, and the render
 * branches a status or an attachment reaches.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { ARTIFACT_PUBLISH_MAX_BYTES, validateDshArtifactPath } from '../src/artifacts.ts'
import { grantPath } from '../src/store.ts'
import {
  callTool,
  createRoot,
  mountWorkspaceTools,
  objectValue,
  registerWorkspace,
  seedRecord,
  textOf,
  valueOf,
} from './harness.ts'
import type { TestWorkspace, WorkspaceToolsHarness } from './harness.ts'

const AT = '2026-12-14T00:00:00.000Z'

let contexts: Context[]
let mounted: WorkspaceToolsHarness
let home: string
let project: string
let other: string
let workspace: TestWorkspace
let elsewhere: TestWorkspace
let caller: Agent
let superAgent: Agent

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-artifacts-edges-'))
  other = await mkdtemp(join(tmpdir(), 'dsh-artifacts-edges-other-'))
  home = await mkdtemp(join(tmpdir(), 'dsh-artifacts-edges-home-'))
  await mkdir(join(project, '.git'), { recursive: true })
  await mkdir(join(other, '.git'), { recursive: true })
  contexts = []
  const ctx = new Context()
  contexts.push(ctx)
  mounted = await mountWorkspaceTools(ctx, home)
  workspace = await registerWorkspace(mounted.registry, project, 'artifacts-edges')
  elsewhere = await registerWorkspace(mounted.registry, other, 'artifacts-edges-other')
  caller = await createRoot(mounted, 'artifacts-edges-caller', project)
  superAgent = await createRoot(mounted, 'artifacts-edges-super', project, 'super')
  await workspace.attachSession(caller.session.id)
  await workspace.attachSession(superAgent.session.id)
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
  await rm(other, { recursive: true, force: true })
  await rm(home, { recursive: true, force: true })
})

/**
 * Call the artifacts tool as one agent.
 * @param agent - calling agent.
 * @param args - tool arguments.
 * @returns the tool result.
 */
async function artifacts(agent: Agent, args: Record<string, unknown>) {
  return await callTool(mounted.ctx, agent, 'workspace_artifacts', args)
}

/**
 * Call the tasks tool as one agent.
 * @param agent - calling agent.
 * @param args - tool arguments.
 * @returns the tool result.
 */
async function tasks(agent: Agent, args: Record<string, unknown>) {
  return await callTool(mounted.ctx, agent, 'workspace_tasks', args)
}

/**
 * Write one artifact record directly, bypassing publish.
 * @param target - workspace that owns the record.
 * @param artifactId - artifact identity.
 * @param path - recorded workspace-relative path.
 * @returns the recorded `sha256`.
 */
async function seedArtifact(target: TestWorkspace, artifactId: string, path: string): Promise<string> {
  const sha256 = 'a'.repeat(64)
  await seedRecord(mounted, `workspaces/${String(target.id)}/artifacts/${artifactId}.json`, {
    artifactId,
    workspaceId: String(target.id),
    versions: [{
      artifactId,
      workspaceId: String(target.id),
      path,
      sha256,
      size: 3,
      version: 1,
      kind: 'report',
      sessionId: String(caller.session.id),
      createdAt: AT,
    }],
  })
  return sha256
}

/**
 * Seed one message record the reference action can attach to.
 * @param messageId - message identity.
 */
async function seedMessage(messageId: string): Promise<void> {
  await seedRecord(mounted, `workspaces/${String(workspace.id)}/messages/${messageId}.json`, {
    messageId,
    workspaceId: String(workspace.id),
    targetSessionId: String(caller.session.id),
    sourceSessionId: String(caller.session.id),
    text: 'a message the artifact attaches to',
    kind: 'message',
    priority: 'normal',
    references: [],
    requestId: `request-${messageId}`,
    status: 'queued',
    createdAt: AT,
    receipts: [],
  })
}

/**
 * Publish one file in the caller's workspace.
 * @param path - workspace-relative path.
 * @param kind - artifact kind.
 * @param extra - additional publish arguments.
 * @returns the published artifact view.
 */
async function publish(path: string, kind: string, extra: Record<string, unknown> = {}) {
  const result = await artifacts(caller, {
    action: 'publish', workspace: String(workspace.id), path, kind, ...extra,
  })
  expect(result.isError, textOf(result)).toBe(false)
  return objectValue<{ artifact: { artifactId: string; version: number; path: string } }>(valueOf(result)).artifact
}

test('publish names a missing path, kind, file, or task and refuses a path outside the workspace', async () => {
  const noPath = await artifacts(caller, { action: 'publish', workspace: String(workspace.id), kind: 'report' })
  expect(noPath.isError).toBe(true)
  expect(textOf(noPath)).toContain('requires path')

  const noKind = await artifacts(caller, { action: 'publish', workspace: String(workspace.id), path: 'report.md' })
  expect(noKind.isError).toBe(true)
  expect(textOf(noKind)).toContain('requires kind')

  const absolute = await artifacts(caller, {
    action: 'publish', workspace: String(workspace.id), path: '/absolute/report.md', kind: 'report',
  })
  expect(absolute.isError).toBe(true)
  expect(textOf(absolute)).toContain('is absolute')

  const absent = await artifacts(caller, {
    action: 'publish', workspace: String(workspace.id), path: 'missing.md', kind: 'report',
  })
  expect(absent.isError).toBe(true)
  expect(textOf(absent)).toContain('does not exist in workspace')

  await mkdir(join(project, 'reports'), { recursive: true })
  const directory = await artifacts(caller, {
    action: 'publish', workspace: String(workspace.id), path: 'reports', kind: 'report',
  })
  expect(directory.isError).toBe(true)
  expect(textOf(directory)).toContain('is not a regular file')

  const outside = await artifacts(caller, {
    action: 'publish', workspace: String(workspace.id), path: '../escape.md', kind: 'report',
  })
  expect(outside.isError).toBe(true)
  expect(textOf(outside)).toContain('resolves outside workspace')

  await writeFile(join(project, 'reports', 'a.md'), 'aaa')
  const noTask = await artifacts(caller, {
    action: 'publish',
    workspace: String(workspace.id),
    path: 'reports/a.md',
    kind: 'report',
    taskId: 'task-missing',
  })
  expect(noTask.isError).toBe(true)
  expect(textOf(noTask)).toContain('holds no task')
})

test('a .dsh publish path needs the store, names a file, and refuses managed memory', async () => {
  const bare = new Context()
  contexts.push(bare)
  expect(() => validateDshArtifactPath(bare, '.dsh/notes/x.md')).toThrow('has no .dsh store')

  // A store without path helpers is no store for this check.
  const partial = new Context()
  contexts.push(partial)
  partial.provide('dshStore' as never, {} as never)
  expect(() => validateDshArtifactPath(partial, '.dsh/notes/x.md')).toThrow('has no .dsh store')

  const root = await artifacts(caller, {
    action: 'publish', workspace: String(workspace.id), path: '.dsh', kind: 'report',
  })
  expect(root.isError).toBe(true)
  expect(textOf(root)).toContain('names the .dsh directory')

  const memory = await artifacts(caller, {
    action: 'publish', workspace: String(workspace.id), path: '.dsh/memory/notes.md', kind: 'report',
  })
  expect(memory.isError).toBe(true)
  expect(textOf(memory)).toContain('is managed memory')

  // Outside `.dsh` the path keeps its workspace-relative form with `/` separators.
  expect(validateDshArtifactPath(mounted.ctx, '.\\reports\\a.md')).toBe('reports/a.md')
})

test('publish records a reference, renders it, and list filters and pages by path', async () => {
  await mkdir(join(project, 'reports'), { recursive: true })
  await mkdir(join(project, 'notes'), { recursive: true })
  await writeFile(join(project, 'reports', 'a.md'), 'aaa')
  await writeFile(join(project, 'notes', 'b.md'), 'bb')

  const created = await tasks(caller, {
    action: 'create', workspace: String(workspace.id), requestId: 'artifact-task', goal: 'Publish for this task',
  })
  expect(created.isError, textOf(created)).toBe(false)
  const taskId = objectValue<{ taskId: string }>(valueOf(created)).taskId

  const report = await publish('reports/a.md', 'report', { taskId, summary: 'the report' })
  expect(report.path).toBe('reports/a.md')
  const rendered = await artifacts(caller, {
    action: 'publish', workspace: String(workspace.id), path: 'reports/a.md', kind: 'report', taskId, summary: 'the report',
  })
  expect(textOf(rendered)).toContain('reports/a.md · report')

  // The same file under another kind is another artifact at the same path.
  await publish('reports/a.md', 'note')
  await publish('notes/b.md', 'doc')

  const firstPage = await artifacts(caller, { action: 'list', workspace: String(workspace.id), limit: 2 })
  expect(firstPage.isError, textOf(firstPage)).toBe(false)
  const page = valueOf(firstPage) as { items?: unknown[]; nextCursor?: string }
  expect(page.items).toHaveLength(2)
  expect(page.nextCursor).toBe('2')
  expect(textOf(firstPage)).toContain('more artifacts: pass cursor 2')

  const secondPage = await artifacts(caller, {
    action: 'list', workspace: String(workspace.id), limit: 2, cursor: page.nextCursor,
  })
  expect(valueOf(secondPage)).toMatchObject({ items: [expect.objectContaining({ path: 'reports/a.md' })] })

  const byTask = await artifacts(caller, { action: 'list', workspace: String(workspace.id), taskId })
  expect(objectValue<{ items: { artifactId: string }[] }>(valueOf(byTask)).items.map(item => item.artifactId))
    .toEqual([report.artifactId])
  expect(textOf(byTask)).toContain('task ')

  const byKind = await artifacts(caller, { action: 'list', workspace: String(workspace.id), kind: 'doc' })
  expect(objectValue<{ items: { path: string }[] }>(valueOf(byKind)).items.map(item => item.path)).toEqual(['notes/b.md'])

  const byPrefix = await artifacts(caller, {
    action: 'list', workspace: String(workspace.id), pathPrefix: 'reports/',
  })
  expect(objectValue<{ items: { path: string }[] }>(valueOf(byPrefix)).items).toHaveLength(2)

  const bySession = await artifacts(caller, {
    action: 'list', workspace: String(workspace.id), sessionId: String(caller.session.id),
  })
  expect(objectValue<{ items: unknown[] }>(valueOf(bySession)).items).toHaveLength(3)

  const none = await artifacts(caller, {
    action: 'list', workspace: String(workspace.id), sessionId: 'some-other-session',
  })
  expect(valueOf(none)).toMatchObject({ items: [] })
  expect(textOf(none)).toContain('No artifacts in workspace')
})

test('reference attaches a citation to a message and a task once and refuses missing targets', async () => {
  await mkdir(join(project, 'reports'), { recursive: true })
  await writeFile(join(project, 'reports', 'a.md'), 'aaa')
  const published = await publish('reports/a.md', 'report')

  const noId = await artifacts(caller, { action: 'reference', workspace: String(workspace.id), messageId: 'm1' })
  expect(noId.isError).toBe(true)
  expect(textOf(noId)).toContain('requires artifactId')

  const missingArtifact = await artifacts(caller, {
    action: 'reference', workspace: String(workspace.id), artifactId: 'artifact-missing',
  })
  expect(missingArtifact.isError).toBe(true)
  expect(textOf(missingArtifact)).toContain('holds no artifact "artifact-missing"')

  const missingVersion = await artifacts(caller, {
    action: 'reference', workspace: String(workspace.id), artifactId: published.artifactId, version: 9,
  })
  expect(missingVersion.isError).toBe(true)
  expect(textOf(missingVersion)).toContain('version 9')

  await seedMessage('message-1')
  const missingMessage = await artifacts(caller, {
    action: 'reference', workspace: String(workspace.id), artifactId: published.artifactId, messageId: 'message-missing',
  })
  expect(missingMessage.isError).toBe(true)
  expect(textOf(missingMessage)).toContain('holds no message')

  const missingTask = await artifacts(caller, {
    action: 'reference', workspace: String(workspace.id), artifactId: published.artifactId, taskId: 'task-missing',
  })
  expect(missingTask.isError).toBe(true)
  expect(textOf(missingTask)).toContain('holds no task')

  const created = await tasks(caller, {
    action: 'create', workspace: String(workspace.id), requestId: 'reference-task', goal: 'Cite the artifact',
  })
  const taskId = objectValue<{ taskId: string }>(valueOf(created)).taskId

  const attached = await artifacts(caller, {
    action: 'reference',
    workspace: String(workspace.id),
    artifactId: published.artifactId,
    messageId: 'message-1',
    taskId,
  })
  expect(attached.isError, textOf(attached)).toBe(false)
  expect(valueOf(attached)).toMatchObject({ attachedTo: { messageId: 'message-1', taskId } })
  expect(textOf(attached)).toContain('attached to message message-1 and task')

  // Repeating the reference is a no-op on both the message and the task.
  const repeated = await artifacts(caller, {
    action: 'reference',
    workspace: String(workspace.id),
    artifactId: published.artifactId,
    messageId: 'message-1',
    taskId,
  })
  expect(repeated.isError, textOf(repeated)).toBe(false)
  const message = await mounted.ctx.dshStore.readFile(
    undefined, `workspaces/${String(workspace.id)}/messages/message-1.json`, { scope: 'global' },
  )
  const storedMessage = JSON.parse(message.text ?? '{}') as { references?: readonly unknown[] }
  expect(storedMessage.references).toHaveLength(1)

  // A reference with no target reports no attachment.
  const untargeted = await artifacts(caller, {
    action: 'reference', workspace: String(workspace.id), artifactId: published.artifactId,
  })
  expect(untargeted.isError, textOf(untargeted)).toBe(false)
  expect(valueOf(untargeted)).not.toHaveProperty('attachedTo')
  expect(textOf(untargeted)).toContain(published.artifactId)

  // A message-only and a task-only attachment each render their own target.
  await seedMessage('message-2')
  const messageOnly = await artifacts(caller, {
    action: 'reference', workspace: String(workspace.id), artifactId: published.artifactId, messageId: 'message-2',
  })
  expect(textOf(messageOnly)).toContain('attached to message message-2')
  const taskOnly = await artifacts(caller, {
    action: 'reference', workspace: String(workspace.id), artifactId: published.artifactId, taskId,
  })
  expect(textOf(taskOnly)).toContain(`attached to task ${taskId}`)
})

test('a request across workspaces waits for a grant, honours denial, expiry, and a matching hash', async () => {
  await mkdir(join(other, 'out'), { recursive: true })
  await writeFile(join(other, 'out', 'r.md'), 'rr')
  const publishedResult = await artifacts(superAgent, {
    action: 'publish', workspace: String(elsewhere.id), path: 'out/r.md', kind: 'report',
  })
  expect(publishedResult.isError, textOf(publishedResult)).toBe(false)
  const published = objectValue<{ artifact: { artifactId: string } }>(valueOf(publishedResult)).artifact

  const pending = await artifacts(caller, {
    action: 'request', workspace: String(elsewhere.id), artifactId: published.artifactId,
  })
  expect(pending.isError, textOf(pending)).toBe(false)
  expect(valueOf(pending)).toMatchObject({ resolution: { status: 'pending' } })
  expect(textOf(pending)).toContain('pending')

  // A repeated request from the same Session keeps the one pending row and names the requester role.
  const repeated = await artifacts(caller, {
    action: 'request', workspace: String(elsewhere.id), artifactId: published.artifactId,
  })
  expect(valueOf(repeated)).toMatchObject({ resolution: { status: 'pending' } })

  const listed = await artifacts(caller, { action: 'requests', workspace: String(elsewhere.id) })
  expect(listed.isError, textOf(listed)).toBe(false)
  expect(objectValue<{ requests: { requestId: string; requesterRole?: string }[] }>(valueOf(listed)).requests)
    .toEqual([expect.objectContaining({ requesterRole: 'agent' })])
  expect(textOf(listed)).toContain('(agent)')

  // A pending request stored without a role renders without the role suffix.
  await seedRecord(mounted, `workspaces/${String(elsewhere.id)}/requests/request-unroled.json`, {
    requestId: 'request-unroled',
    workspaceId: String(elsewhere.id),
    artifactId: published.artifactId,
    version: 1,
    sha256: 'b'.repeat(64),
    requesterSessionId: 'session-unroled',
    requestedAt: AT,
    status: 'pending',
  })
  const unroled = await artifacts(caller, { action: 'requests', workspace: String(elsewhere.id) })
  expect(textOf(unroled)).toContain('session-unroled')

  const noId = await artifacts(caller, { action: 'request', workspace: String(elsewhere.id) })
  expect(noId.isError).toBe(true)
  expect(textOf(noId)).toContain('requires artifactId')

  const noVersion = await artifacts(caller, {
    action: 'request', workspace: String(elsewhere.id), artifactId: published.artifactId, version: 9,
  })
  expect(noVersion.isError).toBe(true)
  expect(textOf(noVersion)).toContain('has no recorded version 9')

  const deniedGrant = await artifacts(superAgent, {
    action: 'grant', workspace: String(elsewhere.id), artifactId: published.artifactId, decision: 'denied',
  })
  expect(deniedGrant.isError, textOf(deniedGrant)).toBe(false)
  expect(valueOf(deniedGrant)).toMatchObject({ grant: { status: 'denied' } })
  expect(textOf(deniedGrant)).toContain('Denied')
  const denied = await artifacts(caller, {
    action: 'request', workspace: String(elsewhere.id), artifactId: published.artifactId,
  })
  expect(valueOf(denied)).toMatchObject({ resolution: { status: 'denied' } })
  expect(textOf(denied)).toContain('denied: the path leaves the workspace or is not a regular file')

  const grant = await artifacts(superAgent, {
    action: 'grant',
    workspace: String(elsewhere.id),
    artifactId: published.artifactId,
    decision: 'granted',
    expiresInSeconds: 60,
  })
  expect(grant.isError, textOf(grant)).toBe(false)
  expect(valueOf(grant)).toMatchObject({ grant: { status: 'granted' } })
  expect(textOf(grant)).toContain('Granted')
  expect(textOf(grant)).toContain('expires')

  const resolved = await artifacts(caller, {
    action: 'request', workspace: String(elsewhere.id), artifactId: published.artifactId,
  })
  expect(valueOf(resolved)).toMatchObject({ resolution: { status: 'ok' } })
  expect(textOf(resolved)).toContain('the file matches the recorded version')

  // A grant whose hash no longer matches the version does not authorize the read.
  await seedRecord(mounted, grantPath(String(elsewhere.id), published.artifactId, 1), {
    artifactId: published.artifactId,
    workspaceId: String(elsewhere.id),
    version: 1,
    sha256: 'c'.repeat(64),
    status: 'granted',
    decidedBy: String(superAgent.session.id),
    decidedAt: AT,
  })
  const mismatched = await artifacts(caller, {
    action: 'request', workspace: String(elsewhere.id), artifactId: published.artifactId,
  })
  expect(valueOf(mismatched)).toMatchObject({ resolution: { status: 'pending' } })

  // A grant that timed out is reported expired and the request is queued again.
  await seedRecord(mounted, grantPath(String(elsewhere.id), published.artifactId, 1), {
    artifactId: published.artifactId,
    workspaceId: String(elsewhere.id),
    version: 1,
    sha256: objectValue<{ resolution: { sha256: string } }>(valueOf(resolved)).resolution.sha256,
    status: 'granted',
    decidedBy: String(superAgent.session.id),
    decidedAt: AT,
    expiresAt: '2000-01-01T00:00:00.000Z',
  })
  const expired = await artifacts(caller, {
    action: 'request', workspace: String(elsewhere.id), artifactId: published.artifactId,
  })
  expect(valueOf(expired)).toMatchObject({ resolution: { status: 'expired' } })
  expect(textOf(expired)).toContain('the access grant expired')
})

test('grant refuses a cross-workspace caller, an invalid decision, and a short lifetime', async () => {
  await mkdir(join(project, 'reports'), { recursive: true })
  await writeFile(join(project, 'reports', 'a.md'), 'aaa')
  const published = await publish('reports/a.md', 'report')

  const crossDenied = await artifacts(caller, {
    action: 'grant', workspace: String(elsewhere.id), artifactId: published.artifactId, decision: 'granted',
  })
  expect(crossDenied.isError).toBe(true)
  expect(textOf(crossDenied)).toContain('requires the super agent')

  const noId = await artifacts(superAgent, {
    action: 'grant', workspace: String(workspace.id), decision: 'granted',
  })
  expect(noId.isError).toBe(true)
  expect(textOf(noId)).toContain('requires artifactId')

  const noDecision = await artifacts(superAgent, {
    action: 'grant', workspace: String(workspace.id), artifactId: published.artifactId,
  })
  expect(noDecision.isError).toBe(true)
  expect(textOf(noDecision)).toContain('decision "granted" or "denied"')

  const shortLifetime = await artifacts(superAgent, {
    action: 'grant',
    workspace: String(workspace.id),
    artifactId: published.artifactId,
    decision: 'granted',
    expiresInSeconds: 30,
  })
  expect(shortLifetime.isError).toBe(true)
  expect(textOf(shortLifetime)).toContain('at least 60 seconds')

  const missingArtifact = await artifacts(superAgent, {
    action: 'grant', workspace: String(workspace.id), artifactId: 'artifact-missing', decision: 'granted',
  })
  expect(missingArtifact.isError).toBe(true)
  expect(textOf(missingArtifact)).toContain('holds no artifact')

  const missingVersion = await artifacts(superAgent, {
    action: 'grant', workspace: String(workspace.id), artifactId: published.artifactId, version: 9, decision: 'granted',
  })
  expect(missingVersion.isError).toBe(true)
  expect(textOf(missingVersion)).toContain('has no recorded version 9')

  // A second grant rewrites the one stored for the same version.
  const first = await artifacts(superAgent, {
    action: 'grant', workspace: String(workspace.id), artifactId: published.artifactId, decision: 'granted',
  })
  expect(first.isError, textOf(first)).toBe(false)
  const second = await artifacts(superAgent, {
    action: 'grant', workspace: String(workspace.id), artifactId: published.artifactId, decision: 'denied',
  })
  expect(second.isError, textOf(second)).toBe(false)
  expect(valueOf(second)).toMatchObject({ grant: { status: 'denied' } })
})

test('resolve reports ok, changed, missing, denied, and refuses a missing artifact or version', async () => {
  const noId = await artifacts(caller, { action: 'resolve', workspace: String(workspace.id) })
  expect(noId.isError).toBe(true)
  expect(textOf(noId)).toContain('requires artifactId')

  const missingArtifact = await artifacts(caller, {
    action: 'resolve', workspace: String(workspace.id), artifactId: 'artifact-missing',
  })
  expect(missingArtifact.isError).toBe(true)
  expect(textOf(missingArtifact)).toContain('holds no artifact')

  await mkdir(join(project, 'reports'), { recursive: true })
  await mkdir(join(project, 'folder'), { recursive: true })
  const file = join(project, 'reports', 'a.md')
  await writeFile(file, 'aaa')
  const published = await publish('reports/a.md', 'report')

  const missingVersion = await artifacts(caller, {
    action: 'resolve', workspace: String(workspace.id), artifactId: published.artifactId, version: 9,
  })
  expect(missingVersion.isError).toBe(true)
  expect(textOf(missingVersion)).toContain('has no recorded version 9')

  const ok = await artifacts(caller, {
    action: 'resolve', workspace: String(workspace.id), artifactId: published.artifactId,
  })
  expect(valueOf(ok)).toMatchObject({ resolution: { status: 'ok' } })
  expect(textOf(ok)).toContain('the file matches the recorded version')

  await writeFile(file, 'changed bytes')
  const changed = await artifacts(caller, {
    action: 'resolve', workspace: String(workspace.id), artifactId: published.artifactId,
  })
  expect(valueOf(changed)).toMatchObject({ resolution: { status: 'changed' } })
  expect(textOf(changed)).toContain('its hash differs from the recorded version')

  await rm(file)
  const missing = await artifacts(caller, {
    action: 'resolve', workspace: String(workspace.id), artifactId: published.artifactId,
  })
  expect(valueOf(missing)).toMatchObject({ resolution: { status: 'missing' } })
  expect(textOf(missing)).toContain('the file no longer exists')

  // A recorded path that leaves the workspace and one that is a directory are both denied.
  await seedArtifact(workspace, 'artifact-outside', '../outside.md')
  const outside = await artifacts(caller, {
    action: 'resolve', workspace: String(workspace.id), artifactId: 'artifact-outside',
  })
  expect(valueOf(outside)).toMatchObject({ resolution: { status: 'denied' } })
  expect(textOf(outside)).toContain('denied:')

  await seedArtifact(workspace, 'artifact-directory', 'folder')
  const directory = await artifacts(caller, {
    action: 'resolve', workspace: String(workspace.id), artifactId: 'artifact-directory',
  })
  expect(valueOf(directory)).toMatchObject({ resolution: { status: 'denied' } })
})

test('publish and resolve refuse a file past their byte bound', async () => {
  await mkdir(join(project, 'big'), { recursive: true })
  const large = join(project, 'big', 'large.bin')
  await writeFile(large, '')
  await truncate(large, ARTIFACT_PUBLISH_MAX_BYTES + 1)

  const published = await artifacts(caller, {
    action: 'publish', workspace: String(workspace.id), path: 'big/large.bin', kind: 'report',
  })
  expect(published.isError).toBe(true)
  expect(textOf(published)).toContain('publish bound')

  await seedArtifact(workspace, 'artifact-large', 'big/large.bin')
  const resolved = await artifacts(caller, {
    action: 'resolve', workspace: String(workspace.id), artifactId: 'artifact-large',
  })
  expect(resolved.isError).toBe(true)
  expect(textOf(resolved)).toContain('resolve bound')
})
