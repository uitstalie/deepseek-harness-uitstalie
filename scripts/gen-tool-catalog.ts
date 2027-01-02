/**
 * Generate `docs/tool-catalog.md` from schemas collected by booting each tool
 * plugin. Runtime registration is the source of truth for computed schemas;
 * the manifest is checked against every on-disk `tool-*` package. `--check`
 * verifies the committed artifact. The original decision is recorded in
 * `.agents/notes/archived/process/2026-07-02-tool-schema-catalog.md`.
 */

import { globSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context, Service } from '@deepseek-ai/cordis'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import type { ToolSchema } from '@deepseek-ai/dsh-llm'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type OfficeKit from '@deepseek-ai/dsh-office-kit'
import { createScope } from '@deepseek-ai/dsh-scope'
import { type Session, type SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SessionPersistence from '@deepseek-ai/dsh-session-persistence'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SqliteSessionQueryEngine from '@deepseek-ai/dsh-session-query-sqlite'
import GoalService from '@deepseek-ai/dsh-goal'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { projectToolSchema, RUN_CODE_NAME } from '@deepseek-ai/dsh-tools'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tool-registry-native'
import { PtcToolRegistry } from '@deepseek-ai/dsh-tool-registry-ptc'
import NodePtcRuntime from '@deepseek-ai/dsh-ptc-runtime-node'
import LocalSandboxProvider from '@deepseek-ai/dsh-sandbox-local'
import LocalBashExecutor from '@deepseek-ai/dsh-bash-local'
import * as BashEnvPlugin from '@deepseek-ai/dsh-shell-env'
import { PwshLocalExecutor } from '@deepseek-ai/dsh-pwsh-local'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import * as ToolSessionControl from '@deepseek-ai/dsh-tool-session-control'
import * as ToolDshStore from '@deepseek-ai/dsh-tool-dsh-store'
import * as StoreAtom from '@deepseek-ai/dsh-store-atom'
import Dafeiyu from '@deepseek-ai/dsh-dafeiyu'
import { mountAgentLoopTestHarness, createDetachedSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as ToolWritingLint from '@deepseek-ai/dsh-tool-writing-lint'
import * as ToolWorktree from '@deepseek-ai/dsh-experimental-tool-worktree'
import * as IntentContractPlugin from '@deepseek-ai/dsh-agent-loop/intent-contract'
import { AttachmentStore } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentLimits, ImageAttachmentRef, SaveImageAttachment, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import UserQuestionService from '@deepseek-ai/dsh-user-questions'
import PlanModeController from '@deepseek-ai/dsh-plan-mode'
import WebRuntime from '@deepseek-ai/dsh-web'
import DeepSeekAuth from '@deepseek-ai/dsh-deepseek-auth'
import * as WebDeepSeekApi from '@deepseek-ai/dsh-web-deepseek-api'
import * as WebFetchLocal from '@deepseek-ai/dsh-web-fetch-http'
import SubagentRuntime from '@deepseek-ai/dsh-subagent'
import type { SubagentProvider } from '@deepseek-ai/dsh-subagent'
import * as SubagentForkInProcess from '@deepseek-ai/dsh-subagent-fork-in-process'
import * as ToolSubagentControl from '@deepseek-ai/dsh-tool-subagent-control'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import * as SkillFileSystem from '@deepseek-ai/dsh-skill-filesystem'
import LocalJobRegistry from '@deepseek-ai/dsh-jobs-local'
import * as ToolAskUser from '@deepseek-ai/dsh-tool-ask-user'
import * as ToolBash from '@deepseek-ai/dsh-tool-bash'
import * as ToolPwsh from '@deepseek-ai/dsh-tool-pwsh'
import * as ToolBashPersistent from '@deepseek-ai/dsh-tool-bash-persistent'
import * as ToolPwshPersistent from '@deepseek-ai/dsh-tool-pwsh-persistent'
import CordisHostRunner from '@deepseek-ai/dsh-cordis-host-runner'
import ComputerUseRegistry from '@deepseek-ai/dsh-computer-use'
import { CuaConfig, installCua } from '@deepseek-ai/dsh-cua'
import * as ToolCua from '@deepseek-ai/dsh-tool-cua'
import * as ToolCordis from '@deepseek-ai/dsh-tool-cordis'
import * as ToolPresent from '@deepseek-ai/dsh-tool-present'
import * as ToolDocument from '@deepseek-ai/dsh-tool-document'
import * as ToolFs from '@deepseek-ai/dsh-tool-fs'
import * as ToolFsSearch from '@deepseek-ai/dsh-tool-fs-search'
import * as ToolStrReplaceEditor from '@deepseek-ai/dsh-tool-str-replace-editor'
// BEGIN uitstalie-k3, 2026/10/12, task28, 分支自有工具包 dsh-tool-dsh-store 此前未进目录清单，导致 verify-tool-catalog 直接失败
import * as WorkspaceTools from '@deepseek-ai/dsh-workspace-tools'
import type * as WorkspaceTaskManagerTypes from '../packages/uitstalie/workspace-taskmanager/lib/types/index.d.ts'
import type * as WorkspaceFileTypes from '../packages/uitstalie/workspace-file/lib/types/index.d.ts'
const WorkspaceTaskManager = await import(pathToFileURL(resolve(import.meta.dirname, '../packages/uitstalie/workspace-taskmanager/lib/index.js')).href) as typeof WorkspaceTaskManagerTypes
const WorkspaceFile = await import(pathToFileURL(resolve(import.meta.dirname, '../packages/uitstalie/workspace-file/lib/index.js')).href) as typeof WorkspaceFileTypes
import * as TokenCalculator from '@deepseek-ai/dsh-token-calculator'
import * as Memory from '@deepseek-ai/dsh-memory'
import ModelsDevCatalog from '@deepseek-ai/dsh-models-dev'
import * as Doctor from '@deepseek-ai/dsh-doctor'
import * as Refresh from '@deepseek-ai/dsh-refresh'
// END uitstalie-k3
import TerminalSessionService from '@deepseek-ai/dsh-terminal'
import * as ToolPty from '@deepseek-ai/dsh-tool-terminal'
import * as ExecHostPolicy from '@deepseek-ai/dsh-exec-host-policy'
import ExecHostRegistry from '@deepseek-ai/dsh-exec-host'
import * as TerminalPanel from '@deepseek-ai/dsh-terminal-panel'
import * as ToolGoal from '@deepseek-ai/dsh-tool-goal'
import { Config as ImConfig } from '@deepseek-ai/dsh-im/src/config.ts'
import type { ImToolHost } from '@deepseek-ai/dsh-im/src/tools.ts'
import { applyTools as applyImTools } from '@deepseek-ai/dsh-im/src/tools.ts'
import * as ToolSchedule from '@deepseek-ai/dsh-tool-schedule'
import ScheduleService from '@deepseek-ai/dsh-schedule'
import Lsp from '@deepseek-ai/dsh-lsp'
import * as ToolLsp from '@deepseek-ai/dsh-tool-lsp'
import * as ToolSkill from '@deepseek-ai/dsh-tool-skill'
import * as ToolSessionQuery from '@deepseek-ai/dsh-tool-session-query'
import * as ToolSessionList from '@deepseek-ai/dsh-tool-session-list'
import WorkspaceRegistry from '@deepseek-ai/dsh-workspace'
import * as ToolJobs from '@deepseek-ai/dsh-tool-jobs'
import BrowserUseRegistry from '@deepseek-ai/dsh-browser-use'
import * as StagehandBrowserTools from '@deepseek-ai/dsh-experimental-browser-use-stagehand-native'
import TeamService from '@deepseek-ai/dsh-agent-team'
import * as ToolTeam from '@deepseek-ai/dsh-tool-agent-team'
import * as ToolTodo from '@deepseek-ai/dsh-tool-todo'
import type PluginManager from '@deepseek-ai/dsh-plugin-manager'
import * as PluginManagerTools from '@deepseek-ai/dsh-plugin-manager/tools'
import type PluginMarket from '@deepseek-ai/dsh-plugin-market'
import * as PluginMarketTools from '@deepseek-ai/dsh-plugin-market/tools'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import McpResources from '@deepseek-ai/dsh-mcp-resources'
import * as ToolSubagent from '@deepseek-ai/dsh-tool-subagent'
import * as ToolSubagentOar from '@deepseek-ai/dsh-experimental-tool-subagent-oar'
import * as ToolWeb from '@deepseek-ai/dsh-tool-web'
import * as ToolWorkspaceDependencies from '@deepseek-ai/dsh-tool-workspace-dependencies'
import { githubSlug } from './verify-md-links.ts'
import { brandString } from '@deepseek-ai/dsh-brand'
import { registerTestAgent } from '@deepseek-ai/dsh-agent-loop-testkit'

/** Attachment seam marker that makes the attachments-conditional `read_image` schema harvestable. */
class CatalogAttachmentStore extends AttachmentStore {
  readonly imageLimits: ImageAttachmentLimits = Object.freeze({
    maxImageBytes: 1,
    maxImagesPerMessage: 1,
    maxMessageImageBytes: 1,
    maxImagePixels: 1,
    maxImageDimension: 1,
    mediaTypes: Object.freeze(['image/png'] as const),
  })

  override validateImage(_input: SaveImageAttachment): Promise<void> {
    return Promise.reject(new Error('gen-tool-catalog: attachment validation is unreachable during schema harvest'))
  }

  override saveImage(_input: SaveImageAttachment): Promise<ImageAttachmentRef> {
    return Promise.reject(new Error('gen-tool-catalog: attachment writes are unreachable during schema harvest'))
  }

  override readImage(_ref: ImageAttachmentRef): Promise<StoredImageAttachment> {
    return Promise.reject(new Error('gen-tool-catalog: attachment reads are unreachable during schema harvest'))
  }
}

const root = resolve(import.meta.dirname, '..')
const OUT = 'docs/tool-catalog.md'

/** Schema collection needs the persistence service but must never access stored Sessions. */
class CatalogSessionPersistence extends SessionPersistence {
  create = unavailableCatalogPersistence
  open = unavailableCatalogPersistence
  flush = unavailableCatalogPersistence
  stat = unavailableCatalogPersistence
  list = unavailableCatalogPersistence
  capabilities = unavailableCatalogPersistence
  reserveDeletion = unavailableCatalogPersistence
}

/** Schema collection does not read Workspace records or open their durable domain. */
class CatalogWorkspaceRegistry extends WorkspaceRegistry {
  static override inject = []

  protected override async [Service.init](): Promise<void> {}
}

/** Storage operations are unreachable during schema collection. */
function unavailableCatalogPersistence(): never {
  throw new Error('gen-tool-catalog: persistence access is unavailable during schema harvest')
}

/**
 * Register the descriptor needed to mount schema-producing consumers. Declares
 * the full capability set of the shipped in-process providers so consumers
 * mount under their shipped defaults (tool-subagent's default numeric maxDepth
 * requires `depthLimit`).
 */
function registerCatalogSubagentProvider(ctx: Context, name: string): void {
  const provider: SubagentProvider = {
    name,
    capabilities: { agentOptions: true, agentPreset: true, depthLimit: true },
    inheritsParentContext: false,
    start: () => Promise.reject(new Error('tool-catalog provider cannot start a child')),
    // Declared so consumers configured for continuable background mode mount.
    continuable: true,
  }
  ctx.subagents.registerProvider(provider)
}

/** Minted child-scope keys for packages whose tools are never global. */
const catalogChildScopes = new WeakMap<Context, Agent>()

/**
 * Boot one Agent under the capability organizer, so a provider that wires its
 * tools onto Agents yields them to the harvest.
 * @param ctx - the booting context, already carrying `tools` and `systemPrompt`.
 * @param key - session-id seed naming this harvest agent.
 * @param provider - mounts the provider's seams and its plugin before the Agent exists.
 * @returns the registered Agent whose scope owns the wired tools.
 */
async function mountCatalogOrganizerAgent(
  ctx: Context,
  key: string,
  provider: (ctx: Context) => Promise<void>,
): Promise<Agent> {
  // The session store resolves its `sessions` service only with these seams.
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SubagentRuntime)
  await ctx.plugin(CatalogSessionPersistence)
  await provider(ctx)
  const session = createDetachedSession(brandString<SessionId>(key))
  let agent!: Agent
  await ctx.plugin(Object.assign(async (inner: Context) => {
    agent = {
      id: session.id,
      session,
      options: {},
      status: 'idle',
    } as unknown as Agent
    Object.assign(agent, { ctx: createScope(inner, agent).ctx })
    await registerTestAgent(inner, agent)
  }, { inject: ['tools', 'systemPrompt', 'agents'] }))
  // The organizer admits an Agent after `agent/created`, so the tool appears on
  // a later turn of the loop.
  await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
  catalogChildScopes.set(ctx, agent)
  return agent
}

/**
 * Tool package plus its hand-maintained boot recipe. The caller mounts the
 * prompt, directory services, and registry; each recipe supplies only package-specific seams and
 * config, while `dir` participates in the completeness check.
 */
export interface ToolPackage {
  /** The npm package name, used as the catalog section heading. */
  pkg: string
  /** The `packages/<group>/<dir>` leaf name — matched by the completeness guard. */
  dir: string
  /**
   * Repo-relative implementation source linked per harvested tool. Packages
   * whose tools share one plugin may use a string; split plugins map each tool
   * name to its own source.
   */
  source: string | Readonly<Record<string, string>>
  /** Services or owning runtimes the package requires at execution time. */
  requires: string[]
  /** Session events or other visible state the tools write or affect. */
  writes: string[]
  /** Additional model-visible names shipped by example/app config. */
  shippedNames?: string[]
  /** Plug the injected seams + the tool plugin onto a context that already
   * carries `systemPrompt` + `tools`. */
  mount: (ctx: Context) => Promise<void>
  /** Agent-like scope key whose tool view is catalogued instead of the global view. */
  scope?: (ctx: Context) => Agent
  /** Select a PTC root, whose program entry the catalog lists, when harvesting the PTC package. */
  root?: 'ptc'
  /**
   * A deployment note rendered after the package's tools, for a fact that
   * booting the package alone cannot show. The registered tool NAME can be a
   * load-time config (`tool-subagent`'s `toolName`), so one package may appear
   * under several names across deployments — the boot yields the package
   * DEFAULT, and this note records the shipped alternatives the model sees.
   */
  note?: string
}

/**
 * The boot manifest: every shipped tool package (a `tool-*` leaf under
 * `packages/`). Ordered by package name (the render order); the completeness
 * guard proves it is exhaustive against the on-disk glob.
 */
/** Scope agent created by an agent-level entry's mount, read by its scope selector. */
const catalogScopeAgent = new WeakMap<Context, Agent>()

const TOOL_PACKAGES: ToolPackage[] = [
  {
    pkg: '@deepseek-ai/dsh-im',
    dir: 'im',
    source: 'packages/experimental/im/src/tools.ts',
    requires: ['ctx.tools', 'ctx.im', 'ctx.systemPrompt', 'ctx.fs + ctx.workingDirectory (im_send_file)'],
    writes: ['tool/call', 'IM send receipts for publication', 'tool/result'],
    mount(ctx) {
      // The catalog reads schemas without executing IM operations or prompt callbacks:
      // `applyTools` is the service's own registration entry, so no ImService boot is needed.
      applyImTools(ctx, {} as ImToolHost, ImConfig())
      return Promise.resolve()
    },
    note: 'Read messages, history pages, and the media of the chats the caller may use, explicitly publish markdown messages, replies, or files, and read one image or one file of a message. `tools.readOnly` registers only the reads. Assistant output remains private unless the session streams replies; uncertain sends are never automatically repeated.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-session-control',
    dir: 'tool-session-control',
    source: 'packages/session/tool-session-control/src/index.ts',
    requires: ['ctx.tools', 'ctx.sessionController', 'ctx.workspaceRegistry', 'a calling Agent'],
    writes: ['tool/call', 'agent/inbox/spliced in the recipient', 'tool/result'],
    async mount(ctx) {
      // Schema harvest never executes a tool, so both Host services are empty stubs.
      ctx.provide('sessionController', {} as Context['sessionController'])
      ctx.provide('workspaceRegistry', {} as Context['workspaceRegistry'])
      await ctx.use(ToolSessionControl)
    },
    note: 'The dsh-web-app bundle mounts this package on a disabled row; the Web Session controller activates each target.',
  },
  {
    pkg: '@deepseek-ai/dsh-plugin-manager',
    dir: 'plugin-manager',
    source: 'packages/boot/plugin-manager/src/tools.ts',
    requires: ['ctx.tools', 'ctx.pluginManager', 'ctx.sandboxPolicy'],
    writes: ['tool/call', 'tool/result', 'user/message'],
    async mount(ctx) {
      // Schema harvest never executes a management method or opens a profile.
      ctx.provide('pluginManager', {} as PluginManager)
      await ctx.use(SandboxPolicy)
      await ctx.use(PluginManagerTools)
    },
  },
  {
    pkg: '@deepseek-ai/dsh-plugin-market',
    dir: 'plugin-market',
    source: 'packages/boot/plugin-market/src/tools.ts',
    requires: ['ctx.tools', 'ctx.pluginMarket'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      // Schema harvest never fetches an index.
      ctx.provide('pluginMarket', {} as PluginMarket)
      await ctx.use(PluginMarketTools)
    },
  },
  {
    pkg: '@deepseek-ai/dsh-mcp-resources',
    dir: 'mcp-resources',
    source: 'packages/mcp/mcp-resources/src/tools.ts',
    requires: ['ctx.tools', 'ctx.mcpResources'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.use(McpResources)
      ctx.mcpResources.register('catalog', {
        request: () => Promise.reject(new Error('gen-tool-catalog: MCP requests are unreachable during schema harvest')),
      })
    },
  },
  {
    pkg: '@deepseek-ai/dsh-experimental-browser-use-stagehand-native',
    dir: 'browser-use-stagehand-native',
    source: 'packages/experimental/browser-use-stagehand-native/src/index.ts',
    requires: ['ctx.browserUse', 'ctx.agents', 'ctx.tools', 'ctx.systemPrompt'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.use(BrowserUseRegistry)
      await ctx.use(AgentRegistry)
      await ctx.use(StagehandBrowserTools, {
        mode: 'launch', model: { modelName: 'openai/gpt-5.4-mini', apiKey: 'catalog-placeholder' },
      })
    },
  },
  {
    pkg: '@deepseek-ai/dsh-tool-ask-user',
    dir: 'tool-ask-user',
    source: 'packages/interaction/tool-ask-user/src/index.ts',
    requires: ['ctx.tools', 'ctx.userQuestions'],
    writes: ['tool/call', 'tool/result after an answer or timeout', 'late user/message'],
    async mount(ctx) {
      await ctx.use(UserQuestionService)
      await ctx.use(ToolAskUser)
    },
    note:
      'ask_user_question keeps the original blocking behavior by default; set `mode: timed` to opt into a foreground timeout and pending result while the question remains answerable. In timed mode, `timeout: -1` keeps that call blocking indefinitely.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-registry-ptc',
    dir: 'tool-registry-ptc',
    source: 'packages/core/tool-registry-ptc/src/ptc.ts',
    requires: ['ctx.workingDirectory (Agent executions)', 'ctx.tools', 'ctx.ptcRuntime', 'ctx.systemPrompt'],
    writes: ['tool/call', 'one tool/ptc-dispatch-start + tool/ptc-dispatch pair per bridged sub-call', 'tool/result'],
    root: 'ptc',
    async mount(ctx) {
      await ctx.use(LocalSubprocessRuntime)
      await ctx.use(LocalSandboxProvider)
      await ctx.use(SandboxPolicy)
      await ctx.use(NodePtcRuntime)
    },
    note:
      'A PTC root registry exposes only run_code to the model and declares the other tools its scope offers in a generated TypeScript SDK. Program bindings enter the shared guarded tool pipeline in submission order; concurrency-safe bodies overlap up to maxParallelSubCalls, and nested results remain linked to the outer program. The resolved timeout and maxSubCallsPerMinute set the total call allowance; exceeding it terminates the program.',
  },
  {
    pkg: '@deepseek-ai/dsh-plan-mode',
    dir: 'plan-mode',
    source: 'packages/plan/plan-mode/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'ctx.agents', 'ctx.userQuestions (execution time, opportunistic)'],
    writes: ['tool/call', 'plan/mode inactive on an approved review', 'tool/result'],
    async mount(ctx) {
      await ctx.use(AgentRegistry)
      await ctx.use(PlanModeController, { section: 'Tool catalog schema harvest.' })
    },
    note:
      'exit_plan_mode stays in the model-facing schema while planning is inactive so transitions add no tool-catalog churn on top of the plan-policy change. Its execute path rejects calls outside plan mode; in plan mode it presents the plan over the user-questions seam (approve / keep planning with feedback), and approval logs plan mode inactive at the step boundary.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-bash',
    dir: 'tool-bash',
    source: 'packages/shell/tool-bash/src/index.ts',
    requires: ['ctx.workingDirectory', 'ctx.tools', 'ctx.shell', 'ctx.systemPrompt', 'ctx.shellEnv', 'ctx.jobs for run_in_background and the job-backed foreground path'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.use(LocalSubprocessRuntime)
      await ctx.use(BashEnvPlugin)
      await ctx.use(LocalBashExecutor)
      // The shipped profiles compose the job registry, and the tool's
      // background surface follows it: harvest the job-backed schema.
      await ctx.use(LocalJobRegistry)
      await ctx.use(ToolBash)
    },
    note:
      'The bash tool is the model-facing consumer of the bash executor seam. With a job registry composed every call registers with the generic `ctx.jobs` runtime as it starts, collected/stopped through the `job_*` tools from `@deepseek-ai/dsh-tool-jobs`; without one, or with `enableRunInBackground: false`, the tool registers a foreground-only schema without the `run_in_background` parameter.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-cua',
    dir: 'tool-cua',
    source: 'packages/computer-use/cua/src/tool-registration.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'ctx.cuaTools'],
    writes: ['tool/call', 'tool/ptc-dispatch-start', 'tool/ptc-dispatch', 'tool/result'],
    shippedNames: ['cua'],
    async mount(ctx) {
      await ctx.use(AgentRegistry)
      await ctx.use(LocalSubprocessRuntime)
      await ctx.use(LocalSandboxProvider)
      await ctx.use(SandboxPolicy)
      await ctx.use(ComputerUseRegistry)
      // The standalone schema is independent of the platform. No native process runs during collection.
      await ctx.use({
        inject: ['computerUse', 'tools', 'systemPrompt', 'subprocess', 'agents'],
        apply(owner: Context) {
          installCua(owner, CuaConfig({}), {
            helperPath: process.execPath,
            createChannel() { throw new Error('Native calls are unreachable during schema collection') },
            permissionParameters: () => ({}),
            getGuidance: () => '',
            capabilities: {
              platform: 'macos', methods: ['getCapabilities'], appLevelAccessibility: true,
              keyboard: ['app'], browser: false, coordinateSpace: 'screenshot-pixels',
            },
          })
        },
      })
      await ctx.use(ToolCua)
    },
    note: 'The exposedTool setting defaults to cua_run_code. Select cua for direct calls or tools.cua in PTC. Omit the plugin or set disabled: true on its row to turn off both forms.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-document',
    dir: 'tool-document',
    source: 'packages/document/tool-document/src/index.ts',
    requires: ['ctx.workingDirectory', 'ctx.tools', 'ctx.fs', 'ctx.agents', 'ctx.officeKit', 'ctx.attachments and ctx.llm for document_render'],
    writes: ['tool/call', 'tool/result with rendered image attachments', 'temporary converted files in the Office kit output store'],
    async mount(ctx) {
      // Schema harvest never renders or converts a document.
      ctx.provide('officeKit', {} as OfficeKit)
      await ctx.use(AgentRegistry)
      await ctx.use(ToolDocument)
    },
    note: 'Declared to an Agent from the step after it successfully loads an Office skill, and kept while the previous request header declares an Office tool. Admitted calls fail with the Office service\'s unavailable error when LibreOffice Kit is not installed.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-present',
    dir: 'tool-present',
    source: 'packages/deliverables/tool-present/src/index.ts',
    requires: ['ctx.workingDirectory', 'ctx.tools', 'ctx.fs', 'ctx.agents'],
    writes: ['tool/call', 'deliverables/presented after a successful final result', 'tool/result'],
    async mount(ctx) {
      await ctx.use(AgentRegistry)
      await ctx.use(ToolPresent)
    },
    note: 'Deliveries belong to the calling Session; Web ui-deliverables supplies source-file opening and cards.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-pwsh',
    dir: 'tool-pwsh',
    source: 'packages/shell/tool-pwsh/src/index.ts',
    requires: ['ctx.workingDirectory', 'ctx.tools', 'ctx.shell', 'ctx.systemPrompt', 'ctx.shellEnv', 'ctx.jobs for run_in_background and the job-backed foreground path'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      // The pwsh tool consumes the bash executor seam; the schema harvest
      // mounts the pwsh-local implementation so the inject resolves without
      // executing anything (registration never spawns a process). The job
      // registry is composed for the same reason as the bash entry.
      await ctx.use(LocalSubprocessRuntime)
      await ctx.use(BashEnvPlugin)
      await ctx.use(PwshLocalExecutor)
      await ctx.use(LocalJobRegistry)
      await ctx.use(ToolPwsh)
    },
    note:
      'The pwsh tool is the PowerShell-dialect consumer of the bash executor seam for Windows compositions (a PowerShell executor such as `@deepseek-ai/dsh-pwsh-local` backs `ctx.shell`); it mirrors the bash tool call-for-call minus sandbox controls — `run_in_background` runs register with the generic `ctx.jobs` runtime and are collected/stopped through the `job_*` tools, and the managed `DSH_*` environment comes from `@deepseek-ai/dsh-shell-env`. Each call runs in a fresh process (no persistent PTY session), with native `C:\\...` paths and `$env:NAME` variables.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-cordis',
    dir: 'tool-cordis',
    source: 'packages/extensions/tool-cordis/src/index.ts',
    requires: ['ctx.tools', 'ctx.cordisInspect'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.use(CordisHostRunner)
      await ctx.use(ToolCordis)
    },
    note:
      'Agent Mode, Legacy mode and the SDK profile provide one read-only runtime inspection tool. Omit query for the provider directory; pass query to inspect a declared method. The Cordis host runner supplies the inspection registry; Client queries require a connected page. Author persistent changes as bundles and install them with plugin_manager.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-bash-persistent',
    dir: 'tool-bash-persistent',
    source: 'packages/shell/tool-bash-persistent/src/index.ts',
    requires: ['ctx.workingDirectory', 'ctx.tools', 'ctx.terminals', 'an owning Agent at execution time'],
    writes: ['tool/call', 'PTY shell state', 'tool/result'],
    async mount(ctx) {
      await ctx.use(TerminalSessionService)
      await ctx.use(ToolBashPersistent)
    },
    note:
      'One owner-isolated persistent bash tool; deployment composition supplies the PTY backend and may override the model-facing environment description.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-pwsh-persistent',
    dir: 'tool-pwsh-persistent',
    source: 'packages/shell/tool-pwsh-persistent/src/index.ts',
    requires: ['ctx.workingDirectory', 'ctx.tools', 'ctx.terminals', 'an owning Agent at execution time'],
    writes: ['tool/call', 'PTY shell state', 'tool/result'],
    async mount(ctx) {
      await ctx.use(TerminalSessionService)
      await ctx.use(ToolPwshPersistent)
    },
    note:
      'One owner-isolated persistent pwsh tool, the Windows counterpart of the persistent bash tool; deployment composition supplies a pwsh-dialect PTY backend and may override the model-facing environment description.',
  },

  {
    pkg: '@deepseek-ai/dsh-tool-dsh-store',
    dir: 'tool-dsh-store',
    source: {
      manage_rules: 'packages/uitstalie/tool-dsh-store/src/rules.ts',
      manage_skills: 'packages/uitstalie/tool-dsh-store/src/skills.ts',
      workspace_index: 'packages/uitstalie/tool-dsh-store/src/index-tool.ts',
    },
    requires: ['ctx.tools', 'ctx.fs', 'ctx.dafeiyu', 'an owning Agent session at execution time', 'ctx.sandboxPolicy in a confining composition'],
    writes: ['tool/call', 'fs/write-intent for writes and deletes', 'fs/observed after query presence/absence or successful mutation', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(LlmRuntime)
      await ctx.plugin(SessionStore)
      await ctx.plugin(AgentRegistry)
      await ctx.plugin(StoreAtom, {})
      await ctx.plugin(Dafeiyu, {})
      await ctx.plugin(ToolDshStore)
      const harness = await mountAgentLoopTestHarness(ctx)
      catalogScopeAgent.set(ctx, await harness.create(brandString<SessionId>('catalog-dsh-store'), {}, { cwd: process.cwd() }))
    },
    scope(ctx) {
      const agent = catalogScopeAgent.get(ctx)
      if (agent === undefined) throw new Error('gen-tool-catalog: tool-dsh-store mount created no scope agent')
      return agent
    },
  },
  {
    pkg: '@deepseek-ai/dsh-tool-str-replace-editor',
    dir: 'tool-str-replace-editor',
    source: 'packages/fs/tool-str-replace-editor/src/index.ts',
    requires: ['ctx.tools', 'ctx.fs'],
    writes: ['tool/call', 'fs/observed after view presence/absence, edit absence, or successful mutation', 'tool/result'],
    async mount(ctx) {
      await ctx.use(ToolStrReplaceEditor)
    },
    note:
      'Standalone view/create/unique literal replace/line insert tool over the filesystem seam; it composes with any shell or terminal API.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-fs',
    dir: 'tool-fs',
    source: 'packages/fs/tool-fs/src/index.ts',
    requires: ['ctx.workingDirectory', 'ctx.tools', 'ctx.fs', 'ctx.systemPrompt', 'ctx.attachments (image-tool registration)', 'ctx.llm + an image-capable route (image-tool execution)'],
    writes: ['tool/call', 'fs/write-intent, fs/edit-intent, or fs/delete-intent for mutations', 'fs/observed after read presence/absence or successful file operation', 'durable attachment (read_image)', 'tool/result'],
    async mount(ctx) {
      // The catalog seam marker opts into
      // the attachments-conditional image schema without attachment I/O.
      await ctx.use(CatalogAttachmentStore)
      await ctx.use(ToolFs)
    },
    note:
      'The read-before-write/edit policy is added by `@deepseek-ai/dsh-fs-observation-policy` (an `fs/*` event-gate plugin, no schema change); the shipped compositions leave its row disabled, so mutations are unconditional unless a deployment enables it. The image tool is not registered without `ctx.attachments`; its schema is route-independent, and execution refuses unless the exact routed model declares image input. `apply_patch` registers when `applyPatch` resolves to true; unset, it follows `edit`, so every shipped composition that keeps `edit` offers it, including the Web `ptc` and `standard` presets.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-fs-search',
    dir: 'tool-fs-search',
    source: 'packages/fs/tool-fs-search/src/index.ts',
    requires: ['ctx.workingDirectory', 'ctx.tools', 'ctx.subprocess', 'ctx.systemPrompt'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      // The tools inject `subprocess` (search spawns the packaged ripgrep
      // binary through the seam, not ctx.fs); registration itself never
      // spawns, so the real local service is inert here. `ctx.spillStore` is
      // optional (read via ctx.get) and does not affect the schemas, so no
      // spill backend is mounted.
      await ctx.use(LocalSubprocessRuntime)
      await ctx.use(ToolFsSearch, { sampleOverCapGlobResults: true })
    },
    note:
      'glob and grep are unconditional discovery tools that spawn the packaged ripgrep binary (`@vscode/ripgrep`) through ctx.subprocess as ordinary foreground calls (never background jobs) — no host `rg` install and no shell layer. The catalog uses `sampleOverCapGlobResults: true`; deployments must choose that behavior explicitly. Capped results save the complete formatted list through the optional ctx.spillStore backend; returned locators are follow-up-readable/searchable when the backend exposes local paths in co-located deployments.',
  },
  {
    pkg: '@deepseek-ai/dsh-exec-host-policy',
    dir: 'exec-host-policy',
    source: {
      change_host: 'packages/experimental/exec-host-policy/src/change-host.ts',
      list_host: 'packages/experimental/exec-host-policy/src/list-host.ts',
    },
    requires: ['ctx.tools', 'ctx.execHosts', 'ctx.sessionProjections', 'ctx.systemPrompt', 'ctx.workingDirectory', 'ctx.fs', 'a calling Agent (change_host)'],
    writes: ['tool/call', 'workspace-root/change', 'tool/result'],
    async mount(ctx) {
      await ctx.use(ExecHostRegistry)
      await ctx.use(ExecHostPolicy, ExecHostPolicy.Config({}))
    },
    note: 'The switch style registers `list_host` and `change_host`, and offers them only to an Agent whose Session may use more than one machine; a Host plugin records those machines through `ctx.execHostPolicy`. The `parameter` and `prefix` styles register neither tool and add a host parameter or prefixed copies to the tools that support execution hosts.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-terminal',
    dir: 'tool-terminal',
    source: 'packages/experimental/tool-terminal/src/index.ts',
    requires: ['ctx.workingDirectory', 'ctx.tools', 'ctx.terminals', 'ctx.systemPrompt', 'ctx.jobs at call time for run_in_background'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.use(TerminalSessionService)
      await ctx.use(ToolPty)
    },
    note:
      'The six terminal tools are opt-in and complement one-shot shell/filesystem tools. `terminal_send(run_in_background: true)` registers with `ctx.jobs`; TUI, named key sequences, BEL, resize, auto-start, and cross-agent sharing are absent from the schema.',
  },
  {
    pkg: '@deepseek-ai/dsh-terminal-panel',
    dir: 'terminal-panel',
    source: 'packages/experimental/terminal-panel/src/tools.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'ctx.terminals', 'ctx.terminalController', 'ctx.sandboxPolicy', 'a calling Agent'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      // Schema harvest never opens or reads a terminal.
      ctx.provide('terminalController', {} as Context['terminalController'])
      await ctx.use(SandboxPolicy)
      await ctx.use(TerminalSessionService)
      await ctx.use(TerminalPanel, TerminalPanel.Config({}))
    },
    note:
      'The package also serves the six `terminal_*` tools from Web sidebar terminals. `user_terminal_list` and `user_terminal_read` only read terminals the user controls; `readUserTerminals: false` removes both.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-goal',
    dir: 'tool-goal',
    source: 'packages/goal/tool-goal/src/index.ts',
    requires: ['ctx.tools', 'ctx.agents', 'ctx.goals', 'ctx.systemPrompt', 'ctx.sessionProjections', 'a calling Agent in an authorized open turn'],
    writes: ['tool/call', 'goal/change for mutations', 'tool/result'],
    async mount(ctx) {
      await ctx.use(AgentRegistry)
      await ctx.use(GoalService)
      await ctx.use(ToolGoal)
    },
    note:
      'create, edit, pause, and resume require direct-human root authority; complete and blocked also accept the exact current goal round. The default blocked lower bound is three admitted rounds.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-schedule',
    dir: 'tool-schedule',
    source: 'packages/schedule/tool-schedule/src/index.ts',
    requires: ['ctx.tools', 'ctx.schedule', 'ctx.systemPrompt'],
    writes: ['tool/call', 'Schedule storage domain create, update, or delete', 'tool/result'],
    async mount(ctx) {
      // Schema harvest never executes a tool, so the Host service is a stub that answers only the read of the
      // default delivery limits, which the target description names when above the minimum.
      ctx.provide('schedule', {
        deliveryLimits: () => ({ newSessionIntervalSeconds: ScheduleService.Config({}).newSessionIntervalSeconds }),
      } as ScheduleService)
      await ctx.use(ToolSchedule)
    },
    note:
      'A preset or Agent scope mounts this package and decides which agents receive its tools. '
      + 'Management reads and writes Host tasks by id across Sessions. '
      + 'Tasks store an RFC 5545 recurrence and an existing, first-created-and-reused, or per-run-new Session target. '
      + 'Delegated subagents cannot call these tools.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-lsp',
    dir: 'tool-lsp',
    source: 'packages/lsp/tool-lsp/src/index.ts',
    requires: ['ctx.workingDirectory', 'ctx.tools', 'ctx.lsp', 'ctx.systemPrompt'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      // The tool registers from the seam alone; the schema does not depend on any provider.
      await ctx.use(Lsp)
      await ctx.use(ToolLsp)
    },
    note:
      'The lsp tool keeps provider selection and language-server subprocesses behind ctx.lsp, so its model-visible schema stays stable across providers. Requires a registered provider (e.g. `@deepseek-ai/dsh-lsp-stdio`) at runtime; without one, a query returns the structured `LSP_UNAVAILABLE` error rather than changing the schema.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-skill',
    dir: 'tool-skill',
    source: 'packages/skill/tool-skill/src/index.ts',
    requires: ['ctx.workingDirectory', 'ctx.tools', 'ctx.agents', 'ctx.skills'],
    writes: ['tool/call', 'tool/result', 'user/message replacement catalogs via agent.inject()'],
    async mount(ctx) {
      await ctx.use(AgentRegistry)
      await ctx.use(SkillRegistry)
      await ctx.use(SkillFileSystem, {
        dshHome: resolve(root, '.tmp/tool-catalog/.dsh'),
        agentsHome: resolve(root, '.tmp/tool-catalog/.agents'),
      })
      await ctx.use(ToolSkill)
    },
  },
  {
    pkg: '@deepseek-ai/dsh-tool-session-list',
    dir: 'tool-session-list',
    source: 'packages/session-query/tool-session-list/src/index.ts',
    requires: ['ctx.tools', 'ctx.sessions', 'ctx.sessionQuery', 'ctx.workspaceRegistry', 'ctx.sessionProjections'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.use(SessionStore)
      await ctx.use(SqliteSessionQueryEngine, { path: ':memory:' })
      await ctx.use(CatalogWorkspaceRegistry)
      await ctx.use(ToolSessionList)
    },
    note: 'Opt-in access to all Workspace and Session list metadata in the mounted runtime. Cold titles and activity use the optional projection cache; absent values become null titles and creation-time recency. No Agent is activated.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-session-query',
    dir: 'tool-session-query',
    source: 'packages/session/tool-session-query/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'ctx.sessionQuery', 'ctx.sessionSearch', 'ctx.agents', 'a calling Agent for workspace authority'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.use(SessionStore)
      await ctx.use(AgentRegistry)
      await ctx.use(SqliteSessionQueryEngine, { path: ':memory:' })
      await ctx.use(ToolSessionQuery)
    },
    note:
      'The two search tools call ctx.sessionSearch and the three trace and read tools call ctx.sessionQuery; all five authorize every result from the immutable calling agent session. The package is opt-in; compositions that need enforced deadlines or bounded inline output also mount the generic timeout or spill policies.',
  },
  {
    pkg: '@deepseek-ai/dsh-experimental-tool-subagent-oar',
    dir: 'tool-subagent-oar',
    source: 'packages/experimental/tool-subagent-oar/src/index.ts',
    requires: ['ctx.tools', 'ctx.subagents'],
    writes: ['tool/call', 'tool/result', 'parent subagent catalog and completion notices'],
    async mount(ctx) {
      await ctx.use(SubagentRuntime)
      await ctx.use(ToolSubagentOar, {
        providers: { codex: 'oar-codex', claude: 'oar-claude' },
      })
    },
    note: 'The subagent_oar tool selects among configured aliases for external providers. This catalog shows Codex and Claude Code aliases; each deployment chooses its providers. Native model and permission settings belong to the selected provider configuration.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-subagent',
    dir: 'tool-subagent',
    source: {
      list_subagent_models: 'packages/subagent/tool-subagent/src/list-models.ts',
      subagent: 'packages/subagent/tool-subagent/src/index.ts',
      subagent_fork: 'packages/subagent/tool-subagent/src/index.ts',
    },
    requires: ['ctx.tools', 'ctx.subagents', 'ctx.systemPrompt', 'ctx.sessionProjections', 'ctx.llm for model discovery and selected-route validation'],
    writes: ['tool/call', 'tool/result', 'child session events through the chosen provider'],
    async mount(ctx) {
      await ctx.use(SubagentRuntime)
      await ctx.use(LlmRuntime)
      registerCatalogSubagentProvider(ctx, 'mock')
      await ctx.use(ToolSubagent, { provider: 'mock', modelDiscovery: true })
      // The shipped compositions run a second instance over the fork backend,
      // whose descriptor inherits the parent conversation and therefore selects
      // the delegating wording and leaves the route fields out.
      await ctx.use(SubagentForkInProcess)
      await ctx.use(ToolSubagent, { provider: 'fork', toolName: 'subagent_fork' })
    },
    note:
      'The load-time `toolName` selects the delegation name (default `subagent`); `modelSelection` adds optional route fields. `modelDiscovery` defaults off and registers shared discovery on one instance per scope. Web and Desktop presets enable spawn discovery and route fields on `subagent`, and run `subagent_fork` over the fork backend without route fields; this page lists both instances. The Host settings service records authorization for each new top-level Session; child Sessions inherit it. Without a recorded policy, discovery and explicit selection permit only the current parent route. Every delegation returns the child\'s name promptly; local children accept follow-ups, while external backends report their single execution automatically.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-subagent-control',
    dir: 'tool-subagent-control',
    source: {
      interrupt_agent: 'packages/subagent/tool-subagent-control/src/index.ts',
      list_agents: 'packages/subagent/tool-subagent-control/src/list-agents.ts',
      send_message: 'packages/subagent/tool-subagent-control/src/index.ts',
      wait_agent: 'packages/subagent/tool-subagent-control/src/wait-agent.ts',
    },
    requires: ['ctx.tools', 'ctx.subagents', 'ctx.agents'],
    writes: ['tool/call', 'tool/result', 'child session events through ctx.subagents'],
    async mount(ctx) {
      await ctx.use(SubagentRuntime)
      await ctx.use(LocalJobRegistry)
      await ctx.use(AgentRegistry)
      await ctx.use(SessionStore)
      await ctx.use(ToolSubagentControl)
    },
    note:
      'The shared control tools discover and contact agents in the subagent tree, interrupt owned descendants, and wait for input in the caller’s inbox. Provider-bound `tool-subagent` instances supply delegation tools.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-jobs',
    dir: 'tool-jobs',
    source: 'packages/jobs/tool-jobs/src/index.ts',
    requires: ['ctx.tools', 'ctx.jobs', 'ctx.systemPrompt'],
    writes: ['tool/call', 'tool/result', 'user/message via agent.inject() for background completion notices'],
    async mount(ctx) {
      await ctx.use(LocalJobRegistry)
      await ctx.use(ToolJobs)
    },
    note:
      'The kind-agnostic background-job controller: background bash commands and PTY sends are read, listed, and killed through the same three tools. Loading the plugin attaches the controller that arms producers\' `ctx.jobs.start()`.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-agent-team',
    dir: 'tool-agent-team',
    source: 'packages/team/tool-agent-team/src/index.ts',
    requires: ['ctx.tools', 'ctx.systemPrompt', 'ctx.agentTeams', 'ctx.subagents', 'an exact live Team member Agent'],
    writes: ['tool/call', 'team/task', 'tool/result'],
    async mount(ctx) {
      await ctx.use(AgentRegistry)
      await ctx.use(SessionStore)
      await ctx.use(SubagentRuntime)
      // The provider has no persistence backend mounted yet: this data stays in memory and owns no handle.
      const data = await ctx.sessionData.create(brandString<SessionId>('tool-catalog-team-lead'))
      let session: Session
      try {
        session = ctx.sessions.prepare(data, { mode: 'create' })
        await data.flush()
        ctx.effect(function* () {
          yield ctx.sessions.enter(session)
          ctx.sessions.announce(session)
        }, 'gen-tool-catalog.team-lead')
      } catch (error: unknown) {
        await data.close().catch((closeError: unknown) => {
          // The failed publication is the actionable cause; a failing close of the same data does not replace it.
          ctx.logger.warn(`gen-tool-catalog: closing tool-catalog-team-lead data failed: ${String(closeError)}`)
        })
        throw error
      }
      await ctx.use(CatalogSessionPersistence)
      await ctx.use(TeamService)
      let agent!: Agent
      await ctx.use(Object.assign(async (inner: Context) => {
        agent = {
          id: session.id,
          session,
          options: {},
          status: 'idle',
        } as Partial<Agent> as Agent
        Object.assign(agent, { ctx: createScope(inner, agent).ctx })
        await registerTestAgent(inner, agent)
      }, { inject: ['tools', 'systemPrompt', 'agents', 'agentTeams'] }))
      await ctx.agentTeams.setEnabled(agent, true)
      await ctx.use(ToolTeam)
      catalogChildScopes.set(ctx, agent)
    },
    scope: ctx => catalogChildScopes.get(ctx) as Agent,
    note:
      'Four task-board tools share the subagent tree’s root Session. Enabling Team mode on the root Session adds task-board guidance alongside standard subagent delegation and control tools. Standard subagent controls provide required identity independently of Team mode; their result report instruction appears only while Team mode is off.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-todo',
    dir: 'tool-todo',
    source: 'packages/todo/tool-todo/src/index.ts',
    requires: ['ctx.tools', 'owning Agent session'],
    writes: ['tool/call', 'todo/write', 'tool/result'],
    async mount(ctx) {
      await ctx.use(ToolTodo, { allowParallelInProgress: true })
    },
    note:
      'todo_write is session-owned state; UIs render the latest todo/write event as a checklist. `allowParallelInProgress` is required with no default, so the catalog states its choice: `true`, whose description invites several `in_progress` items. A deployment choosing `false` receives the same tool with a description asking for exactly one active task.',
  },
  {
    pkg: '@deepseek-ai/dsh-experimental-tool-worktree',
    dir: 'tool-worktree',
    source: 'packages/experimental/tool-worktree/src/index.ts',
    requires: ['ctx.tools', 'ctx.worktrees', 'a calling Agent'],
    writes: ['tool/call', 'Git branch and checkout', 'workspace-root/change', 'tool/result'],
    async mount(ctx) {
      ctx.provide('worktrees', {
        create: () => Promise.reject(new Error('gen-tool-catalog: worktree creation is unavailable during schema harvest')),
        enter: () => Promise.reject(new Error('gen-tool-catalog: entering a worktree is unavailable during schema harvest')),
        exit: () => Promise.reject(new Error('gen-tool-catalog: leaving a worktree is unavailable during schema harvest')),
      })
      await ctx.use(ToolWorktree)
    },
    note: 'Enabled through the Change requests & worktrees bundle on Web and Desktop; other profiles can select the standalone bundle. `enter_worktree` moves the Session into the worktree a name selects in the pool of the checkout it works in, creating a new branch and checkout from a pinned local commit under existing write permissions when none has that name. `exit_worktree` returns the Session to the checkout it came from; the branch and checkout remain.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-workspace-dependencies',
    dir: 'tool-workspace-dependencies',
    source: 'packages/skill/tool-workspace-dependencies/src/index.ts',
    requires: ['ctx.tools'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      // Schema harvest never prepares a payload; the directory need not exist.
      await ctx.use(ToolWorkspaceDependencies, { source: resolve(root, '.tmp/tool-catalog/primary-runtime') })
    },
  },
  {
    pkg: '@deepseek-ai/dsh-tool-web',
    dir: 'tool-web',
    source: 'packages/web/tool-web/src/index.ts',
    requires: ['ctx.tools', 'ctx.web', 'ctx.systemPrompt', 'ctx.agents'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      // Mount search and fetch providers so both tools register. Their schemas
      // do not depend on provider identity or availability. The DeepSeek
      // provider starts only beside the authentication service.
      await ctx.use(AgentRegistry)
      await ctx.use(WebRuntime)
      await ctx.use(DeepSeekAuth)
      await ctx.use(WebDeepSeekApi)
      await ctx.use(WebFetchLocal)
      await ctx.use(ToolWeb)
    },
    note:
      'web_search and web_fetch keep provider selection behind ctx.web so model-visible schemas stay stable across backend swaps.',
  },
  {
    pkg: '@deepseek-ai/dsh-workspace-taskmanager',
    dir: 'workspace-taskmanager',
    source: {
      workspace_sessions: 'packages/uitstalie/workspace-taskmanager/src/sessions.ts',
      workspace_sessions_list_workspaces: 'packages/uitstalie/workspace-taskmanager/src/sessions.ts',
      workspace_sessions_list: 'packages/uitstalie/workspace-taskmanager/src/sessions.ts',
      workspace_sessions_get: 'packages/uitstalie/workspace-taskmanager/src/sessions.ts',
      workspace_sessions_run: 'packages/uitstalie/workspace-taskmanager/src/sessions.ts',
      workspace_sessions_start: 'packages/uitstalie/workspace-taskmanager/src/sessions.ts',
      workspace_sessions_append: 'packages/uitstalie/workspace-taskmanager/src/sessions.ts',
      workspace_sessions_prompt: 'packages/uitstalie/workspace-taskmanager/src/sessions.ts',
      workspace_sessions_stop: 'packages/uitstalie/workspace-taskmanager/src/sessions.ts',
      workspace_sessions_abort: 'packages/uitstalie/workspace-taskmanager/src/sessions.ts',
      workspace_sessions_fork: 'packages/uitstalie/workspace-taskmanager/src/sessions.ts',
      workspace_sessions_archive: 'packages/uitstalie/workspace-taskmanager/src/sessions.ts',
      workspace_sessions_compact: 'packages/uitstalie/workspace-taskmanager/src/sessions.ts',
      workspace_sessions_delete: 'packages/uitstalie/workspace-taskmanager/src/sessions.ts',
      workspace_sessions_job_kill: 'packages/uitstalie/workspace-taskmanager/src/sessions.ts',
      workspace_sessions_job_adopt: 'packages/uitstalie/workspace-taskmanager/src/sessions.ts',
      workspace_tasks: 'packages/uitstalie/workspace-taskmanager/src/tasks.ts',
      workspace_tasks_list: 'packages/uitstalie/workspace-taskmanager/src/tasks.ts',
      workspace_tasks_get: 'packages/uitstalie/workspace-taskmanager/src/tasks.ts',
      workspace_tasks_create: 'packages/uitstalie/workspace-taskmanager/src/tasks.ts',
      workspace_tasks_update: 'packages/uitstalie/workspace-taskmanager/src/tasks.ts',
      workspace_tasks_receipt: 'packages/uitstalie/workspace-taskmanager/src/tasks.ts',
      workspace_message: 'packages/uitstalie/workspace-taskmanager/src/messages.ts',
      workspace_message_send: 'packages/uitstalie/workspace-taskmanager/src/messages.ts',
      workspace_message_read: 'packages/uitstalie/workspace-taskmanager/src/messages.ts',
      workspace_message_status: 'packages/uitstalie/workspace-taskmanager/src/messages.ts',
      workspace_message_retry: 'packages/uitstalie/workspace-taskmanager/src/messages.ts',
      workspace_message_edit: 'packages/uitstalie/workspace-taskmanager/src/messages.ts',
      workspace_message_retract: 'packages/uitstalie/workspace-taskmanager/src/messages.ts',
      workspace_context: 'packages/uitstalie/workspace-taskmanager/src/context.ts',
      workspace_overview: 'packages/uitstalie/workspace-taskmanager/src/overview.ts',
      workspace_artifacts: 'packages/uitstalie/workspace-taskmanager/src/artifacts.ts',
      workspace_judgment: 'packages/uitstalie/workspace-taskmanager/src/judgment.ts',
    },
    requires: ['ctx.tools', 'ctx.dafeiyu', 'ctx.dshStore', 'ctx.sessionQuery', 'ctx.workspaceRegistry', 'ctx.fs', 'a calling Agent session'],
    writes: ['tool/call', 'workspace dispatch, roster, task, artifact, and message inbox records', 'tool/result'],
    async mount(ctx) {
      await mountCatalogOrganizerAgent(ctx, 'tool-catalog-workspace-taskmanager', async (inner) => {
        await inner.plugin(SqliteSessionQueryEngine, { path: ':memory:' })
        await inner.plugin(CatalogWorkspaceRegistry)
        await inner.plugin(StoreAtom)
        await inner.plugin(Dafeiyu)
        await inner.plugin(WorkspaceTaskManager)
      })
    },
    note: 'Task and message tools: task receipts are the only path to done; durable messages use at-least-once transport and Session inbox/log deduplication.',
  },
  {
    pkg: '@deepseek-ai/dsh-workspace-file',
    dir: 'workspace-file',
    source: { read_inputs: 'packages/uitstalie/workspace-file/src/read-inputs.ts' },
    requires: ['ctx.tools', 'ctx.dafeiyu', 'ctx.dshStore', 'ctx.workspaceRegistry', 'ctx.fs', 'ctx.refresh', 'a calling super Agent session'],
    writes: ['tool/call', 'bounded workspace project reads', 'tool/result'],
    async mount(ctx) {
      await mountCatalogOrganizerAgent(ctx, 'tool-catalog-workspace-file', async (inner) => {
        await inner.plugin(SqliteSessionQueryEngine, { path: ':memory:' })
        await inner.plugin(CatalogWorkspaceRegistry)
        await inner.plugin(StoreAtom)
        await inner.plugin(Dafeiyu)
        inner.provide('refresh', { register: () => () => {} } as never)
        await inner.plugin(WorkspaceFile)
      })
    },
    note: 'The super-agent read_inputs advisor for workspace project facts.',
  },
  {
    pkg: '@deepseek-ai/dsh-workspace-tools',
    dir: 'workspace-tools',
    source: {
      workspace_records: 'packages/uitstalie/workspace-tools/src/projects.ts',
      ask_user_question_plus: 'packages/uitstalie/workspace-tools/src/ask.ts',
    },
    requires: ['ctx.tools', 'ctx.dafeiyu', 'ctx.dshStore', 'ctx.workspaceRegistry', 'ctx.fs', 'a calling Agent session'],
    writes: ['tool/call', 'legacy workspace project-record documents', 'tool/result'],
    async mount(ctx) {
      await mountCatalogOrganizerAgent(ctx, 'tool-catalog-workspace-records', async (inner) => {
        await inner.plugin(SqliteSessionQueryEngine, { path: ':memory:' })
        await inner.plugin(CatalogWorkspaceRegistry)
        await inner.plugin(StoreAtom)
        await inner.plugin(Dafeiyu)
        inner.provide('workspaceTasks', {} as never)
        await inner.plugin(WorkspaceTools)
      })
    },
    note: 'workspace_records and ask_user_question_plus; task, message, session, and read_inputs tools belong to the split plugins.',
  },
  {
    pkg: '@deepseek-ai/dsh-token-calculator',
    dir: 'token-calculator',
    source: 'packages/uitstalie/token-calculator/src/tool.ts',
    requires: ['ctx.tools', 'ctx.dafeiyu'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await mountCatalogOrganizerAgent(ctx, 'tool-catalog-tokens', async (inner) => {
        await inner.plugin(Dafeiyu)
        await inner.plugin(TokenCalculator)
      })
    },
    note:
      'Counting is offline and pure: the tokenizer asset ships with the package and nothing is written. The `/tokens` command is a human surface registered on the same plugin row.',
  },
  {
    pkg: '@deepseek-ai/dsh-doctor',
    dir: 'doctor',
    source: 'packages/uitstalie/doctor/src/tool.ts',
    requires: ['ctx.tools', 'ctx.dafeiyu'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await mountCatalogOrganizerAgent(ctx, 'tool-catalog-doctor', async (inner) => {
        await inner.plugin(Dafeiyu)
        await inner.plugin(Doctor)
      })
    },
    note:
      'Read-only diagnostic: it reports self-developed bundle and generic contribution health, dependency blocks, and stale legacy configuration without writing configuration, repairing anything, or rebuilding contributions.',
  },
  {
    pkg: '@deepseek-ai/dsh-memory',
    dir: 'memory',
    source: 'packages/uitstalie/memory/src/tools.ts',
    requires: ['ctx.tools', 'ctx.dafeiyu', 'ctx.dshStore'],
    writes: ['tool/call', '`$DSH_HOME/memory/GLOBAL.md`', 'tool/result'],
    async mount(ctx) {
      await mountCatalogOrganizerAgent(ctx, 'tool-catalog-memory', async (inner) => {
        await inner.plugin(StoreAtom)
        await inner.plugin(Dafeiyu)
        await inner.plugin(Memory)
      })
    },
    note:
      'Four global-only memory tools: write, search, forget, and refresh_global. The organizer wires them onto root agents while the memory plugin row is enabled; the store lives at `$DSH_HOME/memory/GLOBAL.md` and is independent of the caller Workspace; refresh_global shares the neutral refresh kernel and archives with reason refresh before conditional active removal.',
  },
  {
    pkg: '@deepseek-ai/dsh-refresh',
    dir: 'refresh',
    source: 'packages/uitstalie/refresh/src/index.ts',
    requires: ['ctx.tools', 'ctx.dafeiyu', 'ctx.fs'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await mountCatalogOrganizerAgent(ctx, 'tool-catalog-refresh', async (inner) => {
        await inner.plugin(Dafeiyu)
        await inner.plugin(Refresh)
      })
    },
    note:
      'FWK refresh: one read-only agent tool with all (fixed self-review rules), list (validation-item names, owners, descriptions), help (item parameters and writing rules), and item routing. The all response does not read or modify workspace documents. The built-in project_overview item validates AGENTS.md and .dsh/workspace/index.md with P1-P9 mechanical format lint and link-target existence probes, never generates or modifies documents, and returns only status and message.',
  },
  {
    pkg: '@deepseek-ai/dsh-models-dev',
    dir: 'models-dev',
    source: 'packages/uitstalie/models-dev/src/route-tool.ts',
    requires: ['ctx.tools', 'ctx.modelsDev', 'ctx.settings and ctx.credentials for save'],
    writes: ['tool/call', 'llm-pi-ai settings namespace on save', 'one-time credential references on save', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(ModelsDevCatalog, ModelsDevCatalog.Config({
        sourceUrl: pathToFileURL(resolve(root, 'packages/uitstalie/models-dev/tests/fixtures/api.json')).href,
      }))
      await ctx.modelsDev.whenReady()
    },
    note:
      'The `models_route` tool exposes the host route service: list catalog providers/models, request a host-owned default draft, validate/preview a draft batch read-only, or save new routes and missing one-time credentials with conditional settings/credential writes and rollback. It never accepts a one-time apiKey through tool arguments and never returns credential values.',
  },
  {
    pkg: '@deepseek-ai/dsh-tool-writing-lint',
    dir: 'tool-writing-lint',
    source: 'packages/uitstalie/tool-writing-lint/src/index.ts',
    requires: ['ctx.tools'],
    writes: ['tool/call', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(ToolWritingLint)
    },
  },
  {
    pkg: '@deepseek-ai/dsh-agent-loop',
    dir: 'agent-loop',
    source: {
      intent_check: 'packages/core/agent-loop/src/intent-tools.ts',
      intent_heuristic: 'packages/core/agent-loop/src/intent-tools.ts',
    },
    requires: ['ctx.tools', 'ctx.systemPrompt', 'a calling Agent session for intent_check without text'],
    writes: ['tool/call', '`$DSH_HOME/data/agent-loop/intent-heuristics.json`', 'tool/result'],
    async mount(ctx) {
      await ctx.plugin(IntentContractPlugin, { intentContract: true })
    },
    note:
      'The preset-mounted `@deepseek-ai/dsh-agent-loop/intent-contract` row registers the read-only classifier and '
      + 'the user-level heuristic store editor together with its static `harness:intent-contract` prompt section; '
      + 'a preset that mounts the row must keep both tools visible in its tool face.',
  },
]

/** One package's contribution to the catalog: its schemas plus attribution. */
interface CatalogPackage {
  pkg: string
  sources: Readonly<Record<string, string>>
  requires: string[]
  writes: string[]
  shippedNames?: string[]
  schemas: ToolSchema[]
  /** A deployment note (see {@link ToolPackage.note}), rendered after the tools. */
  note?: string
}

/** The whole catalog: one entry per booted tool package, in manifest order. */
export type ToolCatalog = CatalogPackage[]

/**
 * Assert the boot manifest covers every shipped tool package on disk (a
 * `tool-*` leaf under `packages/`, excluding test support).
 * Booting has no source declaration to enumerate, so this glob restores the
 * "a new tool cannot be silently undocumented" guarantee: an unlisted package
 * fails the generator (and the freshness gate) until it is added to
 * {@link TOOL_PACKAGES}. Exported for a direct negative test.
 *
 * `scanRoot` defaults to the repo root; a test may point it at a fixture tree.
 */
export function assertManifestComplete(packages: ToolPackage[] = TOOL_PACKAGES, scanRoot: string = root): void {
  // Native execution owns no tool definitions; PTC contributes run_code.
  // uitstalie-deepseek-flash, 2026/11/06, DH-904, tool-policy is a soft-policy plugin, not a tool package
  const onDisk = globSync('packages/*/tool-*/package.json', { cwd: scanRoot })
    .filter(path => !path.replaceAll('\\', '/').startsWith('packages/test-support/'))
    .map(path => basename(dirname(path)))
    // tool-policy is the tool gate itself: it owns no tool definitions to catalog.
    .filter(dir => dir !== 'tool-registry-native' && dir !== 'tool-policy').sort()
  const listed = new Set(packages.map(p => p.dir))
  const missing = onDisk.filter(dir => !listed.has(dir))
  if (missing.length > 0) {
    throw new Error(
      `gen-tool-catalog: ${missing.length} tool package(s) not in the boot manifest: ${missing.join(', ')}. `
      + 'Add each to TOOL_PACKAGES in scripts/gen-tool-catalog.ts so its schema is catalogued.',
    )
  }
}

/**
 * Assert one manifest entry actually registered a tool.
 *
 * A tool package that boots without registering anything is a broken boot, not
 * an empty catalog section. The usual cause is an `inject` the entry's `mount`
 * does not satisfy: cordis leaves the plugin PENDING, every step here still
 * succeeds, and the generator writes a catalog missing that package's tools.
 * The freshness gate stays green because regeneration reproduces the omission.
 * {@link assertManifestComplete} cannot see this: the
 * package IS listed, it just contributed nothing.
 * @param entry - the manifest entry that was booted.
 * @param harvested - how many schemas its boot registered.
 * @throws when the boot registered no tool at all.
 */
export function assertToolsHarvested(entry: ToolPackage, harvested: number): void {
  if (harvested > 0) return
  throw new Error(
    `gen-tool-catalog: ${entry.pkg} booted without registering a single tool. `
    + 'Its plugin is most likely PENDING on a service this manifest entry does not mount — '
    + `compare the plugin's inject with mount() and requires: ${entry.requires.join(', ')}.`,
  )
}


/**
 * Boot each tool package on a fresh Context and harvest its model-facing
 * schemas. A fresh Context per package keeps attribution clean (each entry's
 * schemas come from exactly that package) and isolates a boot failure to its
 * own entry. Disposed after harvest so no registry/provider outlives the run.
 */
export async function collectToolCatalog(packages: ToolPackage[] = TOOL_PACKAGES): Promise<ToolCatalog> {
  assertManifestComplete(packages)
  const catalog: ToolCatalog = []
  for (const entry of packages) {
    const ctx = new Context()
    // Dispose in `finally` so a throw from `mount`/`schemas()` after earlier
    // plugins mounted still tears the context down (no leaked registry/provider
    // fiber) — the repo's "dispose must reach quiescence" rule.
    try {
      await ctx.use(PersistedSessionDataService)
      await ctx.use(SessionProjectionRegistry)
      await ctx.use(SystemPrompt)
      await ctx.use(LocalFileSystem)
      await ctx.use(WorkingDirectory)
      await ctx.use(ToolRuntime)
      const root = entry.root === 'ptc' ? new PtcToolRegistry(ctx, { name: RUN_CODE_NAME }) : new NativeToolRegistry()
      ctx.tools.setRoot(root)
      await entry.mount(ctx)
      const scope = entry.scope?.(ctx)
      const definitions = [...new Map([...ctx.tools.getAll(scope), ...root.getAll(scope)]
        .map(definition => [definition.name, definition])).values()]
      const schemas = definitions
        .map(definition => projectToolSchema(definition, true))
        .sort((a, b) => a.name.localeCompare(b.name))
      assertToolsHarvested(entry, schemas.length)
      catalog.push({
        pkg: entry.pkg,
        sources: Object.fromEntries(schemas.map(schema => [
          schema.name,
          toolSource(entry, schema.name),
        ])),
        requires: entry.requires,
        writes: entry.writes,
        schemas,
        ...entry.shippedNames !== undefined ? { shippedNames: entry.shippedNames } : {},
        ...entry.note !== undefined ? { note: entry.note } : {},
      })
    } finally {
      await ctx.fiber.dispose()
    }
  }
  return catalog
}

/** Resolve one harvested tool to the plugin source that registered it. */
function toolSource(entry: ToolPackage, toolName: string): string {
  if (typeof entry.source === 'string') return entry.source
  const source = entry.source[toolName]
  if (source === undefined) {
    throw new Error(
      `gen-tool-catalog: ${entry.pkg} has no source mapping for harvested tool ${toolName}`,
    )
  }
  return source
}

/** Render one tool's entry: name, description, JSON-Schema parameters, source. */
function renderTool(schema: ToolSchema, source: string): string[] {
  const out = [`### \`${schema.name}\``, '']
  if (schema.description) out.push(schema.description, '')
  out.push('```json', JSON.stringify(schema.parameters, null, 2), '```', '')
  out.push(`Source: [\`${source}\`](../${source})`, '')
  return out
}

function codeList(values: string[] | undefined): string {
  return values?.length ? values.map(value => `\`${value}\``).join(', ') : '-'
}

function tableCell(value: string | undefined): string {
  return value ? value.replace(/\|/g, '\\|').replace(/\n/g, '<br>') : '-'
}

/** Render the full catalog (pure, deterministic given the manifest-ordered input). */
export function render(catalog: ToolCatalog): string {
  const lines: string[] = [
    '<!-- Generated by scripts/gen-tool-catalog.ts — do not edit by hand.',
    '     Run `pnpm run gen-tool-catalog` to regenerate. -->',
    '',
    '# Tool Schema Catalog',
    '',
    'Every model-facing tool a shipped plugin contributes to `ctx.tools`: the `name`, `description`, and JSON-Schema `parameters` the model receives via the system-prompt assembly. It complements the [subsystem pages](subsystems/core.md) (the types plus each page\'s generated Cordis API region) — this page is the *tools* the agent is offered.',
    '',
    'This file is GENERATED and verified fresh by `pnpm run verify-tool-catalog` (part of `doc-sync`) — do not edit it by hand. Unlike the cordis catalog (a pure source-AST pass), this generator BOOTS each tool plugin on a real context and reads `ctx.tools.getAll()`, because a tool schema is not statically knowable (runtime-spread enums, concatenated descriptions, config-driven names, raw-JSON-Schema MCP tools). A completeness guard globs `packages/*/tool-*` and fails if any package is missing from the generator\'s boot manifest, so a new tool cannot be silently undocumented.',
    '',
    'Scope: shipped product tools under `packages/*/tool-*`, each booted with its DEFAULT config, except where a Config field is REQUIRED with no default — there the generator must choose, and the per-package note records which branch this page shows. A shipped composition that runs one package twice is booted twice, so every registration the model sees gets its own entry (`tool-subagent` lists both `subagent` and `subagent_fork`). The registered tool NAME can also be a load-time config (e.g. `tool-subagent`\'s `toolName`), so a deployment may expose the package under a different name. The `examples/` demo tools (e.g. `echo`) are excluded, matching the cordis catalog\'s packages-only scope.',
    '',
    '## Tool Package Map',
    '',
    'This table connects model-visible tool names to the plugin package and service seams behind them. Exact JSON Schemas follow in the package sections below.',
    '',
    '| Tool package | Model-visible names | Requires | Writes / affects | Shipped aliases | Deployment note |',
    '| --- | --- | --- | --- | --- | --- |',
    ...catalog.map(entry => `| \`${entry.pkg}\` | ${codeList(entry.schemas.map(schema => schema.name))} | ${codeList(entry.requires)} | ${codeList(entry.writes)} | ${codeList(entry.shippedNames)} | ${tableCell(entry.note)} |`),
    '',
  ]
  for (const entry of catalog) {
    lines.push(`<a id="${githubSlug(entry.pkg)}"></a>`, '', `## \`${entry.pkg}\``, '')
    for (const schema of entry.schemas) {
      // Collection validated that every harvested schema has a source.
      const source = entry.sources[schema.name] as string
      lines.push(...renderTool(schema, source))
    }
    if (entry.note) lines.push(entry.note, '')
  }
  return lines.join('\n')
}

/** CLI entry: default writes the catalog, `--check` fails if the committed copy
 * is stale. Guarded behind an entry-point check so importing this module for
 * tests neither regenerates the committed file nor calls process.exit. */
async function main(): Promise<void> {
  const content = render(await collectToolCatalog())
  if (process.argv.includes('--check')) {
    let committed: string | null = null
    try {
      committed = readFileSync(resolve(root, OUT), 'utf8')
    } catch {
      // Only ENOENT (not yet generated) is expected; a present-but-unreadable
      // file is not a state this repo produces. Either way the remedy is the
      // same — regenerate — so treat a read failure as "stale".
      committed = null
    }
    if (committed === content) {
      console.log(`gen-tool-catalog: ${OUT} is up to date.`)
      process.exit(0)
    }
    console.error(`gen-tool-catalog: ${OUT} is stale. Run \`pnpm run gen-tool-catalog\` and commit ${OUT}.`)
    const committedLines = committed?.split('\n') ?? []
    const generatedLines = content.split('\n')
    const lineCount = Math.max(committedLines.length, generatedLines.length)
    for (let index = 0; index < lineCount; index += 1) {
      if (committedLines[index] === generatedLines[index]) continue
      console.error(`gen-tool-catalog: first difference at line ${index + 1}`)
      console.error(`  committed: ${JSON.stringify(committedLines[index])}`)
      console.error(`  generated: ${JSON.stringify(generatedLines[index])}`)
      break
    }
    process.exit(1)
  }

  writeFileSync(resolve(root, OUT), content)
  console.log(`gen-tool-catalog: wrote ${OUT}.`)
}

if (process.argv[1] && import.meta.filename === resolve(process.argv[1])) {
  await main()
}
