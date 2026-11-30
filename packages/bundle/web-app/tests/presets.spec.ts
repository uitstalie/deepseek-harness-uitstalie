import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_SCHEMA, load, Type } from 'js-yaml'
import { describe, expect, it } from 'vitest'

interface PresetRow {
  readonly id?: string
  readonly name: string
  readonly config?: Record<string, unknown> | readonly PresetRow[]
}

interface PresetDeclaration {
  readonly id: string
  readonly name: string
  readonly config: {
    readonly id: string
    readonly role?: string
    readonly extends?: string
    readonly remove?: readonly string[]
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

/** Every plugin row of a preset, descending into `cordis:group` config rows. */
function pluginRows(rows: readonly PresetRow[]): PresetRow[] {
  return rows.flatMap(row => [row, ...isRowList(row.config) ? pluginRows(row.config) : []])
}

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

  it('defers the low-frequency governance, measurement, and projection rows last', () => {
    expect(defer?.name).toBe('@deepseek-ai/dsh-agent-preset/tool-defer')
    expect(preset.config.plugins?.at(-1)?.id).toBe('tool-defer')
    expect([...deferred].sort()).toEqual([
      'ask_user_question_plus', 'cordis_inspect', 'count_tokens', 'create_goal', 'get_goal',
      'load_workspace_dependencies', 'memory_forget', 'memory_search', 'memory_write',
      'persona_state', 'personality_analyze', 'personality_apply', 'plugin_manager',
      'schedule_create', 'schedule_edit', 'schedule_list', 'schedule_view', 'tool-dsh-store',
      'update_goal', 'workspace_intents',
      'workspace_intents_confirm', 'workspace_intents_correct', 'workspace_intents_create',
      'workspace_intents_get', 'workspace_intents_history', 'workspace_intents_metrics',
      'workspace_message_read', 'workspace_message_retry', 'workspace_message_send',
      'workspace_message_status',
      'workspace_sessions_abort', 'workspace_sessions_append', 'workspace_sessions_archive',
      'workspace_sessions_compact', 'workspace_sessions_delete', 'workspace_sessions_fork',
      'workspace_sessions_get', 'workspace_sessions_list', 'workspace_sessions_list_workspaces',
      'workspace_sessions_prompt', 'workspace_sessions_run', 'workspace_sessions_start',
      'workspace_sessions_stop',
      'workspace_tasks_create', 'workspace_tasks_get', 'workspace_tasks_list',
      'workspace_tasks_receipt', 'workspace_tasks_update',
    ])
    expect(new Set(deferred).size).toBe(deferred.length)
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
      'command-goal', 'delegation', 'persona', 'planning', 'present', 'skill-filesystem',
      'time-context', 'tool-ask-user', 'tool-bash', 'tool-document', 'tool-goal', 'tool-jobs', 'tool-plugin-manager',
      'tool-plugin-market', 'tool-pwsh', 'tool-registry-ptc', 'tool-schedule', 'tool-skill', 'tool-todo', 'tool-web',
    ])
    // Compaction stays: it adds no tool and keeps long reviews inside the window.
    for (const kept of ['tool-fs', 'tool-fs-search', 'compaction']) expect(removed).not.toContain(kept)
  })

  it('pins exactly the four read-only tools in one added tool-face row', () => {
    expect(preset.config.add).toHaveLength(1)
    expect([...allow].sort()).toEqual(['glob', 'grep', 'read', 'read_image'])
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
    expect(preset.config.role).toBe('super')
  })

  it('removes the execution, skill, planning, web, and governance rows', () => {
    expect(removed.sort()).toEqual([
      'command-goal', 'persona', 'planning', 'skill-filesystem', 'time-context', 'tool-bash',
      'tool-cordis', 'tool-goal', 'tool-jobs', 'tool-plugin-manager', 'tool-plugin-market', 'tool-pwsh',
      'tool-schedule', 'tool-skill', 'tool-web',
    ])
    // The rows that supply the allow list, and compaction, stay inherited.
    for (const kept of ['tool-fs', 'tool-fs-search', 'delegation', 'tool-ask-user', 'tool-todo', 'present', 'compaction']) {
      expect(removed).not.toContain(kept)
    }
  })

  it('pins the sixteen dispatch, workspace, and inspection tools in one added tool-face row', () => {
    expect(preset.config.add).toHaveLength(1)
    expect([...allow].sort()).toEqual([
      'ask_user_question', 'edit', 'glob', 'grep', 'list_agents', 'list_subagent_models', 'present', 'read',
      'send_message', 'subagent', 'subagent_fork', 'todo_write', 'workspace_message', 'workspace_sessions',
      'workspace_tasks', 'write',
    ])
  })

  it('inherits the empty expert allowlist and the deferral row from cordis', () => {
    for (const kept of ['delegation', 'tool-subagent', 'tool-defer']) expect(removed).not.toContain(kept)
  })

  it('does not allow execution, scheduling, governance, memory, personality, workflow, or skills', () => {
    for (const name of ['pwsh', 'bash', 'plugin_manager', 'workflow', 'skill', 'apply_patch', 'read_image',
      'ask_user_question_plus', 'wait_agent', 'interrupt_agent', 'persona_state', 'count_tokens']) {
      expect(allow).not.toContain(name)
    }
    for (const prefix of ['schedule_', 'memory_', 'personality_', 'workspace_artifacts', 'workspace_intents']) {
      expect(allow.some(name => name === prefix || name.startsWith(prefix))).toBe(false)
    }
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
      'command-goal', 'delegation', 'persona', 'planning', 'time-context', 'tool-ask-user', 'tool-cordis',
      'tool-goal', 'tool-plugin-manager', 'tool-plugin-market', 'tool-schedule', 'tool-subagent',
      'tool-subagent-control', 'tool-subagent-fork', 'tool-workflow', 'workflow-ptc',
    ])
    for (const kept of ['tool-bash', 'tool-pwsh', 'tool-fs', 'tool-fs-search', 'tool-jobs', 'compaction',
      'skill-filesystem', 'tool-skill', 'tool-todo', 'tool-web', 'present']) {
      expect(removed).not.toContain(kept)
    }
  })

  it('pins the fifteen tool names of the execution face, with both shells allowed', () => {
    expect(preset.config.add).toHaveLength(1)
    expect([...allow].sort()).toEqual([
      'bash', 'edit', 'glob', 'grep', 'job_kill', 'job_list', 'job_output', 'present', 'pwsh', 'read',
      'read_image', 'skill', 'todo_write', 'web_fetch', 'web_search', 'write',
    ])
    // A deployment registers one platform shell; both names stay allowed so the
    // same preset runs on Windows and POSIX.
    expect(allow).toContain('bash')
    expect(allow).toContain('pwsh')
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
      'command-goal', 'delegation', 'persona', 'plan-mode', 'planning', 'present', 'time-context',
      'tool-ask-user', 'tool-cordis', 'tool-goal', 'tool-plugin-manager', 'tool-plugin-market', 'tool-schedule',
      'tool-subagent', 'tool-subagent-control', 'tool-subagent-fork', 'tool-web', 'tool-workflow', 'workflow-ptc',
    ])
    for (const kept of ['tool-bash', 'tool-pwsh', 'tool-fs', 'tool-fs-search', 'tool-jobs', 'compaction',
      'skill-filesystem', 'tool-skill', 'tool-todo']) {
      expect(removed).not.toContain(kept)
    }
  })

  it('pins the eleven tool names of the spawned-worker face, ten on a platform', () => {
    expect(preset.config.add).toHaveLength(1)
    expect([...allow].sort()).toEqual([
      'bash', 'edit', 'glob', 'grep', 'job_list', 'job_output', 'pwsh', 'read', 'skill', 'todo_write', 'write',
    ])
  })

  it('does not allow dispatch, web, delivery, planning, or workspace tools', () => {
    for (const name of ['subagent', 'subagent_fork', 'workflow', 'present', 'web_search', 'web_fetch',
      'plan_mode', 'job_kill', 'read_image', 'ask_user_question', 'workspace_tasks']) {
      expect(allow).not.toContain(name)
    }
  })
})
