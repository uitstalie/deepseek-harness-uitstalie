/**
 * The global writing-rules data and section text.
 *
 * The file is user-owned YAML at `$DSH_HOME/personality/WRITING_RULES.yaml`.
 * This module owns validation, the 100-rule / 32 KiB bounds, the canonical
 * preview, and the version-guarded read/write pair; `writing-tool.ts` is the
 * root-only model-facing CRUD tool built on it.
 * @module @deepseek-ai/dsh-personality/writing-rules
 */

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { readDocument, writeDocument } from '@deepseek-ai/dsh-refresh-core'
import type { SystemEnvironment } from '@deepseek-ai/dsh-system-environment'
import { createSystemEnvironment } from '@deepseek-ai/dsh-system-environment/environment'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { WRITING_RULES_FILE_NAME, WRITING_RULES_STORE_PATH } from './defaults.ts'
import { globalPersonalityPath } from './global-store.ts'

/** Prompt section name for enabled writing rules. */
export const WRITING_RULES_SECTION_NAME = 'personality:writing-rules'

/** Central section-order name for the writing-rules section. */
export const WRITING_RULES_ORDER_NAME = 'PERSONALITY_WRITING_RULES'


/** Maximum number of rules in one file. */
export const WRITING_RULES_MAX_RULES = 100

/** Maximum characters in one rule text. */
export const WRITING_RULES_MAX_TEXT_CHARS = 240

/** Number of enabled rules kept resident in the prompt on every request. */
export const WRITING_RULES_RESIDENT_MAX = 20

/** Maximum combined enabled rule-text bytes in one file. */
export const WRITING_RULES_MAX_TEXT_BYTES = 32 * 1024

/** Line rendered before enabled rules to state their priority over style defaults. */
export const WRITING_RULES_PRIORITY_LINE = 'More specific rules take priority.'

/** One writing rule. */
export interface WritingRule {
  /** Lower-kebab id, unique in the file. */
  readonly id: string
  /** One rule, 1–240 characters. */
  readonly text: string
  /** Whether the rule is injected. */
  readonly enabled: boolean
  /** Sort key; smaller first. */
  readonly order: number
}

/** The validated writing-rules file. */
export interface WritingRulesDocument {
  /** Schema revision; always 1. */
  readonly version: 1
  /** Rules in file order. */
  readonly rules: readonly WritingRule[]
}

/** A writing-rules read; `document` is the empty document when the file is absent. */
export interface WritingRulesRead {
  /** Absolute path shown to the user. */
  readonly path: string
  /** Validated document. */
  readonly document: WritingRulesDocument
  /** Opaque store version for a later guarded write. */
  readonly version?: string
}

/** Tool actions the model can request. */
export type WritingRuleAction = 'list' | 'add' | 'update' | 'remove' | 'enable' | 'disable' | 'preview'

/** One CRUD request. */
export interface WritingRuleInput {
  /** Action to perform. */
  readonly action: WritingRuleAction
  /** Rule id; required except for `add` and `list`. */
  readonly id?: string
  /** Rule text; required for `add` and `update`. */
  readonly text?: string
  /** Sort key; optional for `add` and `update`. */
  readonly order?: number
  /** Enabled state; optional for `add` and `update`. */
  readonly enabled?: boolean
}

/** A pure mutation result. */
export interface WritingRulesMutation {
  /** Document after the requested action. */
  readonly document: WritingRulesDocument
  /** Preview text when the action is `preview` or `list`; otherwise undefined. */
  readonly promptSection?: string
}

/** Enabled rules split into the resident core and the on-demand remainder. */
export interface WritingRulesLayers {
  /** First {@link WRITING_RULES_RESIDENT_MAX} enabled rules in section order. */
  readonly resident: readonly WritingRule[]
  /** Further enabled rules in section order; not injected into the prompt. */
  readonly onDemand: readonly WritingRule[]
}

/** Typed writing-rules failure. */
export class WritingRulesError extends HarnessError {
  /**
   * @param message - reason naming the offending rule or value.
   * @param code - stable failure kind.
   */
  constructor(message: string, override readonly code: 'PERSONALITY_INVALID_DOCUMENT' | 'PERSONALITY_RULE_LIMIT' | 'PERSONALITY_RULE_NOT_FOUND' | 'PERSONALITY_DUPLICATE_RULE' = 'PERSONALITY_INVALID_DOCUMENT') {
    super(message, code)
  }
}

/** The empty document seeded on first activation. */
export const EMPTY_WRITING_RULES: WritingRulesDocument = Object.freeze({ version: 1, rules: [] })

/**
 * Absolute path of the writing-rules file.
 * @param environment - environment that owns the Harness home path.
 * @returns the path in the personality directory under the harness home.
 */
export function writingRulesPath(environment: SystemEnvironment = createSystemEnvironment()): string {
  return environment.path.join(environment.path.dirname(globalPersonalityPath(environment)), WRITING_RULES_FILE_NAME)
}

/**
 * Parse one writing-rules YAML file.
 * @param text - complete YAML contents.
 * @returns the validated document with rule texts normalized.
 * @throws WritingRulesError on malformed YAML, bad fields or ids, duplicate ids, or a count/text-byte bound violation.
 */
export function parseWritingRules(text: string): WritingRulesDocument {
  let parsed: unknown
  try {
    parsed = parseYaml(text)
  } catch (error: unknown) {
    throw new WritingRulesError(`WRITING_RULES.yaml is not valid YAML: ${String(error)}`)
  }
  const record = asRecord(parsed)
  if (record.version !== 1) throw new WritingRulesError('WRITING_RULES.yaml.version must be 1')
  if (!Array.isArray(record.rules)) throw new WritingRulesError('WRITING_RULES.yaml.rules must be a sequence')
  if (record.rules.length > WRITING_RULES_MAX_RULES) {
    throw new WritingRulesError(`WRITING_RULES.yaml holds ${String(record.rules.length)} rules, over the ${String(WRITING_RULES_MAX_RULES)}-rule limit`, 'PERSONALITY_RULE_LIMIT')
  }
  const rules: WritingRule[] = []
  const seen = new Set<string>()
  for (const [index, raw] of record.rules.entries()) {
    const entry = asRecord(raw)
    const id = entry.id
    const ruleText = entry.text
    if (typeof id !== 'string' || typeof ruleText !== 'string' || typeof entry.enabled !== 'boolean' || typeof entry.order !== 'number') {
      throw new WritingRulesError(`WRITING_RULES.yaml.rules[${String(index)}] needs string id/text, boolean enabled, and number order`)
    }
    assertRuleId(id)
    if (seen.has(id)) throw new WritingRulesError(`WRITING_RULES.yaml has duplicate rule id ${JSON.stringify(id)}`, 'PERSONALITY_DUPLICATE_RULE')
    seen.add(id)
    rules.push({
      id,
      text: normalizeRuleText(ruleText),
      enabled: entry.enabled,
      order: requireOrder(entry.order),
    })
  }
  const document: WritingRulesDocument = { version: 1, rules }
  assertRuleBudget(document)
  return document
}

/**
 * Render one document as canonical YAML.
 * @param document - document to validate and serialize.
 * @returns the canonical YAML text.
 * @throws WritingRulesError when the document violates a rule or text-byte bound.
 */
export function renderWritingRules(document: WritingRulesDocument): string {
  assertRuleBudget(document)
  return stringifyYaml({
    version: 1,
    rules: [...document.rules].map(rule => ({
      id: rule.id,
      text: rule.text,
      enabled: rule.enabled,
      order: rule.order,
    })),
  }, { lineWidth: 0 })
}

/**
 * Read the writing-rules file; absence returns the empty document.
 * @param ctx - plugin context carrying the global document service.
 * @param signal - cancellation for the store read.
 * @returns the file path, the parsed or empty document, and the opaque store version when the file exists.
 * @throws WritingRulesError when an existing file cannot be parsed.
 */
export async function readWritingRules(ctx: Context, signal?: AbortSignal): Promise<WritingRulesRead> {
  const read = await readDocument(ctx, undefined, WRITING_RULES_STORE_PATH, {
    scope: 'global',
    ...signal === undefined ? {} : { signal },
  })
  if (read.text === undefined) return { path: writingRulesPath(ctx.systemEnvironment), document: EMPTY_WRITING_RULES }
  return {
    path: writingRulesPath(ctx.systemEnvironment),
    document: parseWritingRules(read.text),
    ...read.version === undefined ? {} : { version: read.version },
  }
}

/**
 * Read `WRITING_RULES.yaml` directly from the supplied Harness home.
 * @param signal - cancellation for the file read.
 * @param environment - the caller's environment and path rules.
 * @returns the file path and parsed document, or the empty document for a missing file.
 * @throws WritingRulesError when an existing file cannot be parsed; filesystem
 *   errors other than absence propagate unchanged.
 */
export async function readWritingRulesFromHome(
  signal?: AbortSignal,
  environment: SystemEnvironment = createSystemEnvironment(),
): Promise<WritingRulesRead> {
  const path = writingRulesPath(environment)
  let text: string
  try {
    text = await readFile(path, { encoding: 'utf8', ...signal === undefined ? {} : { signal } })
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { path, document: EMPTY_WRITING_RULES }
    throw error
  }
  return { path, document: parseWritingRules(text) }
}

/**
 * Write one document through the document service's opaque version guard.
 * @param ctx - plugin context carrying the global document service.
 * @param document - document to validate and write.
 * @param expectedVersion - store version the write must still match; omitted for a first create.
 * @param signal - cancellation for the write.
 * @returns the file path and the new opaque store version when the backend reports one.
 * @throws WritingRulesError when the document violates a rule bound; document write errors propagate unchanged.
 */
export async function writeWritingRules(
  ctx: Context,
  document: WritingRulesDocument,
  expectedVersion?: string,
  signal?: AbortSignal,
): Promise<{ readonly path: string; readonly version?: string }> {
  const written = await writeDocument(ctx, undefined, WRITING_RULES_STORE_PATH, renderWritingRules(document), {
    scope: 'global',
    ...expectedVersion === undefined ? {} : { expected: expectedVersion },
    ...signal === undefined ? {} : { signal },
  })
  return {
    path: writingRulesPath(ctx.systemEnvironment),
    ...written.version === undefined ? {} : { version: written.version },
  }
}

/**
 * Apply one CRUD action without touching the store.
 * @param document - current validated document.
 * @param input - action and its optional id, text, order, and enabled fields.
 * @returns the next document and, for list or preview, the injected section text.
 * @throws WritingRulesError when a required field is missing, an id is unknown, or a bound would be exceeded.
 */
export function mutateWritingRules(document: WritingRulesDocument, input: WritingRuleInput): WritingRulesMutation {
  switch (input.action) {
    case 'list':
      return { document, promptSection: previewWritingRules(document) }
    case 'preview':
      return { document, promptSection: previewWritingRules(document) }
    case 'add': {
      const text = requiredText(input.text)
      const id = input.id ?? autoRuleId(document, text)
      if (document.rules.some(rule => rule.id === id)) {
        throw new WritingRulesError(`writing rule ${JSON.stringify(id)} already exists`, 'PERSONALITY_DUPLICATE_RULE')
      }
      const rule: WritingRule = {
        id,
        text,
        enabled: input.enabled ?? true,
        order: input.order === undefined ? nextOrder(document) : requireOrder(input.order),
      }
      assertRuleId(rule.id)
      return { document: withRules([...document.rules, rule]) }
    }
    case 'update': {
      const id = requiredId(input.id)
      const current = document.rules.find(rule => rule.id === id)
      if (current === undefined) throw new WritingRulesError(`writing rule ${JSON.stringify(id)} does not exist`, 'PERSONALITY_RULE_NOT_FOUND')
      const next: WritingRule = {
        id,
        text: input.text === undefined ? current.text : requiredText(input.text),
        enabled: input.enabled ?? current.enabled,
        order: input.order === undefined ? current.order : requireOrder(input.order),
      }
      return { document: withRules(document.rules.map(rule => rule.id === id ? next : rule)) }
    }
    case 'remove': {
      const id = requiredId(input.id)
      if (!document.rules.some(rule => rule.id === id)) {
        throw new WritingRulesError(`writing rule ${JSON.stringify(id)} does not exist`, 'PERSONALITY_RULE_NOT_FOUND')
      }
      return { document: withRules(document.rules.filter(rule => rule.id !== id)) }
    }
    case 'enable':
      return { document: setEnabled(document, requiredId(input.id), true) }
    case 'disable':
      return { document: setEnabled(document, requiredId(input.id), false) }
  }
}

/**
 * Render enabled rules in section order; an empty set is an empty string.
 * @param document - document whose enabled rules are rendered.
 * @returns the priority line and up to the resident enabled-rule limit, plus an omission line when more are enabled, or '' when none are.
 */
export function previewWritingRules(document: WritingRulesDocument): string {
  const { resident, onDemand } = splitWritingRules(document)
  if (resident.length === 0) return ''
  const lines = [
    WRITING_RULES_PRIORITY_LINE,
    ...resident.map(rule => `- ${rule.text.replaceAll(/\s+/gu, ' ').trim()}`),
  ]
  if (onDemand.length > 0) {
    lines.push('', `${String(onDemand.length)} rule(s) not injected: resident limit is ${String(WRITING_RULES_RESIDENT_MAX)}.`)
  }
  return lines.join('\n')
}

/**
 * Split the enabled rules into the resident core and the on-demand remainder.
 * @param document - document whose enabled rules are classified.
 * @returns the resident rules and the further enabled rules, both sorted by order then id.
 */
export function splitWritingRules(document: WritingRulesDocument): WritingRulesLayers {
  const enabled = [...document.rules]
    .filter(rule => rule.enabled)
    .sort((left, right) => left.order - right.order || (left.id < right.id ? -1 : 1))
  return {
    resident: enabled.slice(0, WRITING_RULES_RESIDENT_MAX),
    onDemand: enabled.slice(WRITING_RULES_RESIDENT_MAX),
  }
}

/** Build the seeded empty document text. */

/** Validate one rule text and return its trimmed form. */
function normalizeRuleText(text: string): string {
  const normalized = text.trim().replaceAll(/\s+/gu, ' ')
  if (normalized.length === 0) throw new WritingRulesError('writing rule text must not be empty')
  if (Array.from(normalized).length > WRITING_RULES_MAX_TEXT_CHARS) {
    throw new WritingRulesError(
      `writing rule text is ${String(Array.from(normalized).length)} characters, over the ${String(WRITING_RULES_MAX_TEXT_CHARS)}-character limit`,
      'PERSONALITY_RULE_LIMIT',
    )
  }
  return normalized
}

/** Require one text field, normalizing it. */
function requiredText(text: string | undefined): string {
  if (text === undefined) throw new WritingRulesError('writing rule text is required for add and update')
  return normalizeRuleText(text)
}

/** Require one id field. */
function requiredId(id: string | undefined): string {
  if (id === undefined) throw new WritingRulesError('writing rule id is required for this action')
  assertRuleId(id)
  return id
}

/** Validate one lower-kebab rule id. */
function assertRuleId(id: string): void {
  if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(id)) return
  throw new WritingRulesError(`writing rule id ${JSON.stringify(id)} must be lower-kebab-case`)
}

/** Require one integer order. */
function requireOrder(order: number): number {
  if (Number.isSafeInteger(order)) return order
  throw new WritingRulesError('writing rule order must be a safe integer')
}

/** Return a new document with one rule list. */
function withRules(rules: readonly WritingRule[]): WritingRulesDocument {
  const next: WritingRulesDocument = { version: 1, rules }
  assertRuleBudget(next)
  return next
}

/** Toggle one rule, rejecting an unknown id. */
function setEnabled(document: WritingRulesDocument, id: string, enabled: boolean): WritingRulesDocument {
  if (!document.rules.some(rule => rule.id === id)) {
    throw new WritingRulesError(`writing rule ${JSON.stringify(id)} does not exist`, 'PERSONALITY_RULE_NOT_FOUND')
  }
  return withRules(document.rules.map(rule => rule.id === id ? { ...rule, enabled } : rule))
}

/** Next order after the current maximum, spaced by ten. */
function nextOrder(document: WritingRulesDocument): number {
  return document.rules.reduce((maximum, rule) => Math.max(maximum, rule.order), 0) + 10
}

/** Derive a stable lower-kebab id from the rule text. */
function autoRuleId(document: WritingRulesDocument, text: string): string {
  const base = text.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 32)
    || `rule-${createHash('sha256').update(text).digest('hex').slice(0, 8)}`
  let id = base
  let suffix = 2
  while (document.rules.some(rule => rule.id === id)) {
    id = `${base}-${String(suffix)}`
    suffix += 1
  }
  return id
}

/** Enforce the rule shape, count, and combined text-byte bounds. */
function assertRuleBudget(document: WritingRulesDocument): void {
  for (const rule of document.rules) {
    assertRuleId(rule.id)
    normalizeRuleText(rule.text)
    requireOrder(rule.order)
    if (typeof rule.enabled !== 'boolean') {
      throw new WritingRulesError(`writing rule ${JSON.stringify(rule.id)} enabled must be a boolean`)
    }
  }
  if (document.rules.length > WRITING_RULES_MAX_RULES) {
    throw new WritingRulesError(`writing rules hold ${String(document.rules.length)} rules, over the ${String(WRITING_RULES_MAX_RULES)}-rule limit`, 'PERSONALITY_RULE_LIMIT')
  }
  const bytes = document.rules.reduce((total, rule) =>
    total + (rule.enabled ? Buffer.byteLength(rule.text, 'utf8') : 0), 0)
  if (bytes > WRITING_RULES_MAX_TEXT_BYTES) {
    throw new WritingRulesError(`enabled writing rule text is ${String(bytes)} bytes, over the ${String(WRITING_RULES_MAX_TEXT_BYTES)}-byte limit`, 'PERSONALITY_RULE_LIMIT')
  }
}

/** Narrow one YAML value to a mapping. */
function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new WritingRulesError('WRITING_RULES.yaml must be a mapping')
  }
  return value as Record<string, unknown>
}
