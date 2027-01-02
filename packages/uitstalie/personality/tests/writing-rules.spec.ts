/**
 * Writing-rules tests: schema and budget validation, canonical preview,
 * CRUD mutation, version-guarded reads/writes, and automatic ids.
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import * as SystemEnvironmentPlugin from '@deepseek-ai/dsh-system-environment'
import { stringify as stringifyYaml } from 'yaml'
import { EMPTY_WRITING_RULES_TEXT } from '../src/defaults.ts'
import {
  EMPTY_WRITING_RULES,
  mutateWritingRules,
  parseWritingRules,
  previewWritingRules,
  readWritingRulesFromHome,
  readWritingRules,
  renderWritingRules,
  WRITING_RULES_MAX_TEXT_BYTES,
  WRITING_RULES_MAX_TEXT_CHARS,
  WRITING_RULES_PRIORITY_LINE,
  WRITING_RULES_RESIDENT_MAX,
  splitWritingRules,
  writingRulesPath,
  writeWritingRules,
} from '../src/writing-rules.ts'
import type { WritingRule, WritingRulesDocument } from '../src/writing-rules.ts'

let project: string
let ctx: Context

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsh-personality-writing-rules-'))
  ctx = new Context()
  await ctx.plugin(LocalFileSystem, { cwd: project })
  await ctx.plugin(SystemEnvironmentPlugin, { env: { DSH_HOME: join(project, 'home') } })
})

afterEach(async () => {
  vi.restoreAllMocks()
  await ctx.fiber.dispose()
  await rm(project, { recursive: true, force: true })
})

/** Build one valid rule. */
function rule(id: string, text: string, order: number, enabled = true): WritingRule {
  return { id, text, enabled, order }
}

/** Build one document. */
function documentWith(rules: readonly WritingRule[]): WritingRulesDocument {
  return { version: 1, rules }
}

/** Build raw YAML for a document. */
function raw(rules: readonly unknown[]): string {
  return stringifyYaml({ version: 1, rules }, { lineWidth: 0 })
}

test('parses the empty seed and renders it canonically', () => {
  expect(parseWritingRules(EMPTY_WRITING_RULES_TEXT)).toEqual(EMPTY_WRITING_RULES)
  expect(renderWritingRules(EMPTY_WRITING_RULES)).toBe(EMPTY_WRITING_RULES_TEXT)
})

test('rejects malformed YAML, revision, collection, entries, ids, and duplicates', () => {
  expect(() => parseWritingRules(': [bad')).toThrow(/not valid YAML/u)
  expect(() => parseWritingRules('version: 2\nrules: []\n')).toThrow(/version must be 1/u)
  expect(() => parseWritingRules('version: 1\nrules: nope\n')).toThrow(/rules must be a sequence/u)
  expect(() => parseWritingRules(raw([{ id: 'ok', text: 'x', enabled: 'yes', order: 10 }])))
    .toThrow(/needs string id\/text/u)
  expect(() => parseWritingRules(raw([{ id: 'Bad', text: 'x', enabled: true, order: 10 }])))
    .toThrow(/lower-kebab-case/u)
  expect(() => parseWritingRules(raw([rule('same', 'one', 10), rule('same', 'two', 20)])))
    .toThrow(/duplicate rule id/u)
  expect(() => parseWritingRules(raw(Array.from({ length: 101 }, (_, index) => rule(`r-${String(index)}`, 'x', index)))))
    .toThrow(/over the 100-rule limit/u)
  expect(() => parseWritingRules(raw([rule('long', 'x'.repeat(WRITING_RULES_MAX_TEXT_CHARS + 1), 10)])))
    .toThrow(/over the 240-character limit/u)
  expect(() => parseWritingRules(raw(Array.from({ length: 100 }, (_, index) => rule(`r-${String(index)}`, '中'.repeat(240), index)))))
    .toThrow(new RegExp(`over the ${String(WRITING_RULES_MAX_TEXT_BYTES)}-byte limit`, 'u'))
  expect(() => parseWritingRules(raw([{ id: 'order', text: 'x', enabled: true, order: 1.5 }])))
    .toThrow(/order must be a safe integer/u)
})

test('previews only enabled rules in order then id', () => {
  const document = documentWith([
    rule('late', 'Late.', 20),
    rule('hidden', 'Hidden.', 10, false),
    rule('b', 'B.', 10),
    rule('a', 'A.', 10),
    rule('z', 'Z.', 10),
  ])
  expect(previewWritingRules(document)).toBe(`${WRITING_RULES_PRIORITY_LINE}\n- A.\n- B.\n- Z.\n- Late.`)
  expect(previewWritingRules(EMPTY_WRITING_RULES)).toBe('')
})

test('keeps only the first 20 enabled rules resident and reports the remainder as on demand', () => {
  const document = documentWith(Array.from({ length: 22 }, (_, index) =>
    rule(`r-${String(index).padStart(3, '0')}`, `Rule ${String(index)}.`, index)))
  const text = previewWritingRules(document)
  expect(text.startsWith(`${WRITING_RULES_PRIORITY_LINE}\n`)).toBe(true)
  expect(WRITING_RULES_RESIDENT_MAX).toBe(20)
  expect(text).toContain('- Rule 19.')
  expect(text).not.toContain('- Rule 20.')
  expect(text).toContain(`2 rule(s) not injected: resident limit is ${String(WRITING_RULES_RESIDENT_MAX)}.`)
  const layers = splitWritingRules(document)
  expect(layers.resident.map(item => item.id)).toEqual(Array.from({ length: 20 }, (_, index) => `r-${String(index).padStart(3, '0')}`))
  expect(layers.onDemand.map(item => item.id)).toEqual(['r-020', 'r-021'])
})

test('reads WRITING_RULES.yaml from DSH_HOME directly: missing is empty, malformed propagates', async () => {
  const path = join(project, 'home', 'personality', 'WRITING_RULES.yaml')
  expect(await readWritingRulesFromHome(undefined, ctx.systemEnvironment)).toEqual({ path, document: EMPTY_WRITING_RULES })
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, 'version: 1\nrules: nope\n', 'utf8')
  await expect(readWritingRulesFromHome(undefined, ctx.systemEnvironment)).rejects.toThrow(/rules must be a sequence/u)
  const document = documentWith([rule('no-em-dash', 'No em dash.', 10)])
  await writeFile(path, renderWritingRules(document), 'utf8')
  expect((await readWritingRulesFromHome(undefined, ctx.systemEnvironment)).document).toEqual(document)
})

test('mutates rules through add, update, enable, disable, remove, list, and preview', () => {
  let current = EMPTY_WRITING_RULES
  const added = mutateWritingRules(current, { action: 'add', text: 'Use active voice.' })
  current = added.document
  expect(current.rules).toEqual([rule('use-active-voice', 'Use active voice.', 10)])

  const second = mutateWritingRules(current, { action: 'add', id: 'no-em-dash', text: 'No em dash.', order: 20, enabled: false })
  current = second.document
  expect(current.rules).toHaveLength(2)
  expect(current.rules[1]).toEqual(rule('no-em-dash', 'No em dash.', 20, false))
  expect(() => mutateWritingRules(current, { action: 'add', id: 'no-em-dash', text: 'duplicate' }))
    .toThrow(/already exists/u)

  current = mutateWritingRules(current, { action: 'update', id: 'no-em-dash', text: 'No em dash in prose.', enabled: true }).document
  expect(current.rules[1]).toMatchObject({ id: 'no-em-dash', text: 'No em dash in prose.', enabled: true, order: 20 })
  current = mutateWritingRules(current, { action: 'disable', id: 'use-active-voice' }).document
  expect(previewWritingRules(current)).toBe(`${WRITING_RULES_PRIORITY_LINE}\n- No em dash in prose.`)
  current = mutateWritingRules(current, { action: 'enable', id: 'use-active-voice' }).document
  expect(previewWritingRules(current)).toContain('Use active voice.')
  expect(mutateWritingRules(current, { action: 'list' }).promptSection).toBe(previewWritingRules(current))
  expect(mutateWritingRules(current, { action: 'preview' }).promptSection).toBe(previewWritingRules(current))
  current = mutateWritingRules(current, { action: 'remove', id: 'use-active-voice' }).document
  expect(current.rules.map(candidate => candidate.id)).toEqual(['no-em-dash'])
})

test('rejects unknown rules, missing fields, and invalid ids', () => {
  expect(() => mutateWritingRules(EMPTY_WRITING_RULES, { action: 'update', id: 'missing', text: 'x' }))
    .toThrow(/does not exist/u)
  expect(() => mutateWritingRules(EMPTY_WRITING_RULES, { action: 'remove', id: 'missing' }))
    .toThrow(/does not exist/u)
  expect(() => mutateWritingRules(EMPTY_WRITING_RULES, { action: 'enable', id: 'missing' }))
    .toThrow(/does not exist/u)
  expect(() => mutateWritingRules(EMPTY_WRITING_RULES, { action: 'add' })).toThrow(/text is required/u)
  expect(() => mutateWritingRules(EMPTY_WRITING_RULES, { action: 'update' })).toThrow(/id is required/u)
  expect(() => mutateWritingRules(EMPTY_WRITING_RULES, { action: 'add', id: 'Bad', text: 'x' }))
    .toThrow(/lower-kebab-case/u)
})

test('generates a stable fallback id for non-Latin text and respects the rule count', () => {
  const added = mutateWritingRules(EMPTY_WRITING_RULES, { action: 'add', text: '先说结论。' })
  expect(added.document.rules[0]?.id).toMatch(/^rule-[0-9a-f]{8}$/u)
  let current = EMPTY_WRITING_RULES
  for (let index = 0; index < 100; index += 1) {
    current = mutateWritingRules(current, { action: 'add', id: `rule-${String(index)}`, text: 'x' }).document
  }
  expect(() => mutateWritingRules(current, { action: 'add', id: 'overflow', text: 'x' }))
    .toThrow(/over the 100-rule limit/u)
})

test('reads an empty file and a populated one, and enforces the version guard', async () => {
  expect(await readWritingRules(ctx)).toEqual({ path: writingRulesPath(ctx.systemEnvironment), document: EMPTY_WRITING_RULES })
  const document = documentWith([rule('no-em-dash', 'No em dash in prose.', 10)])
  await mkdir(dirname(writingRulesPath(ctx.systemEnvironment)), { recursive: true })
  await writeFile(writingRulesPath(ctx.systemEnvironment), renderWritingRules(document), 'utf8')
  const read = await readWritingRules(ctx, new AbortController().signal)
  expect(read.document).toEqual(document)
  expect(read.version).toBeDefined()

  await expect(writeWritingRules(ctx, document, 'stale')).rejects.toMatchObject({ code: 'FS_STALE_VERSION' })
  const written = await writeWritingRules(ctx, document, read.version)
  expect(written.version).toBeDefined()
})

test('rejects writes that violate the rule budget', () => {
  const tooMany = Array.from({ length: 101 }, (_, index) => rule(`r-${String(index)}`, 'x', index))
  expect(() => renderWritingRules(documentWith(tooMany))).toThrow(/over the 100-rule limit/u)
  expect(() => renderWritingRules(documentWith([rule('long', 'x'.repeat(241), 10)]))).toThrow(/over the 240-character limit/u)
})

test('counts only enabled rule text toward the 32 KiB byte limit', () => {
  const disabledHeavy = documentWith(Array.from({ length: 100 }, (_, index) =>
    rule(`r-${String(index)}`, '中'.repeat(WRITING_RULES_MAX_TEXT_CHARS), index, false)))
  expect(() => parseWritingRules(raw(disabledHeavy.rules))).not.toThrow()
  expect(() => renderWritingRules(disabledHeavy)).not.toThrow()
  expect(previewWritingRules(disabledHeavy)).toBe('')

  const mixed = documentWith([
    ...disabledHeavy.rules.slice(0, 99),
    rule('enabled', 'Keep this enabled rule short.', 100, true),
  ])
  expect(() => renderWritingRules(mixed)).not.toThrow()

  const enabledHeavy = documentWith(Array.from({ length: 100 }, (_, index) =>
    rule(`r-${String(index)}`, '中'.repeat(WRITING_RULES_MAX_TEXT_CHARS), index, true)))
  expect(() => renderWritingRules(enabledHeavy)).toThrow(/over the 32768-byte limit/u)
})

test('updates only the supplied fields and rejects an empty rule', () => {
  const current = documentWith([rule('keep', 'Keep this.', 10)])
  const updated = mutateWritingRules(current, { action: 'update', id: 'keep', enabled: false }).document
  expect(updated.rules[0]).toEqual(rule('keep', 'Keep this.', 10, false))
  const reordered = mutateWritingRules(current, { action: 'update', id: 'keep', order: 30 }).document
  expect(reordered.rules[0]?.order).toBe(30)
  expect(() => mutateWritingRules(current, { action: 'update', id: 'keep', text: '   ' }))
    .toThrow(/must not be empty/u)
  expect(() => mutateWritingRules(EMPTY_WRITING_RULES, { action: 'add', text: '   ' }))
    .toThrow(/must not be empty/u)
})

test('rejects a non-mapping document and a non-boolean enabled value', () => {
  expect(() => parseWritingRules('[]')).toThrow(/must be a mapping/u)
  expect(() => renderWritingRules(documentWith([{
    id: 'enabled',
    text: 'x',
    enabled: 'yes' as never,
    order: 10,
  }]))).toThrow(/enabled must be a boolean/u)
})

test('suffixes an auto-generated id when the same text already exists', () => {
  const first = mutateWritingRules(EMPTY_WRITING_RULES, { action: 'add', text: 'Use active voice.' }).document
  const second = mutateWritingRules(first, { action: 'add', text: 'Use active voice.' }).document
  expect(second.rules.map(candidate => candidate.id)).toEqual(['use-active-voice', 'use-active-voice-2'])
})

test('passes cancellation and the create guard to the filesystem for a missing file', async () => {
  const signal = new AbortController().signal
  const write = vi.spyOn(ctx.fs, 'writeText')
  const written = await writeWritingRules(ctx, EMPTY_WRITING_RULES, undefined, signal)
  expect(write.mock.calls[0]?.[2].expected).toEqual({ kind: 'createIfAbsent' })
  expect(write.mock.calls[0]?.[3]).toBe(signal)
  expect(written.version).toBeDefined()
  expect((await readWritingRules(ctx)).version).toBe(written.version)
})

test('updates with no supplied fields as a no-op', () => {
  const current = documentWith([rule('keep', 'Keep this.', 10)])
  const updated = mutateWritingRules(current, { action: 'update', id: 'keep' }).document
  expect(updated).toEqual(current)
})
