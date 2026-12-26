/** Entity lists and receipts for agent, job, terminal, and language-server tools. */
import type { ToolDetailsModel } from '../components/ToolDetails.tsx'
import {
  detailBadge, detailList, detailRecord, inspectionItems, nonempty,
  type DetailItem, type DetailTranslate,
} from './detail-model-shared.ts'

const OUTPUT_TRUNCATED = '\n[output truncated]'

function arg(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  return typeof value === 'string' ? value : ''
}

function receipt(title: string, badge: NonNullable<DetailItem['badge']>, t: DetailTranslate, fields: DetailItem['fields'] = [], description?: string): ToolDetailsModel {
  return {
    ...detailList([{ title, badge, fields, ...(description === undefined ? {} : { description }) }], `${title} · ${badge.label}`, t),
    expandedSummary: title,
  }
}

/** Localize task ownership without interpreting inspection providers' own `owner` fields. */
function teamTaskItems(value: unknown, t: DetailTranslate): DetailItem[] {
  return inspectionItems(value, t).map(item => ({
    ...item,
    fields: item.fields.map(field => field.label === 'owner'
      ? { ...field, label: t('detail.field.owner') } : field),
  }))
}

// The tool reserves "lead" for the root. Historical lists can contain only Session IDs.
const ROOT_AGENT_NAME = 'lead'

function agentSummary(total: number, hasRoot: boolean, t: DetailTranslate): string {
  if (!hasRoot && total > 0) return t('detail.agents.count', { count: total })
  const count = hasRoot ? total - 1 : 0
  return t(count === 1 ? 'detail.subagents.count.one' : 'detail.subagents.count.other', { count })
}

function agentList(text: string, json: unknown, t: DetailTranslate): ToolDetailsModel | null {
  // Capacity is model-facing; the member card keeps its existing presentation.
  const agents = detailRecord(json) ? json.agents : json
  if (Array.isArray(agents)) {
    const items = inspectionItems(agents, t).map((item) => {
      if (item.title === undefined || item.description === undefined) return item
      const { title, description, ...rest } = item
      return { ...rest, title: description, subtitle: title }
    })
    const hasRoot = agents.some((entry: unknown) => detailRecord(entry) && entry.name === ROOT_AGENT_NAME)
    return { ...detailList(items, agentSummary(agents.length, hasRoot, t), t), compact: true }
  }
  const memberText = text.replace(/^Subagent capacity: running=\d+, limit=\d+\n/u, '')
  if (memberText === '(no subagents)') return detailList([], agentSummary(0, false, t), t)
  const items: DetailItem[] = []
  let hasRoot = false
  for (const line of memberText.split('\n')) {
    // Historical rows name agents by Session ID and carry parent and depth.
    const match = /^(\S+) \[([^\]]+)\](?: parent=\S+ depth=\d+)?(?: — (.*))?$/u.exec(line)
    if (match === null) return null
    const [, agent, state, title] = match
    if (agent === undefined || state === undefined) return null
    if (agent === ROOT_AGENT_NAME) hasRoot = true
    items.push({
      title: title || agent, ...(title ? { subtitle: agent } : {}),
      badge: detailBadge(state, t),
      fields: [],
    })
  }
  return { ...detailList(items, agentSummary(items.length, hasRoot, t), t), compact: true }
}

/**
 * Read the historical one-job-per-line listing recorded before the tool persisted its receipt.
 * @param text - Successful recorded result text.
 * @param t - Conversation translator.
 * @returns The listed jobs, or null when a line is not a listing row.
 */
function jobList(text: string, t: DetailTranslate): ToolDetailsModel | null {
  if (text === '(no background jobs)') return detailList([], t('detail.jobs.count', { count: 0 }), t)
  const items: DetailItem[] = []
  for (const line of text.split('\n')) {
    const match = /^(\S+) \[([^\]]+)\] (\S+) — (.*)$/u.exec(line)
    if (match === null) return null
    const [, id, kind, state, title] = match
    if (id === undefined || kind === undefined || state === undefined || title === undefined) return null
    items.push({ title, subtitle: id, badge: detailBadge(state, t), fields: [{ label: t('detail.field.type'), value: kind }] })
  }
  return detailList(items, t('detail.jobs.count', { count: items.length }), t)
}

/** Recorded facts one `job_output` card shows. */
interface JobOutputFacts {
  readonly id: string
  readonly status: string
  readonly detail?: string
  readonly output: string
}

/**
 * Read the `job_output` receipt persisted with the result.
 * @param meta - Tool-owned result metadata.
 * @returns The recorded facts, or null when the record cannot describe a card.
 */
function jobOutputFacts(meta: unknown): JobOutputFacts | null {
  if (!detailRecord(meta) || !detailRecord(meta.job)) return null
  const { id, status, detail } = meta.job
  if (!nonempty(id) || !nonempty(status)) return null
  if (detail !== undefined && !nonempty(detail)) return null
  if (typeof meta.output !== 'string') return null
  return { id, status, ...detail === undefined ? {} : { detail }, output: meta.output }
}

/**
 * Derive a read card from the `job_output` receipt.
 * @param meta - Tool-owned result metadata.
 * @param t - Conversation translator.
 * @returns The recorded card, or null when the receipt is not usable.
 */
function jobOutputDetails(meta: unknown, t: DetailTranslate): ToolDetailsModel | null {
  const facts = jobOutputFacts(meta)
  if (facts === null) return null
  const badge = detailBadge(facts.status, t)
  return {
    ...detailList([{
      title: facts.id, badge, fields: [], code: { text: facts.output },
      ...facts.detail === undefined ? {} : { description: facts.detail },
    }], `${facts.id} · ${badge.label}`, t),
    expandedSummary: facts.id,
  }
}

/**
 * Derive a listing card from the `job_list` receipt.
 * @param meta - Tool-owned result metadata.
 * @param t - Conversation translator.
 * @returns The recorded rows, or null when the receipt is not usable.
 */
function jobListDetails(meta: unknown, t: DetailTranslate): ToolDetailsModel | null {
  if (!detailRecord(meta) || !Array.isArray(meta.jobs)) return null
  const items: DetailItem[] = []
  for (const job of meta.jobs) {
    if (!detailRecord(job) || !nonempty(job.id) || !nonempty(job.kind) || !nonempty(job.label) || !nonempty(job.status)) return null
    items.push({ title: job.label, subtitle: job.id, badge: detailBadge(job.status, t), fields: [{ label: t('detail.field.type'), value: job.kind }] })
  }
  return detailList(items, t('detail.jobs.count', { count: items.length }), t)
}

/**
 * Derive a cancellation receipt from the `job_kill` receipt. The reason is an
 * argument the model supplied, so the recorded arguments keep it.
 * @param meta - Tool-owned result metadata.
 * @param args - Parsed recorded arguments.
 * @param t - Conversation translator.
 * @returns The recorded receipt, or null when the receipt is not usable.
 */
function jobKillDetails(meta: unknown, args: Record<string, unknown>, t: DetailTranslate): ToolDetailsModel | null {
  if (!detailRecord(meta) || !detailRecord(meta.job) || !nonempty(meta.job.id)) return null
  const id = meta.job.id
  if (meta.outcome === 'cancellation-requested') return receipt(id, { label: t('detail.receipt.cancel'), tone: 'warning' }, t, [], arg(args, 'reason'))
  if (meta.outcome === 'already-finished') return receipt(id, { label: t('detail.receipt.alreadyFinished'), tone: 'neutral' }, t)
  return null
}

/**
 * Read the historical one-session-per-line listing recorded before the tool persisted its receipt.
 * @param text - Successful recorded result text.
 * @param t - Conversation translator.
 * @returns The listed sessions, or null when a line is not a listing row.
 */
function terminalList(text: string, t: DetailTranslate): ToolDetailsModel | null {
  if (text === '(no terminal sessions)') return detailList([], t('detail.terminals.count', { count: 0 }), t)
  const items: DetailItem[] = []
  for (const line of text.split('\n')) {
    const match = /^(\S+)(?: \((.*?)\))? \[([^\]]+)\] (running|exited code=(\S+) signal=(\S+))(?: pid=(\d+))?$/u.exec(line)
    if (match === null) return null
    const [, id, name, type, state, exitCode, signal, pid] = match
    if (id === undefined || type === undefined || state === undefined) return null
    const fields = [{ label: t('detail.field.type'), value: type }]
    if (pid !== undefined) fields.push({ label: t('detail.field.pid'), value: pid })
    if (exitCode !== undefined) fields.push({ label: t('detail.field.exitCode'), value: exitCode })
    if (signal !== undefined && signal !== 'null') fields.push({ label: t('detail.field.signal'), value: signal })
    items.push({
      title: name ?? id, ...(name === undefined ? {} : { subtitle: id }),
      badge: state === 'running' ? detailBadge('running', t) : { label: t('detail.status.exited'), tone: exitCode === '0' ? 'success' : 'neutral' }, fields,
    })
  }
  return detailList(items, t('detail.terminals.count', { count: items.length }), t)
}

/**
 * Derive the opening card from the `terminal_open` receipt.
 * @param meta - Tool-owned result metadata.
 * @param t - Conversation translator.
 * @returns The recorded card, or null when the receipt is not usable.
 */
function terminalOpenDetails(meta: unknown, t: DetailTranslate): ToolDetailsModel | null {
  if (!detailRecord(meta) || !nonempty(meta.sessionId) || !nonempty(meta.type) || typeof meta.output !== 'string') return null
  const name = nonempty(meta.name) ? meta.name : undefined
  if (meta.name !== undefined && name === undefined) return null
  const title = name ?? meta.sessionId
  return detailList([{
    title, ...name === undefined ? {} : { subtitle: meta.sessionId },
    badge: { label: t('detail.receipt.started'), tone: 'info' },
    fields: [{ label: t('detail.field.type'), value: meta.type }],
    ...meta.output === '' ? {} : { code: { text: meta.output } },
  }], title, t)
}

/**
 * Derive a page card from the `terminal_read` receipt.
 * @param meta - Tool-owned result metadata.
 * @param t - Conversation translator.
 * @returns The recorded card, or null when the receipt is not usable.
 */
function terminalReadDetails(meta: unknown, t: DetailTranslate): ToolDetailsModel | null {
  if (!detailRecord(meta) || !nonempty(meta.sessionId) || typeof meta.output !== 'string' || typeof meta.truncated !== 'boolean') return null
  const { begin, end, total } = meta
  if (typeof begin !== 'number' || typeof end !== 'number' || typeof total !== 'number') return null
  return detailList([{
    title: meta.sessionId,
    subtitle: t('detail.output.lines', { begin, end, total }),
    fields: [],
    ...meta.output === '' ? {} : { code: { text: meta.output } },
    ...meta.truncated ? { description: t('detail.output.truncated') } : {},
  }], meta.sessionId, t)
}

/**
 * Derive the signal receipt from the `terminal_signal` receipt.
 * @param meta - Tool-owned result metadata.
 * @param t - Conversation translator.
 * @returns The recorded receipt, or null when the receipt is not usable.
 */
function terminalSignalDetails(meta: unknown, t: DetailTranslate): ToolDetailsModel | null {
  if (!detailRecord(meta) || !nonempty(meta.sessionId) || !nonempty(meta.signal) || typeof meta.processGroup !== 'number') return null
  return receipt(meta.sessionId, { label: t('detail.receipt.signal'), tone: 'success' }, t, [
    { label: t('detail.field.signal'), value: meta.signal },
    { label: t('detail.field.processGroup'), value: String(meta.processGroup) },
  ])
}

/**
 * Derive the close receipt from the `terminal_close` receipt.
 * @param meta - Tool-owned result metadata.
 * @param t - Conversation translator.
 * @returns The recorded receipt, or null when the receipt is not usable.
 */
function terminalCloseDetails(meta: unknown, t: DetailTranslate): ToolDetailsModel | null {
  if (!detailRecord(meta) || !nonempty(meta.sessionId)) return null
  if (meta.state === 'closed') return receipt(meta.sessionId, { label: t('detail.receipt.closed'), tone: 'neutral' }, t)
  if (meta.state === 'closing') return receipt(meta.sessionId, { label: t('detail.receipt.closing'), tone: 'neutral' }, t)
  return null
}

/**
 * Read one `terminal_list` row persisted with the result.
 * @param value - One recorded row.
 * @param t - Conversation translator.
 * @returns The row as the list card shows it, or null for a row without a usable state.
 */
function terminalRow(value: unknown, t: DetailTranslate): DetailItem | null {
  if (!detailRecord(value) || !nonempty(value.id) || !nonempty(value.type)) return null
  const { id, name, type, pid, state, message } = value
  if (name !== undefined && !nonempty(name)) return null
  if (pid !== undefined && typeof pid !== 'number') return null
  const fields = [{ label: t('detail.field.type'), value: type }]
  if (typeof pid === 'number') fields.push({ label: t('detail.field.pid'), value: String(pid) })
  let badge: NonNullable<DetailItem['badge']>
  if (state === 'running') {
    badge = detailBadge('running', t)
  } else if (state === 'exited') {
    const exitCode = value.exitCode
    const signal = value.signal
    if (typeof exitCode !== 'number' && exitCode !== null) return null
    if (signal !== null && typeof signal !== 'string') return null
    fields.push({ label: t('detail.field.exitCode'), value: String(exitCode) })
    if (signal !== null) fields.push({ label: t('detail.field.signal'), value: signal })
    badge = { label: t('detail.status.exited'), tone: exitCode === 0 ? 'success' : 'neutral' }
  } else if (state === 'failed') {
    if (!nonempty(message)) return null
    fields.push({ label: t('detail.field.message'), value: message })
    badge = detailBadge('failed', t)
  } else return null
  const label = nonempty(name) ? name : undefined
  return { title: label ?? id, ...label === undefined ? {} : { subtitle: id }, badge, fields }
}

/**
 * Derive a listing card from the `terminal_list` receipt.
 * @param meta - Tool-owned result metadata.
 * @param t - Conversation translator.
 * @returns The recorded rows, or null when the receipt is not usable.
 */
function terminalListDetails(meta: unknown, t: DetailTranslate): ToolDetailsModel | null {
  if (!detailRecord(meta) || !Array.isArray(meta.terminals)) return null
  const items: DetailItem[] = []
  for (const terminal of meta.terminals) {
    const item = terminalRow(terminal, t)
    if (item === null) return null
    items.push(item)
  }
  return detailList(items, t('detail.terminals.count', { count: items.length }), t)
}

function lspDetails(args: Record<string, unknown>, text: string, t: DetailTranslate): ToolDetailsModel | null {
  const file = arg(args, 'file_path')
  const operation = arg(args, 'operation')
  if (file === '' || typeof args.line !== 'number' || typeof args.character !== 'number') return null
  const source = `${file}:${args.line}:${args.character}`
  if (operation === 'hover') return detailList([{ title: source, location: { path: file, line: args.line }, markdown: text, fields: [] }], source, t)
  if (text === 'No results.') return detailList([], t('detail.locations.count', { count: 0 }), t)
  const items: DetailItem[] = []
  for (const line of text.split('\n')) {
    if (line.startsWith('… ')) { items.push({ description: line, fields: [] }); continue }
    const match = /^(.*):(\d+):(\d+)$/u.exec(line)
    if (match === null) return null
    const [, path, row, column] = match
    if (path === undefined || row === undefined || column === undefined) return null
    const isUri = /^[a-z][a-z\d+.-]*:/iu.test(path) && !/^[a-z]:[\\/]/iu.test(path)
    items.push({
      title: path, subtitle: t('detail.location', { line: row, column }), fields: [],
      ...isUri ? {} : { location: { path, line: Number(row) } },
    })
  }
  const count = items.filter(item => item.title !== undefined).length
  return detailList(items, `${file} · ${t('detail.locations.count', { count })}`, t)
}

/**
 * Read a successful delegation receipt from persisted metadata or historical text.
 * @param args - Recorded creation arguments, including description and full prompt.
 * @param text - Single recorded text block; absent for other content layouts.
 * @param meta - Tool-owned result metadata; only absent metadata permits legacy text parsing.
 *   Its `name` is the child's model-facing agent name and is absent from receipts recorded before agents had names.
 * @param t - Conversation translator.
 * @returns Started task details, a historical synchronous reply, or null for unsupported data.
 */
export function subagentDetails(
  args: Record<string, unknown>, text: string | undefined, meta: unknown, t: DetailTranslate,
): ToolDetailsModel | null {
  const fields: DetailItem['fields'][number][] = []
  const description = arg(args, 'description')
  if (nonempty(description)) fields.push({ label: t('detail.field.agentDescription'), value: description })
  if (meta !== undefined) {
    if (!detailRecord(meta) || meta.kind !== 'activation') return null
    if (meta.name !== undefined && !nonempty(meta.name)) return null
    if (meta.subagentId !== undefined && !nonempty(meta.subagentId)) return null
    if (meta.name === undefined && meta.subagentId === undefined) return null
    if (meta.name !== undefined) fields.push({ label: t('detail.field.agentName'), value: meta.name })
    if (meta.subagentId !== undefined) fields.push({ label: t('detail.field.id'), value: meta.subagentId })
  } else {
    if (text === undefined) return null
    // Historical results lack the structured receipt stored by current tools.
    const started = /^started (background subagent job|subagent) (\S+)$/u.exec(text)
    if (started === null) {
      return detailList([{ title: t('detail.agent.reply'), markdown: text, fields: [], groups: [{ label: t('detail.field.task'), items: [{ description: arg(args, 'prompt'), fields: [] }] }] }], t('detail.agent.reply'), t)
    }
    if (started[1] === 'background subagent job') fields.push({ label: t('detail.field.job'), value: started[2] ?? '' })
    else fields.push({ label: t('detail.field.id'), value: started[2] ?? '' })
  }
  return detailList([{
    title: t('detail.receipt.started'), fields,
    groups: [{ label: t('detail.field.task'), items: [{ description: arg(args, 'prompt'), fields: [] }] }],
  }], description || arg(args, 'prompt'), t)
}

/**
 * Derive entity lists and operation receipts from supported recorded output formats.
 * @param name - Wire tool name, including Team-scoped aliases.
 * @param args - Parsed recorded arguments.
 * @param text - Successful recorded result text.
 * @param json - Parsed whole-result JSON, or undefined for non-JSON text.
 * @param meta - Tool-owned result metadata; only absent metadata permits the
 *   historical text readers below, which decode results recorded before the job
 *   and terminal tools persisted their receipts.
 * @param t - Conversation translator.
 * @returns Compact details, or null when the output format is not recognized.
 */
export function controlDetails(
  name: string, args: Record<string, unknown>, text: string, json: unknown, meta: unknown, t: DetailTranslate,
): ToolDetailsModel | null {
  // Historical `send_message` and `interrupt_agent` records name their target with `agent_id`.
  const target = arg(args, 'target') || arg(args, 'agent') || arg(args, 'agent_id') || arg(args, 'sessionId') || arg(args, 'job_id')
  switch (name) {
    case 'session_send_message':
      if (!detailRecord(json) || !nonempty(json.message_id)) return null
      return receipt(arg(args, 'session_id'), detailBadge('accepted', t), t,
        [{ label: t('detail.field.messageId'), value: json.message_id }], arg(args, 'message'))
    case 'list_agents': return agentList(text, json, t)
    case 'lsp': return lspDetails(args, text, t)
    case 'spawn_teammate':
      if (!detailRecord(json) || !detailRecord(json.member)) return null
      return detailList(inspectionItems(json.member, t), arg(args, 'name'), t)
    case 'team_task_create':
    case 'team_task_get':
    case 'team_task_update':
      if (!detailRecord(json) || typeof json.subject !== 'string') return null
      return detailList(teamTaskItems(json, t), json.subject, t)
    case 'team_task_list':
      if (!detailRecord(json) || !Array.isArray(json.tasks)) return null
      if (json.nextCursor !== undefined && typeof json.nextCursor !== 'number') return null
      return {
        ...detailList(teamTaskItems(json.tasks, t), t('detail.tasks.count', { count: json.tasks.length }), t),
        ...(json.nextCursor === undefined ? {} : { caption: t('detail.tasks.nextPage', { cursor: String(json.nextCursor) }) }),
      }
    case 'send_message': {
      const status = detailRecord(json) ? json.status : undefined
      if (status === 'accepted' || status === 'queued') return receipt(target, {
        label: t(status === 'queued' ? 'detail.status.queued' : 'detail.receipt.delivered'), tone: status === 'queued' ? 'warning' : 'success',
      }, t, [], arg(args, 'message'))
      return text === `message delivered to agent ${target}` ? receipt(target, { label: t('detail.receipt.delivered'), tone: 'success' }, t, [], arg(args, 'message')) : null
    }
    case 'interrupt_agent':
      if (detailRecord(json) && typeof json.previousStatus === 'string') return receipt(target, { label: t('detail.receipt.interrupt'), tone: 'warning' }, t, [{ label: t('detail.field.previousStatus'), value: detailBadge(json.previousStatus, t).label }])
      return text === `interrupt requested for agent ${target}` ? receipt(target, { label: t('detail.receipt.interrupt'), tone: 'warning' }, t) : null
    case 'wait_agent': {
      if (!detailRecord(json) || typeof json.timedOut !== 'boolean') return null
      if (detailRecord(json.noProgress) && typeof json.noProgress.message === 'string') return detailList([{ title: t('detail.wait.noProgress'), description: json.noProgress.message, fields: [] }], t('detail.wait.noProgress'), t)
      const label = t(json.timedOut ? 'detail.wait.timeout' : 'detail.wait.ended')
      return {
        ...receipt(t('detail.wait.title'), { label, tone: 'neutral' }, t),
        summary: label,
        expandedSummary: '',
      }
    }
    case 'list_subagent_models': {
      const items = text.split('\n').map((line) => {
        const split = line.indexOf(' — ')
        return split < 0
          ? { description: line, fields: [] }
          : { title: line.slice(0, split), description: line.slice(split + 3), fields: [] }
      })
      return detailList(items, arg(args, 'model') || arg(args, 'provider') || t('detail.models.title'), t)
    }
    case 'job_list':
      return meta === undefined ? jobList(text, t) : jobListDetails(meta, t)
    case 'terminal_list':
      return meta === undefined ? terminalList(text, t) : terminalListDetails(meta, t)
    case 'job_output': {
      if (meta !== undefined) return jobOutputDetails(meta, t)
      // Historical results carry the output and status as text only.
      const match = /\n\[status: ([^,\]\n]+)(?:, ([^\]\n]+))?\]$/u.exec(text)
      if (match === null || match[1] === undefined) return null
      const output = text.slice(0, match.index)
      const truncated = output.endsWith(OUTPUT_TRUNCATED)
      const code = truncated ? output.slice(0, -OUTPUT_TRUNCATED.length) : output
      const description = [match[2], truncated ? t('detail.output.truncated') : undefined]
        .filter((value): value is string => value !== undefined).join(' · ')
      return {
        ...detailList([{ title: target, badge: detailBadge(match[1], t), fields: [], ...(description === '' ? {} : { description }), code: { text: code } }], `${target} · ${detailBadge(match[1], t).label}`, t),
        expandedSummary: target,
      }
    }
    case 'job_kill':
      if (meta !== undefined) return jobKillDetails(meta, args, t)
      if (text === `requested cancellation of job ${target}`) return receipt(target, { label: t('detail.receipt.cancel'), tone: 'warning' }, t, [], arg(args, 'reason'))
      if (text.startsWith(`job ${target} had already finished `)) return receipt(target, { label: t('detail.receipt.alreadyFinished'), tone: 'neutral' }, t)
      return null
    case 'terminal_open': {
      if (meta !== undefined) return terminalOpenDetails(meta, t)
      // Historical results carry the session acknowledgement as text only.
      const match = /^started terminal session (\S+)(?: \((.*?)\))? \[type: ([^\]]+)\]\n([\s\S]*)$/u.exec(text)
      if (match === null || match[1] === undefined || match[3] === undefined || match[4] === undefined) return null
      return detailList([{ title: match[2] ?? match[1], ...(match[2] === undefined ? {} : { subtitle: match[1] }), badge: { label: t('detail.receipt.started'), tone: 'info' }, fields: [{ label: t('detail.field.type'), value: match[3] }], code: { text: match[4] } }], match[2] ?? match[1], t)
    }
    case 'terminal_read': {
      if (meta !== undefined) return terminalReadDetails(meta, t)
      // Historical results carry the page and its pagination as text only.
      const match = /\n\[lines: (\d+)-(\d+) of (\d+)\](\n\[output truncated\])?$/u.exec(text)
      if (match === null) return null
      return detailList([{ title: target, subtitle: t('detail.output.lines', { begin: match[1] ?? '', end: match[2] ?? '', total: match[3] ?? '' }), fields: [], code: { text: text.slice(0, match.index) }, ...(match[4] === undefined ? {} : { description: t('detail.output.truncated') }) }], target, t)
    }
    case 'terminal_signal': {
      if (meta !== undefined) return terminalSignalDetails(meta, t)
      // Historical results carry the delivery receipt as text only.
      const match = /^delivered (\S+) to foreground process group (\d+)$/u.exec(text)
      if (match === null || match[1] === undefined || match[2] === undefined) return null
      return receipt(target, { label: t('detail.receipt.signal'), tone: 'success' }, t, [{ label: t('detail.field.signal'), value: match[1] }, { label: t('detail.field.processGroup'), value: match[2] }])
    }
    case 'terminal_close':
      if (meta !== undefined) return terminalCloseDetails(meta, t)
      if (text === `closed terminal session ${target}`) return receipt(target, { label: t('detail.receipt.closed'), tone: 'neutral' }, t)
      if (text === `terminal session ${target} was already closing`) return receipt(target, { label: t('detail.receipt.closing'), tone: 'neutral' }, t)
      return null
    default: return null
  }
}
