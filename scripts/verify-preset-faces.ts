/**
 * Reconcile each derived preset's tool face against the generated tool catalog.
 *
 * The preset files are the authority for a role's model-visible tools: `remove`
 * drops inherited rows, and the added `tool-face` row names the tools the role
 * keeps. This gate proves that face is satisfiable — every allowed name exists
 * in the catalog, and no allowed name is provided only by a removed row — and
 * reports the remaining classes of difference (unused registered tools and the
 * bash/pwsh platform alternative) without failing for them.
 *
 * Exit code 1 when an allowed name is missing from the catalog or is provided
 * only by a row the preset removes. A tolerance would let the first N drift
 * points go unnamed, so the gate admits none.
 * @module
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadCordisYaml } from './cordis-yaml.ts'
import { countTokens } from '../packages/uitstalie/token-calculator/src/tokenizer.ts'
import { presetToolFace } from '../packages/preset/agent-preset/src/tool-face.ts'
import { INTENT_CONTRACT_SECTION_TEXT } from '../packages/core/agent-loop/src/intent-contract-plugin.ts'

const root = resolve(import.meta.dirname, '..')
const CATALOG = 'docs/tool-catalog.md'

/**
 * Per-tier first-request budget in DeepSeek V4 tokens. A face above its
 * threshold prints a warning; the gate never fails for the budget, because the
 * number is an estimate from the catalog rather than a live request.
 *
 * The `reviewer` and `subagent-slim` budgets include the fixed
 * `workspace_message` reply-channel cost (+1,101 tokens, 2026-12-01); every
 * tier pays it, so it is a constant rather than catalog drift.
 */
export const BUDGET_TOKENS: Readonly<Record<string, number>> = Object.freeze({
  reviewer: 2_000,
  commander: 8_000,
  actor: 4_000,
  'subagent-slim': 3_100,
})

interface Row {
  readonly id?: string
  readonly name?: string
  readonly group?: boolean
  readonly config?: unknown
}

interface PresetDeclaration {
  readonly config: {
    readonly id: string
    readonly extends?: string
    readonly remove?: readonly string[]
    readonly add?: readonly Row[]
    readonly plugins?: readonly Row[]
  }
}

/** A mounted preset row whose static prompt section names model-facing tools. */
interface PromptToolSection {
  /** Plugin specifier of the row that registers the section. */
  readonly rowName: string
  /** Static section text that names the tools. */
  readonly text: string
}

/**
 * Static prompt sections that name tools their preset must leave visible.
 * A section is checked only when a preset's effective rows mount its plugin.
 */
const PROMPT_TOOL_SECTIONS: readonly PromptToolSection[] = [
  {
    rowName: '@deepseek-ai/dsh-agent-loop/intent-contract',
    text: INTENT_CONTRACT_SECTION_TEXT,
  },
]

/**
 * Tool names a prompt section mentions, restricted to names the catalog knows.
 * @param text - static prompt section text.
 * @param known - every model-visible tool name in the catalog.
 * @returns mentioned catalog tool names, in first-mention order.
 */
export function promptSectionToolNames(text: string, known: ReadonlySet<string>): string[] {
  const names = new Set<string>()
  for (const match of text.matchAll(/`([A-Za-z][A-Za-z0-9_]*)`/g)) {
    const name = match[1]
    if (name !== undefined && known.has(name)) names.add(name)
  }
  return [...names]
}

/** Remove one row id from nested preset rows, descending into group row lists. */
function removeRow(rows: readonly Row[], id: string): { rows: Row[]; found: boolean } {
  let found = false
  const next: Row[] = []
  for (const row of rows) {
    if (row.id === id) {
      found = true
      continue
    }
    if (Array.isArray(row.config)) {
      const nested = removeRow(row.config as Row[], id)
      if (nested.found) found = true
      next.push({ ...row, config: nested.rows })
    } else {
      next.push(row)
    }
  }
  return { rows: next, found }
}

/** Flatten plugin rows, descending into `cordis:group` child-row lists. */
function flattenRows(rows: readonly Row[]): Row[] {
  return rows.flatMap(row => [row, ...Array.isArray(row.config) ? flattenRows(row.config as Row[]) : []])
}

/** Effective rows of a derived preset: base rows patched by remove, override, and add. */
function effectiveRows(file: string, base: string): Row[] {
  const baseDeclaration = readDeclaration(base)
  const declaration = readDeclaration(file)
  let rows = [...baseDeclaration.config.plugins ?? []]
  for (const id of declaration.config.remove ?? []) {
    const removed = removeRow(rows, id)
    if (!removed.found) throw new Error(`${file} removes ${id}, which no inherited row declares`)
    rows = removed.rows
  }
  rows.push(...declaration.config.add ?? [])
  return flattenRows(rows)
}

/**
 * Estimate each catalog tool's model-facing cost from its rendered entry.
 * @param source - the generated tool catalog.
 * @returns schema tokens per tool name.
 */
export function catalogTokens(source: string): Map<string, number> {
  const tokens = new Map<string, number>()
  const entryPattern = /^### `([^`]+)`\n\n([\s\S]*?)\n\n```json\n([\s\S]*?)```/gm
  for (const match of source.matchAll(entryPattern)) {
    const name = match[1]
    const description = match[2]
    const parameters = match[3]
    if (name === undefined || description === undefined || parameters === undefined) continue
    let schema: unknown
    try {
      schema = JSON.parse(parameters)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(`verify-preset-faces: catalog entry ${name} renders invalid JSON parameters (${reason})`)
    }
    // A platform alternative can appear in more than one package section; the
    // larger entry is the complete face.
    const count = countTokens(JSON.stringify({ name, description, parameters: schema })).tokens
    tokens.set(name, Math.max(tokens.get(name) ?? 0, count))
  }
  return tokens
}

/** One derived preset this gate reconciles. */
export interface PresetFace {
  /** Patch file under `packages/bundle/web-app/presets`. */
  readonly file: string
  /** Base preset patch file the declaration extends. */
  readonly base: string
}

export const PRESET_FACES: readonly PresetFace[] = [
  { file: 'reviewer.patch.yml', base: 'ptc.patch.yml' },
  { file: 'commander.patch.yml', base: 'cordis.patch.yml' },
  { file: 'actor.patch.yml', base: 'cordis.patch.yml' },
  { file: 'subagent-slim.patch.yml', base: 'cordis.patch.yml' },
]

/** The catalog's model-visible names, grouped by providing npm package. */
function catalogNames(source: string): Map<string, string[]> {
  const byPackage = new Map<string, string[]>()
  for (const line of source.split('\n')) {
    const row = /^\| `([^`]+)` \| (.*) \|/.exec(line)
    if (row === null) continue
    const pkg = row[1]
    const cell = row[2]
    if (pkg === undefined || cell === undefined) continue
    const names = [...cell.matchAll(/`([^`]+)`/g)].flatMap((match) => {
      const name = match[1]
      return name === undefined ? [] : [name]
    })
    if (names.length > 0) byPackage.set(pkg, names)
  }
  return byPackage
}

/** Strip a subpath so a row's plugin specifier names its package. */
function packageOf(specifier: string): string {
  if (!specifier.startsWith('@')) return specifier
  const [scope, name] = specifier.split('/')
  return `${scope}/${name}`
}

/** Read the preset declaration a patch file inserts. */
function readDeclaration(file: string): PresetDeclaration {
  const rows = loadCordisYaml(readFileSync(resolve(root, 'packages/bundle/web-app/presets', file), 'utf8')) as
    { insert: { name: string; config: PresetDeclaration['config'] }[] }[]
  const declaration = rows.flatMap(row => row.insert).find(row => row.name === '@deepseek-ai/dsh-agent-preset')
  if (declaration === undefined) throw new Error(`${file} declares no agent preset`)
  return { config: declaration.config }
}

/** Every row id of a base preset, paired with its plugin package. */
function baseRows(file: string): { ids: string[]; packages: Map<string, string> } {
  const rows = loadCordisYaml(readFileSync(resolve(root, 'packages/bundle/web-app/presets', file), 'utf8')) as
    { insert: { name: string; config: { plugins: Row[] } }[] }[]
  const declaration = rows.flatMap(row => row.insert).find(row => row.name === '@deepseek-ai/dsh-agent-preset')
  if (declaration === undefined) throw new Error(`${file} declares no agent preset`)
  const ids: string[] = []
  const packages = new Map<string, string>()
  const visit = (list: readonly Row[]): void => {
    for (const row of list) {
      if (typeof row.id === 'string' && row.id !== '') {
        ids.push(row.id)
        if (typeof row.name === 'string' && !row.name.includes(':group')) packages.set(row.id, packageOf(row.name))
      }
      if (row.group === true && Array.isArray(row.config)) visit(row.config as Row[])
    }
  }
  visit(declaration.config.plugins)
  return { ids, packages }
}

/** The allow list of the added tool-face row. */
function allowOf(declaration: PresetDeclaration): string[] {
  const face = (declaration.config.add ?? []).find(row => row.name === '@deepseek-ai/dsh-agent-preset/tool-face')
  if (face === undefined) throw new Error(`${declaration.config.id} adds no tool-face row`)
  return (((face.config as { allow?: string[] } | undefined)?.allow) ?? [])
}

/** One preset's reconciliation result. */
export interface FaceReport {
  readonly id: string
  readonly extends: string
  readonly allow: number
  /** Names kept visible by the always-visible rule, outside the allow list. */
  readonly always: readonly string[]
  /** Allowed names that a deployment registers (bash/pwsh count once). */
  readonly effective: number
  readonly intersection: number
  /** Allowed names no tool package registers. */
  readonly missing: readonly string[]
  /** Allowed names whose only providers are rows this preset removes. */
  readonly orphaned: readonly string[]
  /** Registered tools of kept rows the allow list hides. */
  readonly unused: number
  /** Names allowed on both platform shells. */
  readonly platformAlternative: boolean
  /** Estimated first-request tokens of the effective face. */
  readonly tokens: number
  /** Allowed names with no catalog entry, so their token cost is not counted. */
  readonly tokenGaps?: readonly string[]
  /** Tool names named by a mounted static prompt section but hidden by the face. */
  readonly hiddenPromptTools: readonly string[]
}

/**
 * Reconcile every preset face against the catalog.
 * @param presets - faces to check; defaults to the shipped derived presets.
 * @param catalog - the generated catalog source; defaults to the committed page.
 * @returns one report per preset, in declaration order.
 */
export function reconcile(
  presets: readonly PresetFace[] = PRESET_FACES,
  catalog: string = readFileSync(resolve(root, CATALOG), 'utf8'),
): FaceReport[] {
  const byPackage = catalogNames(catalog)
  const tokensByName = catalogTokens(catalog)
  const reports: FaceReport[] = []
  for (const preset of presets) {
    const declaration = readDeclaration(preset.file)
    const base = baseRows(preset.base)
    const removed = new Set(declaration.config.remove ?? [])
    const keptPackages = new Set<string>()
    const removedPackages = new Set<string>()
    for (const id of base.ids) {
      const pkg = base.packages.get(id)
      if (pkg === undefined) continue
      if (removed.has(id)) removedPackages.add(pkg)
      else keptPackages.add(pkg)
    }
    const allow = allowOf(declaration)
    const everywhere = new Set([...byPackage.values()].flat())
    const face = presetToolFace(allow)
    const always = [...face].filter(name => !allow.includes(name) && everywhere.has(name))
    const visible = [...face]
    const mountedRows = effectiveRows(preset.file, preset.base)
    const mountedSections = PROMPT_TOOL_SECTIONS.filter(section => mountedRows.some(row => row.name === section.rowName))
    const namedTools = mountedSections.flatMap(section => promptSectionToolNames(section.text, everywhere))
    const hiddenPromptTools = namedTools.filter(name => !face.has(name))
    const allowedByKept = new Set([...keptPackages].flatMap(pkg => byPackage.get(pkg) ?? []))
    const allowedByRemoved = new Set([...removedPackages].flatMap(pkg => byPackage.get(pkg) ?? []))
    const missing = allow.filter(name => !everywhere.has(name))
    const orphaned = allow.filter(name => !missing.includes(name)
      && !allowedByKept.has(name) && allowedByRemoved.has(name))
    const platformAlternative = visible.includes('bash') && visible.includes('pwsh')
    const tokenNames = platformAlternative ? visible.filter(name => name !== 'bash') : visible
    const tokenGaps = tokenNames.filter(name => !tokensByName.has(name))
    const tokens = tokenNames.reduce((total, name) => total + (tokensByName.get(name) ?? 0), 0)
    reports.push({
      id: declaration.config.id,
      extends: declaration.config.extends ?? '',
      allow: allow.length,
      always,
      effective: visible.length - (platformAlternative ? 1 : 0),
      intersection: allow.length - missing.length - orphaned.length,
      missing,
      orphaned,
      unused: [...allowedByKept].filter(name => !visible.includes(name)).length,
      platformAlternative,
      tokens,
      ...tokenGaps.length === 0 ? {} : { tokenGaps },
      hiddenPromptTools,
    })
  }
  return reports
}

/** Print the reports and return the process exit code. */
export function report(reports: readonly FaceReport[]): number {
  // An allowed name no tool package registers is a misconfiguration of the
  // preset declaration, not a tolerated anomaly: it can never appear on the face.
  const unknown = reports.flatMap(item => item.missing.map(name => `${item.id}: ${name}`))
  if (unknown.length > 0) {
    console.error(`verify-preset-faces: unknown tool name(s) in a preset allow list: ${unknown.join(', ')}`)
    return 1
  }
  // A name whose only providers are rows the preset removes can never appear on
  // the face; tolerating a count of them hides exactly which names drifted.
  const orphaned = reports.flatMap(item => item.orphaned.map(name => `${item.id}: ${name}`))
  if (orphaned.length > 0) {
    console.error(`verify-preset-faces: tool name(s) provided only by a removed row: ${orphaned.join(', ')}`)
    return 1
  }
  const hiddenPromptTools = reports.flatMap(item => item.hiddenPromptTools.map(name => `${item.id}: ${name}`))
  if (hiddenPromptTools.length > 0) {
    console.error(`verify-preset-faces: tool name(s) a mounted prompt section requires but the face hides: ${hiddenPromptTools.join(', ')}`)
    return 1
  }
  for (const item of reports) {
    console.log(`preset ${item.id} (extends ${item.extends}): ${item.effective} tools`
      + ` [allow ${item.allow}${item.always.length > 0 ? `, +${item.always.length} always (${item.always.join(', ')})` : ''}`
      + `${item.platformAlternative ? ', bash/pwsh count once' : ''}]`
      + ` | catalog ${item.intersection}`
      + ` | missing ${item.missing.length}${item.missing.length > 0 ? ` (${item.missing.join(', ')})` : ''}`
      + ` | removed-provider ${item.orphaned.length}${item.orphaned.length > 0 ? ` (${item.orphaned.join(', ')})` : ''}`
      + ` | hidden-by-face ${item.unused}`)
    const budget = BUDGET_TOKENS[item.id]
    const over = budget !== undefined && item.tokens > budget
    console.log(`preset budget ${item.id}: ${item.effective} tools ~${String(item.tokens)} tokens`
      + `${budget === undefined ? '' : ` (budget ${String(budget)})`}${over ? ' — OVER BUDGET' : ''}`
      + (item.tokenGaps === undefined ? '' : ` (no catalog entry: ${item.tokenGaps.join(', ')})`))
    if (over) console.warn(`verify-preset-faces: ${item.id} is estimated ${String(item.tokens - budget)} tokens over its budget; not blocking.`)
  }
  console.log(`verify-preset-faces: ${reports.length} preset(s) reconciled, 0 unsatisfiable name(s).`)
  return 0
}

if (process.argv[1] !== undefined && import.meta.filename === resolve(process.argv[1])) {
  process.exitCode = report(reconcile())
}
