/**
 * personality: the global personality capability.
 *
 * The provider registers one dafeiyu contribution. It exposes the seat-selected
 * prompt sections — the profile or the two-line seat identity, the working
 * discipline, the output style for a dialogue seat, and the enabled writing
 * rules for every seat — and two model tools: read-only `personality_analyze`
 * on every agent, plus root-only `personality_apply`, whose `candidates` or
 * `writingRules` path writes the corresponding global file. The old workspace
 * overlay, turn-end learning, proposal queue, drift-review command, and file
 * watcher are not wired here.
 *
 * The profile is user-owned data under `$DSH_HOME/personality/`. Activation
 * first moves the pre-rewrite `PERSONALITY.md` to `legacy/`, then seeds the two
 * configuration files when absent. Prompt text is cached per agent; there is no
 * watcher, so a file edited outside the tools reaches a new agent, not a live
 * one. The apply tool refreshes the calling agent after a write; a global
 * write takes effect immediately for that caller, and other active agents keep
 * their cached prompt until they are reassembled.
 * @module @deepseek-ai/dsh-personality
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import { currentPresetId } from '@deepseek-ai/dsh-agent/preset'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Contribution, ContributionRuntime } from '@deepseek-ai/dsh-dafeiyu'
import type { AssembleContext, PromptSection } from '@deepseek-ai/dsh-system-prompt'
import { personalityAnalyzeTool, personalityApplyTool } from './agent-tools.ts'
import { approveAndApplyPersonalityProposal, rejectPersonalityProposal } from './apply.ts'
import { registerPersonalityCommands } from './commands.ts'
import type { PersonalityCommandTarget } from './commands.ts'
import { seedGlobalPersonalityFiles } from './defaults.ts'
import {
  globalPersonalityPath,
  migrateLegacyPersonality,
  readGlobalPersonality,
} from './global-store.ts'
import type { PersonalityDocument, PersonalityEntry } from './global-store.ts'
import { outputStylePath, readOutputStyle, renderOutputStyleSection } from './output-style.ts'
import type { OutputStyleConfig, OutputStyleSlot } from './output-style.ts'
import { outputStyleSlotFor, resolveOutputStyleLinks } from './links.ts'
import type { OutputStyleRole } from './links.ts'
import {
  writingRulesPath,
  readWritingRules,
  previewWritingRules,
} from './writing-rules.ts'
import type { WritingRulesDocument } from './writing-rules.ts'
import {
  PROFILE_ORDER_NAME,
  PROFILE_SECTION_NAME,
  renderPersonalitySection,
} from './profile-prompt.ts'
import { OUTPUT_STYLE_ORDER_NAME, OUTPUT_STYLE_SECTION_NAME } from './output-style.ts'
import { WRITING_RULES_ORDER_NAME, WRITING_RULES_SECTION_NAME } from './writing-rules.ts'
import { SEAT_BRIEF_SECTION_NAME, SEAT_BRIEF_TEXT, seatProfileFor } from './seat.ts'
import { DEFAULT_AGENT_NAME } from '@deepseek-ai/dsh-feature/constant'
import { PERSONALITY_USER_ID, PersonalityProposalStore } from './proposals.ts'
import type { PersonalityProposalView } from './proposals.ts'
import PersonalityRemote from './remote.ts'
import {
  WORKING_DISCIPLINE_ORDER_NAME,
  WORKING_DISCIPLINE_SECTION_NAME,
  WORKING_DISCIPLINE_TEXT,
} from './working-discipline.ts'

/** Plugin name registered with Cordis. */
export const name = 'personality'

/** The organizer, filesystem, environment, session reader, and prompt service. */
export const inject = ['dafeiyu', 'fs', 'sessionQuery', 'systemEnvironment', 'systemPrompt']

export { DEFAULT_AGENT_NAME } from '@deepseek-ai/dsh-feature/constant'

/** Plugin config: the name the identity templates interpolate. */
export interface Config {
  /** Identity subject interpolated as `{{name}}`; defaults to {@link DEFAULT_AGENT_NAME}. */
  name?: string
  /**
   * Explicit role → output-style slot links; omitted roles keep the default
   * table (super → super slot, agent/subagent → ordinary slot). Unknown roles
   * or slots fail when the plugin loads.
   */
  outputStyleLinks?: Readonly<Record<string, string>> | undefined
}

/** Runtime schema for the personality row. */
export const Config: z<Config> = z.object({
  name: z.string().default(DEFAULT_AGENT_NAME),
  outputStyleLinks: (z.dict(z.string()) as z<Record<string, string> | undefined>).default(undefined),
})

/** One cached rendering of the three prompt sections for one agent. */
interface PromptBundle {
  /** Section 100 text. */
  readonly profile: string
  /** Section 690 text. */
  readonly outputStyle: string
  /** Section 695 text. */
  readonly writingRules: string
}

/**
 * Register the global personality contribution.
 *
 * The contribution supplies the identity-name prompt variable in each
 * Agent's scope; the organizer's neutral host-level fallback covers periods
 * when this capability is disabled, unloaded, or reloading.
 * @param ctx - plugin context carrying the prompt registry.
 * @param config - optional identity name; an absent key renders the default name.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const links = resolveOutputStyleLinks(config.outputStyleLinks)
  const proposals = new PersonalityProposalStore()
  const resolvedName = config.name === undefined || config.name.trim().length === 0
    ? DEFAULT_AGENT_NAME
    : config.name.trim()
  ctx.provide('personalityProposals', proposals)
  let refreshAgent: (agent: Agent) => Promise<void> = async () => {}
  ctx.inject(['commands'], (commandCtx) => {
    const target: PersonalityCommandTarget = {
      list: sessionId => proposals.listForSession(PERSONALITY_USER_ID, sessionId),
      show: (sessionId, proposalId) => proposals.getForSession(PERSONALITY_USER_ID, sessionId, proposalId),
      approve: async (agent, proposalId, signal): Promise<PersonalityProposalView> => {
        const view = await approveAndApplyPersonalityProposal(ctx, proposals, proposalId, {
          channel: 'slash-command',
          userId: PERSONALITY_USER_ID,
          sessionId: String(agent.session.id),
        }, signal)
        if (view.receipt?.ok === true) await refreshAgent(agent)
        return view
      },
      reject: (agent, proposalId, cancel) => rejectPersonalityProposal(proposals, proposalId, {
        channel: 'slash-command',
        userId: PERSONALITY_USER_ID,
        sessionId: String(agent.session.id),
      }, cancel),
    }
    commandCtx.effect(() => registerPersonalityCommands(commandCtx, target), 'personality.commands()')
  })
  const registration = ctx.dafeiyu.register({
    id: 'personality',
    create: runtime => createContribution(ctx, runtime, links, proposals, resolvedName, (refresh) => { refreshAgent = refresh }),
  })
  ctx.effect(() => registration, 'personality.register()')
  // The settings-page Remote waits for filesystem and environment services on its own fiber.
  void ctx.plugin(PersonalityRemote)
}

/** Build the contribution; activation migrates and seeds before any agent exists. */
async function createContribution(
  ctx: Context,
  runtime: ContributionRuntime,
  links: Readonly<Record<OutputStyleRole, OutputStyleSlot>>,
  proposals: PersonalityProposalStore,
  resolvedName: string,
  setRefreshAgent: (refresh: (agent: Agent) => Promise<void>) => void,
): Promise<Contribution> {
  try {
    await migrateLegacyPersonality(ctx, runtime.signal)
  } catch (error: unknown) {
    ctx.logger.warn('personality: legacy migration failed; personality stays unavailable: %s', String(error))
    throw error
  }
  try {
    await seedGlobalPersonalityFiles(ctx, runtime.signal)
  } catch (error: unknown) {
    ctx.logger.warn('personality: could not seed configuration files: %s', String(error))
  }

  const fallback = await loadBundle(ctx, runtime.signal, outputStyleSlotFor('agent', links))
  const promptTexts = new WeakMap<Agent, PromptBundle>()
  const checkedWorkspaceFiles = new Set<string>()

  const refresh = async (agent: Agent): Promise<void> => {
    promptTexts.set(agent, await loadBundle(ctx, runtime.signal, outputStyleSlotFor(agent.role, links)))
  }
  setRefreshAgent(refresh)
  const analyzeTool = personalityAnalyzeTool(ctx, proposals)
  const applyTool = personalityApplyTool(ctx, proposals, refresh)

  return {
    scope: 'all',
    promptVariables: () => [{ name: 'name', provider: () => resolvedName }],
    promptSections: agent => sectionsFor(ctx, agent, promptTexts, fallback),
    tools: () => [{ ...analyzeTool, minRole: 'subagent' }, { ...applyTool, minRole: 'agent' }],
    onAgentCreated: (agent) => {
      warnLegacyWorkspaceFile(ctx, agent, checkedWorkspaceFiles, runtime.signal)
      /* v8 ignore next 3 -- loadBundle contains every file read failure; refresh has no other throw. */
      void refresh(agent).catch((error: unknown) => {
        ctx.logger.warn('personality: could not load the prompt bundle for agent %s: %s', agent.id, String(error))
      })
    },
  }
}

/**
 * Build the seat-selected prompt sections with the agent cache and the
 * activation fallback.
 *
 * A dialogue seat renders the full profile and the output style; a task seat
 * renders the two-line identity instead and no output style. The working
 * discipline and the writing rules render for every seat. All five sections
 * stay registered and each seat-dependent text evaluates the live Session
 * preset projection per assembly; a non-current seat's section text is empty.
 * @param ctx - context supplying the central section orders.
 * @param agent - agent whose Session preset selects the seat.
 * @param promptTexts - per-agent rendered file bundle.
 * @param fallback - bundle used until that agent's files are read.
 * @returns the sections to register on the agent.
 */
function sectionsFor(
  ctx: Context,
  agent: Agent,
  promptTexts: WeakMap<Agent, PromptBundle>,
  fallback: PromptBundle,
): readonly PromptSection[] {
  const bundle = (): PromptBundle => promptTexts.get(agent) ?? fallback
  const profileFor = (context: AssembleContext) => {
    const subject = context.agent ?? agent
    const presetId = currentPresetId(ctx, context.session ?? subject.session)
    // A child without a recorded preset is still a task seat: the role names
    // the narrow face even when no preset has been recorded yet.
    return seatProfileFor(presetId
      ?? ((subject.role ?? 'agent') === 'subagent' ? 'subagent-slim' : undefined))
  }
  return [
    {
      name: PROFILE_SECTION_NAME,
      order: ctx.systemPrompt.getSectionOrder(PROFILE_ORDER_NAME),
      text: context => profileFor(context).persona === 'full' ? bundle().profile : '',
    },
    {
      name: SEAT_BRIEF_SECTION_NAME,
      order: ctx.systemPrompt.getSectionOrder(PROFILE_ORDER_NAME),
      text: context => profileFor(context).persona === 'brief' ? SEAT_BRIEF_TEXT : '',
    },
    {
      name: WORKING_DISCIPLINE_SECTION_NAME,
      order: ctx.systemPrompt.getSectionOrder(WORKING_DISCIPLINE_ORDER_NAME),
      text: WORKING_DISCIPLINE_TEXT,
    },
    {
      name: OUTPUT_STYLE_SECTION_NAME,
      order: ctx.systemPrompt.getSectionOrder(OUTPUT_STYLE_ORDER_NAME),
      text: context => profileFor(context).style === 'full' ? bundle().outputStyle : '',
    },
    {
      name: WRITING_RULES_SECTION_NAME,
      order: ctx.systemPrompt.getSectionOrder(WRITING_RULES_ORDER_NAME),
      text: () => bundle().writingRules,
    },
  ]
}

/** Section text when a configuration file exists but cannot be read. */
function unavailableSection(subject: string, file: string, error: unknown): string {
  return `${subject} unavailable: ${file} exists but could not be read (${String(error)}).`
    + ' The configured content is missing from this prompt until that file is repaired or removed.'
}

/**
 * Read all three files into section text.
 *
 * A missing file keeps its documented defaults. A file that exists but fails
 * to parse renders an explicit unavailable statement instead of the defaults
 * and logs at error level: silently dropping the user's configuration made a
 * broken file look like an unconfigured one.
 */
async function loadBundle(ctx: Context, signal: AbortSignal, slot: OutputStyleSlot): Promise<PromptBundle> {
  let profile: string
  let entries: readonly PersonalityEntry[] = []
  try {
    const personality: PersonalityDocument | undefined = (await readGlobalPersonality(ctx, signal)).document
    entries = personality?.entries ?? []
    profile = renderPersonalitySection(entries)
  } catch (error: unknown) {
    ctx.logger.error('personality: %s is present but unreadable: %s', globalPersonalityPath(ctx.systemEnvironment), String(error))
    profile = unavailableSection('Personality profile', globalPersonalityPath(ctx.systemEnvironment), error)
  }
  let outputStyle: string
  try {
    const style: OutputStyleConfig = (await readOutputStyle(ctx, signal, slot)).config
    outputStyle = renderOutputStyleSection(style, {
      styleEntries: entries.filter(entry => entry.kind === 'style'),
      dispatch: slot === 'super',
    })
  } catch (error: unknown) {
    const file = outputStylePath(slot, ctx.systemEnvironment)
    ctx.logger.error('personality: %s is present but unreadable: %s', file, String(error))
    outputStyle = unavailableSection('Output style', file, error)
  }
  let writingRules: string
  try {
    const rules: WritingRulesDocument = (await readWritingRules(ctx, signal)).document
    writingRules = previewWritingRules(rules)
  } catch (error: unknown) {
    ctx.logger.error('personality: %s is present but unreadable: %s', writingRulesPath(ctx.systemEnvironment), String(error))
    writingRules = unavailableSection('Writing rules', writingRulesPath(ctx.systemEnvironment), error)
  }
  return { profile, outputStyle, writingRules }
}

/**
 * Warn once per workspace when a pre-rewrite workspace profile exists.
 *
 * The check is one exact path lookup: it does not read the file, walk the
 * workspace, watch it, or touch it. A workspace is remembered before the
 * asynchronous lookup so two agents created together cannot log twice.
 * @param ctx - context carrying the filesystem and logger.
 * @param agent - agent whose session cwd names the workspace.
 * @param checked - workspaces already checked by this capability instance.
 * @param signal - cancellation for the lookup.
 */
function warnLegacyWorkspaceFile(
  ctx: Context,
  agent: Agent,
  checked: Set<string>,
  signal: AbortSignal,
): void {
  const cwd = agent.session.header.cwd
  if (cwd === undefined || checked.has(cwd)) return
  checked.add(cwd)
  const target = ctx.systemEnvironment.join(cwd, '.dsh', 'memory', 'PERSONALITY.md')
  void (async (): Promise<void> => {
    try {
      const file = await ctx.fs.resolve(target, { signal })
      if (await ctx.fs.stat(file, signal) === undefined) return
      ctx.logger.warn(
        'personality: only global personality is supported; ignoring workspace file %s',
        target,
      )
    } catch (error: unknown) {
      if (signal.aborted) return
      ctx.logger.debug(
        'personality: could not check workspace profile %s: %s',
        target,
        String(error),
      )
    }
  })()
}
