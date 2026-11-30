import fs from 'node:fs'
import path from 'node:path'
import { load } from 'js-yaml'
import { describe, expect, it } from 'vitest'

interface PresetRow {
  readonly id?: string
  readonly name: string
  readonly config?: Record<string, unknown>
}

interface PresetDeclaration {
  readonly id: string
  readonly name: string
  readonly config: {
    readonly id: string
    readonly extends?: string
    readonly remove?: readonly string[]
    readonly add?: readonly PresetRow[]
    readonly plugins?: readonly PresetRow[]
  }
}

/** Read the one `@deepseek-ai/dsh-agent-preset` declaration a preset patch inserts. */
function readPreset(file: string): PresetDeclaration {
  const rows = load(fs.readFileSync(path.join(import.meta.dirname, '..', 'presets', file), 'utf8')) as
    { insert: PresetDeclaration[] }[]
  const declaration = rows.flatMap(row => row.insert).find(row => row.name === '@deepseek-ai/dsh-agent-preset')
  if (declaration === undefined) throw new Error(`${file} declares no agent preset`)
  return declaration
}

/** The allow list the added tool-face row declares. */
function allowList(preset: PresetDeclaration): string[] {
  const face = (preset.config.add ?? []).find(row => row.name === '@deepseek-ai/dsh-agent-preset/tool-face')
  if (face === undefined) throw new Error(`${preset.config.id} adds no tool-face row`)
  return (face.config?.allow as string[] | undefined) ?? []
}

describe('reviewer agent preset', () => {
  const preset = readPreset('reviewer.patch.yml')
  const allow = allowList(preset)
  const removed = [...(preset.config.remove ?? [])]

  it('derives from the ptc preset and declares no plugin rows of its own', () => {
    expect(preset.config.id).toBe('reviewer')
    expect(preset.config.extends).toBe('ptc')
    expect(preset.config.plugins).toBeUndefined()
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
