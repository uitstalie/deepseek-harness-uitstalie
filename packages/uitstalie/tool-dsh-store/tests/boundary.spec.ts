/**
 * Write-boundary enforcement: real generic file tools and raw filesystem calls
 * cannot mutate `.dsh/rules` or `.dsh/skills`, while reads, unrelated `.dsh`
 * files, and the domain tools keep working.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import Dafeiyu from '@deepseek-ai/dsh-dafeiyu'
import * as StoreAtom from '@deepseek-ai/dsh-store-atom'
import * as ToolFs from '@deepseek-ai/dsh-tool-fs'
import * as StrReplaceEditor from '@deepseek-ai/dsh-tool-str-replace-editor'
import {
  mountAgentLoopTestDependencies,
  mountAgentLoopTestHarness,
  provideWorkingDirectoryFixture,
  type AgentLoopTestHarness,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import * as Store from '../src/index.ts'

const signal = new AbortController().signal
let project: string
let contexts: Context[]
let callCounter = 0

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-store-boundary-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
})

async function mount(): Promise<{ ctx: Context; agent: Agent; harness: AgentLoopTestHarness }> {
  const ctx = new Context()
  contexts.push(ctx)
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(LocalFileSystem, { cwd: project })
  provideWorkingDirectoryFixture(ctx, project)
  const harness = await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(StoreAtom, {})
  await ctx.plugin(Dafeiyu, {})
  await ctx.plugin(Store, {})
  await ctx.plugin(ToolFs, {})
  await ctx.plugin(StrReplaceEditor, {})
  const agent = await harness.create(SessionId(`boundary-${++callCounter}`), {}, { cwd: project })
  return { ctx, agent, harness }
}

async function call(ctx: Context, agent: Agent, name: string, args: Record<string, unknown>): Promise<ToolExecutionResult> {
  const batch = await ctx.tools.execute({
    signal,
    calls: [{
      type: 'tool-call',
      id: ToolCallId(`boundary-call-${++callCounter}`),
      name,
      arguments: JSON.stringify(args),
    }],
    agent,
  })
  const result = batch.results[0]?.result
  if (result === undefined) throw new Error(`the ${name} tool settled no result`)
  return result
}

function text(result: { content: { type: string; text?: string }[] }): string {
  return result.content.filter(block => block.type === 'text').map(block => block.text).join('')
}

test('generic write, edit, apply_patch, and str_replace_editor cannot touch reserved namespaces', async () => {
  const { ctx, agent } = await mount()
  const rules = join(project, '.dsh', 'rules')
  const skills = join(project, '.dsh', 'skills')
  await mkdir(rules, { recursive: true })
  await mkdir(skills, { recursive: true })
  await writeFile(join(rules, 'existing.md'), 'Original rule text.')
  await writeFile(join(skills, 'existing.md'), '---\nname: existing\ndescription: Original.\n---\n')

  const write = await call(ctx, agent, 'write', { file_path: join(rules, 'new.md'), content: 'Rule text.' })
  expect(write.isError).toBe(true)
  expect(text(write)).toContain('manage_rules')
  await expect(stat(join(rules, 'new.md'))).rejects.toThrow()

  const edit = await call(ctx, agent, 'edit', {
    file_path: join(rules, 'existing.md'), old_string: 'Original', new_string: 'Changed',
  })
  expect(edit.isError).toBe(true)
  expect(text(edit)).toContain('manage_rules')
  expect(await readFile(join(rules, 'existing.md'), 'utf8')).toBe('Original rule text.')

  const addPatch = await call(ctx, agent, 'apply_patch', {
    input: '*** Begin Patch\n*** Add File: .dsh/skills/evil/SKILL.md\n+---\n+name: evil\n+description: Evil.\n+---\n*** End Patch\n',
  })
  expect(addPatch.isError).toBe(true)
  expect(text(addPatch)).toContain('manage_skills')
  await expect(stat(join(skills, 'evil', 'SKILL.md'))).rejects.toThrow()

  const deletePatch = await call(ctx, agent, 'apply_patch', {
    input: '*** Begin Patch\n*** Delete File: .dsh/rules/existing.md\n*** End Patch\n',
  })
  expect(deletePatch.isError).toBe(true)
  expect(await readFile(join(rules, 'existing.md'), 'utf8')).toBe('Original rule text.')

  const movePatch = await call(ctx, agent, 'apply_patch', {
    input: '*** Begin Patch\n*** Update File: .dsh/rules/existing.md\n*** Move to: .dsh/skills/moved.md\n@@\n-Original rule text.\n+Changed.\n*** End Patch\n',
  })
  expect(movePatch.isError).toBe(true)
  expect(await readFile(join(rules, 'existing.md'), 'utf8')).toBe('Original rule text.')
  await expect(stat(join(skills, 'moved.md'))).rejects.toThrow()

  const editor = await call(ctx, agent, 'str_replace_editor', {
    command: 'create', path: join(skills, 'evil.md'), file_text: '---\nname: evil\ndescription: Evil.\n---\n',
  })
  expect(editor.isError).toBe(true)
  expect(text(editor)).toContain('manage_skills')
  await expect(stat(join(skills, 'evil.md'))).rejects.toThrow()

  const editorReplace = await call(ctx, agent, 'str_replace_editor', {
    command: 'str_replace', path: join(rules, 'existing.md'), old_str: 'Original', new_str: 'Changed',
  })
  expect(editorReplace.isError).toBe(true)
  expect(await readFile(join(rules, 'existing.md'), 'utf8')).toBe('Original rule text.')
})

test('raw filesystem mutations and intent slots refuse reserved namespaces', async () => {
  const { ctx, agent } = await mount()
  const rules = join(project, '.dsh', 'rules')
  await mkdir(rules, { recursive: true })
  await writeFile(join(rules, 'existing.md'), 'Original rule text.')
  const target = await ctx.fs.resolve(join(rules, 'raw.md'))
  const existing = await ctx.fs.resolve(join(rules, 'existing.md'))

  await expect(ctx.fs.writeText(target, 'raw', { createMode: 0o644, expected: { kind: 'createIfAbsent' } })).rejects.toMatchObject({ code: 'FS_POLICY_DENIED' })
  await expect(ctx.fs.writeText(existing, 'raw', { createMode: 0o644, expected: { kind: 'replaceIfVersion', version: (await ctx.fs.stat(existing))?.version as never } }))
    .rejects.toMatchObject({ code: 'FS_POLICY_DENIED' })
  await expect(ctx.fs.editText(existing, { oldString: 'Original', newString: 'Changed', replaceAll: false }))
    .rejects.toMatchObject({ code: 'FS_POLICY_DENIED' })
  await expect(ctx.fs.patchText(existing, [])).rejects.toMatchObject({ code: 'FS_POLICY_DENIED' })
  await expect(ctx.fs.deleteFile(existing)).rejects.toMatchObject({ code: 'FS_POLICY_DENIED' })
  await expect(ctx.fs.remove(existing)).rejects.toMatchObject({ code: 'FS_POLICY_DENIED' })
  const destination = await ctx.fs.resolve(join(rules, 'moved.md'))
  await expect(ctx.fs.moveFile(existing, destination, {})).rejects.toMatchObject({ code: 'FS_POLICY_DENIED' })

  await expect((async () => await ctx.waterfall('fs/write-intent', target, agent, () => ({ kind: 'createIfAbsent' as const })))())
    .rejects.toMatchObject({ code: 'FS_POLICY_DENIED' })
  await expect((async () => await ctx.waterfall('fs/edit-intent', existing, agent, () => undefined))())
    .rejects.toMatchObject({ code: 'FS_POLICY_DENIED' })
  await expect((async () => await ctx.waterfall('fs/delete-intent', existing, agent, () => undefined))())
    .rejects.toMatchObject({ code: 'FS_POLICY_DENIED' })

  expect(await readFile(join(rules, 'existing.md'), 'utf8')).toBe('Original rule text.')
  await expect(stat(join(rules, 'raw.md'))).rejects.toThrow()
  await expect(stat(join(rules, 'moved.md'))).rejects.toThrow()
})

test('reads, unrelated .dsh files, project records, and manage_rules still work', async () => {
  const { ctx, agent } = await mount()
  const rules = join(project, '.dsh', 'rules')
  await mkdir(rules, { recursive: true })
  await writeFile(join(rules, 'existing.md'), 'Readable rule.')
  await mkdir(join(project, '.dsh'), { recursive: true })

  const read = await call(ctx, agent, 'read', { file_path: join(rules, 'existing.md') })
  expect(read.isError).toBe(false)
  expect(text(read)).toContain('Readable rule.')

  const unrelated = await call(ctx, agent, 'write', { file_path: join(project, '.dsh', 'notes.md'), content: 'Notes.' })
  expect(unrelated.isError).toBe(false)
  expect(await readFile(join(project, '.dsh', 'notes.md'), 'utf8')).toBe('Notes.')

  await ctx.dshStore.writeObserved(agent.session, 'memory/sessions/MEMORY.md', 'Memory.')
  expect(await readFile(join(project, '.dsh', 'memory', 'sessions', 'MEMORY.md'), 'utf8')).toBe('Memory.')
  await ctx.dshStore.writeObserved(agent.session, 'projects/terms.md', '<!-- terms.md is the workspace terminology source; one entry per line -->\n')
  expect(await readFile(join(project, '.dsh', 'projects', 'terms.md'), 'utf8')).toContain('terms.md is the workspace terminology source')

  const managed = await call(ctx, agent, 'manage_rules', {
    action: 'write', path: 'rules/managed.md', text: 'Managed rule.', expect: 'create',
  })
  expect(managed.isError, text(managed)).toBe(false)
  expect(await readFile(join(rules, 'managed.md'), 'utf8')).toBe('Managed rule.')
})
