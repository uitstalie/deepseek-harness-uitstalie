import fs from 'node:fs'
import path from 'node:path'
import { load } from 'js-yaml'
import { describe, expect, it } from 'vitest'

interface PresetRow {
  readonly id: string
  readonly name: string
  readonly config: {
    readonly id: string
    readonly plugins: readonly {
      readonly id?: string
      readonly name: string
      readonly config?: Record<string, unknown>
    }[]
  }
}

/** Read the one `@deepseek-ai/dsh-agent-preset` declaration a preset patch inserts. */
function readPreset(file: string): PresetRow & { readonly plugins: PresetRow['config']['plugins'] } {
  const rows = load(fs.readFileSync(path.join(import.meta.dirname, '..', 'presets', file), 'utf8')) as
    { insert: { id: string; name: string; config: PresetRow['config'] }[] }[]
  const declaration = rows.flatMap(row => row.insert).find(row => row.name === '@deepseek-ai/dsh-agent-preset')
  if (declaration === undefined) throw new Error(`${file} declares no agent preset`)
  return { ...declaration, plugins: declaration.config.plugins }
}

/** The allow list the tool-face row declares. */
function allowList(preset: ReturnType<typeof readPreset>): string[] {
  const face = preset.plugins.find(row => row.name === '@deepseek-ai/dsh-agent-preset/tool-face')
  if (face === undefined) throw new Error(`${preset.id} mounts no tool-face row`)
  return (face.config?.allow as string[] | undefined) ?? []
}

/** Plugin rows by their resolved package name. */
function rowsByName(preset: ReturnType<typeof readPreset>): Map<string, readonly Record<string, unknown>[]> {
  const byName = new Map<string, Record<string, unknown>[]>()
  for (const row of preset.plugins) {
    const entries = byName.get(row.name) ?? []
    entries.push(row.config ?? {})
    byName.set(row.name, entries)
  }
  return byName
}

describe('reviewer agent preset', () => {
  const preset = readPreset('reviewer.patch.yml')
  const allow = allowList(preset)
  const byName = rowsByName(preset)

  it('declares exactly the four read-only tools', () => {
    expect(preset.config.id).toBe('reviewer')
    expect([...allow].sort()).toEqual(['glob', 'grep', 'read', 'read_image'])
  })

  it('does not allow writes, execution, dispatch, messaging, or delivery', () => {
    for (const name of ['write', 'edit', 'pwsh', 'apply_patch', 'subagent', 'subagent_fork', 'send_message',
      'list_agents', 'wait_agent', 'workflow', 'present', 'ask_user_question', 'todo_write', 'skill']) {
      expect(allow).not.toContain(name)
    }
    expect(allow.some(name => name.startsWith('workspace_'))).toBe(false)
  })

  it('mounts no tool the allow list does not name', () => {
    expect(byName.get('@deepseek-ai/dsh-tool-fs')?.[0]).toMatchObject({
      write: false, edit: false, applyPatch: false,
    })
    expect(byName.get('@deepseek-ai/dsh-tool-skill')).toBeUndefined()
    expect(byName.get('@deepseek-ai/dsh-tool-subagent')).toBeUndefined()
    expect(byName.get('@deepseek-ai/dsh-tool-pwsh')).toBeUndefined()
  })
})

describe('commander agent preset', () => {
  const preset = readPreset('commander.patch.yml')
  const allow = allowList(preset)
  const byName = rowsByName(preset)

  it('declares the sixteen dispatch, workspace, and inspection tools', () => {
    expect(preset.config.id).toBe('commander')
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

  it('mounts the file tools without apply_patch and the control tools without wait or interrupt', () => {
    expect(byName.get('@deepseek-ai/dsh-tool-fs')?.[0]).toMatchObject({ applyPatch: false })
    expect(byName.get('@deepseek-ai/dsh-tool-subagent-control')?.[0]).toMatchObject({ interrupt: false, wait: false })
    expect(byName.get('@deepseek-ai/dsh-tool-skill')).toBeUndefined()
    expect(byName.get('@deepseek-ai/dsh-tool-workflow')).toBeUndefined()
    expect(byName.get('@deepseek-ai/dsh-tool-pwsh')).toBeUndefined()
  })
})
