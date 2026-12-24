/**
 * Domain store tools: `manage_rules` and `manage_skills`, their generic
 * contribution registrations, namespace validation, and namespace isolation.
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import { SandboxPolicyService } from '@deepseek-ai/dsh-sandbox-policy'
import { SessionId } from '@deepseek-ai/dsh-session'
import { type Agent } from '@deepseek-ai/dsh-agent'
import Dafeiyu from '@deepseek-ai/dsh-dafeiyu'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import {
  mountAgentLoopTestDependencies,
  mountAgentLoopTestHarness,
  type AgentLoopTestHarness,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import * as Store from '../src/index.ts'
import { renderRulesValue } from '../src/rules.ts'
import { renderSkillsValue, skillFrontmatterName } from '../src/skills.ts'
import * as StoreAtom from '@deepseek-ai/dsh-store-atom'

const signal = new AbortController().signal

let project: string
let contexts: Context[]
let callCounter = 0

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-store-domain-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
})

/** Mount the store plugin with optional legacy organizer configuration and one agent. */
async function mount(
  options: {
    readonly capabilities?: Record<string, { readonly enabled: boolean }>
    readonly mode?: 'read-only' | 'workspace-write'
    readonly beforeAgent?: (ctx: Context) => void
  } = {},
): Promise<{
  ctx: Context
  agent: Agent
  fiber: Awaited<ReturnType<Context['plugin']>>
  harness: AgentLoopTestHarness
}> {
  const ctx = new Context()
  contexts.push(ctx)
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(LocalFileSystem, { cwd: project })
  if (options.mode !== undefined) await ctx.plugin(SandboxPolicyService, { mode: options.mode, workspaceRoot: project })
  const harness: AgentLoopTestHarness = await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(StoreAtom, {})
  await ctx.plugin(Dafeiyu, options.capabilities === undefined ? {} : { capabilities: options.capabilities })
  const fiber = await ctx.plugin(Store)
  options.beforeAgent?.(ctx)
  const agent = await harness.create(SessionId(`domain-${++callCounter}`), {}, { cwd: project })
  return { ctx, agent, fiber, harness }
}

/** Invoke one registered tool through the real tool runtime. */
async function call(ctx: Context, agent: Agent, name: string, args: Record<string, unknown>): Promise<ToolExecutionResult> {
  const batch = await ctx.tools.execute({
    signal,
    calls: [{
      type: 'tool-call',
      id: ToolCallId(`call-${++callCounter}`),
      name,
      arguments: JSON.stringify(args),
    }],
    agent,
  })
  const result = batch.results[0]?.result
  if (result === undefined) throw new Error(`the ${name} tool settled no result`)
  return result
}

/** Text blocks of one tool result. */
function text(result: { content: { type: string; text?: string }[] }): string {
  return result.content.filter(block => block.type === 'text').map(block => block.text).join('')
}

test('the plugin row registers its three domain contributions and exposes no generic store tool', async () => {
  const { ctx, agent } = await mount()
  const statuses = ctx.dafeiyu.status()
  expect(statuses.map(entry => [entry.id, entry.state]).sort()).toEqual([
    ['store.index', 'active'],
    ['store.rules', 'active'],
    ['store.skills', 'active'],
  ])
  expect(statuses.some(entry => entry.id === 'store')).toBe(false)
  expect(ctx.tools.schemas(agent).map(schema => schema.name).sort()).toEqual(['manage_rules', 'manage_skills', 'workspace_index'])
})

test('legacy dafeiyu capability configuration is reported as stale and does not disable a domain tool', async () => {
  const { ctx, agent } = await mount({
    capabilities: { store: { enabled: true }, 'store.index': { enabled: false } },
  })
  expect(ctx.tools.schemas(agent).map(schema => schema.name).sort()).toEqual(['manage_rules', 'manage_skills', 'workspace_index'])
  expect(ctx.tools.get('tool-dsh-store', agent)).toBeUndefined()
  expect(ctx.dafeiyu.status().map(entry => entry.id).sort()).toEqual(['store.index', 'store.rules', 'store.skills'])
  expect(ctx.dafeiyu.legacyConfig()).toEqual(['capabilities.store', 'capabilities.store.index'])
})

test('unloading and reloading the tool-dsh-store row withdraws and restores all three domain tools', async () => {
  const { ctx, agent, fiber, harness } = await mount()
  expect(ctx.tools.schemas(agent).map(schema => schema.name).sort())
    .toEqual(['manage_rules', 'manage_skills', 'workspace_index'])

  await fiber.dispose()
  expect(ctx.dafeiyu.status()).toEqual([])
  expect(ctx.tools.schemas(agent).map(schema => schema.name).sort()).toEqual([])

  await ctx.plugin(Store)
  await vi.waitFor(() => {
    expect(ctx.dafeiyu.status().map(entry => entry.state).sort()).toEqual(['active', 'active', 'active'])
  })
  const restored = await harness.create(SessionId(`domain-restored-${++callCounter}`), {}, { cwd: project })
  expect(ctx.tools.schemas(restored).map(schema => schema.name).sort())
    .toEqual(['manage_rules', 'manage_skills', 'workspace_index'])
})

test('domain tools refuse writes outside their own namespace', async () => {
  const { ctx, agent } = await mount()
  const crossRule = await call(ctx, agent, 'manage_rules', {
    action: 'write',
    path: 'skills/review.md',
    text: '---\nname: review\ndescription: Review a diff.\n---\n',
    expect: 'create',
  })
  expect(crossRule.isError).toBe(true)
  expect(text(crossRule)).toContain('path must name a rules entry')

  const crossSkill = await call(ctx, agent, 'manage_skills', {
    action: 'write', path: 'rules/api.md', text: 'Always document public APIs.', expect: 'create',
  })
  expect(crossSkill.isError).toBe(true)
  expect(text(crossSkill)).toContain('path must name a skills entry')

  for (const name of ['manage_rules', 'manage_skills']) {
    const memory = await call(ctx, agent, name, {
      action: 'write', path: 'memory/MEMORY.md', text: 'text', expect: 'create',
    })
    expect(memory.isError).toBe(true)
    expect(text(memory)).toContain('path must name a')
  }

  await expect(stat(join(project, '.dsh', 'skills', 'review.md'))).rejects.toThrow()
  await expect(stat(join(project, '.dsh', 'rules', 'api.md'))).rejects.toThrow()
  await expect(stat(join(project, '.dsh', 'memory'))).rejects.toThrow()
})

test('manage_rules lists, creates, reads, replaces, and deletes rules', async () => {
  const { ctx, agent } = await mount()
  expect(text(await call(ctx, agent, 'manage_rules', { action: 'list' }))).toBe('No rules found under .dsh/rules/.')

  const created = await call(ctx, agent, 'manage_rules', {
    action: 'write', path: 'rules/api.md', text: 'Always document public APIs.', expect: 'create',
  })
  expect(created.isError, text(created)).toBe(false)
  expect(text(created)).toBe('Created file .dsh/rules/api.md.')
  expect(await readFile(join(project, '.dsh', 'rules', 'api.md'), 'utf8')).toBe('Always document public APIs.')

  const listed = await call(ctx, agent, 'manage_rules', { action: 'list' })
  expect(text(listed)).toContain('Rules (1):')
  expect(text(listed)).toContain('- .dsh/rules/api.md (28 bytes)')

  const read = await call(ctx, agent, 'manage_rules', { action: 'read', path: 'rules/api.md' })
  expect(text(read)).toBe('.dsh/rules/api.md:\nAlways document public APIs.')
  const missing = await call(ctx, agent, 'manage_rules', { action: 'read', path: 'rules/absent.md' })
  expect(text(missing)).toBe('Not found: .dsh/rules/absent.md.')

  const replaced = await call(ctx, agent, 'manage_rules', {
    action: 'write', path: 'rules/api.md', text: 'Document the changed API.', expect: 'replace',
  })
  expect(replaced.isError, text(replaced)).toBe(false)
  expect(text(replaced)).toBe('Replaced file .dsh/rules/api.md.')
  expect(await readFile(join(project, '.dsh', 'rules', 'api.md'), 'utf8')).toBe('Document the changed API.')

  const deleted = await call(ctx, agent, 'manage_rules', { action: 'delete', path: 'rules/api.md' })
  expect(text(deleted)).toBe('Deleted file .dsh/rules/api.md.')
  await expect(stat(join(project, '.dsh', 'rules', 'api.md'))).rejects.toThrow()
  const deletedAgain = await call(ctx, agent, 'manage_rules', { action: 'delete', path: 'rules/api.md' })
  expect(deletedAgain.isError).toBe(true)
  expect(text(deletedAgain)).toContain('not found: .dsh/rules/api.md')
})

test('manage_rules refuses invalid paths, missing arguments, and wrong write intent', async () => {
  const { ctx, agent } = await mount()
  const outside = await call(ctx, agent, 'manage_rules', { action: 'read', path: 'skills/review.md' })
  expect(outside.isError).toBe(true)
  expect(text(outside)).toContain('path must name a rules entry')
  const root = await call(ctx, agent, 'manage_rules', { action: 'read', path: 'rules' })
  expect(root.isError).toBe(true)
  expect(text(root)).toContain('path must name a rules entry')
  const noPath = await call(ctx, agent, 'manage_rules', { action: 'read' })
  expect(noPath.isError).toBe(true)
  expect(text(noPath)).toContain('requires path')
  const noText = await call(ctx, agent, 'manage_rules', { action: 'write', path: 'rules/a.md', expect: 'create' })
  expect(noText.isError).toBe(true)
  expect(text(noText)).toContain('`text` is required')
  const noExpect = await call(ctx, agent, 'manage_rules', { action: 'write', path: 'rules/a.md', text: 'Rule.' })
  expect(noExpect.isError).toBe(true)
  expect(text(noExpect)).toContain('`expect` must be')
  const invalidExpect = await call(ctx, agent, 'manage_rules', { action: 'write', path: 'rules/a.md', text: 'Rule.', expect: 'update' })
  expect(invalidExpect.isError).toBe(true)
  const replaceMissing = await call(ctx, agent, 'manage_rules', {
    action: 'write', path: 'rules/a.md', text: 'Rule.', expect: 'replace',
  })
  expect(replaceMissing.isError).toBe(true)
  expect(text(replaceMissing)).toContain('does not exist; use expect "create"')
})

test('manage_rules refuses duplicates, empty text, non-Markdown rules, and non-file targets', async () => {
  const { ctx, agent } = await mount()
  await call(ctx, agent, 'manage_rules', { action: 'write', path: 'rules/api.md', text: 'Same text.', expect: 'create' })

  const existing = await call(ctx, agent, 'manage_rules', {
    action: 'write', path: 'rules/api.md', text: 'Other text.', expect: 'create',
  })
  expect(existing.isError).toBe(true)
  expect(text(existing)).toContain('already exists; use expect "replace"')

  const duplicateCreate = await call(ctx, agent, 'manage_rules', {
    action: 'write', path: 'rules/copy.md', text: '  Same text.  ', expect: 'create',
  })
  expect(duplicateCreate.isError).toBe(true)
  expect(text(duplicateCreate)).toContain('duplicate rule')

  const duplicateReplace = await call(ctx, agent, 'manage_rules', {
    action: 'write', path: 'rules/other.md', text: 'Other rule.', expect: 'replace',
  })
  expect(duplicateReplace.isError).toBe(true)
  const duplicateReplaceExisting = await call(ctx, agent, 'manage_rules', {
    action: 'write', path: 'rules/api.md', text: 'Other rule.', expect: 'create',
  })
  expect(duplicateReplaceExisting.isError).toBe(true)
  await call(ctx, agent, 'manage_rules', { action: 'write', path: 'rules/other.md', text: 'Other rule.', expect: 'create' })
  const duplicateReplaceHit = await call(ctx, agent, 'manage_rules', {
    action: 'write', path: 'rules/other.md', text: 'Same text.', expect: 'replace',
  })
  expect(duplicateReplaceHit.isError).toBe(true)
  expect(text(duplicateReplaceHit)).toContain('duplicate rule')

  const emptyCreate = await call(ctx, agent, 'manage_rules', { action: 'write', path: 'rules/empty.md', text: '   ', expect: 'create' })
  expect(emptyCreate.isError).toBe(true)
  expect(text(emptyCreate)).toContain('must not be empty')
  const emptyReplace = await call(ctx, agent, 'manage_rules', { action: 'write', path: 'rules/api.md', text: '', expect: 'replace' })
  expect(emptyReplace.isError).toBe(true)
  expect(text(emptyReplace)).toContain('must not be empty')

  const notMarkdown = await call(ctx, agent, 'manage_rules', { action: 'write', path: 'rules/api.txt', text: 'x', expect: 'create' })
  expect(notMarkdown.isError).toBe(true)
  expect(text(notMarkdown)).toContain('invalid rule')
  await mkdir(join(project, '.dsh', 'rules'), { recursive: true })
  await writeFile(join(project, '.dsh', 'rules', 'plain.txt'), 'x')
  const invalidReplace = await call(ctx, agent, 'manage_rules', {
    action: 'write', path: 'rules/plain.txt', text: 'x', expect: 'replace',
  })
  expect(invalidReplace.isError).toBe(true)
  expect(text(invalidReplace)).toContain('invalid rule')

  await ctx.dshStore.createFolder(agent.session, 'rules/nested')
  const readDirectory = await call(ctx, agent, 'manage_rules', { action: 'read', path: 'rules/nested' })
  expect(readDirectory.isError).toBe(true)
  expect(text(readDirectory)).toContain('is not a rule file')
  const writeDirectory = await call(ctx, agent, 'manage_rules', {
    action: 'write', path: 'rules/nested', text: 'Rule.', expect: 'create',
  })
  expect(writeDirectory.isError).toBe(true)
  expect(text(writeDirectory)).toContain('is not a rule file')
  const deleteDirectory = await call(ctx, agent, 'manage_rules', { action: 'delete', path: 'rules/nested' })
  expect(deleteDirectory.isError).toBe(true)
  expect(text(deleteDirectory)).toContain('is not a rule file')
})

test('manage_skills lists, reads, writes, replaces, and deletes both skill shapes', async () => {
  const { ctx, agent } = await mount()
  expect(text(await call(ctx, agent, 'manage_skills', { action: 'list' }))).toBe('No skills found under .dsh/skills/.')

  const flat = await call(ctx, agent, 'manage_skills', {
    action: 'write',
    path: 'skills/review.md',
    text: '---\nname: review\ndescription: Review a diff.\n---\n\nSteps.\n',
    expect: 'create',
  })
  expect(flat.isError, text(flat)).toBe(false)
  expect(text(flat)).toBe('Created file .dsh/skills/review.md.')
  const nested = await call(ctx, agent, 'manage_skills', {
    action: 'write',
    path: 'skills/handoff/SKILL.md',
    text: '---\nname: handoff\ndescription: Write a handoff note.\n---\n\nSteps.\n',
    expect: 'create',
  })
  expect(nested.isError, text(nested)).toBe(false)

  const listed = await call(ctx, agent, 'manage_skills', { action: 'list' })
  expect(text(listed)).toBe('Skills (2):\n- .dsh/skills/handoff/SKILL.md\n- .dsh/skills/review.md')

  const read = await call(ctx, agent, 'manage_skills', { action: 'read', path: 'skills/review.md' })
  expect(text(read)).toContain('.dsh/skills/review.md:')
  expect(text(read)).toContain('name: review')
  const missing = await call(ctx, agent, 'manage_skills', { action: 'read', path: 'skills/absent.md' })
  expect(text(missing)).toBe('Not found: .dsh/skills/absent.md.')

  const replaced = await call(ctx, agent, 'manage_skills', {
    action: 'write',
    path: 'skills/review.md',
    text: '---\nname: review\ndescription: Review a changed diff.\n---\n\nNew steps.\n',
    expect: 'replace',
  })
  expect(replaced.isError, text(replaced)).toBe(false)
  expect(text(replaced)).toBe('Replaced file .dsh/skills/review.md.')

  const deleted = await call(ctx, agent, 'manage_skills', { action: 'delete', path: 'skills/review.md' })
  expect(text(deleted)).toBe('Deleted file .dsh/skills/review.md.')
  const deletedAgain = await call(ctx, agent, 'manage_skills', { action: 'delete', path: 'skills/review.md' })
  expect(deletedAgain.isError).toBe(true)
  expect(text(deletedAgain)).toContain('not found: .dsh/skills/review.md')
})

test('manage_skills enforces path agreement, frontmatter, and target checks', async () => {
  const { ctx, agent } = await mount()
  const outside = await call(ctx, agent, 'manage_skills', { action: 'read', path: 'rules/api.md' })
  expect(outside.isError).toBe(true)
  expect(text(outside)).toContain('path must name a skills entry')
  const root = await call(ctx, agent, 'manage_skills', { action: 'read', path: 'skills' })
  expect(root.isError).toBe(true)
  expect(text(root)).toContain('path must name a skills entry')
  const noPath = await call(ctx, agent, 'manage_skills', { action: 'read' })
  expect(noPath.isError).toBe(true)
  expect(text(noPath)).toContain('requires path')
  const noText = await call(ctx, agent, 'manage_skills', { action: 'write', path: 'skills/a.md', expect: 'create' })
  expect(noText.isError).toBe(true)
  expect(text(noText)).toContain('`text` is required')
  const noExpect = await call(ctx, agent, 'manage_skills', {
    action: 'write', path: 'skills/a.md', text: '---\nname: a\ndescription: A.\n---\n',
  })
  expect(noExpect.isError).toBe(true)
  expect(text(noExpect)).toContain('`expect` must be')

  const cases: [string, string, string][] = [
    ['skills/plain.md', 'No frontmatter.', 'frontmatter'],
    ['skills/plain.md', '---\nname: wrong\ndescription: X.\n---\n', 'names "plain"'],
    ['skills/wrong/SKILL.md', '---\nname: other\ndescription: X.\n---\n', 'names "wrong"'],
    ['skills/a/b.md', '---\nname: b\ndescription: X.\n---\n', 'a skill is'],
    ['skills/plain.md', '---\nname: plain\n---\n', 'non-empty `description`'],
    ['skills/plain.md', '---\ndescription: Missing name.\n---\n', 'requires `name`'],
  ]
  for (const [path, content, expected] of cases) {
    const refused = await call(ctx, agent, 'manage_skills', { action: 'write', path, text: content, expect: 'create' })
    expect(refused.isError, `${path}: ${expected}`).toBe(true)
    expect(text(refused), `${path}: ${expected}`).toContain(expected)
  }

  const valid = '---\nname: review\ndescription: Review a diff.\n---\n'
  await call(ctx, agent, 'manage_skills', { action: 'write', path: 'skills/review.md', text: valid, expect: 'create' })
  const existing = await call(ctx, agent, 'manage_skills', {
    action: 'write', path: 'skills/review.md', text: valid, expect: 'create',
  })
  expect(existing.isError).toBe(true)
  expect(text(existing)).toContain('already exists; use expect "replace"')
  const replaceMissing = await call(ctx, agent, 'manage_skills', {
    action: 'write', path: 'skills/absent.md', text: '---\nname: absent\ndescription: A.\n---\n', expect: 'replace',
  })
  expect(replaceMissing.isError).toBe(true)
  expect(text(replaceMissing)).toContain('does not exist; use expect "create"')

  await ctx.dshStore.createFolder(agent.session, 'skills/nested')
  const readDirectory = await call(ctx, agent, 'manage_skills', { action: 'read', path: 'skills/nested' })
  expect(readDirectory.isError).toBe(true)
  expect(text(readDirectory)).toContain('is not a skill document')
  const writeDirectory = await call(ctx, agent, 'manage_skills', {
    action: 'write', path: 'skills/nested', text: valid, expect: 'create',
  })
  expect(writeDirectory.isError).toBe(true)
  expect(text(writeDirectory)).toContain('is not a skill document')
  const deleteDirectory = await call(ctx, agent, 'manage_skills', { action: 'delete', path: 'skills/nested' })
  expect(deleteDirectory.isError).toBe(true)
  expect(text(deleteDirectory)).toContain('is not a skill document')

})

test('manage_skills list reports a non-directory skills root', async () => {
  const { ctx, agent } = await mount()
  await mkdir(join(project, '.dsh'), { recursive: true })
  await writeFile(join(project, '.dsh', 'skills'), 'not a directory')
  const brokenRoot = await call(ctx, agent, 'manage_skills', { action: 'list' })
  expect(brokenRoot.isError).toBe(true)
  expect(text(brokenRoot)).toContain('is not a directory')
})

test('read-only sessions refuse domain writes with the shared sandbox marker', async () => {
  const { ctx, agent } = await mount({ mode: 'read-only' })
  const created = await call(ctx, agent, 'manage_rules', {
    action: 'write', path: 'rules/api.md', text: 'Rule text.', expect: 'create',
  })
  expect(created.isError).toBe(true)
  expect(text(created)).toContain('[sandbox:')
})

test('presenters, render fallbacks, and the missing-session refusal are covered', async () => {
  const { ctx } = await mount()
  expect(ctx.tools.get('manage_rules')?.presentCall?.({ action: 'list' }))
    .toEqual({ card: 'generic', title: 'rules: list', kind: 'other', rawInput: { action: 'list' } })
  expect(ctx.tools.get('manage_skills')?.presentCall?.({ action: 'write' }))
    .toEqual({ card: 'generic', title: 'skills: write', kind: 'other', rawInput: { action: 'write' } })
  expect(renderRulesValue({ action: 'list' })).toBe('No rules found under .dsh/rules/.')
  expect(renderRulesValue({ action: 'delete' })).toBe('Deleted file .dsh/.')
  expect(renderRulesValue({ action: 'read', path: 'rules/x.md', exists: true })).toBe('.dsh/rules/x.md:\n')
  expect(renderSkillsValue({ action: 'list' })).toBe('No skills found under .dsh/skills/.')
  expect(renderSkillsValue({ action: 'delete' })).toBe('Deleted file .dsh/.')
  expect(renderSkillsValue({ action: 'read', path: 'skills/x.md', exists: true })).toBe('.dsh/skills/x.md:\n')
  expect(skillFrontmatterName('no frontmatter')).toBe('')
  expect(skillFrontmatterName('---\ndescription: x\n---\n')).toBe('')
  expect(skillFrontmatterName('\uFEFF---\nname: "review"\ndescription: x\n---\n')).toBe('review')

  for (const name of ['manage_rules', 'manage_skills']) {
    const batch = await ctx.tools.execute({
      signal,
      calls: [{
        type: 'tool-call',
        id: ToolCallId(`no-agent-${name}`),
        name,
        arguments: JSON.stringify({ action: 'list' }),
      }],
    })
    const result = batch.results[0]?.result
    expect(result?.isError).toBe(true)
    expect(text(result!)).toContain('requires an owning agent session')
  }
})
