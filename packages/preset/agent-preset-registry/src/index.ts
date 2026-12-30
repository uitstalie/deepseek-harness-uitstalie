/** Declarative Agent capability sets, activation and session binding. */
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import { Context, Service } from '@deepseek-ai/cordis'
import type { EntryOptions } from '@deepseek-ai/cordis-plugin-loader'
import z from '@deepseek-ai/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { bindScopeParent, createScope, scopeOf, scopeParentOf, type Scope, type ScopeKey, type ScopeParentBinding } from '@deepseek-ai/dsh-scope'
import { stringifyEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
// Type-only: the optional `settings` service this registry keeps off the generated pages.
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-tools'
import type {
  AgentPresetDocument, AgentPresetRejection, AgentPresetRejectionCode, AgentPresetRoster, PresetDisplaySource,
} from './types.ts'
import { entryListProblem, PRESET_ROLES, type PresetDefinition, type PresetRole } from './definition.ts'
import { isBuiltInPreset } from './display.ts'
import type { AgentPreset, Config } from './preset.ts'
import { agentPresetProjectionDefinition, agentPresetSelectableProjectionDefinition } from './session.ts'
import { auditRows, leakedServices, mountPreset, PresetMountError, serviceForMount, type PresetMount } from './mount.ts'
import { activeCompositionModules, definitionComposition, mountedCompositionRows, type AgentPresetComposition, type AgentPresetInspection } from './composition-inventory.ts'

export { agentPresetProjectionDefinition } from './session.ts'
export { entryListProblem, type PresetCopy, type PresetDefinition, type PresetRole } from './definition.ts'
export {
  auditRows, leakedServices, PresetMountError, type PresetMount, type PresetRejectionCause,
  type RowAudit, type RowAuditDetails, type RowRejection,
} from './mount.ts'
export type { AgentPresetRejection, AgentPresetRejectionCode } from './types.ts'
export type { AgentPresetInspection } from './composition-inventory.ts'
export type { AgentPreset, Config } from './preset.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    agentPresets: AgentPresetRegistry
  }

  interface Events {
    /**
     * The preset roster changed: a definition registered or left, or an activation settled, so a read of
     * {@link AgentPresetRegistry.list} that ran earlier may describe rows that are no longer current. Subscribers
     * re-read the roster; the event carries no state of its own so a slow subscriber cannot publish a stale copy.
     * @mode emit
     */
    'agent-preset/roster'(): void
  }
}

interface Generation {
  scope: Scope
  key: ScopeKey
  mount: PresetMount
  users: number
  retired: boolean
}
interface Definition {
  config: PresetDefinition
  context: Context
  ready: Promise<void>
  generation?: Generation
  /** Mount failure; unset while a tree is mounted, whose rows {@link AgentPresetRegistry.diagnostic} re-audits on read. */
  broken: string | undefined
  /** Whether the latest audit reported a row waiting for a Host service. */
  pending: boolean
  /** In-flight activation; concurrent readers share it instead of mounting again. */
  activating: Promise<void> | undefined
  /** Inheritance failure a later definition registration retries once the missing base appears. */
  failure: RemoteError | undefined
  /** Tool-registration round the failed mount observed; a later round retries it once. */
  brokenEpoch: number | undefined
}
interface Binding {
  parent: ScopeParentBinding
  generation: Generation
}

/** One parsed child plugin row of a preset. */
type PresetRow = NonNullable<PresetDefinition['plugins']>[number]

/**
 * Replace one inherited row's config by id, descending into groups.
 * @param rows - the row list to patch.
 * @param id - the row id to replace.
 * @param config - the replacement config.
 * @returns the patched rows and whether a row matched.
 */
function applyOverride(rows: readonly PresetRow[], id: string, config: unknown): { rows: PresetRow[]; found: boolean } {
  let found = false
  const next = rows.map((row) => {
    if (row.id === id) {
      found = true
      return { ...row, config }
    }
    if (row.group === true && Array.isArray(row.config)) {
      const nested = applyOverride(row.config as PresetRow[], id, config)
      if (nested.found) {
        found = true
        return { ...row, config: nested.rows }
      }
    }
    return row
  })
  return { rows: next, found }
}

/**
 * The first row id declared twice in one list, or undefined.
 * @param rows - rows of one nesting level.
 * @param at - diagnostic prefix for nested groups.
 * @returns the duplicated id, qualified by its group path.
 */
function duplicateRowId(rows: readonly PresetRow[], at = ''): string | undefined {
  const seen = new Set<string>()
  for (const row of rows) {
    if (typeof row.id === 'string' && row.id !== '') {
      if (seen.has(row.id)) return at === '' ? row.id : `${at}:${row.id}`
      seen.add(row.id)
    }
    if (row.group === true && Array.isArray(row.config)) {
      const label = row.id ?? 'group'
      const nested = duplicateRowId(row.config as PresetRow[], at === '' ? label : `${at}:${label}`)
      if (nested !== undefined) return nested
    }
  }
  return undefined
}

const REJECTION_CODES: ReadonlySet<string> = new Set<AgentPresetRejectionCode>([
  'agent-preset/invalid', 'agent-preset/extends-missing', 'agent-preset/extends-cycle',
])

/**
 * Narrow an arbitrary failure code to the rejection vocabulary.
 * @param value - the code to test.
 * @returns whether the registry reports this code as a rejection.
 */
function isAgentPresetRejectionCode(value: unknown): value is AgentPresetRejectionCode {
  return typeof value === 'string' && REJECTION_CODES.has(value)
}

/**
 * Project one activation failure onto the structured rejections subscribers read.
 * @param agentPreset - the refused declaration.
 * @param error - the value activation rejected with.
 * @returns one rejection per failed row or leaked service, or one `composition` rejection.
 */
function presetRejections(agentPreset: string, error: unknown): AgentPresetRejection[] {
  if (error instanceof PresetMountError) {
    return error.rejections.map(rejection => ({ agentPreset, ...rejection }))
  }
  const code: AgentPresetRejectionCode = error instanceof RemoteError && isAgentPresetRejectionCode(error.code)
    ? error.code
    : 'agent-preset/invalid'
  return [{
    agentPreset,
    code,
    source: 'composition',
    reason: error instanceof Error ? error.message : String(error),
  }]
}

/**
 * Delete one inherited row by id, descending into groups.
 * @param rows - the row list to patch.
 * @param id - the row id to delete.
 * @returns the patched rows and whether a row matched.
 */
function removeRow(rows: readonly PresetRow[], id: string): { rows: PresetRow[]; found: boolean } {
  let found = false
  const next: PresetRow[] = []
  for (const row of rows) {
    if (row.id === id) {
      found = true
      continue
    }
    if (row.group === true && Array.isArray(row.config)) {
      const nested = removeRow(row.config as PresetRow[], id)
      if (nested.found) {
        found = true
        next.push({ ...row, config: nested.rows })
        continue
      }
    }
    next.push(row)
  }
  return { rows: next, found }
}

/**
 * Row ids present in one inherited list, group descendants included.
 * @param rows - the row list to read.
 * @returns ids in declaration order, without duplicates.
 */
function inheritedRowIds(rows: readonly PresetRow[]): string[] {
  const ids: string[] = []
  const visit = (list: readonly PresetRow[]): void => {
    for (const row of list) {
      if (typeof row.id === 'string' && row.id !== '' && !ids.includes(row.id)) ids.push(row.id)
      if (row.group === true && Array.isArray(row.config)) visit(row.config as PresetRow[])
    }
  }
  visit(rows)
  return ids
}

/** Registry of YAML-declared presets and the revisions live Agents retain. */
export class AgentPresetRegistry extends TypertRemoteService {
  static inject = ['loader', 'sessionProjections', 'agents']
  static Config = z.object({
    default: z.string(),
    selectedDefault: z.string().volatile(),
    legacyEnabled: z.boolean().default(false).volatile(),
  })
  private agentPresetProjectionHandle!: ProjectionHandle<string | null>
  private selectableProjectionHandle!: ProjectionHandle<'unrecorded' | 'recorded' | 'started'>
  private readonly owner: Context
  private readonly definitions = new Map<string, Definition>()
  private readonly generations = new Map<ScopeKey, Generation>()
  private readonly bindings = new WeakMap<ScopeKey, Binding>()
  private readonly switches = new Map<string, Promise<unknown>>()
  /** Pending bindings released by the next `loader/settled` announcement. */
  private readonly settledWaiters: Array<() => void> = []
  /** Tool-registration rounds observed so far; a mount retries when this moved. */
  private toolEpoch = 0

  constructor(ctx: Context, public config: Config) {
    super(ctx, 'agentPresets')
    this.owner = ctx
  }

  protected async [Service.init](): Promise<void> {
    const ctx = this.owner
    this.agentPresetProjectionHandle = await ctx.sessionProjections.register(agentPresetProjectionDefinition)
    this.selectableProjectionHandle = await ctx.sessionProjections.register(agentPresetSelectableProjectionDefinition)
    ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
    ctx.on('session/event', (session, event) => {
      if (event.type === 'agent-preset/selected') ctx.emit('agent-preset/selected', session.id, event.data.agentPreset)
    })
    ctx.on('tools/change', () => { this.toolEpoch += 1 })
    ctx.on('loader/settled', () => {
      for (const release of this.settledWaiters.splice(0)) release()
      if ([...this.definitions.values()].some(record => record.pending)) this.owner.emit('agent-preset/roster')
    })
    // `running` is entered before the driver appends `turn/start`, so the record precedes the turn it covers.
    ctx.on('agent/status', ({ agent, status }) => { if (status === 'running') this.recordComposition(agent) })
  }

  /**
   * Record the preset an Agent is composed under when its Session's log names none, so
   * the turn about to start runs under a logged composition. The agent event dispatch
   * contains a failed append; the driver's own `turn/start` append then reports the Session.
   * @param agent - Agent entering `running`.
   */
  private recordComposition(agent: Agent): void {
    const composed = this.composedPreset(agent.ctx)
    if (composed === undefined || this.agentPresetProjectionHandle.stateOf(agent.session) !== null) return
    agent.session.append('agent-preset/selected', { agentPreset: composed })
  }

  /** Default for new sessions. A hidden choice falls back to the profile default, then to an offered Agent Mode. */
  get defaultId(): string | undefined {
    const saved = this.config.selectedDefault.get()
    const deployed = this.config.default
    const preferred = saved ?? deployed
    if (preferred === undefined) return undefined
    for (const candidate of [saved, deployed, 'ptc']) {
      if (candidate === undefined) continue
      const id = this.canonicalId(candidate)
      // Preserve an unknown preferred id for the caller's agent-preset/not-found error.
      if (id !== preferred && !this.definitions.has(id)) continue
      if (this.offered(id)) return id
    }
    return undefined
  }

  private offered(id: string): boolean {
    const availability = this.definitions.get(id)?.config.availability
    return availability === undefined || (availability === 'legacy' && this.config.legacyEnabled.get())
  }

  /** Explicit declarations take precedence over the built-in Creator alias. */
  private canonicalId(id: string): string {
    return id === 'cordis' && !this.definitions.has(id) ? 'standard' : id
  }

  /** The requested preset, or the default for a caller that names none. */
  private requested(id: string | undefined): string {
    if (id !== undefined) return this.canonicalId(id)
    const wanted = this.defaultId
    if (wanted === undefined) {
      throw new RemoteError('agent-preset/no-default', 'No default agent preset is configured. Specify a preset or configure `default`.', {
        available: [...this.definitions.keys()],
      })
    }
    return wanted
  }

  /**
   * Resolve the Session's recorded preset for continuation, including presets hidden from the picker.
   * @param session - Session whose committed preset selection is read.
   * @returns the effective preset id, or null when none was selected.
   */
  presetForSession(session: Session): string | null {
    const id = this.agentPresetProjectionHandle.stateOf(session)
    return id === null ? null : this.canonicalId(id)
  }

  /** Register and eagerly load a definition; activation failure remains visible in the roster.
   * @param definition Parsed configuration supplied by the declaring plugin.
   * @returns Definition disposer after activation or its diagnostic settles; the declaring plugin owns it.
   */
  async register(definition: PresetDefinition): Promise<() => Promise<void>> {
    const context = this.ctx
    if (!definition.id.trim()) throw new Error('Preset id must not be empty')
    if (this.definitions.has(definition.id)) throw new Error(`Duplicate agent preset: ${definition.id}`)
    const declaredRole: unknown = definition.role
    if (declaredRole !== undefined
      && !(typeof declaredRole === 'string' && (PRESET_ROLES as readonly string[]).includes(declaredRole))) {
      const declaredRoleText = typeof declaredRole === 'string' ? declaredRole : JSON.stringify(declaredRole)
      throw new RemoteError('agent-preset/invalid',
        `Agent preset ${definition.id} declares unknown role ${declaredRoleText}; expected one of ${PRESET_ROLES.join(', ')}.`,
        { agentPreset: definition.id, reason: `unknown role ${declaredRoleText}` })
    }
    const record: Definition = {
      config: definition,
      context,
      ready: Promise.resolve(),
      broken: undefined,
      pending: false,
      activating: undefined,
      failure: undefined,
      brokenEpoch: undefined,
    }
    this.definitions.set(definition.id, record)
    let disposed = false
    const unregister = async (): Promise<void> => {
      if (disposed) return
      disposed = true
      this.definitions.delete(definition.id)
      this.owner.emit('agent-preset/roster')
      await record.ready
      if (record.generation !== undefined) {
        record.generation.retired = true
        await this.collect(record.generation)
      }
    }
    // Activation starts here for every declaration. A derived preset whose base
    // has not registered yet records the failure, and that base's registration
    // retries it; reads never retry.
    record.ready = this.activate(record)
    await record.ready
    await this.retryOrphanedDerivations(definition.id)
    this.owner.emit('agent-preset/roster')
    return unregister
  }

  /**
   * Compose one declaration's child rows. Each layer patches the rows its base
   * produced in a fixed order: `remove` deletes inherited rows by id, `override`
   * replaces a config by id, then `add` appends rows in declaration order.
   * A derived preset cannot also declare `plugins`; a preset without `extends`
   * cannot declare `remove`, `add`, or `override`.
   * @param config - the declaration whose rows are read.
   * @returns Its own rows, or the base's rows with this preset's patches.
   * @throws RemoteError `agent-preset/extends-missing`, `agent-preset/extends-cycle`, or `agent-preset/invalid`.
   */
  private resolvedPlugins(config: PresetDefinition): readonly EntryOptions[] {
    const chain: string[] = [config.id]
    const layers: PresetDefinition[] = [config]
    let base = config
    while (base.extends !== undefined) {
      const baseId = base.extends
      if ((base.plugins?.length ?? 0) > 0) {
        throw new RemoteError('agent-preset/invalid', `Agent preset ${base.id} extends ${baseId} and also declares plugins; a derived preset appends rows with "add".`,
          { agentPreset: config.id, reason: `extends ${baseId} together with plugins` })
      }
      if (chain.includes(baseId)) {
        const cycle = [...chain, baseId]
        throw new RemoteError('agent-preset/extends-cycle', `Agent preset inheritance cycle: ${cycle.join(' → ')}`,
          { agentPreset: config.id, cycle })
      }
      const record = this.definitions.get(baseId)
      if (record === undefined) {
        throw new RemoteError('agent-preset/extends-missing', `Agent preset ${config.id} extends unknown preset ${baseId}.`,
          { agentPreset: config.id, base: baseId, available: [...this.definitions.keys()] })
      }
      chain.push(baseId)
      base = record.config
      layers.push(base)
    }
    if (base.plugins === undefined) throw /* plain-error: legacy */ new Error('the composition must be a top-level list of plugin rows')
    let rows: PresetRow[] = [...base.plugins] as PresetRow[]
    for (const layer of [...layers].reverse()) {
      if (layer === base) {
        if ((layer.remove?.length ?? 0) > 0 || (layer.add?.length ?? 0) > 0 || (layer.override?.length ?? 0) > 0) {
          throw new RemoteError('agent-preset/invalid', `Agent preset ${layer.id} declares remove, add, or override without extends.`,
            { agentPreset: config.id, reason: 'remove, add, or override without extends' })
        }
        continue
      }
      const overrides = new Map((layer.override ?? []).map(patch => [patch.id, patch]))
      const addedIds = new Set((layer.add ?? []).map(row => row.id).filter(id => typeof id === 'string'))
      for (const id of layer.remove ?? []) {
        if (typeof id !== 'string' || id.trim() === '') {
          throw new RemoteError('agent-preset/invalid', `Agent preset ${config.id} declares an empty remove id.`,
            { agentPreset: config.id, reason: 'remove id must be a non-empty string' })
        }
        if (addedIds.has(id)) {
          throw new RemoteError('agent-preset/invalid', `Agent preset ${config.id} removes ${id} and also adds it; remove runs before add.`,
            { agentPreset: config.id, reason: `remove ${id} targets a row this preset adds` })
        }
        if (overrides.has(id)) {
          throw new RemoteError('agent-preset/invalid', `Agent preset ${config.id} both removes and overrides ${id}.`,
            { agentPreset: config.id, reason: `remove and override both target ${id}` })
        }
        const applied = removeRow(rows, id)
        if (!applied.found) {
          const available = inheritedRowIds(rows).join(', ')
          throw new RemoteError('agent-preset/invalid', `Agent preset ${config.id} removes ${id}, which no inherited row declares; available: ${available}`,
            { agentPreset: config.id, reason: `remove ${id} matches no inherited row; available: ${available}` })
        }
        rows = applied.rows
      }
      for (const patch of layer.override ?? []) {
        const applied = applyOverride(rows, patch.id, patch.config)
        if (!applied.found) {
          throw new RemoteError('agent-preset/invalid', `Agent preset ${config.id} overrides ${patch.id}, which no inherited row declares.`,
            { agentPreset: config.id, reason: `override ${patch.id} matches no inherited row` })
        }
        rows = applied.rows
      }
      rows.push(...(layer.add ?? []) as PresetRow[])
    }
    const duplicate = duplicateRowId(rows)
    if (duplicate !== undefined) {
      throw new RemoteError('agent-preset/invalid', `Agent preset ${config.id} declares row id ${duplicate} twice.`,
        { agentPreset: config.id, reason: `duplicate row id ${duplicate}` })
    }
    return rows as readonly EntryOptions[]
  }

  /**
   * Activate a definition once, sharing an in-flight attempt with concurrent
   * readers. A failed inheritance attempt is retried when another definition
   * registers, so a base declared later in the same composition still takes
   * effect without waiting for a read.
   * @param record - the definition to activate.
   */
  private async ensure(record: Definition): Promise<void> {
    const inFlight = record.activating
    if (inFlight !== undefined) {
      await inFlight
      return
    }
    if (record.generation !== undefined || record.broken !== undefined) return
    record.broken = undefined
    record.failure = undefined
    const attempt = this.activate(record)
    record.activating = attempt
    try {
      await attempt
    } finally {
      record.activating = undefined
    }
  }

  /**
   * Retry derived definitions whose inheritance failed because their base was
   * not registered yet. A missing base stays reported until a definition
   * registers, rather than being retried on every read.
   * @param registeredId - the definition that just finished registering.
   */
  private async retryOrphanedDerivations(registeredId: string): Promise<void> {
    for (const record of this.definitions.values()) {
      if (record.config.id === registeredId) continue
      if (record.failure?.code !== 'agent-preset/extends-missing') continue
      record.failure = undefined
      record.broken = undefined
      await this.ensure(record)
    }
  }

  private async activate(record: Definition): Promise<void> {
    const key = {}
    const scope = createScope(this.owner, key)
    try {
      const plugins = this.resolvedPlugins(record.config)
      const problem = entryListProblem(plugins)
      if (problem !== undefined) throw new Error(problem)
      const context = scope.ctx.extend({ baseUrl: record.context.baseUrl })
      const mount = await mountPreset(context, record.config.id, plugins)
      const generation: Generation = { scope, key, mount, users: 0, retired: false }
      context.effect(() => {
        this.generations.set(key, generation)
        return () => { this.generations.delete(key) }
      }, 'agent-preset.mount')
      record.generation = generation
    } catch (error) {
      if (error instanceof RemoteError) record.failure = error
      record.broken = (error as Error).message
      record.brokenEpoch = this.toolEpoch
      this.owner.logger.warn(`agent preset ${record.config.id}: ${record.broken}`)
      for (const rejection of presetRejections(record.config.id, error)) {
        this.owner.emit('agent-preset/rejected', rejection)
      }
      await scope.dispose()
    }
  }

  /**
   * Current activation diagnostic of a definition.
   *
   * A mount failure is final. A mounted tree is audited on every read; a row
   * waiting for a Host service is reported as pending rather than blocking the
   * read, and `loader/settled` announces when a provider that was still
   * activating may have completed it.
   * @param record - the definition to audit.
   * @returns one line per unusable row, or undefined when the definition is usable.
   */
  private async diagnostic(record: Definition): Promise<string | undefined> {
    await record.ready
    await this.ensure(record)
    if (record.generation === undefined) return record.broken
    const audit = await auditRows(record.generation.mount.tree)
    record.pending = audit.pending.length > 0
    const lines = [...audit.failed, ...audit.pending]
    return lines.length === 0 ? undefined : lines.join('\n')
  }

  /**
   * Resolve at the next `loader/settled` announcement, or immediately when the
   * Loader tree has no pending work. A waiter reads the tree again afterwards.
   * @returns Resolves once the Loader tree has settled.
   */
  private whenLoaderSettled(): Promise<void> {
    if (this.owner.loader.getTasks().length === 0) return Promise.resolve()
    return new Promise((resolve) => { this.settledWaiters.push(resolve) })
  }

  private async collect(generation: Generation): Promise<void> {
    if (!generation.retired || generation.users !== 0) return
    this.generations.delete(generation.key)
    await generation.scope.dispose()
  }

  private generationFor(ctx: Context): Generation | undefined {
    const key = scopeOf(ctx)
    const parent = key === undefined ? undefined : scopeParentOf(key)
    return parent === undefined ? undefined : this.generations.get(parent)
  }

  /** Inspect retained revisions, or the exact revision an Agent joined.
   * @param ctx - optional Agent context; omission includes all retained revisions.
   * @returns detached module references and isolation diagnostics; no match returns an empty list.
   */
  inspectCompositions(ctx?: Context): AgentPresetInspection[] {
    const joined = ctx === undefined ? undefined : this.generationFor(ctx)
    const generations = ctx === undefined ? [...this.generations.values()] : joined === undefined ? [] : [joined]
    return generations.map(({ mount }) => ({
      id: mount.presetId,
      modules: activeCompositionModules(mount.tree),
      leakedServices: leakedServices(this.owner, mount.fiber),
    }))
  }

  /** Read every declared preset, including activation failures.
   * @returns Display metadata and loading diagnostics.
   */
  async list(): Promise<AgentPreset[]> {
    const rows = await Promise.all([...this.definitions.values()].map(async (record) => {
      const broken = await this.diagnostic(record)
      return {
        id: record.config.id,
        ...(record.config.name === undefined ? {} : { name: record.config.name }),
        ...(record.config.description === undefined ? {} : { description: record.config.description }),
        ...(record.config.copy === undefined ? {} : { copy: record.config.copy }),
        ...(record.config.role === undefined ? {} : { role: record.config.role }),
        ...(record.config.order === undefined ? {} : { order: record.config.order }),
        ...(broken === undefined ? {} : { broken }),
      }
    }))
    return rows.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.id.localeCompare(b.id))
  }

  /** Read the selection roster, with built-ins first and each group in configured order.
   * @returns Picker choices, metadata for hidden selections and the installed Legacy switch policy.
   */
  @Remote('list')
  async remoteExportList(): Promise<AgentPresetRoster> {
    const rows = await this.list()
    const defaultId = this.defaultId
    const legacyIds: string[] = []
    const unavailable = new Map<string, PresetDisplaySource>()
    const presets = []
    for (const row of rows) {
      if (this.definitions.get(row.id)?.config.availability === 'legacy') legacyIds.push(row.id)
      if (this.offered(row.id)) presets.push({ ...row, isDefault: row.id === defaultId })
      else unavailable.set(row.id, row)
    }
    const creatorTarget = this.canonicalId('cordis')
    const replacement = rows.find(row => row.id === creatorTarget)
    if (replacement && creatorTarget !== 'cordis') {
      unavailable.set('cordis', replacement)
      if (legacyIds.includes(creatorTarget)) legacyIds.push('cordis')
    }
    presets.sort((a, b) => Number(isBuiltInPreset(b)) - Number(isBuiltInPreset(a)))
    return {
      presets,
      ...legacyIds.length ? { legacyIds, legacyEnabled: this.config.legacyEnabled.get() } : {},
      ...unavailable.size ? { unavailable: Object.fromEntries(unavailable) } : {},
    }
  }

  /** Resolve an identity without starting an Agent.
   * @param id Explicit preset or the current default.
   * @returns Current metadata, including failure when activation failed.
   * @throws RemoteError `agent-preset/no-default` when `id` is omitted and no default is configured.
   */
  async resolve(id?: string): Promise<AgentPreset> {
    const wanted = this.requested(id)
    const record = this.definitions.get(wanted)
    if (record === undefined) throw new RemoteError('agent-preset/not-found', `Unknown agent preset: ${wanted}`,
      { agentPreset: wanted, available: [...this.definitions.keys()] })
    const broken = await this.diagnostic(record)
    return {
      id: wanted,
      ...(record.config.copy === undefined ? {} : { copy: record.config.copy }),
      ...(record.config.role === undefined ? {} : { role: record.config.role }),
      ...(broken === undefined ? {} : { broken }),
    }
  }

  /** Read one declaration's child plugin list as YAML, for viewing only.
   * @param agentPreset Preset identity.
   * @returns The declared composition beside its published metadata.
   */
  @Remote('read')
  readDocument(agentPreset: string): Promise<AgentPresetDocument> {
    const record = this.definitions.get(this.canonicalId(agentPreset))
    if (record === undefined) {
      return Promise.reject(new RemoteError('agent-preset/not-found', `Unknown agent preset: ${agentPreset}`,
        { agentPreset, available: [...this.definitions.keys()] }))
    }
    const { id, name, description } = record.config
    let plugins
    try {
      plugins = this.resolvedPlugins(record.config)
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : /* plain-error: legacy */ new Error(String(error)))
    }
    // The Loader's own dialect, so `!!js` conditions read as declared rather than as expression objects.
    const content = stringifyEntryYaml(plugins, { lineWidth: -1 })
    return Promise.resolve({
      agentPreset: id, content, ...(name === undefined ? {} : { name }), ...(description === undefined ? {} : { description }),
    })
  }

  private async retain(id?: string): Promise<Generation> {
    const wanted = this.requested(id)
    while (true) {
      const record = this.definitions.get(wanted)
      if (record === undefined) throw new RemoteError('agent-preset/not-found', `Unknown agent preset: ${wanted}`,
        { agentPreset: wanted, available: [...this.definitions.keys()] })
      let broken = await this.diagnostic(record)
      // A mount that reported a row of a bundle layer that had not applied is
      // retried once the tool set moved: the face then names the settled
      // composition instead of the layer order it observed at boot.
      if (broken !== undefined && record.generation === undefined && record.failure === undefined
        && record.brokenEpoch !== undefined && record.brokenEpoch !== this.toolEpoch) {
        record.broken = undefined
        record.brokenEpoch = undefined
        await this.ensure(record)
        broken = await this.diagnostic(record)
      }
      if (record.pending) {
        // A provider may still be activating; wait for the Loader's one
        // settlement announcement instead of deciding from startup order.
        await this.whenLoaderSettled()
        broken = await this.diagnostic(record)
      }
      if (this.definitions.get(wanted) !== record) continue
      const generation = record.generation
      if (broken !== undefined || generation === undefined) {
        if (record.failure !== undefined) throw record.failure
        const reason = broken ?? `Agent preset ${wanted} reported no composition`
        throw new RemoteError('agent-preset/invalid', reason, { agentPreset: wanted, reason })
      }
      generation.users++
      return generation
    }
  }

  private async bind(ctx: Context, generation: Generation): Promise<void> {
    const key = scopeOf(ctx)
    if (key === undefined) throw new Error('Agent preset binding requires a scoped context')
    const binding = this.bindings.get(key)
    if (binding?.generation === generation) return
    if (binding !== undefined) {
      binding.parent.rebind(generation.key)
      const old = binding.generation
      generation.users++
      binding.generation = generation
      old.users--
      await this.collect(old)
    } else this.join(ctx, key, generation)
  }

  private join(ctx: Context, key: ScopeKey, generation: Generation): void {
    const binding = { parent: bindScopeParent(key, generation.key), generation }
    generation.users++
    this.bindings.set(key, binding)
    ctx.effect(() => async () => {
      this.bindings.delete(key)
      binding.generation.users--
      await this.collect(binding.generation)
    }, 'agent-preset.binding')
  }

  /** Bind an unpublished Agent to the current preset revision.
   * @param ctx Agent context from its setup callback.
   * @param id Requested preset, or the default.
   * @returns Bound preset identity.
   */
  async mount(ctx: Context, id?: string): Promise<AgentPreset> {
    const generation = await this.retain(id)
    try {
      await this.bind(ctx, generation)
      return { id: generation.mount.presetId }
    } finally {
      generation.users--
      await this.collect(generation)
    }
  }

  /** Join a child to the exact revision retained by its parent.
   * @param ctx Child Agent context.
   * @param parent Parent Agent context.
   * @returns Inherited preset id, or undefined in a preset-free composition.
   */
  composeFrom(ctx: Context, parent: Context): string | undefined {
    const generation = this.generationFor(parent)
    if (generation === undefined) {
      if (parent.get('agentPresets')?.composedPreset(parent) !== undefined) {
        throw new Error('Parent preset revision is unavailable')
      }
      return undefined
    }
    // A child has no existing binding, so this path has no asynchronous cleanup.
    const key = scopeOf(ctx)
    if (key === undefined) throw new Error('Child preset binding requires a scope')
    if (this.bindings.has(key)) throw new Error('Child already joined a preset')
    this.join(ctx, key, generation)
    return generation.mount.presetId
  }

  /** Read the preset a live Agent uses.
   * @param ctx Agent context.
   * @returns Its preset id, if bound.
   */
  composedPreset(ctx: Context): string | undefined { return this.generationFor(ctx)?.mount.presetId }

  /**
   * Resolve an Agent's tier role from the preset it composes.
   *
   * The declaration is the only authority: neither the Agent's `options.role`
   * nor its durable lineage participates, so an Agent whose preset names no role
   * has no tier role instead of one inferred from its options or its header.
   * @param agent - live Agent carrying its preset binding.
   * @returns the role the composed preset declares, or undefined when it declares
   *   none or the Agent composes no preset.
   */
  presetRoleOf(agent: Agent): PresetRole | undefined {
    const composed = this.composedPreset(agent.ctx)
    return composed === undefined ? undefined : this.definitions.get(composed)?.config.role
  }

  /** Read the preset a Session's live Agent is composed under, which its log may not record yet.
   * @param agent Target Agent.
   * @returns Its preset id, or null when no preset composes it.
   */
  @Remote('composed')
  remoteComposedPreset(agent: Agent): Promise<string | null> {
    return Promise.resolve(this.composedPreset(agent.ctx) ?? null)
  }

  /** Read the display metadata for the Session's effective preset.
   * @param agent Target Agent.
   * @returns The resolved display source, or null without a recorded selection or a matching definition.
   */
  @Remote('label')
  remoteLabel(agent: Agent): PresetDisplaySource | null {
    const id = this.presetForSession(agent.session)
    if (id === null) return null
    const config = this.definitions.get(id)?.config
    if (config === undefined) return null
    return {
      id,
      ...(config.name === undefined ? {} : { name: config.name }),
      ...(config.description === undefined ? {} : { description: config.description }),
    }
  }

  /** Read a service supplied inside an Agent's isolated preset group.
   * @param agent Agent whose composition is queried.
   * @param name Cordis service name.
   * @returns The service, or undefined.
   */
  serviceFor<K extends string & keyof Context>(agent: { ctx: Context }, name: K): Context[K] | undefined {
    const mount = this.generationFor(agent.ctx)?.mount
    return mount === undefined ? undefined : serviceForMount(this.owner, mount, name)
  }

  /** Select a preset while no turn is running and none has started under the
   * Session's recorded preset. A Session that records no preset stays
   * selectable whatever turns its log holds. A Session whose log records the
   * preset and whose Agent runs its current revision keeps its composition;
   * nothing is logged or announced. A change binds the preset and emits
   * `tools/change` before recording `agent-preset/selected` in the Session.
   * @param agent Target Agent.
   * @param agentPreset Requested identity.
   * @returns Committed preset identity.
   * @throws RemoteError `agent-preset/locked` once the Session's preset is fixed.
   * @throws RemoteError `agent-preset/not-found` when the resolved id has no declaration.
   */
  @Remote('select')
  async select(agent: Agent, agentPreset: string): Promise<string> {
    const turn = (this.switches.get(agent.id) ?? Promise.resolve()).then(async () => {
      const boundary = this.owner.agents.turnBoundaryOf(agent.session)
      if (boundary.openTurnStartSeq !== null || this.selectableProjectionHandle.stateOf(agent.session) === 'started') {
        throw new RemoteError('agent-preset/locked', 'This session has already started', { sessionId: agent.id, agentPreset })
      }
      const id = this.canonicalId(agentPreset)
      const current = this.definitions.get(id)?.generation
      if (current !== undefined && this.generationFor(agent.ctx) === current && this.presetForSession(agent.session) === id) return id
      const preset = await this.mount(agent.ctx, id)
      try { this.owner.emit('tools/change') }
      catch (error) { this.owner.logger.warn(`Preset tools observer: ${String(error)}`) }
      agent.session.append('agent-preset/selected', { agentPreset: preset.id })
      return preset.id
    })
    const guard = turn.catch(() => undefined)
    this.switches.set(agent.id, guard)
    try { return await turn } finally {
      if (this.switches.get(agent.id) === guard) this.switches.delete(agent.id)
    }
  }

  /** Read current registrations for cold transcript presentation.
   * @param id Preset identity or the default.
   * @returns A revision lease; dispose it after the scoped read completes.
   */
  async acquireScope(id?: string): Promise<{ key: ScopeKey } & AsyncDisposable> {
    const generation = await this.retain(id)
    let disposed = false
    return { key: generation.key, [Symbol.asyncDispose]: async () => {
      if (disposed) return
      disposed = true
      generation.users--
      await this.collect(generation)
    } }
  }

  /** Read plugin rows without creating an Agent.
   * @returns Current declaration metadata and activation states.
   */
  compositionInventory(): Promise<AgentPresetComposition[]> {
    return Promise.all([...this.definitions.values()].map(async (record) => {
      const { id, name, description } = record.config
      const broken = await this.diagnostic(record)
      const read = (() => {
        if (record.generation !== undefined) return { rows: mountedCompositionRows(record.generation.mount.tree) }
        try {
          return definitionComposition(this.resolvedPlugins(record.config), () => { throw new Error('Inactive definition') })
        } catch (error) {
          return { broken: (error as Error).message }
        }
      })()
      return { id, ...(name === undefined ? {} : { name }), ...(description === undefined ? {} : { description }),
        isDefault: id === this.defaultId,
        ...(broken === undefined ? {} : { broken }),
        rows: 'rows' in read ? read.rows : [] }
    }))
  }
}
export default AgentPresetRegistry
