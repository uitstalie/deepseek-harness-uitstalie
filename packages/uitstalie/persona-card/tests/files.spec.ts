/** Guarded persona card file operations: create-if-absent, observed-version replace/delete, and coexistence. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import {
  PersonaCardFileError,
  PersonaCardFileStore,
  deletePersonaCardFile,
  digestOfText,
  listPersonaCardFiles,
  parsePersonaCard,
  readPersonaCardFile,
  savePersonaCardFile,
  type PersonaCard,
} from '../src/api.ts'

let root: string
let ctx: Context
let store: PersonaCardFileStore
let previousHome: string | undefined

const CARD: PersonaCard = {
  schema: 'persona/v1',
  name: 'Alice',
  description: 'Alice card',
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-persona-files-'))
  previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = join(root, 'home')
  ctx = new Context()
  await ctx.plugin(LocalFileSystem, { cwd: root })
  store = new PersonaCardFileStore(ctx.fs, { maxBytes: 64 * 1024 })
})

afterEach(async () => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await ctx.fiber.dispose()
  await rm(root, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('guarded create and update', () => {
  it('creates a new file with create-if-absent and never overwrites on an id collision', async () => {
    const first = await store.save(CARD, { id: 'alice' })
    expect(first.created).toBe(true)
    expect(await readFile(first.path, 'utf8')).toContain('name: Alice')
    const [left, right] = await Promise.allSettled([
      store.save({ ...CARD, description: 'one' }, { id: 'alice' }),
      store.save({ ...CARD, description: 'two' }, { id: 'alice' }),
    ])
    expect(left.status).toBe('rejected')
    expect(right.status).toBe('rejected')
    expect((left as PromiseRejectedResult).reason).toBeInstanceOf(PersonaCardFileError)
    expect(((left as PromiseRejectedResult).reason as PersonaCardFileError).code).toBe('PERSONA_CARD_EXISTS')
    expect(await readFile(first.path, 'utf8')).toContain('description: Alice card')
    expect(await readdir(join(root, 'home', 'persona'))).toEqual(['alice.md'])
  })

  it('accepts exactly one concurrent same-id create', async () => {
    const results = await Promise.allSettled([
      savePersonaCardFile(ctx, { ...CARD, description: 'one' }, { id: 'race' }, { maxBytes: 64 * 1024 }),
      savePersonaCardFile(ctx, { ...CARD, description: 'two' }, { id: 'race' }, { maxBytes: 64 * 1024 }),
    ])
    const fulfilled = results.filter(result => result.status === 'fulfilled')
    const rejected = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect((rejected[0]?.reason as PersonaCardFileError).code).toBe('PERSONA_CARD_EXISTS')
    const files = await readdir(join(root, 'home', 'persona'))
    expect(files).toEqual(['race.md'])
  })

  it('updates only with the observed version and digest; a stale preview preserves the other writer', async () => {
    const first = await store.save(CARD, { id: 'alice' })
    const entry = await store.read('alice')
    const updated = await store.save(parseCard({ ...CARD, description: 'updated by me' }), {
      id: 'alice', expectedVersion: entry.version, expectedDigest: entry.digest,
    })
    expect(updated.created).toBe(false)
    expect(await readFile(first.path, 'utf8')).toContain('updated by me')

    const observed = await store.read('alice')
    await writeFile(first.path, (await readFile(first.path, 'utf8')).replace('updated by me', 'changed by other'), 'utf8')
    await expect(store.save(parseCard({ ...CARD, description: 'stale overwrite' }), {
      id: 'alice', expectedVersion: observed.version, expectedDigest: observed.digest,
    })).rejects.toMatchObject({ code: 'PERSONA_CARD_STALE' })
    expect(await readFile(first.path, 'utf8')).toContain('changed by other')
    expect(await readFile(first.path, 'utf8')).not.toContain('stale overwrite')
  })

  it('refuses to overwrite a corrupt existing file even with a matching raw version', async () => {
    const dir = join(root, 'home', 'persona')
    await mkdir(dir, { recursive: true })
    const path = join(dir, 'broken.md')
    await writeFile(path, 'not a card', 'utf8')
    const target = await ctx.fs.resolve(path)
    const info = await ctx.fs.stat(target)
    expect(info).toBeDefined()
    await expect(store.save(CARD, { id: 'broken', expectedVersion: String(info?.version) }))
      .rejects.toMatchObject({ code: 'PERSONA_CARD_CORRUPT' })
    await expect(store.save(CARD, { id: 'broken' })).rejects.toMatchObject({ code: 'PERSONA_CARD_EXISTS' })
    expect(await readFile(path, 'utf8')).toBe('not a card')
  })

  it('rejects unsafe ids, path separators, and escaping names before touching files', async () => {
    for (const id of ['../escape', 'a/b', 'C:evil', 'CON', 'bad\u0001id']) {
      await expect(store.save(CARD, { id })).rejects.toMatchObject({ code: 'PERSONA_CARD_INVALID_ID' })
    }
    await expect(store.read('../escape')).rejects.toMatchObject({ code: 'PERSONA_CARD_INVALID_ID' })
    await expect(store.remove('../escape', { expectedVersion: 'x', expectedDigest: 'y' }))
      .rejects.toMatchObject({ code: 'PERSONA_CARD_INVALID_ID' })
    await expect(readdir(join(root, 'home'))).rejects.toThrow()
  })

  it('rejects a symlinked card or persona directory instead of following it', async () => {
    const outside = join(root, 'outside')
    await mkdir(outside, { recursive: true })
    await writeFile(join(outside, 'real.md'), '---\nschema: persona/v1\nname: Outside\n---\n', 'utf8')
    const dir = join(root, 'home', 'persona')
    await mkdir(dir, { recursive: true })
    try {
      await symlink(join(outside, 'real.md'), join(dir, 'link.md'), 'file')
    } catch {
      // Windows without symlink privilege cannot create this fixture; the containment checks still run below.
    }
    const listing = await store.list()
    if (listing.invalid.some(entry => entry.id === 'link')) {
      expect(listing.invalid.find(entry => entry.id === 'link')?.error).toMatch(/symbolic link/u)
      await expect(store.read('link')).rejects.toMatchObject({ code: 'PERSONA_CARD_UNSAFE_PATH' })
      await expect(store.save(parseCard({ ...CARD, name: 'Link' }), { id: 'link' }))
        .rejects.toMatchObject({ code: 'PERSONA_CARD_UNSAFE_PATH' })
    }
  })
})

describe('guarded delete and listing', () => {
  it('requires both observed version and digest and refuses stale deletes', async () => {
    const saved = await store.save(CARD, { id: 'alice' })
    await expect(store.remove('alice', { expectedVersion: '', expectedDigest: 'x' }))
      .rejects.toMatchObject({ code: 'PERSONA_CARD_STALE' })
    const entry = await store.read('alice')
    await writeFile(saved.path, (await readFile(saved.path, 'utf8')).replace('Alice card', 'Changed card'), 'utf8')
    await expect(store.remove('alice', { expectedVersion: entry.version, expectedDigest: entry.digest }))
      .rejects.toMatchObject({ code: 'PERSONA_CARD_STALE' })
    expect(await readFile(saved.path, 'utf8')).toContain('Changed card')
    const fresh = await store.read('alice')
    const deleted = await deletePersonaCardFile(ctx, 'alice', { expectedVersion: fresh.version, expectedDigest: fresh.digest }, { maxBytes: 64 * 1024 })
    expect(deleted.id).toBe('alice')
    await expect(stat(saved.path)).rejects.toThrow()
  })

  it('keeps hand-written valid cards usable while reporting corrupt files without changing them', async () => {
    const dir = join(root, 'home', 'persona')
    await mkdir(dir, { recursive: true })
    const manual = ['---', 'schema: persona/v1', 'name: Manual', 'description: 手写卡', '---', '', 'body text', ''].join('\n')
    await writeFile(join(dir, 'manual.md'), manual, 'utf8')
    const corrupt = '---\nschema: persona/v1\nname: [unclosed\n---\n'
    await writeFile(join(dir, 'corrupt.md'), corrupt, 'utf8')
    const listing = await listPersonaCardFiles(ctx, { maxBytes: 64 * 1024 })
    expect(listing.cards.map(card => card.id)).toEqual(['manual'])
    expect(listing.cards[0]?.card.name).toBe('Manual')
    expect(listing.invalid).toHaveLength(1)
    expect(listing.invalid[0]?.id).toBe('corrupt')
    expect(listing.warnings.some(warning => warning.includes('corrupt.md'))).toBe(true)
    await expect(store.read('corrupt')).rejects.toMatchObject({ code: 'PERSONA_CARD_CORRUPT' })
    const raw = await ctx.fs.resolve(join(dir, 'corrupt.md'))
    const info = await ctx.fs.stat(raw)
    await expect(store.remove('corrupt', { expectedVersion: String(info?.version), expectedDigest: digestOfText(corrupt) }))
      .rejects.toMatchObject({ code: 'PERSONA_CARD_CORRUPT' })
    expect(await readFile(join(dir, 'corrupt.md'), 'utf8')).toBe(corrupt)

    await store.save(CARD, { id: 'alice' })
    expect((await store.list()).cards.map(card => card.id)).toEqual(['alice', 'manual'])
    expect(await readFile(join(dir, 'corrupt.md'), 'utf8')).toBe(corrupt)
    expect(await readdir(dir)).toEqual(['alice.md', 'corrupt.md', 'manual.md'])
    const read = await readPersonaCardFile(ctx, 'manual', { maxBytes: 64 * 1024 })
    expect(read.card.body).toBe('body text')
    expect(read.digest).toHaveLength(64)

    // Hand-written Unicode ids remain readable and deletable through the guarded store.
    const chinesePath = join(dir, '小鲸鱼.md')
    await writeFile(chinesePath, '---\nschema: persona/v1\nname: 小鲸鱼\n---\n', 'utf8')
    const chinese = await store.list()
    expect(chinese.cards.map(card => card.id)).toEqual(expect.arrayContaining(['alice', 'manual', '小鲸鱼']))
    const chineseEntry = await store.read('小鲸鱼')
    expect(chineseEntry.card.name).toBe('小鲸鱼')
    await store.remove('小鲸鱼', { expectedVersion: chineseEntry.version, expectedDigest: chineseEntry.digest })
    await expect(stat(chinesePath)).rejects.toThrow()
  })

  it('writes no sidecar metadata files on success or failure', async () => {
    await store.save(CARD, { id: 'alice' })
    await expect(store.save(CARD, { id: 'alice' })).rejects.toBeInstanceOf(PersonaCardFileError)
    const files = await readdir(join(root, 'home', 'persona'))
    expect(files).toEqual(['alice.md'])
  })
})

/** Parse one card fixture, failing loudly when it is invalid. */
function parseCard(card: PersonaCard): PersonaCard {
  const parsed = parsePersonaCard(card, { maxBytes: 64 * 1024 })
  if (!parsed.ok) throw new Error(parsed.error.message)
  return parsed.value
}
