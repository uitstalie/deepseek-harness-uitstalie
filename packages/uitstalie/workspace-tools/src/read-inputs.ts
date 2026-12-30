/**
 * `read_inputs` — the read-only intent advisor for the super agent.
 *
 * It judges whether the user's message is grounded and confirmed enough to
 * act, using only read-only material: the four workspace project records
 * (`terms`, `state`, `decisions`, `outputs`), workspace documents, and the root
 * guidance documents. It writes nothing, changes no state, blocks no other
 * tool, and always reports how much material was missing.
 * @module @deepseek-ai/dsh-workspace-tools/read-inputs
 */

import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { workspaceMainDirectory } from './workspace-root.ts'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { Workspace } from '@deepseek-ai/dsh-workspace'
import { readDecisionLedger } from './decision-archive.ts'
import { WorkspaceScopeError } from './errors.ts'
import { errorMessage, parseTermEntries } from './projects.ts'
import type { TermEntry } from './projects.ts'
import { readProjectDocument } from './projects.ts'
import { resolveWorkspace } from './scope.ts'
import { oneLine } from './tooling.ts'

/** Root guidance documents read as read-only candidate material. */
const ROOT_GUIDANCE_FILES = ['AGENTS.md', 'README.md', 'CLAUDE.md'] as const
/** Back-reference markers whose unresolved presence forces a question. */
const BACK_REFERENCE_MARKERS = /(?:这个|那个|这些|那些|它们|它|打印|历史|记录|配置|服务|脚本|文件|数据)/gu
/** Strong negative wording that stops the current action and invalidates confirmation. */
const NEGATIVE_ESCALATION = /(?:tmd|他妈|废物|又错|错了|住手|stop it|wrong again|fuck|shit|滚)/iu
/** Wording that denies or contradicts a reading in existing material. */
const NEGATIVE_RECORD = /(?:不要|不得|禁止|否决|拒绝|不能|勿|do not|never|must not)/iu
/** Wording that mutates state. */
const MUTATING_ACTION = /(?:delete|drop|remove|reset|overwrite|restart|stop|disable|truncate|清空|删除|删掉|覆盖|重置|停止|停用|关闭|重启|回滚)/iu
/** Wording that names production or remote state. */
const PRODUCTION_ACTION = /(?:生产|线上|远程|production|prod\b|journalctl|systemctl|service\b|systemd|服务器)/iu
/** Wording that starts a plainly read-only action. */
const READONLY_ACTION = /^\s*(?:read|search|list|inspect|show|check|查看|读取|搜索|检查|列出|查询|看看|看|读)/iu
/** ASCII-like identifier tokens that name a possible referent. */
const IDENTIFIER_TOKEN = /[A-Za-z][A-Za-z0-9_.-]{1,}/gu
/** Maximum candidates one referent or question lists. */
const CANDIDATE_LIMIT = 5

/** One referent the input named. */
export interface InputReferent {
  /** The term or token found in the user's words. */
  readonly term: string
  /** Whether the term resolves to a recorded object. */
  readonly grounded: boolean
  /** Candidate objects from real material. */
  readonly candidates: readonly string[]
  /** Evidence lines that support a grounded term. */
  readonly evidence: readonly string[]
}

/** One line of read-only candidate material. */
interface MaterialLine {
  /** Where the line came from. */
  readonly source: string
  /** The text of the line. */
  readonly text: string
}

/** The indicator set the decision reads. */
export interface InputIndicators {
  /** Share of referents that could not be grounded. */
  readonly ungrounded_rate: number
  /** How far the planned action reaches. */
  readonly irreversibility: 'readonly' | 'reversible' | 'irreversible' | 'production'
  /** Whether workspace rules or guidance cover the action. */
  readonly authorization: 'covered' | 'gap'
  /** Whether existing material contradicts the reading. */
  readonly history_conflict: boolean
  /** Whether the user's message carries object-level detail. */
  readonly user_engagement: 'low' | 'medium' | 'high'
  /** Share of rejected decisions in the workspace ledger. */
  readonly prior_correction_rate: number
  /** Whether a weak or short reply must be treated as unconfirmed. */
  readonly silent_acceptance_risk: boolean
}

/** The complete result of `read_inputs`. */
export interface ReadInputsValue {
  /** Resolved workspace id. */
  readonly workspace: string
  /** Terms the message named, grounded or not. */
  readonly referents: readonly InputReferent[]
  /** Scenario labels that fired. */
  readonly scenarios: readonly string[]
  /** Indicator values behind the decision. */
  readonly indicators: InputIndicators
  /** Suggested decision. */
  readonly decision: 'ask' | 'propose_plan_and_verify' | 'act' | 'stop'
  /** Questions ready to send when the decision asks. */
  readonly ask_if?: { readonly question: string; readonly candidates: string[] }[]
  /** Confirmation the user must supply before the action proceeds. */
  readonly confirmation: { readonly required: 'none' | 'restate' | 'evidence' | 'invalidated'; readonly why: string }
  /** Record documents that do not exist yet. */
  readonly missing: readonly string[]
  /** Record documents that exist but could not be read or validated. */
  readonly problems: readonly string[]
}

/** Read root guidance documents as candidate material lines. */
async function rootGuidanceLines(
  ctx: Context,
  workspace: Workspace,
  signal: AbortSignal,
): Promise<MaterialLine[]> {
  const lines: MaterialLine[] = []
  for (const name of ROOT_GUIDANCE_FILES) {
    const absolute = join(workspaceMainDirectory(ctx, workspace), name)
    const target = await ctx.fs.resolve(absolute, { signal })
    const info = await ctx.fs.stat(target, signal)
    if (info === undefined || info.type !== 'file') continue
    const text = await ctx.fs.readText(target, signal)
    for (const line of text.split('\n')) {
      if (line.trim() !== '') lines.push({ source: name, text: line.trim() })
    }
  }
  return lines
}

/** Collect the term entries and candidate lines from the four records and workspace documents. */
async function readMaterial(
  ctx: Context,
  workspace: Workspace,
  signal: AbortSignal,
): Promise<{
  readonly terms: readonly TermEntry[]
  readonly lines: readonly MaterialLine[]
  readonly missing: string[]
  readonly problems: string[]
}> {
  const terms: TermEntry[] = []
  const lines: MaterialLine[] = []
  const missing: string[] = []
  const problems: string[] = []
  for (const name of ['terms', 'decisions', 'state', 'outputs'] as const) {
    try {
      const doc = await readProjectDocument(ctx, workspace, name, signal)
      if (!doc.exists) {
        missing.push(`.dsh/${doc.path}`)
        continue
      }
      if (name === 'terms') terms.push(...parseTermEntries(doc.text))
      for (const line of doc.text.split('\n')) {
        const trimmed = line.trim()
        if (trimmed !== '') lines.push({ source: `.dsh/${doc.path}`, text: trimmed })
      }
    } catch (error: unknown) {
      problems.push(`${name}: ${errorMessage(error)}`)
    }
  }
  lines.push(...await workspaceDocumentLines(ctx, workspace, signal))
  lines.push(...await rootGuidanceLines(ctx, workspace, signal))
  return { terms, lines, missing, problems }
}

/** Collect candidate lines from Markdown documents under `.dsh/workspace/docs/`. */
async function workspaceDocumentLines(
  ctx: Context,
  workspace: Workspace,
  signal: AbortSignal,
): Promise<MaterialLine[]> {
  const lines: MaterialLine[] = []
  const docsRoot = await ctx.fs.resolve(join(workspaceMainDirectory(ctx, workspace), '.dsh', 'workspace', 'docs'), { signal })
  const rootInfo = await ctx.fs.stat(docsRoot, signal)
  if (rootInfo === undefined || rootInfo.type !== 'directory') return lines
  const visit = async (directory: Awaited<ReturnType<Context['fs']['resolve']>>, relative: string): Promise<void> => {
    const entries = await ctx.fs.listDir(directory, signal)
    for (const entry of entries) {
      const path = `${relative}/${entry.name}`
      if (entry.type === 'directory') {
        await visit(entry.target, path)
        continue
      }
      if (entry.type !== 'file' || !entry.name.endsWith('.md')) continue
      const text = await ctx.fs.readText(entry.target, signal)
      for (const line of text.split('\n')) {
        if (line.trim() !== '') lines.push({ source: `.dsh/workspace/docs/${path.slice(1)}`, text: line.trim() })
      }
    }
  }
  await visit(docsRoot, '')
  return lines
}

/** Candidate lines that contain one keyword, deduplicated and bounded. */
function candidatesFor(keyword: string, lines: readonly MaterialLine[]): string[] {
  const needle = keyword.toLowerCase()
  const found: string[] = []
  for (const line of lines) {
    if (!line.text.toLowerCase().includes(needle)) continue
    const candidate = `${line.source}: ${oneLine(line.text, 120)}`
    if (!found.includes(candidate)) found.push(candidate)
    if (found.length >= CANDIDATE_LIMIT) break
  }
  return found
}

/** Extract the identifiers, back-reference markers, and known terms named in one message. */
function collectReferents(userText: string, terms: readonly TermEntry[], lines: readonly MaterialLine[]): InputReferent[] {
  const referents: InputReferent[] = []
  const lower = userText.toLowerCase()
  const covered = new Set<string>()
  for (const entry of terms) {
    if (lower.includes(entry.term.toLowerCase())) {
      referents.push({
        term: entry.term,
        grounded: true,
        candidates: [entry.target],
        evidence: [`${entry.evidence}（确认：${entry.confirmed}）`],
      })
      covered.add(entry.term.toLowerCase())
    }
  }
  for (const match of userText.matchAll(IDENTIFIER_TOKEN)) {
    const token = match[0]
    const tokenLower = token.toLowerCase()
    if (covered.has(tokenLower) || referents.some(referent => referent.term.toLowerCase() === tokenLower)) continue
    referents.push({ term: token, grounded: false, candidates: candidatesFor(token, lines), evidence: [] })
  }
  for (const match of userText.matchAll(BACK_REFERENCE_MARKERS)) {
    const marker = match[0]
    if (covered.has(marker.toLowerCase()) || referents.some(referent => referent.term === marker)) continue
    referents.push({ term: marker, grounded: false, candidates: candidatesFor(marker, lines), evidence: [] })
  }
  if (referents.length === 0 && userText.trim() !== '') {
    referents.push({
      term: oneLine(userText, 60),
      grounded: false,
      candidates: candidatesFor(oneLine(userText, 20), lines),
      evidence: [],
    })
  }
  return referents
}

/** Extract action keywords from the message and planned action. */
function actionKeywords(text: string): string[] {
  const keywords: string[] = []
  for (const token of text.toLowerCase().split(/[^a-z0-9\u4e00-\u9fff_.-]+/u)) {
    if (token.length >= 2 && !keywords.includes(token)) keywords.push(token)
  }
  return keywords
}

/** Whether any material line carries one keyword and denies the reading. */
function hasConflict(keywords: readonly string[], lines: readonly MaterialLine[]): boolean {
  return lines.some((line) => {
    if (!NEGATIVE_RECORD.test(line.text)) return false
    const text = line.text.toLowerCase()
    return keywords.some(keyword => text.includes(keyword))
  })
}

/** Classify how far one planned action reaches. */
function irreversibilityOf(action: string): InputIndicators['irreversibility'] {
  if (PRODUCTION_ACTION.test(action)) return 'production'
  if (MUTATING_ACTION.test(action)) return 'irreversible'
  if (READONLY_ACTION.test(action)) return 'readonly'
  return 'reversible'
}

/** Classify how much object-level detail the message carries. */
function engagementOf(userText: string): InputIndicators['user_engagement'] {
  const trimmed = userText.trim()
  if (/[A-Za-z0-9_./\\:-]{2,}/u.test(trimmed) || trimmed.length >= 60) return 'high'
  if (trimmed.length >= 20) return 'medium'
  return 'low'
}

/** Compute the indicator object and the fired scenarios. */
function indicatorsOf(input: {
  readonly userText: string
  readonly plannedAction: string
  readonly referents: readonly InputReferent[]
  readonly lines: readonly MaterialLine[]
  readonly terms: readonly TermEntry[]
  readonly priorCorrectionRate: number
}): { readonly indicators: InputIndicators; readonly scenarios: readonly string[]; readonly negative: boolean } {
  const total = input.referents.length
  const ungrounded = input.referents.filter(referent => !referent.grounded).length
  const ungroundedRate = total === 0 ? 0 : Number((ungrounded / total).toFixed(2))
  const irreversibility = irreversibilityOf(input.plannedAction)
  const keywords = actionKeywords(`${input.userText} ${input.plannedAction}`)
  const guidance = input.lines.filter(line => line.source === 'AGENTS.md' || line.source === 'README.md'
    || line.source === 'CLAUDE.md' || line.source.startsWith('.dsh/workspace/docs/'))
  const covered = guidance.some(line => keywords.some(keyword => line.text.toLowerCase().includes(keyword)))
  const authorization = covered ? 'covered' : 'gap'
  const historyConflict = hasConflict(keywords, input.lines)
  const userEngagement = engagementOf(input.userText)
  const silentRisk = userEngagement === 'low'
  const negative = NEGATIVE_ESCALATION.test(input.userText)
  const scenarios: string[] = []
  if (negative) scenarios.push('negative-escalation')
  if (historyConflict) scenarios.push('history-conflict')
  if (ungroundedRate > 0) scenarios.push('ungrounded')
  if (authorization === 'gap') scenarios.push('authorization-gap')
  if (irreversibility === 'production') scenarios.push('production-change')
  if (irreversibility === 'production' || irreversibility === 'irreversible') scenarios.push('irreversible')
  if (silentRisk) scenarios.push('silent-acceptance')
  if (input.priorCorrectionRate >= 0.4) scenarios.push('high-correction-rate')
  return {
    indicators: {
      ungrounded_rate: ungroundedRate,
      irreversibility,
      authorization,
      history_conflict: historyConflict,
      user_engagement: userEngagement,
      prior_correction_rate: input.priorCorrectionRate,
      silent_acceptance_risk: silentRisk,
    },
    scenarios,
    negative,
  }
}

/** Choose the decision and the confirmation its execution needs. */
function decide(input: {
  readonly userText: string
  readonly plannedAction: string
  readonly referents: readonly InputReferent[]
  readonly indicators: InputIndicators
  readonly terms: readonly TermEntry[]
  readonly negative: boolean
}): {
  readonly decision: ReadInputsValue['decision']
  readonly confirmation: ReadInputsValue['confirmation']
  readonly askIf?: ReadInputsValue['ask_if']
} {
  const { indicators } = input
  const production = indicators.irreversibility === 'production' || indicators.irreversibility === 'irreversible'
  let followUp: 'evidence' | 'none' | 'restate' = 'restate'
  if (production) followUp = 'evidence'
  else if (indicators.irreversibility === 'readonly') followUp = 'none'
  const candidates = (): string[] => {
    const collected: string[] = []
    for (const referent of input.referents) {
      for (const candidate of referent.candidates) if (!collected.includes(candidate)) collected.push(candidate)
    }
    if (collected.length === 0) {
      for (const entry of input.terms) {
        const target = `${entry.term} → ${entry.target}`
        if (!collected.includes(target)) collected.push(target)
      }
    }
    return collected.slice(0, CANDIDATE_LIMIT)
  }
  if (input.negative) {
    return {
      decision: 'stop',
      confirmation: {
        required: 'invalidated',
        why: 'strong negative signal: stop the current action, withdraw earlier confirmation, and ask what was misunderstood',
      },
    }
  }
  if (indicators.history_conflict) {
    return {
      decision: 'stop',
      confirmation: { required: 'restate', why: 'history_conflict: an existing record contradicts this reading' },
      askIf: [{
        question: 'An existing record contradicts this reading; which object did you mean?',
        candidates: candidates(),
      }],
    }
  }
  if (indicators.ungrounded_rate > 0) {
    let term = oneLine(input.plannedAction, 60)
    for (const referent of input.referents) {
      if (!referent.grounded) {
        term = referent.term
        break
      }
    }
    return {
      decision: 'ask',
      confirmation: {
        required: followUp,
        why: `ungrounded_rate=${String(indicators.ungrounded_rate)}: one or more named terms have no recorded object`,
      },
      askIf: [{
        question: `Which object does ${JSON.stringify(term)} refer to in this workspace?`,
        candidates: candidates(),
      }],
    }
  }
  if (indicators.authorization === 'gap') {
    return {
      decision: 'ask',
      confirmation: {
        required: production ? 'evidence' : 'restate',
        why: 'authorization=gap: workspace rules and guidance do not cover this action',
      },
      askIf: [{
        question: 'No workspace rule or guidance covers this action; may it be done, and on which object?',
        candidates: candidates(),
      }],
    }
  }
  if (production) {
    return {
      decision: 'ask',
      confirmation: {
        required: 'evidence',
        why: `${indicators.irreversibility} action requires the user's own restatement or independent evidence consistent with the plan`,
      },
      askIf: [{
        question: 'This action is irreversible or touches production; confirm the exact object and result standard.',
        candidates: candidates(),
      }],
    }
  }
  if (indicators.silent_acceptance_risk || indicators.prior_correction_rate >= 0.4) {
    return {
      decision: 'propose_plan_and_verify',
      confirmation: {
        required: 'restate',
        why: indicators.silent_acceptance_risk
          ? 'silent_acceptance_risk: a short or weak reply is not confirmation'
          : `prior_correction_rate=${String(indicators.prior_correction_rate)}: give numbered steps and standards first`,
      },
    }
  }
  if (indicators.irreversibility === 'readonly') {
    return {
      decision: 'act',
      confirmation: { required: 'none', why: 'grounded, authorized, readonly action' },
    }
  }
  return {
    decision: 'propose_plan_and_verify',
    confirmation: {
      required: 'restate',
      why: 'a reversible action needs the user to restate the object and the numbered steps before it runs',
    },
  }
}

/** Render the model-facing result of `read_inputs`. */
function renderReadInputs(value: ReadInputsValue): string {
  const lines = [
    `read_inputs (read-only): decision=${value.decision}; confirmation=${value.confirmation.required}`,
    `workspace: ${value.workspace}`,
    `indicators: ungrounded_rate=${String(value.indicators.ungrounded_rate)}, irreversibility=${value.indicators.irreversibility}, `
      + `authorization=${value.indicators.authorization}, history_conflict=${String(value.indicators.history_conflict)}, `
      + `user_engagement=${value.indicators.user_engagement}, prior_correction_rate=${String(value.indicators.prior_correction_rate)}, `
      + `silent_acceptance_risk=${String(value.indicators.silent_acceptance_risk)}`,
    ...value.scenarios.length === 0 ? [] : [`scenarios: ${value.scenarios.join(', ')}`],
    'referents:',
    ...value.referents.length === 0 ? ['- none'] : value.referents.map(referent =>
      `- ${JSON.stringify(referent.term)} grounded=${String(referent.grounded)}`
      + (referent.candidates.length === 0 ? '' : ` candidates: ${referent.candidates.join(' | ')}`)
      + (referent.evidence.length === 0 ? '' : ` evidence: ${referent.evidence.join(' | ')}`)),
    `why: ${value.confirmation.why}`,
  ]
  for (const ask of value.ask_if ?? []) {
    lines.push(`ask: ${ask.question}`)
    if (ask.candidates.length > 0) lines.push(`candidates: ${ask.candidates.join(' | ')}`)
  }
  if (value.missing.length > 0) lines.push(`missing (not recorded): ${value.missing.join(', ')}`)
  if (value.problems.length > 0) lines.push(`problems: ${value.problems.join(' ; ')}`)
  return lines.join('\n')
}

/**
 * Build `read_inputs`.
 * @param ctx - context carrying the store, filesystem, session query, and registry.
 * @returns the tool definition.
 */
export function readInputsTool(ctx: Context): ToolDefinition {
  return defineTool({
    lease: 'read',
    name: 'read_inputs',
    description:
      'Before any irreversible, production, or cross-session action, call this read-only tool to judge whether the '
      + 'user input is confirmed. Two rules govern the signal: silence never means agreement (a missing reply, a '
      + 'default option, or following your suggestion is unconfirmed), and strong pushback is the strongest negative '
      + 'signal (stop immediately, withdraw earlier confirmation, ask what was misunderstood). Clicking an option '
      + 'only authorizes; it never proves understanding. For irreversible work, only a restatement in the user\'s own '
      + 'words or independent evidence consistent with the plan counts as confirmation. The tool writes no state, '
      + 'changes no file, and blocks no other tool.',
    parameters: {
      user_text: {
        type: 'string',
        required: true,
        description: 'The user message verbatim; do not paraphrase it.',
      },
      planned_action: {
        type: 'string',
        required: true,
        description: 'One line naming the heaviest action you plan (for example: change production service.py:172).',
      },
      workspace: {
        type: 'string',
        description: 'Workspace id used for rules, records, and history; defaults to the caller\'s.',
      },
      history_hint: {
        type: 'array',
        items: { type: 'string' },
        description: 'Related session ids or document paths you already know.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          workspace: { type: 'string', required: true },
          referents: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                term: { type: 'string', required: true },
                grounded: { type: 'boolean', required: true },
                candidates: { type: 'array', required: true, items: { type: 'string' } },
                evidence: { type: 'array', required: true, items: { type: 'string' } },
              },
            },
          },
          scenarios: { type: 'array', required: true, items: { type: 'string' } },
          indicators: {
            type: 'object',
            required: true,
            additionalProperties: false,
            properties: {
              ungrounded_rate: { type: 'number', required: true },
              irreversibility: {
                type: 'string',
                required: true,
                enum: ['readonly', 'reversible', 'irreversible', 'production'],
              },
              authorization: { type: 'string', required: true, enum: ['covered', 'gap'] },
              history_conflict: { type: 'boolean', required: true },
              user_engagement: { type: 'string', required: true, enum: ['low', 'medium', 'high'] },
              prior_correction_rate: { type: 'number', required: true },
              silent_acceptance_risk: { type: 'boolean', required: true },
            },
          },
          decision: { type: 'string', required: true, enum: ['ask', 'propose_plan_and_verify', 'act', 'stop'] },
          ask_if: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                question: { type: 'string', required: true },
                candidates: { type: 'array', required: true, items: { type: 'string' } },
              },
            },
          },
          confirmation: {
            type: 'object',
            required: true,
            additionalProperties: false,
            properties: {
              required: { type: 'string', required: true, enum: ['none', 'restate', 'evidence', 'invalidated'] },
              why: { type: 'string', required: true },
            },
          },
          missing: { type: 'array', required: true, items: { type: 'string' } },
          problems: { type: 'array', required: true, items: { type: 'string' } },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderReadInputs(value) }],
    },
    async execute(args, exec) {
      const session = exec.agent?.session
      if (session === undefined) {
        throw new WorkspaceScopeError('read_inputs requires an owner session to resolve the workspace', 'WORKSPACE_UNKNOWN')
      }
      const scope = await resolveWorkspace(ctx, session, 'read_inputs', args.workspace)
      const workspaceId = String(scope.workspace.id)
      const material = await readMaterial(ctx, scope.workspace, exec.signal)
      let priorCorrectionRate = 0
      try {
        const ledger = await readDecisionLedger(ctx, workspaceId, exec.signal)
        const total = ledger.records.length
        const rejected = ledger.records.filter(record => record.judgment === 'rejected').length
        priorCorrectionRate = total === 0 ? 0 : Number((rejected / total).toFixed(2))
      } catch (error: unknown) {
        // Surface the unreadable ledger as a problem instead of assuming no history.
        material.problems.push(
          `decisions ledger: ${errorMessage(error)}`,
        )
      }
      const referents = collectReferents(args.user_text, material.terms, material.lines)
      const computed = indicatorsOf({
        userText: args.user_text,
        plannedAction: args.planned_action,
        referents,
        lines: material.lines,
        terms: material.terms,
        priorCorrectionRate,
      })
      const chosen = decide({
        userText: args.user_text,
        plannedAction: args.planned_action,
        referents,
        indicators: computed.indicators,
        terms: material.terms,
        negative: computed.negative,
      })
      const scenarios = [...computed.scenarios]
      if (args.history_hint !== undefined && args.history_hint.length > 0) scenarios.push('cross-session-reference')
      return {
        workspace: workspaceId,
        referents: referents.map(referent => ({
          term: referent.term,
          grounded: referent.grounded,
          candidates: [...referent.candidates],
          evidence: [...referent.evidence],
        })),
        scenarios,
        indicators: computed.indicators,
        decision: chosen.decision,
        ...chosen.askIf === undefined ? {} : { ask_if: chosen.askIf },
        confirmation: chosen.confirmation,
        missing: material.missing,
        problems: material.problems,
      }
    },
  })
}
