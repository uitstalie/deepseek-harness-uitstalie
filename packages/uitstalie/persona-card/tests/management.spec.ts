/**
 * Real-entry persona card management: agent preview cannot write or approve, user approval
 * installs and immediately affects /persona list/use and prompt assembly, guarded delete drops
 * the current card from the cache, collisions and stale previews are explicit, and reload failure
 * reports actual file state and availability.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import {
  PersonaCardAdmin,
  PersonaCardFileStore,
} from '../src/api.ts'
import {
  callTool,
  createAgent,
  mountPersona,
  personaSections,
  runCommand,
  textOf,
  writeCard,
  type PersonaTestHarness,
} from './harness.ts'

let home: string
let previousHome: string | undefined
let contexts: Context[]
let harnesses: PersonaTestHarness[]

const V2 = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Carol',
    description: 'Carol imported description',
    personality: 'Calm and precise',
    scenario: 'Imported test scenario',
    first_mes: 'Hello from Carol',
    alternate_greetings: ['Hi', 'Hey'],
    system_prompt: 'SECRET SYSTEM OVERRIDE',
    post_history_instructions: 'SECRET POST HISTORY',
    tags: ['imported'],
    creator: 'test',
    character_version: '1.0',
    extensions: { talkativeness: '0.5' },
    assets: [{ type: 'icon', uri: 'ccdefault:', name: 'carol', ext: 'png' }],
    extra_unknown: { kept: true },
  },
}

function v2(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...V2, data: { ...V2.data, ...overrides } })
}

function proposalIdOf(rendered: string): string {
  const match = /Proposal (pcard_[0-9a-f-]+)/u.exec(rendered)
  if (match?.[1] === undefined) throw new Error(`no proposal id in: ${rendered}`)
  return match[1]
}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'dsh-persona-management-'))
  previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  await mkdir(join(home, 'persona'), { recursive: true })
  await writeCard(home, 'alice', 'Alice')
  await writeCard(home, 'bob', 'Bob')
  contexts = []
  harnesses = []
})

afterEach(async () => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  for (const harness of harnesses.splice(0)) await harness.ctx.fiber.dispose()
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(home, { recursive: true, force: true })
  vi.restoreAllMocks()
})

async function mount(options: { enabled?: boolean; active?: string } = { enabled: true, active: 'alice' }): Promise<PersonaTestHarness> {
  const ctx = new Context()
  contexts.push(ctx)
  const harness = await mountPersona(ctx, options)
  harnesses.push(harness)
  return harness
}

describe('agent preview and user confirmation', () => {
  it('previews without writing, refuses model approval/install, and installs after /persona approve so list/use/render see it immediately', async () => {
    const harness = await mount()
    const agent = await createAgent(harness, 'persona-agent')
    const tool = harness.ctx.tools.get('persona_cards', agent)
    expect(tool).toBeDefined()
    expect(tool?.description).toContain('This tool cannot approve')
    expect((tool?.parameters as { properties?: Record<string, unknown> }).properties).not.toHaveProperty('confirm')

    const preview = await callTool(harness, agent, 'persona_cards', { action: 'preview_import', json: v2() })
    expect(preview.isError, textOf(preview)).toBe(false)
    const rendered = textOf(preview)
    expect(rendered).toContain('pending')
    expect(rendered).toContain('Nothing has been written')
    expect(rendered).not.toContain('SECRET SYSTEM OVERRIDE')
    expect(rendered).not.toContain('SECRET POST HISTORY')
    expect(rendered).toContain('system_prompt, post_history_instructions')
    expect(rendered).toContain('description=')
    expect(rendered).toContain('Create persona card "carol"')
    expect(rendered).toContain('assets=preserved (inert)')
    expect(rendered).toContain('/persona approve')
    expect(await readdir(join(home, 'persona'))).toEqual(['alice.md', 'bob.md'])
    const proposalId = proposalIdOf(rendered)

    const installBefore = await callTool(harness, agent, 'persona_cards', { action: 'install', proposalId })
    expect(textOf(installBefore)).toContain('no user approval')
    expect(await readdir(join(home, 'persona'))).toEqual(['alice.md', 'bob.md'])

    const forgedConfirm = await callTool(harness, agent, 'persona_cards', { action: 'install', proposalId, confirm: true })
    expect(textOf(forgedConfirm)).toContain('no user approval')
    expect(textOf(forgedConfirm)).not.toContain('outcome: installed')
    expect(await readdir(join(home, 'persona'))).toEqual(['alice.md', 'bob.md'])

    const statusBefore = await callTool(harness, agent, 'persona_cards', { action: 'status', proposalId })
    expect(textOf(statusBefore)).toContain('pending')

    const approved = await runCommand(harness, agent, `/persona approve ${proposalId}`)
    expect(approved.kind, approved.text).toBe('success')
    expect(approved.text).toContain('installed')
    expect(approved.text).toContain('ok=true')
    expect(approved.text).toContain('available=true')
    expect(approved.text).toContain('reloaded=true')
    expect(approved.text).toContain('Approved via slash-command')
    expect(await readFile(join(home, 'persona', 'carol.md'), 'utf8')).toContain('name: Carol')
    expect(await readdir(join(home, 'persona'))).toEqual(['alice.md', 'bob.md', 'carol.md'])

    const listed = await runCommand(harness, agent, '/persona list')
    expect(listed.kind).toBe('success')
    expect(listed.text).toContain('- carol')
    expect(listed.text).toContain('- alice (current)')
    expect((await personaSections(harness, agent))[0]?.text).toContain('Alice')
    expect((await personaSections(harness, agent))[0]?.text).not.toContain('Carol')

    const used = await runCommand(harness, agent, '/persona use carol')
    expect(used.kind).toBe('success')
    const sections = await personaSections(harness, agent)
    expect(sections).toHaveLength(1)
    expect(sections[0]?.text).toContain('Carol imported description')
    expect(sections[0]?.text).toContain('Calm and precise')
    expect(sections[0]?.text).toContain('Imported test scenario')
    expect(sections[0]?.text).not.toContain('SECRET SYSTEM OVERRIDE')
    expect(sections[0]?.text).not.toContain('SECRET POST HISTORY')
    expect(sections[0]?.text).not.toContain('SECRET')

    const replayed = await runCommand(harness, agent, `/persona approve ${proposalId}`)
    expect(replayed.kind).toBe('error')
    expect(replayed.text).toContain('cannot be replayed')
  })

  it('approves from the settings UI channel and installs the exact approved batch', async () => {
    const harness = await mount()
    const agent = await createAgent(harness, 'persona-ui')
    const preview = await callTool(harness, agent, 'persona_cards', { action: 'preview_import', json: v2({ name: 'Dora' }) })
    const proposalId = proposalIdOf(textOf(preview))
    const admin = harness.ctx.personaCardAdmin
    const approved = admin.approve(proposalId, { channel: 'settings-ui' })
    expect(approved.state).toBe('approved')
    expect(approved.approval).toMatchObject({ channel: 'settings-ui', userId: 'owner', sessionId: 'persona-ui', version: 1, proposalId })
    expect(approved.approval?.digest).toBe(approved.digest)
    const installed = await admin.install(proposalId)
    expect(installed.state).toBe('installed')
    expect(installed.receipt).toMatchObject({ outcome: 'installed', ok: true, fileWritten: true, available: true, reloaded: true })
    expect(await readdir(join(home, 'persona'))).toContain('dora.md')
    const listed = await callTool(harness, agent, 'persona_cards', { action: 'list' })
    expect(textOf(listed)).toContain('dora: "Dora" [import] available=true')
  })

  it('allows only the proposal owning session to approve from a slash command', async () => {
    const harness = await mount()
    const first = await createAgent(harness, 'persona-first')
    const second = await createAgent(harness, 'persona-second')
    const preview = await callTool(harness, first, 'persona_cards', { action: 'preview_import', json: v2({ name: 'Eve' }) })
    const proposalId = proposalIdOf(textOf(preview))
    const wrong = await runCommand(harness, second, `/persona approve ${proposalId}`)
    expect(wrong.kind).toBe('error')
    expect(wrong.text).toContain('owning session')
    expect(await readdir(join(home, 'persona'))).not.toContain('eve.md')
    const rejected = await runCommand(harness, first, `/persona reject ${proposalId}`)
    expect(rejected.kind).toBe('success')
    expect(rejected.text).toContain('rejected')
    expect((await runCommand(harness, first, `/persona approve ${proposalId}`)).kind).toBe('error')
    expect(await readdir(join(home, 'persona'))).not.toContain('eve.md')

    const secondPreview = await callTool(harness, first, 'persona_cards', { action: 'preview_import', json: v2({ name: 'Frank' }) })
    const secondId = proposalIdOf(textOf(secondPreview))
    const cancelled = await runCommand(harness, first, `/persona cancel ${secondId}`)
    expect(cancelled.kind).toBe('success')
    expect(cancelled.text).toContain('cancelled')
    expect((await runCommand(harness, first, `/persona approve ${secondId}`)).kind).toBe('error')
    expect(await readdir(join(home, 'persona'))).not.toContain('frank.md')
    // UI-created proposals cannot be approved by a slash command.
    const uiProposal = await harness.ctx.personaCardAdmin.previewImport({ json: v2({ name: 'Gina' }) })
    const uiWrong = await runCommand(harness, first, `/persona approve ${uiProposal.proposalId}`)
    expect(uiWrong.kind).toBe('error')
    expect(uiWrong.text).toContain('settings page')
  })
})

describe('guarded delete, collisions, and stale previews', () => {
  it('deletes a current card only after user approval, evicts it from the cache, and reports it unavailable', async () => {
    const harness = await mount()
    const agent = await createAgent(harness, 'persona-delete')
    const imported = await runCommand(harness, agent, '/persona use bob')
    expect(imported.kind).toBe('success')
    expect((await personaSections(harness, agent))[0]?.text).toContain('Bob')

    const preview = await callTool(harness, agent, 'persona_cards', { action: 'preview_delete', cardId: 'bob' })
    expect(textOf(preview)).toContain('Delete persona card "bob"')
    expect(textOf(preview)).toContain('Deletion is refused')
    const proposalId = proposalIdOf(textOf(preview))
    expect(await readdir(join(home, 'persona'))).toContain('bob.md')
    const before = await callTool(harness, agent, 'persona_cards', { action: 'delete', proposalId })
    expect(textOf(before)).toContain('no user approval')
    expect(await readdir(join(home, 'persona'))).toContain('bob.md')

    const approved = await runCommand(harness, agent, `/persona approve ${proposalId}`)
    expect(approved.kind, approved.text).toBe('success')
    expect(approved.text).toContain('deleted')
    expect(approved.text).toContain('available=false')
    expect(approved.text).toContain('currentCardRemoved=true')
    expect(approved.text).toContain('selectedSessions=persona-delete')
    expect(await readdir(join(home, 'persona'))).toEqual(['alice.md'])
    const sections = await personaSections(harness, agent)
    expect(sections).toHaveLength(1)
    expect(sections[0]?.text).toBe('')
    const listed = await runCommand(harness, agent, '/persona list')
    expect(listed.text).toContain('Current: bob (selected for this session).')
    expect(listed.text).toContain('Current card "bob" is unavailable')
    expect(listed.text).toContain('no persona is rendered')
    expect(listed.text).not.toContain('- bob')
  })

  it('creates only one card for two approved concurrent same-id previews and never overwrites', async () => {
    const harness = await mount()
    const admin = harness.ctx.personaCardAdmin
    const first = await admin.previewImport({ json: v2({ description: 'first writer' }) })
    const second = await admin.previewImport({ json: v2({ description: 'second writer' }) })
    expect(first.cardId).toBe('carol')
    expect(second.cardId).toBe('carol')
    expect(first.proposalId).not.toBe(second.proposalId)
    admin.approve(first.proposalId, { channel: 'settings-ui' })
    admin.approve(second.proposalId, { channel: 'settings-ui' })
    const installed = await admin.install(first.proposalId)
    expect(installed.receipt?.ok).toBe(true)
    const conflict = await admin.install(second.proposalId)
    expect(conflict.state).toBe('failed')
    expect(conflict.receipt).toMatchObject({ outcome: 'failed', ok: false, fileWritten: false, fileState: 'unchanged', code: 'PERSONA_CARD_EXISTS' })
    expect(await readFile(join(home, 'persona', 'carol.md'), 'utf8')).toContain('first writer')
    expect(await readFile(join(home, 'persona', 'carol.md'), 'utf8')).not.toContain('second writer')
    expect((await readdir(join(home, 'persona'))).filter(name => name === 'carol.md')).toHaveLength(1)
  })

  it('refuses to replace or delete a card changed by another writer after the preview', async () => {
    const harness = await mount()
    const admin = harness.ctx.personaCardAdmin
    const collision = await admin.previewImport({ json: v2({ name: 'Alice New' }), cardId: 'alice' })
      .catch((error: unknown) => error as { code?: string })
    expect((collision as { code?: string }).code).toBe('PERSONA_CARD_EXISTS')

    const update = await admin.previewImport({ json: v2({ name: 'Alice New', description: 'previewed update' }), cardId: 'alice', replaceExisting: true })
    expect(update.target).toMatchObject({ exists: true, replace: true })
    const path = join(home, 'persona', 'alice.md')
    const original = await readFile(path, 'utf8')
    const changed = original.replace('Alice is a fixture persona.', 'CHANGED BY OTHER WRITER')
    await writeFile(path, changed, 'utf8')
    admin.approve(update.proposalId, { channel: 'settings-ui' })
    const stale = await admin.install(update.proposalId)
    expect(stale.state).toBe('failed')
    expect(stale.receipt).toMatchObject({ ok: false, fileWritten: false, fileState: 'unchanged', code: 'PERSONA_CARD_STALE' })
    expect(await readFile(path, 'utf8')).toBe(changed)
    expect(await readFile(path, 'utf8')).not.toContain('previewed update')

    const deletion = await admin.previewDelete({ cardId: 'bob' })
    const bobPath = join(home, 'persona', 'bob.md')
    const bobChanged = (await readFile(bobPath, 'utf8')).replace('Bob is a fixture persona.', 'BOB CHANGED BY OTHER')
    await writeFile(bobPath, bobChanged, 'utf8')
    admin.approve(deletion.proposalId, { channel: 'settings-ui' })
    const staleDelete = await admin.install(deletion.proposalId)
    expect(staleDelete.state).toBe('failed')
    expect(staleDelete.receipt).toMatchObject({ ok: false, fileDeleted: false, fileState: 'unchanged', code: 'PERSONA_CARD_STALE' })
    expect(await readFile(bobPath, 'utf8')).toBe(bobChanged)
  })

  it('lists hand-written and imported cards while reporting a corrupt file without touching it', async () => {
    const corrupt = '---\nschema: persona/v1\nname: [broken\n---\n'
    await writeFile(join(home, 'persona', 'corrupt.md'), corrupt, 'utf8')
    const harness = await mount()
    const agent = await createAgent(harness, 'persona-corrupt')
    const listed = await runCommand(harness, agent, '/persona list')
    expect(listed.kind).toBe('success')
    expect(listed.text).toContain('- alice')
    expect(listed.text).toContain('- bob')
    expect(listed.text).toContain('warning: ignoring persona card corrupt.md')
    const toolList = await callTool(harness, agent, 'persona_cards', { action: 'list' })
    expect(textOf(toolList)).toContain('2 valid, 1 invalid')
    expect(textOf(toolList)).toContain('invalid corrupt')
    const preview = await callTool(harness, agent, 'persona_cards', { action: 'preview_import', json: v2({ name: 'Helen' }) })
    const proposalId = proposalIdOf(textOf(preview))
    expect((await runCommand(harness, agent, `/persona approve ${proposalId}`)).kind).toBe('success')
    expect(await readFile(join(home, 'persona', 'corrupt.md'), 'utf8')).toBe(corrupt)
    const after = await callTool(harness, agent, 'persona_cards', { action: 'list' })
    expect(textOf(after)).toContain('helen: "Helen" [import] available=true')
    expect(textOf(after)).toContain('invalid corrupt')
  })
})

describe('reload failure reports actual state', () => {
  it('reports written-but-unavailable and deleted-but-unavailable receipts without hiding the file state', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'dsh-persona-reload-failure-'))
    const local = new Context()
    await local.plugin(LocalFileSystem, { cwd: temp })
    try {
      const files = new PersonaCardFileStore(local.fs, { directory: join(temp, 'persona'), maxBytes: 64 * 1024 })
      const onEvict = vi.fn()
      const admin = new PersonaCardAdmin({
        files,
        maxBytes: () => 64 * 1024,
        onReload: async () => ({ ok: false, cards: [], warnings: [], invalid: [], error: 'simulated reload failure' }),
        onEvict,
        loadedIds: () => [],
        selectionUsage: () => ({ activeByConfig: true, selectedSessions: ['session-a'] }),
      })
      const preview = await admin.previewImport({ json: v2({ name: 'Ivy' }) })
      admin.approve(preview.proposalId, { channel: 'settings-ui' })
      const installed = await admin.install(preview.proposalId)
      expect(installed.state).toBe('installed')
      expect(installed.receipt).toMatchObject({
        outcome: 'installed-not-reloaded', ok: false, fileWritten: true, fileDeleted: false,
        available: false, reloaded: false, fileState: 'written',
      })
      expect(installed.receipt?.error).toContain('file written but provider reload failed')
      expect(installed.receipt?.reloadError).toContain('simulated reload failure')
      expect(await readFile(join(temp, 'persona', 'ivy.md'), 'utf8')).toContain('name: Ivy')

      const deletion = await admin.previewDelete({ cardId: 'ivy' })
      admin.approve(deletion.proposalId, { channel: 'settings-ui' })
      const deleted = await admin.install(deletion.proposalId)
      expect(deleted.state).toBe('deleted')
      expect(deleted.receipt).toMatchObject({
        outcome: 'deleted-not-reloaded', ok: false, fileWritten: false, fileDeleted: true,
        available: false, reloaded: false, fileState: 'deleted', currentCardRemoved: true,
        selectedSessions: ['session-a'],
      })
      expect(onEvict).toHaveBeenCalledWith('ivy')
      expect(deleted.receipt?.error).toContain('file deleted, but provider reload failed')
      await expect(stat(join(temp, 'persona', 'ivy.md'))).rejects.toThrow()
    } finally {
      await local.fiber.dispose()
      await rm(temp, { recursive: true, force: true })
    }
  })

  it('expires proposals and refuses digest/session/approval replay after the first install', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'dsh-persona-expiry-'))
    const local = new Context()
    await local.plugin(LocalFileSystem, { cwd: temp })
    try {
      let now = 1_000
      const files = new PersonaCardFileStore(local.fs, { directory: join(temp, 'persona'), maxBytes: 64 * 1024 })
      const admin = new PersonaCardAdmin({
        files,
        maxBytes: () => 64 * 1024,
        onReload: async () => ({ ok: true, cards: ['ivy'], warnings: [], invalid: [] }),
        onEvict: () => {},
        loadedIds: () => ['ivy'],
        selectionUsage: () => ({ activeByConfig: false, selectedSessions: [] }),
        now: () => now,
        ttlMs: 100,
      })
      const expiring = await admin.previewImport({ json: v2({ name: 'Ivy' }) })
      now = 1_200
      expect(() => admin.approve(expiring.proposalId, { channel: 'settings-ui' })).toThrow(/expired/u)
      expect(admin.getProposal(expiring.proposalId).state).toBe('expired')

      const approved = await admin.previewImport({ json: v2({ name: 'Ivy' }) })
      const approvedView = admin.approve(approved.proposalId, { channel: 'settings-ui' })
      expect(approvedView.approval?.digest).toBe(approvedView.digest)
      const installed = await admin.install(approved.proposalId)
      expect(installed.receipt?.ok).toBe(true)
      await expect(admin.install(approved.proposalId)).rejects.toMatchObject({ code: 'PERSONA_PROPOSAL_APPROVAL_CONSUMED' })
      expect(() => admin.reject(approved.proposalId, { channel: 'settings-ui', cancel: true })).toThrow(/no longer be cancelled/u)
    } finally {
      await local.fiber.dispose()
      await rm(temp, { recursive: true, force: true })
    }
  })
})
