/**
 * Four-tier wire verification: boots the real shipped preset patch files
 * (ptc / cordis bases plus the reviewer / commander / actor / subagent-slim
 * derivations) through the real Loader with the real workspace packages, then
 * reads each bound Agent's model-visible tool set and reconciles it with the
 * allow lists `scripts/verify-preset-faces` reconciles against the catalog.
 *
 * Driver-only spec; run with `pnpm exec vitest run scripts/verify-wire-faces.spec.ts`.
 */
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include, { parseEntryYaml, stringifyEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import * as Group from '@deepseek-ai/cordis-plugin-group'
import * as AgentPlugin from '@deepseek-ai/dsh-agent'
import * as AgentLoopPlugin from '@deepseek-ai/dsh-agent-loop'
import * as IntentContractPlugin from '@deepseek-ai/dsh-agent-loop/intent-contract'
import * as AgentPresetPlugin from '@deepseek-ai/dsh-agent-preset'
import * as AgentPresetRegistryPlugin from '@deepseek-ai/dsh-agent-preset-registry'
import * as ToolFacePlugin from '../packages/preset/agent-preset/src/tool-face.ts'
import * as ToolDeferPlugin from '../packages/preset/agent-preset/src/tool-defer.ts'
import { promptSectionToolNames } from './verify-preset-faces.ts'
import * as CompactionPlugin from '@deepseek-ai/dsh-compaction-basic'
import * as CompactionPrunerPlugin from '@deepseek-ai/dsh-compaction-tool-result-pruner'
import * as CommandCompactPlugin from '@deepseek-ai/dsh-command-compact'
import * as CommandGoalPlugin from '@deepseek-ai/dsh-command-goal'
import * as DafeiyuPlugin from '@deepseek-ai/dsh-dafeiyu'
import * as FsLocalPlugin from '@deepseek-ai/dsh-fs-local'
import * as JobToolsPlugin from '@deepseek-ai/dsh-tool-jobs'
import * as JobsLocalPlugin from '@deepseek-ai/dsh-jobs-local'
import * as LlmPlugin from '@deepseek-ai/dsh-llm'
import * as LlmRetryPlugin from '@deepseek-ai/dsh-llm-retry'
import * as NativeToolRegistryPlugin from '@deepseek-ai/dsh-tool-registry-native'
import * as PersonaPlugin from '@deepseek-ai/dsh-persona'
import * as PresentPlugin from '@deepseek-ai/dsh-tool-present'
import * as PtcRuntimePlugin from '@deepseek-ai/dsh-ptc-runtime-node'
import * as PwshSandboxPlugin from '@deepseek-ai/dsh-pwsh-sandbox'
import * as BashPlugin from '@deepseek-ai/dsh-tool-bash'
import * as PwshPlugin from '@deepseek-ai/dsh-tool-pwsh'
import * as SandboxLocalPlugin from '@deepseek-ai/dsh-sandbox-local'
import * as SandboxPolicyPlugin from '@deepseek-ai/dsh-sandbox-policy'
import * as SchedulePlugin from '@deepseek-ai/dsh-schedule'
import * as ScheduleToolsPlugin from '@deepseek-ai/dsh-tool-schedule'
import * as SessionPersistenceJsonlPlugin from '@deepseek-ai/dsh-session-persistence-jsonl'
import * as SessionStorePlugin from '@deepseek-ai/dsh-session-store'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as SessionProjectionPlugin from '@deepseek-ai/dsh-session-projection'
import * as SessionProjectionCachePlugin from '@deepseek-ai/dsh-session-projection-cache'
import * as SessionDataPersistedPlugin from '@deepseek-ai/dsh-session-data-persisted'
import * as ToolSessionQueryPlugin from '@deepseek-ai/dsh-tool-session-query'
import * as SessionQueryPlugin from '@deepseek-ai/dsh-session-query'
import * as ShellEnvPlugin from '@deepseek-ai/dsh-shell-env'
import * as SkillFsPlugin from '@deepseek-ai/dsh-skill-filesystem'
import * as SkillPlugin from '@deepseek-ai/dsh-skill'
import * as SkillToolPlugin from '@deepseek-ai/dsh-tool-skill'
import * as StorageDomainPlugin from '@deepseek-ai/dsh-storage-domain'
import * as StorageJsonPlugin from '@deepseek-ai/dsh-storage-json'
import * as StoragePlugin from '@deepseek-ai/dsh-storage'
import * as StoreAtomPlugin from '@deepseek-ai/dsh-store-atom'
import * as SubagentForkPlugin from '@deepseek-ai/dsh-subagent-fork-in-process'
import * as SubagentRuntimePlugin from '@deepseek-ai/dsh-subagent'
import * as SubagentSpawnPlugin from '@deepseek-ai/dsh-subagent-spawn-in-process'
import * as SubagentControlPlugin from '@deepseek-ai/dsh-tool-subagent-control'
import * as SubagentToolPlugin from '@deepseek-ai/dsh-tool-subagent'
import * as SubprocessPlugin from '@deepseek-ai/dsh-subprocess-local'
import * as CommandsPlugin from '@deepseek-ai/dsh-commands'
import * as SystemPromptPlugin from '@deepseek-ai/dsh-system-prompt'
import * as TimeContextPlugin from '@deepseek-ai/dsh-time-context'
import * as TokenMeterPlugin from '@deepseek-ai/dsh-token-meter'
import * as ToolAskUserPlugin from '@deepseek-ai/dsh-tool-ask-user'
import * as ToolCordisPlugin from '@deepseek-ai/dsh-tool-cordis'
import * as ToolDocumentPlugin from '@deepseek-ai/dsh-tool-document'
import * as ToolFsPlugin from '@deepseek-ai/dsh-tool-fs'
import * as ToolFsSearchPlugin from '@deepseek-ai/dsh-tool-fs-search'
import * as ToolGoalPlugin from '@deepseek-ai/dsh-tool-goal'
import * as ToolPtcRegistryPlugin from '@deepseek-ai/dsh-tool-registry-ptc'
import * as ToolTodoPlugin from '@deepseek-ai/dsh-tool-todo'
import * as ToolWebPlugin from '@deepseek-ai/dsh-tool-web'
import * as ToolWritingLintPlugin from '@deepseek-ai/dsh-tool-writing-lint'
import * as ToolsPlugin from '@deepseek-ai/dsh-tools'
import * as UserApprovalPlugin from '@deepseek-ai/dsh-user-approval'
import * as UserQuestionsPlugin from '@deepseek-ai/dsh-user-questions'
import * as WebFetchHttpPlugin from '@deepseek-ai/dsh-web-fetch-http'
import * as WebPlugin from '@deepseek-ai/dsh-web'
import * as WorkflowPtcPlugin from '@deepseek-ai/dsh-workflow-ptc'
import * as ToolWorkflowHostPlugin from '@deepseek-ai/dsh-tool-workflow'
import * as WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import * as WorkspaceRegistryPlugin from '@deepseek-ai/dsh-workspace'
import * as WorkspaceToolsPlugin from '@deepseek-ai/dsh-workspace-tools'
import * as AttachmentLocalPlugin from '@deepseek-ai/dsh-attachment-local'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from 'vitest'

const MODULES: Record<string, unknown> = {
  '@deepseek-ai/dsh-llm': LlmPlugin,
  '@deepseek-ai/dsh-llm-retry': LlmRetryPlugin,
  '@deepseek-ai/dsh-session-store': SessionStorePlugin,
  '@deepseek-ai/dsh-session-persistence-jsonl': SessionPersistenceJsonlPlugin,
  '@deepseek-ai/dsh-session-projection': SessionProjectionPlugin,
  '@deepseek-ai/dsh-session-projection-cache': SessionProjectionCachePlugin,
  '@deepseek-ai/dsh-session-data-persisted': SessionDataPersistedPlugin,
  '@deepseek-ai/dsh-tool-session-query': ToolSessionQueryPlugin,
  '@deepseek-ai/dsh-session-query': SessionQueryPlugin,
  '@deepseek-ai/dsh-system-prompt': SystemPromptPlugin,
  '@deepseek-ai/dsh-tools': ToolsPlugin,
  '@deepseek-ai/dsh-tool-registry-native': NativeToolRegistryPlugin,
  '@deepseek-ai/dsh-tool-registry-ptc': ToolPtcRegistryPlugin,
  '@deepseek-ai/dsh-ptc-runtime-node': PtcRuntimePlugin,
  '@deepseek-ai/dsh-fs-local': FsLocalPlugin,
  '@deepseek-ai/dsh-working-directory': WorkingDirectory,
  '@deepseek-ai/dsh-subprocess-local': SubprocessPlugin,
  '@deepseek-ai/dsh-agent': AgentPlugin,
  '@deepseek-ai/dsh-agent-loop': AgentLoopPlugin,
  '@deepseek-ai/dsh-agent-loop/intent-contract': IntentContractPlugin,
  '@deepseek-ai/dsh-agent-preset': AgentPresetPlugin,
  '@deepseek-ai/dsh-agent-preset-registry': AgentPresetRegistryPlugin,
  '@deepseek-ai/dsh-agent-preset/tool-face': ToolFacePlugin,
  '@deepseek-ai/dsh-agent-preset/tool-defer': ToolDeferPlugin,
  '@deepseek-ai/dsh-persona': PersonaPlugin,
  '@deepseek-ai/dsh-time-context': TimeContextPlugin,
  '@deepseek-ai/dsh-tool-bash': BashPlugin,
  '@deepseek-ai/dsh-tool-pwsh': PwshPlugin,
  '@deepseek-ai/dsh-tool-fs': ToolFsPlugin,
  '@deepseek-ai/dsh-tool-fs-search': ToolFsSearchPlugin,
  '@deepseek-ai/dsh-tool-jobs': JobToolsPlugin,
  '@deepseek-ai/dsh-tool-schedule': ScheduleToolsPlugin,
  '@deepseek-ai/dsh-schedule': SchedulePlugin,
  '@deepseek-ai/dsh-skill': SkillPlugin,
  '@deepseek-ai/dsh-skill-filesystem': SkillFsPlugin,
  '@deepseek-ai/dsh-tool-skill': SkillToolPlugin,
  '@deepseek-ai/dsh-command-goal': CommandGoalPlugin,
  '@deepseek-ai/dsh-tool-goal': ToolGoalPlugin,
  '@deepseek-ai/dsh-compaction-basic': CompactionPlugin,
  '@deepseek-ai/dsh-command-compact': CommandCompactPlugin,
  '@deepseek-ai/dsh-compaction-tool-result-pruner': CompactionPrunerPlugin,
  '@deepseek-ai/dsh-tool-subagent-control': SubagentControlPlugin,
  '@deepseek-ai/dsh-tool-subagent': SubagentToolPlugin,
  '@deepseek-ai/dsh-workflow-ptc': WorkflowPtcPlugin,
  '@deepseek-ai/dsh-tool-workflow': ToolWorkflowHostPlugin,
  '@deepseek-ai/dsh-tool-ask-user': ToolAskUserPlugin,
  '@deepseek-ai/dsh-tool-todo': ToolTodoPlugin,
  '@deepseek-ai/dsh-tool-web': ToolWebPlugin,
  '@deepseek-ai/dsh-tool-cordis': ToolCordisPlugin,
  '@deepseek-ai/dsh-tool-present': PresentPlugin,
  '@deepseek-ai/dsh-tool-document': ToolDocumentPlugin,
  '@deepseek-ai/dsh-workspace-tools': WorkspaceToolsPlugin,
  '@deepseek-ai/dsh-dafeiyu': DafeiyuPlugin,
  '@deepseek-ai/dsh-store-atom': StoreAtomPlugin,
  '@deepseek-ai/dsh-tool-writing-lint': ToolWritingLintPlugin,
  '@deepseek-ai/dsh-token-meter': TokenMeterPlugin,
  '@deepseek-ai/dsh-user-questions': UserQuestionsPlugin,
  '@deepseek-ai/dsh-user-approval': UserApprovalPlugin,
  '@deepseek-ai/dsh-shell-env': ShellEnvPlugin,
  '@deepseek-ai/dsh-pwsh-sandbox': PwshSandboxPlugin,
  '@deepseek-ai/dsh-sandbox-local': SandboxLocalPlugin,
  '@deepseek-ai/dsh-sandbox-policy': SandboxPolicyPlugin,
  '@deepseek-ai/dsh-commands': CommandsPlugin,
  '@deepseek-ai/dsh-web': WebPlugin,
  '@deepseek-ai/dsh-web-fetch-http': WebFetchHttpPlugin,
  '@deepseek-ai/dsh-subagent': SubagentRuntimePlugin,
  '@deepseek-ai/dsh-subagent-spawn-in-process': SubagentSpawnPlugin,
  '@deepseek-ai/dsh-subagent-fork-in-process': SubagentForkPlugin,
  '@deepseek-ai/dsh-attachment-local': AttachmentLocalPlugin,
  '@deepseek-ai/dsh-storage': StoragePlugin,
  '@deepseek-ai/dsh-storage-json': StorageJsonPlugin,
  '@deepseek-ai/dsh-storage-domain': StorageDomainPlugin,
  '@deepseek-ai/dsh-workspace': WorkspaceRegistryPlugin,
  '@deepseek-ai/dsh-jobs-local': JobsLocalPlugin,
}

const CONTEXTS: Context[] = []

const MODULE_HOOKS = {
  version: 'v2' as const,
  loadCache: new Map(),
  import: (specifier: string) => {
    const mod = MODULES[specifier]
    if (mod === undefined) throw new Error('Unexpected Loader import: ' + specifier)
    return Promise.resolve(mod)
  },
  register(): never { throw new Error('unexpected module hook registration') },
  getOrCreateModuleJob(): never { throw new Error('unexpected module job creation') },
  resolveSync(): never { throw new Error('unexpected synchronous module resolution') },
  load(): never { throw new Error('unexpected module load') },
}

/** Support rows the preset patches assume (base plane, no preset-external agent tools). */
const SUPPORT = [
  "- name: '@deepseek-ai/dsh-llm'",
  "- name: '@deepseek-ai/dsh-llm-retry'",
  "- name: '@deepseek-ai/dsh-session-store'",
  "- name: '@deepseek-ai/dsh-session-persistence-jsonl'",
  '  config:',
  `    root: ${JSON.stringify(join(tmpdir(), 'dsh-wire-faces-sessions').replaceAll('\\', '/'))}`,
  "- name: '@deepseek-ai/dsh-session-projection'",
  "- name: '@deepseek-ai/dsh-session-projection-cache'",
  "- name: '@deepseek-ai/dsh-session-data-persisted'",
  "- name: '@deepseek-ai/dsh-tool-session-query'",
  "- name: '@deepseek-ai/dsh-session-query'",
  '  config:',
  '    path: ":memory:"',
  '    openAt: never',
  "- name: '@deepseek-ai/dsh-system-prompt'",
  '  config:',
  '    personaPrefix: ""',
  "- name: '@deepseek-ai/dsh-tools'",
  "- name: '@deepseek-ai/dsh-tool-registry-native'",
  "- name: '@deepseek-ai/dsh-ptc-runtime-node'",
  "- name: '@deepseek-ai/dsh-fs-local'",
  "- name: '@deepseek-ai/dsh-working-directory'",
  "- name: '@deepseek-ai/dsh-subprocess-local'",
  "- name: '@deepseek-ai/dsh-skill'",
  "- name: '@deepseek-ai/dsh-schedule'",
  "- name: '@deepseek-ai/dsh-jobs-local'",
  "- name: '@deepseek-ai/dsh-token-meter'",
  "- name: '@deepseek-ai/dsh-user-questions'",
  "- name: '@deepseek-ai/dsh-user-approval'",
  '  config:',
  '    policy: never',
  "- name: '@deepseek-ai/dsh-shell-env'",
  "- name: '@deepseek-ai/dsh-sandbox-local'",
  "- name: '@deepseek-ai/dsh-sandbox-policy'",
  '  config:',
  '    mode: danger-full-access',
  `    workspaceRoot: ${JSON.stringify(tmpdir().replaceAll('\\', '/'))}`,
  "- name: '@deepseek-ai/dsh-pwsh-sandbox'",
  "- name: '@deepseek-ai/dsh-commands'",
  "- name: '@deepseek-ai/dsh-web'",
  '  config:',
  '    fetchProvider: http',
  "- name: '@deepseek-ai/dsh-web-fetch-http'",
  "- name: '@deepseek-ai/dsh-subagent'",
  "- name: '@deepseek-ai/dsh-subagent-spawn-in-process'",
  "- name: '@deepseek-ai/dsh-subagent-fork-in-process'",
  "- name: '@deepseek-ai/dsh-attachment-local'",
  "- name: '@deepseek-ai/dsh-storage'",
  "- name: '@deepseek-ai/dsh-storage-json'",
  '  config:',
  `    root: ${JSON.stringify(join(tmpdir(), 'dsh-wire-faces-storages').replaceAll('\\', '/'))}`,
  "- name: '@deepseek-ai/dsh-storage-domain'",
  '  config:',
  '    backend: json',
  "- name: '@deepseek-ai/dsh-workspace'",
  "- name: '@deepseek-ai/dsh-dafeiyu'",
  "- name: '@deepseek-ai/dsh-store-atom'",
  "- name: '@deepseek-ai/dsh-workspace-tools'",
  "- name: '@deepseek-ai/dsh-tool-writing-lint'",
  "- name: '@deepseek-ai/dsh-agent'",
  "- name: '@deepseek-ai/dsh-agent-loop'",
  '  config:',
  '    agents: []',
  "- name: '@deepseek-ai/dsh-agent-preset-registry'",
  '  config:',
  '    default: standard',
]

/** One Loader entry row as the patch parser yields it. */
interface PatchRow {
  readonly id?: string
  readonly name?: string
  readonly group?: boolean
  readonly config?: unknown
}

/** Read one preset patch file's inserted rows. */
function insertedRows(file: string): readonly PatchRow[] {
  const parsed: unknown = parseEntryYaml(readFileSync(join(import.meta.dirname, '../packages/bundle/web-app/presets', file), 'utf8'))
  if (!Array.isArray(parsed)) throw new Error(`${file} is not a patch list`)
  return parsed.flatMap((patch): readonly PatchRow[] => {
    if (typeof patch !== 'object' || patch === null || !Array.isArray((patch as { insert?: unknown }).insert)) return []
    return (patch as { insert: PatchRow[] }).insert
  })
}

/** The allow list the added tool-face row of one preset patch declares. */
function allowOf(file: string): readonly string[] {
  const declaration = insertedRows(file).find(row => row.name === '@deepseek-ai/dsh-agent-preset')
  if (declaration === undefined || typeof declaration.config !== 'object' || declaration.config === null) {
    throw new Error(`${file} declares no agent preset`)
  }
  const add = (declaration.config as { add?: PatchRow[] }).add ?? []
  const face = add.find(row => row.name === '@deepseek-ai/dsh-agent-preset/tool-face')
  if (face === undefined || typeof face.config !== 'object' || face.config === null) {
    throw new Error(`${file} adds no tool-face row`)
  }
  return (face.config as { allow: string[] }).allow
}

/** One live boot's model-visible face beside its unrestricted registrations. */
interface WireReading {
  readonly wire: readonly string[]
  readonly registered: readonly string[]
  readonly sections: readonly { readonly name: string; readonly text: string }[]
}

/**
 * Boot one composition that carries the shipped preset patch rows verbatim
 * (patch inserts flattened into the entry list), mount `presetId` on a fresh
 * Agent, and return its wire tool names beside the unrestricted registrations.
 */
async function wireOf(presetId: string, baseFile: string, derivedFile: string): Promise<WireReading> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-wire-faces-'))
  const configPath = join(root, 'cordis.yml')
  const rows = [baseFile, derivedFile].flatMap(file => [...insertedRows(file)])
  await writeFile(configPath, [...SUPPORT, stringifyEntryYaml(rows)].join('\n'))

  const ctx = new Context()
  CONTEXTS.push(ctx)
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  ctx.loader.builtins.group = Group
  ctx.loader.internal = MODULE_HOOKS
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  // The dafeiyu-organized host tools publish asynchronously after activation.
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (ctx.dafeiyu.status().every(entry => entry.state === 'active')) break
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  expect(ctx.dafeiyu.status().map(entry => entry.state)).toEqual(['active'])
  const handle = await ctx.agents.create({
    sessionId: SessionId(`wire-${presetId}`),
    setup: async (agentCtx) => { await ctx.agentPresets.mount(agentCtx, presetId) },
  })
  // The preset scope's own view is exempt from the preset's restriction, so it
  // lists every registered tool: the unrestricted universe the face filters.
  await using lease = await ctx.agentPresets.acquireScope(presetId)
  const assembly = await ctx.systemPrompt.assemble({ scope: handle.agent })
  return {
    wire: ctx.tools.getAll(handle.agent).map(tool => tool.name),
    registered: ctx.tools.getAll(lease.key).map(tool => tool.name),
    sections: assembly.sections.map(section => ({ name: section.name, text: section.text })),
  }
}

const FACE_CASES: readonly { preset: string; base: string; derived: string }[] = [
  { preset: 'reviewer', base: 'ptc.patch.yml', derived: 'reviewer.patch.yml' },
  { preset: 'commander', base: 'cordis.patch.yml', derived: 'commander.patch.yml' },
  { preset: 'actor', base: 'cordis.patch.yml', derived: 'actor.patch.yml' },
  { preset: 'subagent-slim', base: 'cordis.patch.yml', derived: 'subagent-slim.patch.yml' },
]

for (const { preset, base, derived } of FACE_CASES) {
  test(`preset ${preset} shows exactly its allow list plus the always-visible tools`, async () => {
    const { wire, registered, sections } = await wireOf(preset, base, derived)
    const face = ToolFacePlugin.presetToolFace(allowOf(derived))
    const unexpected = wire.filter(name => !face.has(name))
    // No leak: every wire name is declared by the face.
    expect(unexpected).toEqual([])
    // No silent loss: every declared face tool that any preset row registers is on the wire.
    const missing = [...face].filter(name => registered.includes(name) && !wire.includes(name))
    expect(missing).toEqual([])
    if (preset === 'commander') {
      expect(wire).toEqual(expect.arrayContaining(['intent_check', 'intent_heuristic']))
      const contract = sections.find(section => section.name === 'harness:intent-contract')
      expect(contract?.text).toContain('intent_check')
      expect(contract?.text).toContain('intent_heuristic')
    }
    // Every tool a mounted prompt section names must be callable on this preset.
    const known = new Set(registered)
    for (const section of sections) {
      for (const name of promptSectionToolNames(section.text, known)) {
        expect(wire, `${preset} section ${section.name} names ${name}`).toContain(name)
      }
    }
    console.log(`preset ${preset}: wire ${wire.length}`, [...wire].sort())
  })
}
