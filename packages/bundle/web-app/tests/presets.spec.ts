import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_SCHEMA, load, Type } from 'js-yaml'
import { describe, expect, it } from 'vitest'
import { SEAT_BRIEF_TEXT, SEAT_PROFILES } from '../../../uitstalie/personality/src/seat.ts'

interface PresetRow {
  readonly id?: string
  readonly name: string
  readonly disabled?: unknown
  readonly config?: Record<string, unknown> | readonly PresetRow[]
}

interface PresetOverride extends PresetRow {
  readonly id: string
}

interface PresetDeclaration {
  readonly id: string
  readonly name: string
  readonly config: {
    readonly id: string
    readonly role?: string
    readonly extends?: string
    readonly remove?: readonly string[]
    readonly override?: readonly PresetOverride[]
    readonly add?: readonly PresetRow[]
    readonly plugins?: readonly PresetRow[]
  }
}

/** Root YAML schema plus the Loader's `!!js` scalar the shipped patches use. */
const patchSchema = DEFAULT_SCHEMA.extend([
  new Type('tag:yaml.org,2002:js', {
    kind: 'scalar',
    construct: (data: string): string => data,
  }),
])

/** Read the one `@deepseek-ai/dsh-agent-preset` declaration a preset patch inserts. */
function readPreset(file: string): PresetDeclaration {
  const rows = load(fs.readFileSync(path.join(import.meta.dirname, '..', 'presets', file), 'utf8'), { schema: patchSchema }) as
    { insert: PresetDeclaration[] }[]
  const declaration = rows.flatMap(row => row.insert).find(row => row.name === '@deepseek-ai/dsh-agent-preset')
  if (declaration === undefined) throw new Error(`${file} declares no agent preset`)
  return declaration
}

/** Top-level patch rows of this bundle's host-plane composition. */
function readHostPatch(): { readonly id?: string; readonly disabled?: unknown }[] {
  return load(fs.readFileSync(path.join(import.meta.dirname, '..', 'cordis.patch.yml'), 'utf8'), { schema: patchSchema }) as
    { readonly id?: string; readonly disabled?: unknown }[]
}

/** Whether a row config is a `cordis:group` child-row list rather than options. */
function isRowList(config: PresetRow['config']): config is readonly PresetRow[] {
  return Array.isArray(config)
}

/** The object config of one plugin row; group rows carry child rows instead. */
function rowConfig(row: PresetRow | undefined): Record<string, unknown> | undefined {
  const config = row?.config
  return config === undefined || isRowList(config) ? undefined : config
}

/** The allow list the added tool-face row declares. */
function allowList(preset: PresetDeclaration): string[] {
  const face = (preset.config.add ?? []).find(row => row.name === '@deepseek-ai/dsh-agent-preset/tool-face')
  if (face === undefined) throw new Error(`${preset.config.id} adds no tool-face row`)
  return (rowConfig(face)?.allow as string[] | undefined) ?? []
}

/** The persona prefix a preset restates on its inherited persona row. */
function overridePrefix(preset: PresetDeclaration): string {
  const row = (preset.config.override ?? []).find(entry => entry.id === 'persona')
  if (row === undefined) throw new Error(`${preset.config.id} overrides no persona row`)
  const prefix = rowConfig(row)?.prefix
  return typeof prefix === 'string' ? prefix : ''
}

/** Every plugin row of a preset, descending into `cordis:group` config rows. */
function pluginRows(rows: readonly PresetRow[]): PresetRow[] {
  return rows.flatMap(row => [row, ...isRowList(row.config) ? pluginRows(row.config) : []])
}

/** The persona prefix a preset declares on its own row or restates in an override. */
function personaPrefix(preset: PresetDeclaration): string {
  const rows = [...pluginRows(preset.config.plugins ?? []), ...(preset.config.override ?? [])]
  const prefix = rowConfig(rows.find(row => row.id === 'persona'))?.prefix
  return typeof prefix === 'string' ? prefix : ''
}

/** The six task-seat presets; their prefix states only the identity line. */
const TASK_PRESETS = ['standard', 'ptc', 'minimal', 'actor', 'reviewer', 'subagent-slim'] as const
const TASK_IDENTITY = 'You are {{name}}, running inside DeepSeek Harness on {{model}}, serving as the {{seat}}.'
const HIDDEN_GOAL_ROWS = ['command-goal', 'tool-goal'] as const

describe('shipped Goal surface', () => {
  it('keeps the Goal service, driver, and bar rows active while disabling the host command and tool', () => {
    const host = new Map(readHostPatch().map(row => [row.id, row]))
    for (const id of ['goal', 'goal-round-driver', 'ui-goal']) {
      expect(host.get(id)?.disabled, id).toBeUndefined()
    }
    for (const id of HIDDEN_GOAL_ROWS) {
      expect(host.get(id)?.disabled, id).toBe(true)
    }
  })

  it.each(['cordis', 'standard', 'ptc'] as const)('disables the Goal command and model tools in the %s preset', (id) => {
    const rows = pluginRows(readPreset(`${id}.patch.yml`).config.plugins ?? [])
    for (const rowId of HIDDEN_GOAL_ROWS) {
      expect(rows.find(row => row.id === rowId)?.disabled, `${id}:${rowId}`).toBe(true)
    }
  })

  it('keeps allround relying on cordis for the disabled Goal rows', () => {
    const preset = readPreset('allround.patch.yml')
    expect(preset.config.extends).toBe('cordis')
    expect(pluginRows(preset.config.plugins ?? []).some(row => row.id === 'command-goal' || row.id === 'tool-goal'))
      .toBe(false)
  })
})

describe('identity template', () => {
  it('registers every shipped preset in the seat profiles', () => {
    const shipped = fs.readdirSync(path.join(import.meta.dirname, '..', 'presets'))
      .filter(file => file.endsWith('.patch.yml'))
      .map(file => file.replace(/\.patch\.yml$/, ''))
    for (const preset of shipped) expect(SEAT_PROFILES[preset]).toBeDefined()
  })

  it('keeps the three-paragraph dialogue identity in cordis', () => {
    const prefix = personaPrefix(readPreset('cordis.patch.yml'))
    expect(prefix.split('\n')[0]).toBe('You are {{name}}, running inside DeepSeek Harness on {{model}}.')
    expect(prefix.split('\n\n')).toHaveLength(3)
  })

  for (const id of TASK_PRESETS) {
    it(`states one identity line in ${id} and leaves the duties to the seat brief`, () => {
      const prefix = personaPrefix(readPreset(`${id}.patch.yml`))
      expect(prefix).toBe(TASK_IDENTITY)
      expect(prefix).not.toContain('an agent running')
      expect(prefix).not.toContain('seat_duties')
    })
  }

  it('renders the seat duties once in every task preset', () => {
    for (const id of TASK_PRESETS) {
      const rendered = `${personaPrefix(readPreset(`${id}.patch.yml`))}\n\n${SEAT_BRIEF_TEXT}`
      expect(rendered.match(/Your job in this session is/gu)).toHaveLength(1)
      expect(rendered).toContain('{{seat_duties}}')
    }
  })
})

describe('minimal agent preset', () => {
  const preset = readPreset('minimal.patch.yml')
  const rows = pluginRows(preset.config.plugins ?? [])
  const persona = rowConfig(rows.find(row => row.id === 'persona'))
  const fs = rowConfig(rows.find(row => row.id === 'tool-fs'))

  it('leaves the prompt unmasked so the harness boundary and discipline reach this seat', () => {
    // A complete persona would replace every other system section, including
    // `harness:hard-boundary` and `harness:working-discipline`.
    expect(persona?.complete).toBeUndefined()
    expect(persona?.includeRuntimeContext).toBe(false)
  })

  it('keeps the read-only script face: image reads and the persistent shell only', () => {
    expect(fs).toMatchObject({ read: false, readImage: true, write: false, edit: false })
    expect(preset.config.plugins?.map(row => row.id))
      .toEqual(['persona', 'tool-fs', 'compaction', 'persistent-shell', 'tool-face'])
  })
})

describe('cordis agent preset', () => {
  const preset = readPreset('cordis.patch.yml')
  const rows = pluginRows(preset.config.plugins ?? [])
  const spawn = rows.find(row => row.id === 'tool-subagent' && rowConfig(row)?.provider === 'spawn')
  const defer = rows.find(row => row.id === 'tool-defer')
  const deferred = (rowConfig(defer)?.defer as string[] | undefined) ?? []

  it('declares the super tier role', () => {
    expect(preset.config.role).toBe('super')
  })

  it('keeps the model-facing expert preset allowlist empty on the spawn tool', () => {
    expect(spawn).toBeDefined()
    expect(rowConfig(spawn)?.allowedAgentPresets).toEqual([])
  })

  it('defers the low-frequency governance and measurement rows last', () => {
    expect(defer?.name).toBe('@deepseek-ai/dsh-agent-preset/tool-defer')
    expect(preset.config.plugins?.at(-1)?.id).toBe('tool-defer')
    expect([...deferred].sort()).toEqual([
      'ask_user_question_plus', 'cordis_inspect', 'count_tokens',
      'load_workspace_dependencies', 'manage_rules', 'manage_skills', 'memory_forget', 'memory_search', 'memory_write',
      'persona_state', 'personality_analyze', 'personality_apply', 'plugin_manager',
      'read_inputs', 'schedule_create', 'schedule_edit', 'schedule_list', 'schedule_view',
      'workspace_index', 'workspace_records',
    ])
    expect(new Set(deferred).size).toBe(deferred.length)
    expect(deferred.some(name => name.startsWith('workspace_intents'))).toBe(false)
  })

  it('keeps the high-frequency file, shell, web, skill, todo, present, and dispatch tools immediate', () => {
    for (const name of ['read', 'write', 'edit', 'bash', 'pwsh', 'glob', 'grep', 'todo_write', 'present',
      'skill', 'web_search', 'web_fetch', 'subagent', 'subagent_fork', 'send_message', 'workspace_tasks',
      'workspace_sessions', 'workspace_message', 'workspace_artifacts', 'ask_user_question']) {
      expect(deferred).not.toContain(name)
    }
  })
})

describe('reviewer agent preset', () => {
  const preset = readPreset('reviewer.patch.yml')
  const allow = allowList(preset)
  const removed = [...(preset.config.remove ?? [])]

  it('derives from the ptc preset and declares no plugin rows of its own', () => {
    expect(preset.config.id).toBe('reviewer')
    expect(preset.config.extends).toBe('ptc')
    expect(preset.config.plugins).toBeUndefined()
    expect(preset.config.role).toBe('reviewer')
  })

  it('keeps the file-tool and compaction rows and removes the other ptc rows', () => {
    expect(removed.sort()).toEqual([
      'command-goal', 'planning', 'present', 'skill-filesystem',
      'time-context', 'tool-ask-user', 'tool-bash', 'tool-document', 'tool-goal', 'tool-jobs', 'tool-plugin-manager',
      'tool-plugin-market', 'tool-pwsh', 'tool-registry-ptc', 'tool-schedule', 'tool-skill', 'tool-todo', 'tool-web',
    ])
    // Compaction stays: it adds no tool and keeps long reviews inside the window.
    for (const kept of ['tool-fs', 'tool-fs-search', 'compaction']) expect(removed).not.toContain(kept)
  })

  it('pins the five read-only tools in the added tool-face row', () => {
    expect(preset.config.add?.map(row => row.id)).toEqual(['tool-face'])
    expect([...allow].sort()).toEqual(['glob', 'grep', 'read', 'read_image', 'session_event_read'])
  })

  it('restates the task-seat identity on the inherited persona row', () => {
    expect(preset.config.override?.map(row => row.id)).toEqual(['persona'])
    expect(overridePrefix(preset)).toContain('serving as the {{seat}}')
    expect(overridePrefix(preset)).not.toContain('You are not only a coding agent')
  })

  it('does not allow writes, execution, dispatch, messaging, or delivery', () => {
    for (const name of ['write', 'edit', 'pwsh', 'apply_patch', 'subagent', 'subagent_fork', 'send_message',
      'list_agents', 'wait_agent', 'workflow', 'present', 'ask_user_question', 'todo_write', 'skill']) {
      expect(allow).not.toContain(name)
    }
    expect(allow.some(name => name.startsWith('workspace_'))).toBe(false)
  })
})

describe('commander agent preset', () => {
  const preset = readPreset('commander.patch.yml')
  const allow = allowList(preset)
  const removed = [...(preset.config.remove ?? [])]

  it('derives from the cordis preset and declares no plugin rows of its own', () => {
    expect(preset.config.id).toBe('commander')
    expect(preset.config.extends).toBe('cordis')
    expect(preset.config.plugins).toBeUndefined()
    expect(preset.config.role).toBeUndefined()
  })

  it('removes the execution, skill, planning, web, and governance rows', () => {
    expect(removed.sort()).toEqual([
      'command-goal', 'planning', 'skill-filesystem', 'time-context', 'tool-bash',
      'tool-cordis', 'tool-defer', 'tool-goal', 'tool-jobs', 'tool-plugin-manager', 'tool-plugin-market', 'tool-pwsh',
      'tool-schedule', 'tool-skill', 'tool-web',
    ])
    // The rows that supply the allow list, and compaction, stay inherited.
    for (const kept of ['tool-fs', 'tool-fs-search', 'delegation', 'tool-ask-user', 'tool-todo', 'present', 'compaction']) {
      expect(removed).not.toContain(kept)
    }
  })

  it('pins the thirty-three dispatch, workspace, and inspection tools in one added tool-face row', () => {
    expect(preset.config.add).toHaveLength(1)
    expect([...allow].sort()).toEqual([
      'ask_user_question', 'edit', 'glob', 'grep', 'intent_check', 'intent_heuristic', 'list_agents',
      'list_subagent_models', 'present', 'read', 'read_inputs', 'send_message', 'session_event_read', 'subagent', 'subagent_fork', 'todo_write',
      'workspace_context', 'workspace_index', 'workspace_judgment', 'workspace_message_status', 'workspace_overview', 'workspace_records',
      'workspace_sessions_abort', 'workspace_sessions_compact', 'workspace_sessions_get',
      'workspace_sessions_list', 'workspace_sessions_list_workspaces', 'workspace_sessions_prompt',
      'workspace_sessions_run', 'workspace_tasks_create', 'workspace_tasks_get', 'workspace_tasks_update', 'write',
    ])
  })

  it('keeps only the audited fine-grained actions and drops the composite aliases', () => {
    for (const name of ['workspace_sessions', 'workspace_tasks', 'workspace_message',
      'workspace_sessions_start', 'workspace_sessions_append', 'workspace_sessions_stop',
      'workspace_sessions_fork', 'workspace_sessions_archive', 'workspace_sessions_delete',
      'workspace_sessions_job_kill', 'workspace_sessions_job_adopt',
      'workspace_tasks_list', 'workspace_tasks_receipt',
      'workspace_message_read', 'workspace_message_retry']) {
      expect(allow).not.toContain(name)
    }
    // The reply channel is always visible and never restated in allow.
    expect(allow).not.toContain('workspace_message_send')
    expect(allow).not.toContain('workspace_message_edit')
    expect(allow).not.toContain('workspace_message_retract')
    expect(allow).not.toContain('writing_lint')
  })

  it('inherits the empty expert allowlist and drops the deferral row so every allowed tool loads immediately', () => {
    for (const kept of ['delegation', 'tool-subagent']) expect(removed).not.toContain(kept)
    expect(removed).toContain('tool-defer')
    expect(removed).not.toContain('intent-contract')
  })

  it('does not allow execution, scheduling, governance, memory, personality, workflow, or skills', () => {
    for (const name of ['pwsh', 'bash', 'plugin_manager', 'workflow', 'skill', 'apply_patch', 'read_image',
      'ask_user_question_plus', 'wait_agent', 'interrupt_agent', 'persona_state', 'count_tokens']) {
      expect(allow).not.toContain(name)
    }
    for (const prefix of ['schedule_', 'memory_', 'personality_', 'workspace_artifacts']) {
      expect(allow.some(name => name === prefix || name.startsWith(prefix))).toBe(false)
    }
    expect(allow.some(name => name.startsWith('workspace_intents'))).toBe(false)
  })
})

describe('actor agent preset', () => {
  const preset = readPreset('actor.patch.yml')
  const allow = allowList(preset)
  const removed = [...(preset.config.remove ?? [])]

  it('derives from the cordis preset and declares no plugin rows of its own', () => {
    expect(preset.config.id).toBe('actor')
    expect(preset.config.extends).toBe('cordis')
    expect(preset.config.plugins).toBeUndefined()
  })

  it('removes the dispatch, governance, human-interaction, and planning rows but keeps compaction', () => {
    expect(removed.sort()).toEqual([
      'command-goal', 'intent-contract', 'planning', 'time-context', 'tool-ask-user', 'tool-cordis',
      'tool-goal', 'tool-plugin-manager', 'tool-plugin-market', 'tool-schedule', 'tool-subagent',
      'tool-subagent-control', 'tool-subagent-fork',
    ])
    for (const kept of ['tool-bash', 'tool-pwsh', 'tool-fs', 'tool-fs-search', 'tool-jobs', 'compaction',
      'skill-filesystem', 'tool-skill', 'tool-todo', 'tool-web', 'present']) {
      expect(removed).not.toContain(kept)
    }
  })

  it('pins the twenty tool names of the execution face, with both shells allowed', () => {
    expect(preset.config.add?.map(row => row.id)).toEqual(['tool-face'])
    expect([...allow].sort()).toEqual([
      'bash', 'edit', 'glob', 'grep', 'job_kill', 'job_list', 'job_output', 'present', 'pwsh', 'read',
      'read_image', 'session_event_read', 'skill', 'todo_write', 'web_fetch', 'web_search',
      'workspace_context', 'workspace_judgment', 'workspace_overview', 'write',
    ])
    // A deployment registers one platform shell; both names stay allowed so the
    // same preset runs on Windows and POSIX.
    expect(allow).toContain('bash')
    expect(allow).toContain('pwsh')
  })

  it('restates the task-seat identity on the inherited persona row', () => {
    expect(preset.config.override?.map(row => row.id)).toEqual(['persona'])
    expect(overridePrefix(preset)).toContain('serving as the {{seat}}')
    expect(overridePrefix(preset)).not.toContain('You are not only a coding agent')
  })

  it('does not allow dispatch, messaging, human interaction, or workspace governance', () => {
    for (const name of ['subagent', 'subagent_fork', 'send_message', 'list_agents', 'wait_agent', 'workflow',
      'ask_user_question', 'plugin_manager', 'workspace_tasks', 'workspace_sessions', 'workspace_message']) {
      expect(allow).not.toContain(name)
    }
  })

  it('does not expose plan mode through the tool face', () => {
    expect(allow).not.toContain('plan_mode')
    expect(allow).not.toContain('plan-mode')
  })
})

describe('subagent-slim agent preset', () => {
  const preset = readPreset('subagent-slim.patch.yml')
  const allow = allowList(preset)
  const removed = [...(preset.config.remove ?? [])]

  it('derives from the cordis preset and declares no plugin rows of its own', () => {
    expect(preset.config.id).toBe('subagent-slim')
    expect(preset.config.extends).toBe('cordis')
    expect(preset.config.plugins).toBeUndefined()
    expect(preset.config.role).toBe('subagent-slim')
  })

  it('removes dispatch, planning, delivery, web, and governance rows but keeps compaction', () => {
    expect(removed.sort()).toEqual([
      'command-goal', 'intent-contract', 'plan-mode', 'planning', 'present', 'time-context',
      'tool-ask-user', 'tool-cordis', 'tool-goal', 'tool-plugin-manager', 'tool-plugin-market', 'tool-schedule',
      'tool-subagent', 'tool-subagent-control', 'tool-subagent-fork', 'tool-web',
    ])
    for (const kept of ['tool-bash', 'tool-pwsh', 'tool-fs', 'tool-fs-search', 'tool-jobs', 'compaction',
      'skill-filesystem', 'tool-skill', 'tool-todo']) {
      expect(removed).not.toContain(kept)
    }
  })

  it('pins the eleven tool names of the spawned-worker face, ten on a platform', () => {
    expect(preset.config.add?.map(row => row.id)).toEqual(['tool-face'])
    expect([...allow].sort()).toEqual([
      'bash', 'edit', 'glob', 'grep', 'job_list', 'job_output', 'pwsh', 'read', 'skill', 'todo_write', 'write',
    ])
  })

  it('restates the task-seat identity on the inherited persona row', () => {
    expect(preset.config.override?.map(row => row.id)).toEqual(['persona'])
    expect(overridePrefix(preset)).toContain('serving as the {{seat}}')
    expect(overridePrefix(preset)).not.toContain('You are not only a coding agent')
  })

  it('does not allow dispatch, web, delivery, planning, or workspace tools', () => {
    for (const name of ['subagent', 'subagent_fork', 'workflow', 'present', 'web_search', 'web_fetch',
      'plan_mode', 'job_kill', 'read_image', 'ask_user_question', 'workspace_tasks']) {
      expect(allow).not.toContain(name)
    }
  })
})
