/**
 * Provider tests for the rewritten capability: all-agent analyze, root-only
 * confirmed apply, three stable prompt sections, child inheritance, legacy
 * config acceptance, unload, and the absence of any turn-end write.
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import FeatureService from '@deepseek-ai/dsh-feature'
import type { Fiber } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { assembleContextFor } from '@deepseek-ai/dsh-agent'
import { createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import { SessionId } from '@deepseek-ai/dsh-session'
import { renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import SessionQuery from '@deepseek-ai/dsh-session-query'
import * as SystemEnvironmentPlugin from '@deepseek-ai/dsh-system-environment'
import AgentPresetRegistry from '@deepseek-ai/dsh-agent-preset-registry'
import {
  mountAgentLoopTestDependencies,
  mountAgentLoopTestHarness,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import type { AgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import Dafeiyu from '@deepseek-ai/dsh-dafeiyu'
import * as Personality from '../src/api.ts'
import {
  createPersonalityDocument,
  parsePersonalityDocument,
  renderPersonalityDocument,
} from '../src/global-store.ts'
import type { PersonalityEntry } from '../src/global-store.ts'
import { renderPersonalitySection, PROFILE_SECTION_NAME } from '../src/profile-prompt.ts'
import { SEAT_BRIEF_SECTION_NAME, SEAT_BRIEF_TEXT } from '../src/seat.ts'
import { OUTPUT_STYLE_SECTION_NAME, renderOutputStyle } from '../src/output-style.ts'
import { DEFAULT_OUTPUT_STYLE } from '../src/defaults.ts'
import { analyzePersonality } from '../src/analyze.ts'
import { WRITING_RULES_SECTION_NAME } from '../src/writing-rules.ts'
import { WORKING_DISCIPLINE_TEXT } from '../src/working-discipline.ts'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'

const signal = new AbortController().signal

let project: string
let contexts: Context[]
let callCounter = 0

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-personality-provider-'))
  await mkdir(join(project, '.git'), { recursive: true })
  contexts = []
  callCounter = 0
})

afterEach(async () => {
  vi.restoreAllMocks()
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
})

interface Mounted {
  readonly ctx: Context
  readonly harness: AgentLoopTestHarness
  readonly personalityFiber: Fiber
}

/** One entry fixture. */
function entry(kind: PersonalityEntry['kind'], name: string, text: string): PersonalityEntry {
  return { id: `${kind}.${name}`, kind, text }
}

/** Write a new-format profile before activation. */
async function seedGlobal(entries: readonly PersonalityEntry[]): Promise<void> {
  await mkdir(join(project, 'home', 'personality'), { recursive: true })
  await writeFile(join(project, 'home', 'personality', 'PERSONALITY.md'), renderPersonalityDocument(createPersonalityDocument(entries)), 'utf8')
}

/** Mount the real services, organizer, session query, and rewritten provider. */
async function mount(
  beforePersonality?: (ctx: Context) => void,
  config: { name?: string; outputStyleLinks?: Record<string, string> } = {},
): Promise<Mounted> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(FeatureService)
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(LocalFileSystem, { cwd: project })
  await ctx.plugin(SystemEnvironmentPlugin, { env: { DSH_HOME: join(project, 'home') } })
  await ctx.plugin(Dafeiyu)
  await ctx.plugin(CommandRuntime)
  // @ts-expect-error -- the package default export is an abstract service class; Cordis instantiates it.
  await ctx.plugin(SessionQuery, {})
  beforePersonality?.(ctx)
  const personalityFiber = await ctx.plugin(Personality, config)
  const harness = await mountAgentLoopTestHarness(ctx)
  return { ctx, harness, personalityFiber }
}

/** Let activation continuations run. */
async function settle(): Promise<void> {
  await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
}

/** Poll until a condition becomes true. */
async function until(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (condition()) return
    await new Promise<void>((resolve) => { setTimeout(resolve, 1) })
  }
  throw new Error('condition was not met')
}

/** Invoke one tool through the real runtime. */
async function call(ctx: Context, agent: Agent, name: string, args: Record<string, unknown>) {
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
  if (result === undefined) throw new Error(`tool "${name}" settled no result`)
  return result
}

/** Text blocks of one tool result. */
function text(result: { content: { type: string; text?: string }[] }): string {
  return result.content.filter(block => block.type === 'text').map(block => block.text).join('')
}

/** Create one root agent and wait for its new analyze tool. */
async function createRoot(mounted: Mounted, sessionId = 'personality-root'): Promise<Agent> {
  const root = await mounted.harness.create(SessionId(sessionId), {}, { cwd: project })
  await until(() => mounted.ctx.tools.get('personality_analyze', root) !== undefined)
  await settle()
  return root
}

/** Resolve the profile section text for one agent. */
async function promptText(ctx: Context, agent: Agent): Promise<string> {
  const assembly = await ctx.systemPrompt.assemble(assembleContextFor(agent))
  return assembly.sections.find(section => section.name === PROFILE_SECTION_NAME)?.text ?? ''
}

/** Wait until one named section contains a needle after the async refresh. */
async function untilSection(ctx: Context, agent: Agent, name: string, needle: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if ((await sectionText(ctx, agent, name))?.includes(needle) === true) return
    await new Promise<void>((resolve) => { setTimeout(resolve, 1) })
  }
  throw new Error(`section ${name} did not contain ${needle}`)
}

/** Resolve one named prompt section. */
async function sectionText(ctx: Context, agent: Agent, name: string): Promise<string | undefined> {
  const assembly = await ctx.systemPrompt.assemble(assembleContextFor(agent))
  return assembly.sections.find(section => section.name === name)?.text
}

/** Append one user message to a session. */
function appendUser(agent: Agent, text: string, turn = 1): void {
  agent.session.append('turn/start', { turn })
  agent.session.append('user/message', createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }), { surfaceOp: 'append' })
}

/** Extract the first server-issued candidate token from a rendered analyze result. */
function candidateIdOf(rendered: string): string {
  const match = /\[(pc_[0-9a-f-]+)\]/u.exec(rendered)
  if (match?.[1] === undefined) throw new Error(`no candidate token in: ${rendered}`)
  return match[1]
}

/** Extract the proposal id from a rendered proposal result. */
function proposalIdOf(rendered: string): string {
  const match = /Proposal (pp_[0-9a-f-]+)/u.exec(rendered)
  if (match?.[1] === undefined) throw new Error(`no proposal id in: ${rendered}`)
  return match[1]
}

/** Seq of the last user-authored message in one session. */
function userSeq(agent: Agent): number {
  const events = agent.session.snapshotEvents()
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type === 'user/message' && event.data.source.kind === 'user') return event.seq
  }
  throw new Error('session has no user message')
}

/** Run one user slash command through the real registry. */
async function runCommand(ctx: Context, agent: Agent, line: string) {
  const execution = await ctx.commands.execute(agent, line, [], signal)
  if (execution === undefined) throw new Error(`command "${line}" did not resolve`)
  return execution.result
}

test('registers the all-agent analyze tool, the merged root apply tool, and the seat prompt sections', async () => {
  const entries = [entry('style', 'language', '用中文回答；代码保持英文原文。')]
  await seedGlobal(entries)
  const mounted = await mount()
  const root = await createRoot(mounted)

  expect(mounted.ctx.dafeiyu.status()).toEqual([{ id: 'personality', state: 'active' }])
  expect(await promptText(mounted.ctx, root)).toBe(renderPersonalitySection(entries))
  expect(mounted.ctx.tools.get('personality_analyze', root)).toBeDefined()
  expect(mounted.ctx.tools.get('personality_apply', root)).toBeDefined()
  const visible = mounted.ctx.tools.schemas(root).map(schema => schema.name)
  expect(visible).toEqual(expect.arrayContaining(['personality_analyze', 'personality_apply']))
  expect(visible).not.toContain('write_like_human')
  const apply = mounted.ctx.tools.get('personality_apply', root)
  expect(apply?.description).toContain('retry once internally on a stale conflict')
  expect(apply?.description).toContain('call list for the latest state before retrying')
  const applyProperties = (apply?.parameters as {
    properties?: {
      candidates?: {
        properties?: {
          action?: { enum?: readonly string[] }
          candidateIds?: { items?: { type?: string } }
          proposalId?: { type?: string }
        }
      }
      writingRules?: { properties?: { action?: { enum?: readonly string[] } } }
    }
  } | undefined)?.properties
  expect(applyProperties?.candidates?.properties?.action?.enum).toEqual(['prepare', 'status'])
  expect(applyProperties?.candidates?.properties?.candidateIds?.items?.type).toBe('string')
  expect(applyProperties?.candidates?.properties?.proposalId?.type).toBe('string')
  expect(applyProperties?.writingRules?.properties?.action?.enum)
    .toEqual(['list', 'add', 'update', 'remove', 'enable', 'disable', 'preview'])
  const writingRulesDescription = (apply?.parameters as {
    properties?: { writingRules?: { description?: string } }
  } | undefined)?.properties?.writingRules?.description
  expect(writingRulesDescription).toContain('takes effect immediately for the calling agent')
  expect(writingRulesDescription).toContain('other active agents pick it up when they are reassembled')
  const names = (await mounted.ctx.systemPrompt.assemble(assembleContextFor(root))).sections.map(section => section.name)
  expect(names).toEqual(expect.arrayContaining(['harness:signal-discipline', 'personality', 'harness:working-discipline', 'personality:output-style', 'personality:writing-rules']))
  expect(await sectionText(mounted.ctx, root, WRITING_RULES_SECTION_NAME) ?? '').toBe('')
})

test('a present but corrupt configuration reports the section as unavailable instead of defaulting', async () => {
  await mkdir(join(project, 'home', 'personality'), { recursive: true })
  await writeFile(join(project, 'home', 'personality', 'OUTPUT_STYLE.yaml'), 'tone: 42\n', 'utf8')
  await writeFile(join(project, 'home', 'personality', 'WRITING_RULES.yaml'), 'rules: nope\n', 'utf8')
  const mounted = await mount()
  // 等激活完成再写：旧版迁移会把无法解析的 PERSONALITY.md 当作旧格式移走
  await until(() => mounted.ctx.dafeiyu.status().some(entry => entry.id === 'personality' && entry.state === 'active'))
  await writeFile(join(project, 'home', 'personality', 'PERSONALITY.md'), 'entries: [unclosed', 'utf8')
  const error = vi.spyOn(mounted.ctx.logger, 'error')
  const root = await createRoot(mounted)
  await untilSection(mounted.ctx, root, PROFILE_SECTION_NAME, 'Personality profile unavailable')

  // 三个文件都"存在但坏了"：各自的段落显式报 unavailable，不静默退回默认值
  const profile = await sectionText(mounted.ctx, root, PROFILE_SECTION_NAME)
  expect(profile).toContain('Personality profile unavailable')
  expect(profile).toContain('PERSONALITY.md exists but could not be read')
  const style = await sectionText(mounted.ctx, root, OUTPUT_STYLE_SECTION_NAME)
  expect(style).toContain('Output style unavailable')
  expect(style).not.toContain('Tone:')
  const rules = await sectionText(mounted.ctx, root, WRITING_RULES_SECTION_NAME)
  expect(rules).toContain('Writing rules unavailable')
  // 诊断走 error 级日志，带文件路径
  const logged = error.mock.calls.map(call => call.map(String).join(' ')).join('\n')
  expect(logged).toContain('is present but unreadable')
  expect(logged).toContain('OUTPUT_STYLE.yaml')
})

test('the identity variable defaults to the personality subject 大肥鱼', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  const assembly = await mounted.ctx.systemPrompt.assemble(assembleContextFor(root))

  expect(Personality.DEFAULT_AGENT_NAME).toBe('大肥鱼')
  expect(assembly.variables.name).toBe('大肥鱼')
})

test('the identity variable applies a trimmed configured name and falls back for blank values', async () => {
  let index = 0
  for (const [configured, expected] of [
    ['小助手', '小助手'],
    ['  小助手  ', '小助手'],
    ['', '大肥鱼'],
    ['   ', '大肥鱼'],
  ] as const) {
    const mounted = await mount(undefined, { name: configured })
    const root = await createRoot(mounted, `personality-name-${String(index)}`)
    index += 1
    const assembly = await mounted.ctx.systemPrompt.assemble(assembleContextFor(root))
    expect(assembly.variables.name, JSON.stringify(configured)).toBe(expected)
  }
})

test('disabling personality falls back to the neutral name and re-enabling restores the configured name on live agents', async () => {
  const mounted = await mount(undefined, { name: '小助手' })
  mounted.ctx.systemPrompt.section({ name: 'test:persona-prefix', order: -1000, text: 'You are {{name}}.' })
  const root = await createRoot(mounted)
  const rendered = async (): Promise<string> => renderPrompt(await mounted.ctx.systemPrompt.assemble(assembleContextFor(root)))
  expect(await rendered()).toContain('You are 小助手.')

  await mounted.personalityFiber.dispose()
  expect(await rendered()).toContain('You are an AI agent.')

  await mounted.ctx.plugin(Personality as never, { name: '小助手' } as never)
  await until(() => mounted.ctx.dafeiyu.status().some(entry => entry.id === 'personality' && entry.state === 'active'))
  await vi.waitFor(async () => {
    expect(await rendered()).toContain('You are 小助手.')
  })
})

test('a profile reload keeps a preset referencing the name variable assemblable', async () => {
  const mounted = await mount(undefined, { name: '小助手' })
  mounted.ctx.systemPrompt.section({ name: 'test:persona-prefix', order: -1000, text: 'You are {{name}}.' })
  const root = await createRoot(mounted)
  const rendered = async (): Promise<string> => renderPrompt(await mounted.ctx.systemPrompt.assemble(assembleContextFor(root)))

  mounted.ctx.emit('app-boot/config-reload')
  expect(await rendered()).toContain('You are 小助手.')
  await settle()
  expect(await rendered()).toContain('You are 小助手.')
})

test('an empty profile contributes an empty profile section', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  expect(await promptText(mounted.ctx, root)).toBe('')
})

test('warns once for a pre-rewrite workspace profile and stays silent without one', async () => {
  await mkdir(join(project, '.dsh', 'memory'), { recursive: true })
  await writeFile(join(project, '.dsh', 'memory', 'PERSONALITY.md'), 'old profile', 'utf8')
  const mounted = await mount()
  const warn = vi.spyOn(mounted.ctx.logger, 'warn')
  const legacy = (): number => warn.mock.calls.filter(([message]) => String(message).includes('workspace file')).length
  await mounted.harness.create(SessionId('legacy-a'), {}, { cwd: project })
  await until(() => legacy() > 0)
  await mounted.harness.create(SessionId('legacy-b'), {}, { cwd: project })
  await settle()
  expect(legacy()).toBe(1)
  expect(String(warn.mock.calls.find(([message]) => String(message).includes('workspace file'))?.[0]))
    .toContain('only global personality')

  await rm(join(project, '.dsh', 'memory', 'PERSONALITY.md'))
  const clean = await mount()
  const silent = vi.spyOn(clean.ctx.logger, 'warn')
  await createRoot(clean, 'clean-root')
  await settle()
  expect(silent.mock.calls.filter(([message]) => String(message).includes('workspace file'))).toHaveLength(0)
})

test('keeps the capability when seeding the configuration files fails', async () => {
  const write = vi.fn(async () => { throw new Error('read-only store') })
  const mounted = await mount((ctx) => {
    vi.spyOn(ctx.fs, 'writeText').mockImplementation(write)
  })
  await until(() => write.mock.calls.length > 0)
  await settle()
  expect(mounted.ctx.dafeiyu.status().some(status => status.id === 'personality')).toBe(true)
  await expect(stat(join(project, 'home', 'personality', 'OUTPUT_STYLE.yaml'))).rejects.toThrow()
})

test('child agents get the task-seat identity and analyze, but not apply or output style', async () => {
  const entries = [entry('identity', 'role', '独立开发者。')]
  await seedGlobal(entries)
  const mounted = await mount()
  const root = await createRoot(mounted)
  const child = await mounted.ctx.agents.create({
    sessionId: SessionId('personality-child'),
    meta: { parentSession: root.id, origin: 'subagent', delegationDepth: 1 },
  })
  await until(() => mounted.ctx.tools.get('personality_analyze', child.agent) !== undefined)

  expect(await sectionText(mounted.ctx, child.agent, SEAT_BRIEF_SECTION_NAME)).toBe(SEAT_BRIEF_TEXT)
  expect(await sectionText(mounted.ctx, child.agent, 'personality')).toBe('')
  expect(await sectionText(mounted.ctx, child.agent, 'personality:output-style')).toBe('')
  expect(await sectionText(mounted.ctx, child.agent, 'personality:writing-rules')).toBeDefined()
  expect(mounted.ctx.tools.schemas(child.agent).map(schema => schema.name)).not.toContain('personality_apply')
  expect(mounted.ctx.tools.get('write_like_human', child.agent)).toBeUndefined()
  const apply = mounted.ctx.tools.get('personality_apply', root)
  await expect(apply?.execute({ candidates: { action: 'status', proposalId: 'pp_test' }, confirm: true }, { agent: child.agent, signal } as never))
    .rejects.toThrow(/unavailable to subagents/u)
  await expect(apply?.execute({ writingRules: { action: 'list' }, confirm: true }, { agent: child.agent, signal } as never))
    .rejects.toThrow(/unavailable to subagents/u)
  await child.dispose()
})

test('the recorded preset selects the seat sections', async () => {
  const entries = [entry('style', 'language', '用中文回答。')]
  await seedGlobal(entries)
  const mounted = await mount()
  const actorHandle = await mounted.ctx.agents.create({
    sessionId: SessionId('personality-actor'),
    meta: { agentPreset: 'actor', cwd: project },
  })
  const commanderHandle = await mounted.ctx.agents.create({
    sessionId: SessionId('personality-commander'),
    meta: { agentPreset: 'commander', cwd: project },
  })
  const actor = actorHandle.agent
  const commander = commanderHandle.agent
  for (const agent of [actor, commander]) {
    await until(() => mounted.ctx.tools.get('personality_analyze', agent) !== undefined)
  }
  await settle()

  expect(await sectionText(mounted.ctx, actor, SEAT_BRIEF_SECTION_NAME)).toBe(SEAT_BRIEF_TEXT)
  expect(await sectionText(mounted.ctx, actor, 'personality')).toBe('')
  expect(await sectionText(mounted.ctx, actor, 'personality:output-style')).toBe('')
  expect(await sectionText(mounted.ctx, actor, 'personality:writing-rules')).toBeDefined()

  expect(await sectionText(mounted.ctx, commander, 'personality')).toBe(renderPersonalitySection(entries))
  expect(await sectionText(mounted.ctx, commander, 'personality:output-style')).toBeDefined()
  expect(await sectionText(mounted.ctx, commander, SEAT_BRIEF_SECTION_NAME)).toBe('')
  const discipline = await sectionText(mounted.ctx, commander, 'harness:working-discipline')
  expect(discipline).toContain('Object discipline:')
  expect(discipline).toContain(WORKING_DISCIPLINE_TEXT)
  expect(discipline).toContain('- A fallback that guarantees the outcome is not a fix')
  expect(discipline).toContain('- A fallback that makes a failure look like success is a finding, not a repair')
  expect(discipline).toContain('Intent discipline:')
  expect(discipline).toContain('Status reporting discipline:')
  await actorHandle.dispose()
  await commanderHandle.dispose()
})

test('a preset selected before the first turn changes live seat sections and variables in both directions', async () => {
  await seedGlobal([entry('identity', 'role', '独立开发者。'), entry('style', 'language', '用中文回答。')])
  const mounted = await mount()
  await mounted.ctx.plugin(Loader)
  await mounted.ctx.plugin(AgentPresetRegistry, { default: 'standard' })
  await mounted.ctx.agentPresets.register({ id: 'standard', plugins: [] })
  await mounted.ctx.agentPresets.register({ id: 'cordis', plugins: [] })

  const create = async (id: string, header: 'standard' | 'cordis') => {
    const handle = await mounted.ctx.agents.create({
      sessionId: SessionId(id),
      meta: { agentPreset: header, cwd: project },
      setup: async (agentCtx) => { await mounted.ctx.agentPresets.mount(agentCtx, header) },
    })
    await until(() => mounted.ctx.tools.get('personality_analyze', handle.agent) !== undefined)
    await settle()
    return handle
  }
  const inspect = async (agent: Agent) => {
    const assembly = await mounted.ctx.systemPrompt.assemble(assembleContextFor(agent))
    return {
      seat: assembly.variables.seat,
      duties: assembly.variables.seat_duties,
      visible: assembly.sections.filter(section => section.text !== '').map(section => section.name),
      text: (name: string) => assembly.sections.find(section => section.name === name)?.text ?? '',
    }
  }

  const forward = await create('f5-forward', 'standard')
  await mounted.ctx.agentPresets.select(forward.agent, 'cordis')
  const f = await inspect(forward.agent)
  expect(f.seat).toBe('general-purpose')
  expect(f.duties).toContain('open-ended tasks')
  expect(f.visible).toEqual(expect.arrayContaining([
    'personality', 'personality:output-style', 'harness:working-discipline',
  ]))
  expect(f.visible).not.toContain('harness:seat-brief')
  expect(f.text('personality')).toContain('独立开发者')

  const backward = await create('f5-backward', 'cordis')
  await mounted.ctx.agentPresets.select(backward.agent, 'standard')
  const b = await inspect(backward.agent)
  expect(b.seat).toBe('standard')
  expect(b.duties).toContain('one task with the standard tool set')
  expect(b.visible).toEqual(expect.arrayContaining([
    'harness:seat-brief', 'harness:working-discipline',
  ]))
  expect(b.visible).not.toContain('personality')
  expect(b.visible).not.toContain('personality:output-style')

  await forward.dispose()
  await backward.dispose()
})

test('a headerless session records its composed preset before its first turn and renders that seat', async () => {
  const mounted = await mount()
  await mounted.ctx.plugin(Loader)
  await mounted.ctx.plugin(AgentPresetRegistry, { default: 'standard' })
  await mounted.ctx.agentPresets.register({ id: 'standard', plugins: [] })
  const adapter = new MockAdapter([textResponse('ok')])
  const unregister = mounted.ctx.llm.registerAdapter(['mock'], adapter)
  const handle = await mounted.ctx.agents.create({
    sessionId: SessionId('f5-headerless'),
    meta: { cwd: project },
    agentOptions: { provider: 'mock', model: 'mock' },
    setup: async (agentCtx) => { await mounted.ctx.agentPresets.mount(agentCtx, 'standard') },
  })
  handle.agent.followup(createUserMessage({
    content: [{ type: 'text', text: 'hello' }],
    source: { kind: 'user' },
  }))
  await handle.agent.whenIdle()

  const recorded = handle.agent.session.snapshotEvents().find(event => event.type === 'agent-preset/selected')
  expect(recorded?.data).toEqual({ agentPreset: 'standard' })
  const assembly = await mounted.ctx.systemPrompt.assemble(assembleContextFor(handle.agent))
  expect(assembly.variables.seat).toBe('standard')
  const visible = assembly.sections.filter(section => section.text !== '').map(section => section.name)
  expect(visible).toContain('harness:seat-brief')
  expect(visible).not.toContain('personality')
  unregister()
  await handle.dispose()
})

test('role selects an independent output-style slot for ordinary and super roots', async () => {
  await mkdir(dirname(join(project, 'home', 'personality', 'OUTPUT_STYLE.yaml')), { recursive: true })
  await writeFile(join(project, 'home', 'personality', 'OUTPUT_STYLE.yaml'), renderOutputStyle({ ...DEFAULT_OUTPUT_STYLE, tone: 'warm' }), 'utf8')
  await writeFile(join(project, 'home', 'personality', 'SUPERAGENT_OUTPUT_STYLE.yaml'), renderOutputStyle({ ...DEFAULT_OUTPUT_STYLE, tone: 'dry' }), 'utf8')
  const mounted = await mount()
  const ordinary = await mounted.harness.create(SessionId('ordinary-role'), {}, { cwd: project })
  const superAgent = await mounted.harness.create(
    SessionId('super-role'),
    { role: 'super' },
    { cwd: project },
  )
  await until(() => mounted.ctx.tools.get('personality_analyze', ordinary) !== undefined)
  await until(() => mounted.ctx.tools.get('personality_analyze', superAgent) !== undefined)
  expect(superAgent.options.role).toBe('super')
  expect(superAgent.role).toBe('super')
  await settle()
  await untilSection(mounted.ctx, ordinary, 'personality:output-style', '- Tone: warm.')
  await untilSection(mounted.ctx, superAgent, 'personality:output-style', '- Tone: dry.')

  expect(await sectionText(mounted.ctx, ordinary, 'personality:output-style')).not.toContain('- Dispatch voice:')
  expect(await sectionText(mounted.ctx, superAgent, 'personality:output-style')).toContain('- Dispatch voice: terse.')
})

test('default links keep missing slots independent instead of falling back to the other file', async () => {
  await mkdir(dirname(join(project, 'home', 'personality', 'OUTPUT_STYLE.yaml')), { recursive: true })
  await writeFile(join(project, 'home', 'personality', 'OUTPUT_STYLE.yaml'), renderOutputStyle({ ...DEFAULT_OUTPUT_STYLE, tone: 'warm' }), 'utf8')
  const mounted = await mount()
  const superAgent = await mounted.harness.create(
    SessionId('super-missing-slot'),
    { role: 'super' },
    { cwd: project },
  )
  await until(() => mounted.ctx.tools.get('personality_analyze', superAgent) !== undefined)
  await settle()
  await untilSection(mounted.ctx, superAgent, 'personality:output-style', '- Tone: direct.')
  const style = await sectionText(mounted.ctx, superAgent, 'personality:output-style')
  expect(style).toContain('- Tone: direct.')
  expect(style).not.toContain('- Tone: warm.')
  expect(style).toContain('- Dispatch voice: terse.')
})

test('configuration links roles to output-style slots without changing the default table', async () => {
  await mkdir(dirname(join(project, 'home', 'personality', 'OUTPUT_STYLE.yaml')), { recursive: true })
  await writeFile(join(project, 'home', 'personality', 'OUTPUT_STYLE.yaml'), renderOutputStyle({ ...DEFAULT_OUTPUT_STYLE, tone: 'warm' }), 'utf8')
  await writeFile(join(project, 'home', 'personality', 'SUPERAGENT_OUTPUT_STYLE.yaml'), renderOutputStyle({ ...DEFAULT_OUTPUT_STYLE, tone: 'dry' }), 'utf8')
  const mounted = await mount(undefined, { outputStyleLinks: { super: 'ordinary', agent: 'super' } })
  const ordinary = await mounted.harness.create(SessionId('linked-agent'), {}, { cwd: project })
  const superAgent = await mounted.harness.create(
    SessionId('linked-super'),
    { role: 'super' },
    { cwd: project },
  )
  await until(() => mounted.ctx.tools.get('personality_analyze', ordinary) !== undefined)
  await until(() => mounted.ctx.tools.get('personality_analyze', superAgent) !== undefined)
  await settle()
  await untilSection(mounted.ctx, ordinary, 'personality:output-style', '- Tone: dry.')
  await untilSection(mounted.ctx, superAgent, 'personality:output-style', '- Tone: warm.')

  const agentStyle = await sectionText(mounted.ctx, ordinary, 'personality:output-style')
  const superStyle = await sectionText(mounted.ctx, superAgent, 'personality:output-style')
  expect(agentStyle).toContain('- Tone: dry.')
  expect(agentStyle).toContain('- Dispatch voice: terse.')
  expect(superStyle).toContain('- Tone: warm.')
  expect(superStyle).not.toContain('- Dispatch voice:')
})

test('an unknown or invalid output-style link fails when the plugin loads', async () => {
  await expect(mount(undefined, { outputStyleLinks: { super: 'fancy' } })).rejects.toThrow(/unknown slot/u)
  await expect(mount(undefined, { outputStyleLinks: { boss: 'super' } })).rejects.toThrow(/unknown role/u)
})

test('the fixed reader paragraph renders for dialogue seats only', async () => {
  const mounted = await mount()
  const taskSeats = ['actor', 'reviewer', 'subagent-slim', 'minimal']
  const dialogueSeats = ['cordis', 'commander']
  for (const preset of [...taskSeats, ...dialogueSeats]) {
    const handle = await mounted.ctx.agents.create({
      sessionId: SessionId(`personality-reader-${preset}`),
      meta: { agentPreset: preset, cwd: project },
    })
    await until(() => mounted.ctx.tools.get('personality_analyze', handle.agent) !== undefined)
    await settle()
    const sections = (await mounted.ctx.systemPrompt.assemble(assembleContextFor(handle.agent))).sections
    const rendered = sections.map(section => section.text).join('\n')
    const style = sections.find(section => section.name === 'personality:output-style')?.text
    if (taskSeats.includes(preset)) {
      expect(style, preset).toBe('')
      expect(rendered, preset).not.toContain('Write for the reader')
    } else {
      expect(style, preset).toContain('Write for the reader')
    }
    await handle.dispose()
  }
})

test('personality_apply with writingRules writes the global file and refreshes the injected section', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  const rulesPath = join(project, 'home', 'personality', 'WRITING_RULES.yaml')

  const added = await call(mounted.ctx, root, 'personality_apply', {
    writingRules: {
      action: 'add',
      id: 'no-em-dash',
      text: 'Prefer no em dash.',
    },
    confirm: true,
  })
  expect(added.isError, text(added)).toBe(false)
  expect(text(added)).toContain('personality_apply add:')
  expect(text(added)).toContain('no-em-dash')
  expect(added).toMatchObject({
    value: {
      applied: [],
      rejected: [],
      path: rulesPath,
      revision: 0,
      writingRules: { action: 'add', ok: true, path: rulesPath },
    },
  })
  const stored = await readFile(rulesPath, 'utf8')
  expect(stored).toContain('no-em-dash')

  const assembly = await mounted.ctx.systemPrompt.assemble(assembleContextFor(root))
  const section = assembly.sections.find(candidate => candidate.name === 'personality:writing-rules')
  expect(section?.text).toBe('More specific rules take priority.\n- Prefer no em dash.')

  const preview = await call(mounted.ctx, root, 'personality_apply', {
    writingRules: { action: 'preview' },
    confirm: true,
  })
  expect(preview.isError, text(preview)).toBe(false)
  expect(text(preview)).toContain('Injected text:')
  expect(text(preview)).toContain('- Prefer no em dash.')

  const duplicate = await call(mounted.ctx, root, 'personality_apply', {
    writingRules: {
      action: 'add',
      id: 'no-em-dash',
      text: 'Again.',
    },
    confirm: true,
  })
  expect(duplicate.isError, text(duplicate)).toBe(false)
  expect(text(duplicate)).toContain('personality_apply failed (add)')
  expect(text(duplicate)).toContain('already exists')
})

test('personality_apply rejects two or no write payloads and a non-literal confirm without writing', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)

  const both = await call(mounted.ctx, root, 'personality_apply', {
    candidates: { action: 'status', proposalId: 'pp_test' },
    writingRules: { action: 'list' },
    confirm: true,
  })
  expect(both.isError, text(both)).toBe(false)
  expect(text(both)).toContain('pass exactly one of candidates or writingRules, not both')

  const neither = await call(mounted.ctx, root, 'personality_apply', { confirm: true })
  expect(neither.isError, text(neither)).toBe(false)
  expect(text(neither)).toContain('pass candidates or writingRules')

  const unconfirmed = await call(mounted.ctx, root, 'personality_apply', {
    writingRules: { action: 'add', id: 'no-em-dash', text: 'Prefer no em dash.' },
    confirm: false,
  })
  expect(unconfirmed.isError, text(unconfirmed)).toBe(false)
  expect(text(unconfirmed)).toContain('personality_apply failed (add): confirm must be the literal true')
  const seeded = await readFile(join(project, 'home', 'personality', 'WRITING_RULES.yaml'), 'utf8')
  expect(seeded).not.toContain('no-em-dash')
})

test('personality_apply treats an agent without a declared role as a root', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  const apply = mounted.ctx.tools.get('personality_apply', root)
  const result = await apply?.execute(
    { writingRules: { action: 'list' }, confirm: true },
    { agent: { role: undefined }, signal } as never,
  )
  expect(result).toMatchObject({ applied: [], path: join(project, 'home', 'personality', 'WRITING_RULES.yaml'), writingRules: { action: 'list', ok: true } })
})

test('registers a generic contribution without any capability-list metadata', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  expect(mounted.ctx.dafeiyu.status()).toEqual([{ id: 'personality', state: 'active' }])
  expect(mounted.ctx.tools.get('personality_analyze', root)).toBeDefined()
})

test('personality_analyze reads the current session and returns evidence candidates', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  appendUser(root, '以后回复请用中文。')

  const result = await call(mounted.ctx, root, 'personality_analyze', { scope: { kind: 'current' } })
  expect(result.isError, text(result)).toBe(false)
  expect(text(result)).toContain('style.reply-style')
  expect(text(result)).toContain('personality-root#')
  expect(text(result)).toContain('以后回复请用中文。')
  expect(await readFile(join(project, 'home', 'personality', 'PERSONALITY.md'), 'utf8').catch(() => '')).toBe('')
})

test('personality_apply prepares from server candidate ids, model confirm cannot write, and user approval applies atomically', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  appendUser(root, '以后回复请用中文。')
  const analyzed = await call(mounted.ctx, root, 'personality_analyze', { scope: { kind: 'current' } })
  const candidateId = candidateIdOf(text(analyzed))
  expect(candidateId).toMatch(/^pc_/u)
  expect(text(analyzed)).not.toContain('用中文回答')
  await expect(stat(join(project, 'home', 'personality', 'PERSONALITY.md'))).rejects.toThrow()

  const prepared = await call(mounted.ctx, root, 'personality_apply', {
    candidates: { action: 'prepare', candidateIds: [candidateId] },
    confirm: true,
  })
  expect(prepared.isError, text(prepared)).toBe(false)
  expect(text(prepared)).toContain('pending')
  expect(text(prepared)).toContain('/personality approve')
  expect(text(prepared)).toContain('以后回复请用中文。')
  expect(text(prepared)).toContain('personality-root#')
  await expect(stat(join(project, 'home', 'personality', 'PERSONALITY.md'))).rejects.toThrow()
  const proposalId = proposalIdOf(text(prepared))

  const status = await call(mounted.ctx, root, 'personality_apply', {
    candidates: { action: 'status', proposalId },
    confirm: true,
  })
  expect(text(status)).toContain('pending')
  await expect(stat(join(project, 'home', 'personality', 'PERSONALITY.md'))).rejects.toThrow()

  const approved = await runCommand(mounted.ctx, root, `/personality approve ${proposalId}`)
  expect(approved.kind, approved.text).toBe('success')
  expect(approved.text).toContain('applied')
  expect(approved.text).toContain('approved via slash-command'.replace('approved', 'Approved'))
  const stored = parsePersonalityDocument(await readFile(join(project, 'home', 'personality', 'PERSONALITY.md'), 'utf8'))
  expect(stored.entries).toHaveLength(1)
  expect(stored.entries[0]?.kind).toBe('style')
  expect(stored.entries[0]?.id).toMatch(/^style\.reply-style-/u)
  expect(stored.entries[0]?.text).toBe('以后回复请用中文。')
  expect(await promptText(mounted.ctx, root)).toContain('以后回复请用中文。')

  const applied = await call(mounted.ctx, root, 'personality_apply', {
    candidates: { action: 'status', proposalId },
  })
  expect(text(applied)).toContain('applied')
  expect(text(applied)).toContain('Receipt: applied')
})

test('personality_apply refuses forged, hand-written, and replayed candidate batches without writing', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  const forged = await call(mounted.ctx, root, 'personality_apply', {
    candidates: { action: 'prepare', candidateIds: ['pc_00000000-0000-0000-0000-000000000000'] },
    confirm: true,
  })
  expect(forged.isError, text(forged)).toBe(false)
  expect(text(forged)).toContain('unknown candidate id')
  expect(text(forged)).toContain('No personality entry was written')
  await expect(stat(join(project, 'home', 'personality', 'PERSONALITY.md'))).rejects.toThrow()

  const handWritten = await call(mounted.ctx, root, 'personality_apply', {
    candidates: [{ kind: 'style', name: 'language', text: '用中文回答。', evidence: [{ sessionId: 'personality-root', seq: 1, quote: '用中文回答。' }] }],
    confirm: true,
  })
  expect(handWritten.isError).toBe(true)
  await expect(stat(join(project, 'home', 'personality', 'PERSONALITY.md'))).rejects.toThrow()

  appendUser(root, '以后回复请用中文。')
  const analyzed = await call(mounted.ctx, root, 'personality_analyze', { scope: { kind: 'current' } })
  const candidateId = candidateIdOf(text(analyzed))
  const tampered = `${candidateId.slice(0, -1)}${candidateId.endsWith('0') ? '1' : '0'}`
  const tamperedResult = await call(mounted.ctx, root, 'personality_apply', {
    candidates: { action: 'prepare', candidateIds: [tampered] },
    confirm: true,
  })
  expect(text(tamperedResult)).toContain('unknown candidate id')
  await expect(stat(join(project, 'home', 'personality', 'PERSONALITY.md'))).rejects.toThrow()

  const prepared = await call(mounted.ctx, root, 'personality_apply', {
    candidates: { action: 'prepare', candidateIds: [candidateId] },
    confirm: true,
  })
  const proposalId = proposalIdOf(text(prepared))
  const reused = await call(mounted.ctx, root, 'personality_apply', {
    candidates: { action: 'prepare', candidateIds: [candidateId] },
    confirm: true,
  })
  expect(text(reused)).toContain('already used')
  expect((await runCommand(mounted.ctx, root, `/personality approve ${proposalId}`)).kind).toBe('success')
  const replaced = await call(mounted.ctx, root, 'personality_apply', {
    candidates: { action: 'prepare', candidateIds: [candidateId] },
    confirm: true,
  })
  expect(text(replaced)).toContain('already used')
  const replay = await runCommand(mounted.ctx, root, `/personality approve ${proposalId}`)
  expect(replay.kind).toBe('error')
  expect(replay.text).toContain('not pending')
  const stored = parsePersonalityDocument(await readFile(join(project, 'home', 'personality', 'PERSONALITY.md'), 'utf8'))
  expect(stored.entries).toHaveLength(1)
})

test('personality proposals reject cross-session use, rejection, cancellation, expiry, and evidence drift without writing', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  const other = await createRoot(mounted, 'personality-other')
  appendUser(root, '以后回复请用中文。')
  const analyzeRoot = async (): Promise<string> => candidateIdOf(text(await call(mounted.ctx, root, 'personality_analyze', { scope: { kind: 'current' } })))

  const first = proposalIdOf(text(await call(mounted.ctx, root, 'personality_apply', {
    candidates: { action: 'prepare', candidateIds: [await analyzeRoot()] }, confirm: true,
  })))
  const crossSession = await runCommand(mounted.ctx, other, `/personality approve ${first}`)
  expect(crossSession.kind).toBe('error')
  expect(crossSession.text).toContain('same session')
  const crossStatus = await call(mounted.ctx, other, 'personality_apply', { candidates: { action: 'status', proposalId: first } })
  expect(text(crossStatus)).toContain('different user or session')
  await expect(stat(join(project, 'home', 'personality', 'PERSONALITY.md'))).rejects.toThrow()
  expect((await runCommand(mounted.ctx, root, `/personality reject ${first}`)).kind).toBe('success')
  const rejectedApprove = await runCommand(mounted.ctx, root, `/personality approve ${first}`)
  expect(rejectedApprove.kind).toBe('error')
  await expect(stat(join(project, 'home', 'personality', 'PERSONALITY.md'))).rejects.toThrow()

  const second = proposalIdOf(text(await call(mounted.ctx, root, 'personality_apply', {
    candidates: { action: 'prepare', candidateIds: [await analyzeRoot()] }, confirm: true,
  })))
  expect((await runCommand(mounted.ctx, root, `/personality cancel ${second}`)).kind).toBe('success')
  expect((await runCommand(mounted.ctx, root, `/personality approve ${second}`)).kind).toBe('error')
  await expect(stat(join(project, 'home', 'personality', 'PERSONALITY.md'))).rejects.toThrow()

  const third = proposalIdOf(text(await call(mounted.ctx, root, 'personality_apply', {
    candidates: { action: 'prepare', candidateIds: [await analyzeRoot()] }, confirm: true,
  })))
  const realNow = Date.now
  const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(realNow() + 60 * 60 * 1000)
  try {
    const expired = await runCommand(mounted.ctx, root, `/personality approve ${third}`)
    expect(expired.kind).toBe('error')
    expect(expired.text).toContain('expired')
  } finally {
    nowSpy.mockRestore()
  }
  await expect(stat(join(project, 'home', 'personality', 'PERSONALITY.md'))).rejects.toThrow()

  // Forged evidence that never came from analyzePersonality: a phantom seq, a wrong quote, and a
  // non-user source all fail re-verification after the user approval record is written.
  const store = mounted.ctx.personalityProposals
  const seq = userSeq(root)
  const issued = store.issueAnalysis({
    userId: 'owner',
    sessionId: 'personality-root',
    scope: { kind: 'current' },
    callerCwd: project,
    candidates: [
      { candidateId: 'ignored', kind: 'style', name: 'forged', text: '伪造摘录。', evidence: [{ sessionId: 'personality-root', seq: 999, quote: '伪造摘录。' }], occurrences: 1, confidence: 'medium' },
      { candidateId: 'ignored-2', kind: 'style', name: 'wrong-quote', text: '改写摘录。', evidence: [{ sessionId: 'personality-root', seq, quote: '改写摘录。' }], occurrences: 1, confidence: 'medium' },
    ],
  })
  const forgedProposal = store.prepareCandidates({ userId: 'owner', sessionId: 'personality-root', candidateIds: [issued.candidates[0]!.candidateId] })
  const approved = await runCommand(mounted.ctx, root, `/personality approve ${forgedProposal.proposalId}`)
  expect(approved.kind).toBe('error')
  expect(approved.text).toContain('not present in the session log')
  expect(store.getForSession('owner', 'personality-root', forgedProposal.proposalId).state).toBe('failed')
  await expect(stat(join(project, 'home', 'personality', 'PERSONALITY.md'))).rejects.toThrow()

  const driftProposal = store.prepareCandidates({ userId: 'owner', sessionId: 'personality-root', candidateIds: [issued.candidates[1]!.candidateId] })
  const drift = await runCommand(mounted.ctx, root, `/personality approve ${driftProposal.proposalId}`)
  expect(drift.kind).toBe('error')
  expect(drift.text).toContain('no longer matches its exact excerpt')
  expect(store.getForSession('owner', 'personality-root', driftProposal.proposalId).state).toBe('failed')
  await expect(stat(join(project, 'home', 'personality', 'PERSONALITY.md'))).rejects.toThrow()
})

test('unloading the provider removes the capability, tools, and sections', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  expect(mounted.ctx.tools.get('personality_analyze', root)).toBeDefined()

  await mounted.personalityFiber.dispose()

  expect(mounted.ctx.dafeiyu.status()).toEqual([])
  expect(mounted.ctx.tools.get('personality_analyze', root)).toBeUndefined()
  expect(await promptText(mounted.ctx, root)).toBe('')

  await mounted.ctx.plugin(Personality as never, {} as never)
  await until(() => mounted.ctx.dafeiyu.status().some(entry => entry.id === 'personality' && entry.state === 'active'))
  const restored = await createRoot(mounted, 'personality-restored')
  expect(mounted.ctx.tools.get('personality_analyze', restored)).toBeDefined()
  expect(mounted.ctx.tools.get('personality_apply', restored)).toBeDefined()
  expect((await mounted.ctx.systemPrompt.assemble(assembleContextFor(restored))).sections
    .some(section => section.name === 'personality')).toBe(true)
})

test('a completed turn leaves PERSONALITY.md absent and records no turn-end write', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  root.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  await settle()

  expect(mounted.ctx.dafeiyu.status()[0]?.lastTurnAt).toBeUndefined()
  await expect(stat(join(project, 'home', 'personality', 'PERSONALITY.md'))).rejects.toThrow()
})

test('personality_analyze can scan a named session in the same workspace', async () => {
  const mounted = await mount()
  await createRoot(mounted)
  const other = await createRoot(mounted, 'personality-other')
  appendUser(other, '以后回复请用英文。')
  const result = await call(mounted.ctx, other, 'personality_analyze', {
    scope: { kind: 'session', sessionId: 'personality-other' },
  })
  expect(result.isError, text(result)).toBe(false)
  expect(text(result)).toContain('personality-other#')
  expect(text(result)).toContain('以后回复请用英文。')
})

test('personality_analyze rejects identity as a candidate kind', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  const analyze = mounted.ctx.tools.get('personality_analyze', root)
  const kinds = (analyze?.parameters as {
    properties?: { kinds?: { items?: { enum?: readonly string[] } } }
  } | undefined)?.properties?.kinds?.items?.enum
  expect(kinds).toEqual(['understanding', 'preference', 'style', 'character', 'value', 'opinion'])
  await expect(analyzePersonality(
    mounted.ctx,
    root.session,
    { scope: { kind: 'current' }, kinds: ['identity'] } as never,
    signal,
  )).rejects.toThrow(/identity is manual-only/u)
})

test('personality_apply rejects an in-batch duplicate target before any write', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  appendUser(root, '以后回复请用中文。')
  const store = mounted.ctx.personalityProposals
  const seq = userSeq(root)
  const issued = store.issueAnalysis({
    userId: 'owner',
    sessionId: 'personality-root',
    scope: { kind: 'current' },
    callerCwd: project,
    candidates: [
      { candidateId: 'ignored', kind: 'style', name: 'dup', text: '以后回复请用中文。', evidence: [{ sessionId: 'personality-root', seq, quote: '以后回复请用中文。' }], occurrences: 1, confidence: 'medium' },
      { candidateId: 'ignored-2', kind: 'style', name: 'dup', text: '以后回复请用中文。', evidence: [{ sessionId: 'personality-root', seq, quote: '以后回复请用中文。' }], occurrences: 1, confidence: 'medium' },
    ],
  })
  const proposal = store.prepareCandidates({
    userId: 'owner', sessionId: 'personality-root', candidateIds: issued.candidates.map(candidate => candidate.candidateId),
  })
  const result = await runCommand(mounted.ctx, root, `/personality approve ${proposal.proposalId}`)
  expect(result.kind).toBe('error')
  expect(result.text).toContain('duplicate target')
  expect(store.getForSession('owner', 'personality-root', proposal.proposalId).state).toBe('failed')
  await expect(stat(join(project, 'home', 'personality', 'PERSONALITY.md'))).rejects.toThrow()
})

test('personality_analyze scans the current session by its own id', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  appendUser(root, '不是这个意思，我是说保留原文。')
  const result = await call(mounted.ctx, root, 'personality_analyze', {
    scope: { kind: 'session', sessionId: 'personality-root' },
  })
  expect(result.isError, text(result)).toBe(false)
  expect(text(result)).toContain('understanding.explicit-correction')
})

test('personality_analyze scans the recent workspace sessions', async () => {
  const mounted = await mount()
  const first = await createRoot(mounted)
  const second = await createRoot(mounted, 'personality-recent-2')
  appendUser(first, '以后回复请用中文。')
  appendUser(second, '以后回复请用英文。')
  const result = await call(mounted.ctx, second, 'personality_analyze', {
    scope: { kind: 'recent', limit: 2 },
  })
  expect(result.isError, text(result)).toBe(false)
  expect(text(result)).toContain('Scanned 2 session(s)')
})

test('personality_analyze warns for an unreadable or out-of-workspace session', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  const otherDir = join(project, 'other')
  await mkdir(join(otherDir, '.git'), { recursive: true })
  const other = await mounted.harness.create(SessionId('outside-workspace'), {}, { cwd: otherDir })
  await until(() => mounted.ctx.tools.get('personality_analyze', other) !== undefined)
  const result = await call(mounted.ctx, root, 'personality_analyze', {
    scope: { kind: 'session', sessionId: 'outside-workspace' },
  })
  expect(result.isError, text(result)).toBe(false)
  expect(text(result)).toContain('not readable in this workspace')
})

test('personality_analyze rejects invalid candidate bounds', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  const zero = await call(mounted.ctx, root, 'personality_analyze', {
    scope: { kind: 'recent', limit: 0 },
  })
  expect(zero.isError).toBe(true)
  const many = await call(mounted.ctx, root, 'personality_analyze', {
    scope: { kind: 'current' },
    maxCandidates: 21,
  })
  expect(many.isError).toBe(true)
})

test('personality_apply rejects an empty candidate list', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  const result = await call(mounted.ctx, root, 'personality_apply', { candidates: { action: 'prepare', candidateIds: [] }, confirm: true })
  expect(result.isError).toBe(false)
  expect(text(result)).toContain('1 to 20 server-issued candidate ids')
  await expect(stat(join(project, 'home', 'personality', 'PERSONALITY.md'))).rejects.toThrow()
})

test('personality_analyze reads a named session from a root caller', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  const other = await createRoot(mounted, 'personality-other-root')
  appendUser(other, '以后回复请用英文。')
  const result = await call(mounted.ctx, root, 'personality_analyze', {
    scope: { kind: 'session', sessionId: 'personality-other-root' },
  })
  expect(result.isError, text(result)).toBe(false)
  expect(text(result)).toContain('personality-other-root#')
})

test('personality_analyze handles a caller without cwd and a recent scan', async () => {
  const mounted = await mount()
  const noCwd = await mounted.harness.create(SessionId('personality-no-cwd'), {}, {})
  await until(() => mounted.ctx.tools.get('personality_analyze', noCwd) !== undefined)
  const named = await call(mounted.ctx, noCwd, 'personality_analyze', {
    scope: { kind: 'session', sessionId: 'personality-root' },
  })
  expect(named.isError, text(named)).toBe(false)
  expect(text(named)).toContain('no cwd')

  const recent = await call(mounted.ctx, noCwd, 'personality_analyze', {
    scope: { kind: 'recent', limit: 2 },
  })
  expect(recent.isError, text(recent)).toBe(false)
  expect(text(recent)).toContain('only the current session')
})

test('personality_analyze reports an unreadable authorized session', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  vi.spyOn(mounted.ctx.sessionQuery, 'observeSession').mockRejectedValueOnce(new Error('unreadable log'))
  const result = await call(mounted.ctx, root, 'personality_analyze', { scope: { kind: 'current' } })
  expect(result.isError, text(result)).toBe(false)
  expect(text(result)).toContain('unreadable log')
})

test('personality_analyze aggregates repeated evidence and truncates candidates', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  appendUser(root, '以后回复请用中文。', 1)
  appendUser(root, '以后回复请用中文。', 2)
  appendUser(root, '以后回复请用中文。', 3)
  appendUser(root, '以后回复请用中文。', 4)
  appendUser(root, '以后回复请用英文。', 5)
  const repeated = await call(mounted.ctx, root, 'personality_analyze', { scope: { kind: 'current' } })
  expect(text(repeated)).toContain('[high, 4x]')

  const truncated = await call(mounted.ctx, root, 'personality_analyze', {
    scope: { kind: 'current' },
    maxCandidates: 1,
  })
  expect(text(truncated)).toContain('(truncated)')
})

test('personality_analyze handles a user message without a turn and a non-user event', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  root.session.append('user/message', createUserMessage({
    content: [{ type: 'text', text: '以后回复请用中文。' }],
    source: { kind: 'user' },
  }), { surfaceOp: 'append' })
  const noTurn = await call(mounted.ctx, root, 'personality_analyze', { scope: { kind: 'current' } })
  expect(text(noTurn)).toContain('reply-style')
  expect(text(noTurn)).not.toContain('(turn ')

  root.session.append('turn/start', { turn: 7 })
  root.session.append('turn/end', { turn: 7, reason: { kind: 'completed' } })
  const ended = await call(mounted.ctx, root, 'personality_analyze', { scope: { kind: 'current' } })
  expect(ended.isError).toBe(false)
})

test('personality_analyze ignores non-user, ordinary, and overlong messages', async () => {
  const mounted = await mount()
  const root = await createRoot(mounted)
  root.session.append('user/message', createUserMessage({
    content: [{ type: 'text', text: 'ordinary instruction' }],
    source: { kind: 'user' },
  }), { surfaceOp: 'append' })
  const ordinary = await call(mounted.ctx, root, 'personality_analyze', { scope: { kind: 'current' } })
  expect(text(ordinary)).toContain('0 candidate(s)')

  root.session.append('user/message', createUserMessage({
    content: [{ type: 'text', text: `以后${'x'.repeat(400)}` }],
    source: { kind: 'user' },
  }), { surfaceOp: 'append' })
  const overlong = await call(mounted.ctx, root, 'personality_analyze', { scope: { kind: 'current' } })
  expect(text(overlong)).toContain('0 candidate(s)')
})

test('activation fails when the legacy source is not a file', async () => {
  await mkdir(join(project, 'home', 'personality', 'PERSONALITY.md'), { recursive: true })
  const mounted = await mount()
  await until(() => mounted.ctx.dafeiyu.status()[0]?.state === 'failed')
  expect(mounted.ctx.dafeiyu.status()[0]?.failure).toMatch(/not a regular file/u)
})
