/**
 * Settings Remote tests: output-style read/save with slot validation and the
 * version guard, writing-rules read/mutation with server limits, stale
 * conflicts, and corrupt-file handling.
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import { createDshStore } from '@deepseek-ai/dsh-store-atom/src/api.ts'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { DEFAULT_OUTPUT_STYLE, DEFAULT_OUTPUT_STYLE_TEXT } from '../src/defaults.ts'
import { outputStylePath, renderOutputStyle } from '../src/output-style.ts'
import { writingRulesPath } from '../src/writing-rules.ts'
import PersonalityRemote from '../src/remote.ts'

const signal = new AbortController().signal

let project: string
let ctx: Context
let remote: PersonalityRemote

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-personality-remote-'))
  vi.stubEnv('DSH_HOME', join(project, 'home'))
  ctx = new Context()
  await ctx.plugin(LocalFileSystem, { cwd: project })
  ctx.provide('dshStore', createDshStore(ctx, false))
  await ctx.plugin(PersonalityRemote)
  remote = ctx.get('personalityRemote') as PersonalityRemote
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
})

test('reads a missing slot with defaults and choices, then saves and guards the version', async () => {
  const missing = await remote.readOutputStyle('ordinary', signal)
  expect(missing).toMatchObject({
    slot: 'ordinary',
    status: 'missing',
    config: DEFAULT_OUTPUT_STYLE,
    path: outputStylePath(),
  })
  expect(missing.version).toBeUndefined()
  expect(missing.choices.tone).toEqual(['direct', 'dry', 'warm', 'neutral'])
  expect(missing.choices.dispatchVoice).toEqual(['terse', 'coaching', 'neutral'])

  const saved = await remote.saveOutputStyle({
    slot: 'super',
    fields: { tone: 'dry', length: 'normal', leadWithConclusion: false, lists: 'steps', dispatchVoice: 'coaching' },
  }, signal)
  expect(saved).toMatchObject({
    slot: 'super',
    status: 'present',
    config: { tone: 'dry', length: 'normal', leadWithConclusion: false, lists: 'steps', dispatchVoice: 'coaching' },
  })
  expect(saved.version).toBeDefined()
  expect(await readFile(outputStylePath('super'), 'utf8')).toContain('tone: dry')

  await writeFile(outputStylePath('super'), renderOutputStyle({ ...DEFAULT_OUTPUT_STYLE, tone: 'warm' }), 'utf8')
  const stale = await remote.saveOutputStyle({
    slot: 'super',
    fields: { tone: 'neutral', length: 'normal', leadWithConclusion: false, lists: 'steps', dispatchVoice: 'coaching' },
    expectedVersion: saved.version as string,
  }, signal).catch((error: unknown) => error)
  expect(remoteErrorOf(stale)).toMatchObject({ code: 'personality/stale-version' })
  expect(stale).toBeInstanceOf(Error)
  expect(await readFile(outputStylePath('super'), 'utf8')).toContain('tone: warm')
})

test('refuses an unknown slot, unknown enum, and an unparseable existing file without writing', async () => {
  const slot = await remote.readOutputStyle('fancy', signal).catch((error: unknown) => error)
  expect(remoteErrorOf(slot)).toMatchObject({ code: 'personality/invalid-slot', details: { slot: 'fancy' } })

  const invalid = await remote.saveOutputStyle({
    slot: 'ordinary',
    fields: { tone: 'loud', length: 'terse', leadWithConclusion: true, lists: 'comparisons', dispatchVoice: 'terse' },
  }, signal).catch((error: unknown) => error)
  expect(remoteErrorOf(invalid)).toMatchObject({ code: 'personality/invalid-output-style' })
  await expect(readFile(outputStylePath(), 'utf8')).rejects.toThrow()

  await mkdir(dirname(outputStylePath()), { recursive: true })
  await writeFile(outputStylePath(), 'version: 1\ntone: loud\nlength: terse\nleadWithConclusion: true\nlists: comparisons\ndispatchVoice: terse\n', 'utf8')
  const view = await remote.readOutputStyle('ordinary', signal)
  expect(view.status).toBe('invalid')
  expect(view.error).toContain('tone must be one of')
  expect(view.config).toBeUndefined()
  const refused = await remote.saveOutputStyle({
    slot: 'ordinary',
    fields: { tone: 'warm', length: 'terse', leadWithConclusion: true, lists: 'comparisons', dispatchVoice: 'terse' },
    expectedVersion: view.version as string,
  }, signal).catch((error: unknown) => error)
  expect(remoteErrorOf(refused)).toMatchObject({ code: 'personality/file-invalid' })
  expect(await readFile(outputStylePath(), 'utf8')).toContain('tone: loud')
})

test('saves an ordinary slot through its version fence and ignores the other slot', async () => {
  await mkdir(dirname(outputStylePath()), { recursive: true })
  await writeFile(outputStylePath(), DEFAULT_OUTPUT_STYLE_TEXT, 'utf8')
  const view = await remote.readOutputStyle('ordinary', signal)
  expect(view.status).toBe('present')
  const saved = await remote.saveOutputStyle({
    slot: 'ordinary',
    fields: { ...(view.config as NonNullable<typeof view.config>), tone: 'warm' },
    expectedVersion: view.version as string,
  }, signal)
  expect(saved.config?.tone).toBe('warm')
  expect(saved.version).not.toBe(view.version)
  expect((await remote.readOutputStyle('super', signal)).status).toBe('missing')
})

test('reads and mutates writing rules through the version guard and server limits', async () => {
  const empty = await remote.readWritingRules(signal)
  expect(empty).toMatchObject({
    status: 'ok',
    rules: [],
    resident: [],
    onDemand: [],
    residentLimit: 20,
    preview: '',
    limits: { maxRules: 100, maxTextChars: 240, maxEnabledTextBytes: 32768 },
  })

  const added = await remote.applyWritingRules({
    input: { action: 'add', id: 'no-em-dash', text: 'No em dash.', order: 10 },
  }, signal)
  expect(added).toMatchObject({ status: 'ok', rules: [{ id: 'no-em-dash', enabled: true, order: 10 }] })
  expect(added.preview).toContain('More specific rules take priority.')
  expect(added.version).toBeDefined()

  const stale = await remote.applyWritingRules({
    input: { action: 'disable', id: 'no-em-dash' },
  }, signal).catch((error: unknown) => error)
  expect(remoteErrorOf(stale)).toMatchObject({ code: 'personality/stale-version' })
  expect((await remote.readWritingRules(signal)).rules[0]?.enabled).toBe(true)

  const disabled = await remote.applyWritingRules({
    input: { action: 'disable', id: 'no-em-dash' },
    expectedVersion: added.version as string,
  }, signal)
  expect(disabled.rules[0]?.enabled).toBe(false)
  expect(disabled.preview).toBe('')

  const invalid = await remote.applyWritingRules({
    input: { action: 'add', id: 'too-long', text: 'x'.repeat(241) },
    expectedVersion: disabled.version as string,
  }, signal).catch((error: unknown) => error)
  expect(remoteErrorOf(invalid)).toMatchObject({ code: 'personality/invalid-writing-rules' })
  expect(invalid instanceof Error && invalid.message).toContain('over the 240-character limit')

  const badAction = await remote.applyWritingRules({
    input: { action: 'explode' },
    expectedVersion: disabled.version as string,
  }, signal).catch((error: unknown) => error)
  expect(remoteErrorOf(badAction)).toMatchObject({ code: 'personality/invalid-writing-rules' })
})

test('splits resident rules from on-demand rules and preview leaves the file untouched', async () => {
  await mkdir(dirname(writingRulesPath()), { recursive: true })
  const rules = Array.from({ length: 22 }, (_, index) => [
    `  - id: rule-${String(index).padStart(2, '0')}`,
    `    text: 规则${String(index)}。`,
    '    enabled: true',
    `    order: ${String(index)}`,
  ].join('\n')).join('\n')
  await writeFile(writingRulesPath(), `version: 1\nrules:\n${rules}\n`, 'utf8')
  const before = await readFile(writingRulesPath(), 'utf8')
  const view = await remote.readWritingRules(signal)
  expect(view.resident).toHaveLength(20)
  expect(view.onDemand.map(rule => rule.id)).toEqual(['rule-20', 'rule-21'])
  expect(view.preview).toContain('2 rule(s) not injected: resident limit is 20.')
  const preview = await remote.applyWritingRules({
    input: { action: 'preview' },
    expectedVersion: view.version as string,
  }, signal)
  expect(preview.preview).toBe(view.preview)
  expect(await readFile(writingRulesPath(), 'utf8')).toBe(before)
})

test('reports a corrupt writing-rules file and refuses mutation until it is repaired', async () => {
  await mkdir(dirname(writingRulesPath()), { recursive: true })
  await writeFile(writingRulesPath(), 'version: 1\nrules: nope\n', 'utf8')
  const view = await remote.readWritingRules(signal)
  expect(view.status).toBe('invalid')
  expect(view.error).toContain('rules must be a sequence')
  expect(view.rules).toEqual([])
  const refused = await remote.applyWritingRules({
    input: { action: 'add', text: 'new rule' },
    expectedVersion: view.version as string,
  }, signal).catch((error: unknown) => error)
  expect(remoteErrorOf(refused)).toMatchObject({ code: 'personality/file-invalid' })
  expect(await readFile(writingRulesPath(), 'utf8')).toBe('version: 1\nrules: nope\n')
})

test('writes canonical output-style text from validated fields', () => {
  expect(renderOutputStyle({ ...DEFAULT_OUTPUT_STYLE, tone: 'warm' })).toBe(DEFAULT_OUTPUT_STYLE_TEXT.replace('tone: direct', 'tone: warm'))
})
