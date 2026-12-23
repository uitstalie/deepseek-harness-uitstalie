/**
 * Read the user-owned `WRITING_RULES.yaml` for the `writing_lint` report.
 *
 * This reader ships inside `@deepseek-ai/dsh-tool-writing-lint` so the tool can
 * report enabled non-resident rules without loading or installing the
 * personality plugin. It reads the same user-owned file at
 * `$DSH_HOME/personality/WRITING_RULES.yaml` that the personality provider
 * owns when installed; the file format, bounds, ordering, and resident limit
 * match that provider.
 * @module @deepseek-ai/dsh-tool-writing-lint/writing-rules
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { parse as parseYaml } from 'yaml'

/** Directory below `$DSH_HOME` that holds the user's writing-rules file. */
const WRITING_RULES_DIRECTORY = 'personality'

/** File name of the user-owned writing rules. */
export const WRITING_RULES_FILE_NAME = 'WRITING_RULES.yaml'

/** Maximum number of rules in one file. */
export const WRITING_RULES_MAX_RULES = 100

/** Maximum characters in one rule text. */
export const WRITING_RULES_MAX_TEXT_CHARS = 240

/** Number of enabled rules kept resident in the prompt on every request. */
export const WRITING_RULES_RESIDENT_MAX = 20

/** Maximum combined enabled rule-text bytes in one file. */
export const WRITING_RULES_MAX_TEXT_BYTES = 32 * 1024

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
}

/** Enabled rules split into the resident core and the on-demand remainder. */
export interface WritingRulesLayers {
  /** First {@link WRITING_RULES_RESIDENT_MAX} enabled rules in section order. */
  readonly resident: readonly WritingRule[]
  /** Further enabled rules in section order; not injected into the prompt. */
  readonly onDemand: readonly WritingRule[]
}

/** Typed failure for an invalid or oversized writing-rules file. */
export class WritingRulesError extends HarnessError {
  /**
   * @param message - reason naming the offending rule or value.
   * @param code - stable failure kind.
   */
  constructor(
    message: string,
    override readonly code: 'WRITING_RULES_INVALID_DOCUMENT' | 'WRITING_RULES_RULE_LIMIT' | 'WRITING_RULES_DUPLICATE_RULE' = 'WRITING_RULES_INVALID_DOCUMENT',
  ) {
    super(message, code)
  }
}

/** The empty document used when the file is absent. */
export const EMPTY_WRITING_RULES: WritingRulesDocument = Object.freeze({ version: 1, rules: [] })

/**
 * Absolute path of the user's writing-rules file.
 * @returns the path in the personality directory under the current Harness home.
 */
export function writingRulesPath(): string {
  return join(resolveDshHome(), WRITING_RULES_DIRECTORY, WRITING_RULES_FILE_NAME)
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
    throw new WritingRulesError(
      `WRITING_RULES.yaml holds ${String(record.rules.length)} rules, over the ${String(WRITING_RULES_MAX_RULES)}-rule limit`,
      'WRITING_RULES_RULE_LIMIT',
    )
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
    if (seen.has(id)) {
      throw new WritingRulesError(`WRITING_RULES.yaml has duplicate rule id ${JSON.stringify(id)}`, 'WRITING_RULES_DUPLICATE_RULE')
    }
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
 * Read `WRITING_RULES.yaml` directly from the current user's `DSH_HOME`.
 *
 * A missing file returns the empty document; a present but malformed or
 * oversized file propagates the parse error instead of falling back.
 * @param signal - cancellation for the file read.
 * @returns the file path and parsed document.
 * @throws WritingRulesError when an existing file cannot be parsed; filesystem
 *   errors other than absence propagate unchanged.
 */
export async function readWritingRulesFromHome(signal?: AbortSignal): Promise<WritingRulesRead> {
  const path = writingRulesPath()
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

/** Validate one rule text and return its trimmed form. */
function normalizeRuleText(text: string): string {
  const normalized = text.trim().replaceAll(/\s+/gu, ' ')
  if (normalized.length === 0) throw new WritingRulesError('writing rule text must not be empty')
  if (Array.from(normalized).length > WRITING_RULES_MAX_TEXT_CHARS) {
    throw new WritingRulesError(
      `writing rule text is ${String(Array.from(normalized).length)} characters, over the ${String(WRITING_RULES_MAX_TEXT_CHARS)}-character limit`,
      'WRITING_RULES_RULE_LIMIT',
    )
  }
  return normalized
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
    throw new WritingRulesError(
      `writing rules hold ${String(document.rules.length)} rules, over the ${String(WRITING_RULES_MAX_RULES)}-rule limit`,
      'WRITING_RULES_RULE_LIMIT',
    )
  }
  const bytes = document.rules.reduce((total, rule) =>
    total + (rule.enabled ? Buffer.byteLength(rule.text, 'utf8') : 0), 0)
  if (bytes > WRITING_RULES_MAX_TEXT_BYTES) {
    throw new WritingRulesError(
      `enabled writing rule text is ${String(bytes)} bytes, over the ${String(WRITING_RULES_MAX_TEXT_BYTES)}-byte limit`,
      'WRITING_RULES_RULE_LIMIT',
    )
  }
}

/** Narrow one YAML value to a mapping. */
function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new WritingRulesError('WRITING_RULES.yaml must be a mapping')
  }
  return value as Record<string, unknown>
}
