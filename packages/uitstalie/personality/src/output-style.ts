/**
 * The global output-style configuration and its prompt section text.
 *
 * The file is user-owned YAML at `$DSH_HOME/personality/OUTPUT_STYLE.yaml`.
 * Reading validates the fixed enum values; a missing file uses the seed
 * defaults. Rendering keeps the design's field order and the concrete style
 * entries. It is not registered on an agent here.
 * @module @deepseek-ai/dsh-personality/output-style
 */

import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { readDocument, writeDocument } from '@deepseek-ai/dsh-refresh-core'
import type { SystemEnvironment } from '@deepseek-ai/dsh-system-environment'
import { createSystemEnvironment } from '@deepseek-ai/dsh-system-environment/environment'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { DEFAULT_OUTPUT_STYLE, OUTPUT_STYLE_FILE_NAME, OUTPUT_STYLE_STORE_PATH, SUPERAGENT_OUTPUT_STYLE_FILE_NAME, SUPERAGENT_OUTPUT_STYLE_STORE_PATH } from './defaults.ts'
import { globalPersonalityPath } from './global-store.ts'

/** Prompt section name for the output-style defaults. */
export const OUTPUT_STYLE_SECTION_NAME = 'personality:output-style'

/** Central section-order name for the output-style section. */
export const OUTPUT_STYLE_ORDER_NAME = 'PERSONALITY_OUTPUT_STYLE'

/**
 * The fixed reader-facing paragraph every output-style section carries.
 *
 * The YAML fields decide how a reply sounds; this paragraph decides whether a
 * person can understand it, so rendering always includes it. `OUTPUT_STYLE.yaml`
 * has no key for it and no value removes it.
 */
export const WRITE_FOR_THE_READER_TEXT = 'Write for the reader: be short, but keep the information that decides the answer. Internal codes, run ids, stage labels, file paths, and failure enums are not nouns — when one is unavoidable, add the smallest gloss that makes it readable ("Win32 5: access denied"), not a stream of them. Lead with the conclusion in plain words and keep the evidence below it; a reply to another agent may stay compressed, a reply to a person may not.'


/** Accepted tone values. */
export const OUTPUT_TONES = ['direct', 'dry', 'warm', 'neutral'] as const

/** Accepted length values. */
export const OUTPUT_LENGTHS = ['terse', 'normal', 'detailed'] as const

/** Accepted list-style values. */
export const OUTPUT_LIST_STYLES = ['never', 'comparisons', 'steps'] as const

/** Accepted dispatch-voice values. */
export const OUTPUT_DISPATCH_VOICES = ['terse', 'coaching', 'neutral'] as const

/** One tone value. */
export type OutputTone = typeof OUTPUT_TONES[number]

/** One length value. */
export type OutputLength = typeof OUTPUT_LENGTHS[number]

/** One list style. */
export type OutputListStyle = typeof OUTPUT_LIST_STYLES[number]

/** One dispatch voice. */
export type OutputDispatchVoice = typeof OUTPUT_DISPATCH_VOICES[number]

/** Output-style slot names; each slot owns one independent file and default. */
export const OUTPUT_STYLE_SLOTS = ['ordinary', 'super'] as const

/** One output-style slot name. */
export type OutputStyleSlot = typeof OUTPUT_STYLE_SLOTS[number]

/** Validated output-style configuration. */
export interface OutputStyleConfig {
  /** Schema revision; always 1. */
  readonly version: 1
  /** Overall tone. */
  readonly tone: OutputTone
  /** Reply length. */
  readonly length: OutputLength
  /** Whether to lead with the conclusion. */
  readonly leadWithConclusion: boolean
  /** When lists are allowed. */
  readonly lists: OutputListStyle
  /** Voice used for super-agent dispatch reports. */
  readonly dispatchVoice: OutputDispatchVoice
}

/** A config read; `config` falls back to the seed defaults when the file is absent. */
export interface OutputStyleRead {
  /** Absolute path shown to the user. */
  readonly path: string
  /** Validated configuration. */
  readonly config: OutputStyleConfig
  /** Opaque store version for a later guarded write. */
  readonly version?: string
}

/** Typed output-style failure. */
export class OutputStyleError extends HarnessError {
  /**
   * @param message - reason naming the invalid key or value.
   */
  constructor(message: string) {
    super(message, 'PERSONALITY_OUTPUT_STYLE_INVALID')
  }
}

/**
 * Absolute path of one output-style slot.
 * @param slot - `super` for the super-root file, ordinary when omitted.
 * @param environment - environment that owns the Harness home path.
 * @returns the path in the personality directory under the harness home.
 */
export function outputStylePath(
  slot: OutputStyleSlot = 'ordinary',
  environment: SystemEnvironment = createSystemEnvironment(),
): string {
  return environment.join(
    environment.path.dirname(globalPersonalityPath(environment)),
    slot === 'super' ? SUPERAGENT_OUTPUT_STYLE_FILE_NAME : OUTPUT_STYLE_FILE_NAME,
  )
}

/**
 * Parse one output-style YAML file.
 * @param text - complete YAML contents of one style slot.
 * @returns the validated configuration with fixed enum values.
 * @throws OutputStyleError when the YAML is malformed or a key has an unknown value.
 */
export function parseOutputStyle(text: string): OutputStyleConfig {
  let parsed: unknown
  try {
    parsed = parseYaml(text)
  } catch (error: unknown) {
    throw new OutputStyleError(`OUTPUT_STYLE.yaml is not valid YAML: ${String(error)}`)
  }
  return validateOutputStyle(parsed)
}

/**
 * Validate one parsed output-style value.
 * @param value - parsed YAML mapping or wire payload.
 * @returns the validated configuration with fixed enum values.
 * @throws OutputStyleError when the value is not a mapping or a field has an invalid value.
 */
export function validateOutputStyle(value: unknown): OutputStyleConfig {
  const record = asRecord(value)
  if (record.version !== 1) throw new OutputStyleError('OUTPUT_STYLE.yaml.version must be 1')
  const tone = enumValue(record.tone, OUTPUT_TONES, 'tone')
  const length = enumValue(record.length, OUTPUT_LENGTHS, 'length')
  const lists = enumValue(record.lists, OUTPUT_LIST_STYLES, 'lists')
  const dispatchVoice = enumValue(record.dispatchVoice, OUTPUT_DISPATCH_VOICES, 'dispatchVoice')
  if (typeof record.leadWithConclusion !== 'boolean') {
    throw new OutputStyleError('OUTPUT_STYLE.yaml.leadWithConclusion must be a boolean')
  }
  return {
    version: 1,
    tone,
    length,
    leadWithConclusion: record.leadWithConclusion,
    lists,
    dispatchVoice,
  }
}

/**
 * Write one output-style slot through the document service's opaque version guard.
 * @param ctx - plugin context carrying the global document service.
 * @param slot - slot to write.
 * @param config - validated configuration to serialize.
 * @param expectedVersion - store version the write must still match; omitted for a first create.
 * @param signal - cancellation for the write.
 * @returns the slot path and the new opaque store version when the backend reports one.
 */
export async function writeOutputStyle(
  ctx: Context,
  slot: OutputStyleSlot,
  config: OutputStyleConfig,
  expectedVersion?: string,
  signal?: AbortSignal,
): Promise<{ readonly path: string; readonly version?: string }> {
  const written = await writeDocument(ctx, undefined, slot === 'super'
    ? SUPERAGENT_OUTPUT_STYLE_STORE_PATH
    : OUTPUT_STYLE_STORE_PATH, renderOutputStyle(config), {
    scope: 'global',
    ...expectedVersion === undefined ? {} : { expected: expectedVersion },
    ...signal === undefined ? {} : { signal },
  })
  return {
    path: outputStylePath(slot, ctx.systemEnvironment),
    ...written.version === undefined ? {} : { version: written.version },
  }
}

/**
 * Render one configuration as canonical YAML.
 * @param config - validated configuration to serialize.
 * @returns the canonical YAML text, without a document separator.
 */
export function renderOutputStyle(config: OutputStyleConfig): string {
  return stringifyYaml({
    version: config.version,
    tone: config.tone,
    length: config.length,
    leadWithConclusion: config.leadWithConclusion,
    lists: config.lists,
    dispatchVoice: config.dispatchVoice,
  }, { lineWidth: 0 })
}

/**
 * Read one output-style slot; absence returns the seed defaults.
 * @param ctx - plugin context carrying the global document service.
 * @param signal - cancellation for the store read.
 * @param slot - `super` for the super-root file, ordinary when omitted.
 * @returns the slot path, the validated or default configuration, and the opaque store version when the file exists.
 * @throws OutputStyleError when an existing file cannot be parsed.
 */
export async function readOutputStyle(
  ctx: Context,
  signal?: AbortSignal,
  slot: OutputStyleSlot = 'ordinary',
): Promise<OutputStyleRead> {
  const read = await readDocument(ctx, undefined, slot === 'super'
    ? SUPERAGENT_OUTPUT_STYLE_STORE_PATH
    : OUTPUT_STYLE_STORE_PATH, {
    scope: 'global',
    ...signal === undefined ? {} : { signal },
  })
  if (read.text === undefined) return { path: outputStylePath(slot, ctx.systemEnvironment), config: DEFAULT_OUTPUT_STYLE }
  return {
    path: outputStylePath(slot, ctx.systemEnvironment),
    config: parseOutputStyle(read.text),
    ...read.version === undefined ? {} : { version: read.version },
  }
}

/**
 * Render the section text: fixed field order, then the fixed reader-facing
 * paragraph, then the concrete style entries that outrank the defaults. The
 * paragraph is not a configuration field; every configuration keeps it. The
 * safety boundary and the working discipline are separate sections, so style
 * configuration cannot restate or weaken them.
 * @param config - validated configuration supplying the defaults.
 * @param options - optional concrete entries that outrank the defaults, and whether to include the dispatch-voice line.
 * @returns the style-only prompt section text.
 */
export function renderOutputStyleSection(
  config: OutputStyleConfig,
  options: { readonly styleEntries?: readonly { readonly text: string }[]; readonly dispatch?: boolean } = {},
): string {
  const styleEntries = options.styleEntries ?? []
  const dispatch = options.dispatch === true
  const lines = [
    'Output style defaults:',
    `- Tone: ${config.tone}.`,
    `- Length: ${config.length}.`,
    `- Lead with the conclusion: ${config.leadWithConclusion ? 'yes' : 'no'}.`,
    `- Lists: ${config.lists}.`,
    ...dispatch ? [`- Dispatch voice: ${config.dispatchVoice}.`] : [],
    '',
    WRITE_FOR_THE_READER_TEXT,
  ]
  if (styleEntries.length > 0) {
    lines.push('')
    lines.push('Concrete style entries take priority over these defaults:')
    for (const entry of styleEntries) lines.push(`- ${entry.text.replaceAll(/\s+/gu, ' ').trim()}`)
  }
  return lines.join('\n')
}

/** Narrow one YAML value to a mapping. */
function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new OutputStyleError('OUTPUT_STYLE.yaml must be a mapping')
  }
  return value as Record<string, unknown>
}

/** Read one required enum value. */
function enumValue<T extends string>(value: unknown, values: readonly T[], key: string): T {
  if (typeof value === 'string' && (values as readonly string[]).includes(value)) return value as T
  throw new OutputStyleError(`OUTPUT_STYLE.yaml.${key} must be one of: ${values.join(', ')}`)
}
