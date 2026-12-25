import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BundledPluginError, ensureDefaultBundledPlugins, type BundledPluginRecord } from '../src/index.ts'

const state = vi.hoisted(() => ({ backingRoot: '' }))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  const redirect = (path: unknown): unknown => {
    if (typeof path !== 'string' || state.backingRoot === '') return path
    const normalized = path.replaceAll('\\', '/')
    const marker = '/app.asar/'
    const index = normalized.indexOf(marker)
    if (index === -1) return path
    return `${state.backingRoot}/${normalized.slice(index + marker.length)}`
  }
  return {
    ...actual,
    existsSync: (path: Parameters<typeof actual.existsSync>[0]) =>
      actual.existsSync(redirect(path) as Parameters<typeof actual.existsSync>[0]),
    readFileSync: ((...args: Parameters<typeof actual.readFileSync>) => {
      const [path, ...rest] = args
      return actual.readFileSync(redirect(path) as Parameters<typeof actual.readFileSync>[0], ...rest)
    }) as typeof actual.readFileSync,
    lstatSync: ((...args: Parameters<typeof actual.lstatSync>) => {
      const [path, ...rest] = args
      return actual.lstatSync(redirect(path) as Parameters<typeof actual.lstatSync>[0], ...rest)
    }) as typeof actual.lstatSync,
    realpathSync: ((...args: Parameters<typeof actual.realpathSync>) => {
      const [path, ...rest] = args
      return actual.realpathSync(redirect(path) as Parameters<typeof actual.realpathSync>[0], ...rest)
    }) as typeof actual.realpathSync,
  }
})

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  return { ...actual, spawnSync: vi.fn(actual.spawnSync) }
})

const roots: string[] = []
beforeEach(() => {
  vi.mocked(spawnSync).mockClear()
  state.backingRoot = ''
})
afterEach(() => {
  state.backingRoot = ''
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
const tmp = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-bundled-plugins-asar-'))
  roots.push(root)
  return root
}

const CORE_BUNDLE = '@deepseek-ai/dsh-uitstalie-fwk-core'
const TOKEN_BUNDLE = '@deepseek-ai/dsh-uitstalie-token-calculator'
const VERSION = '0.3.0-rc.4'

function tarInvocations(): string[][] {
  return vi.mocked(spawnSync).mock.calls
    .filter(call => call[0] === 'tar')
    .map(call => Array.from(call[1] as readonly string[]))
}

function buildTarball(sourceRoot: string, name: string, file: string, requires?: readonly string[]): {
  readonly record: BundledPluginRecord
  readonly body: Buffer
} {
  const source = join(sourceRoot, `source-${file.replaceAll('.', '-')}`)
  mkdirSync(join(source, 'package'), { recursive: true })
  writeFileSync(join(source, 'package', 'package.json'), JSON.stringify({
    name, version: VERSION,
    dsh: { bundle: { patch: './cordis.patch.yml', ...requires === undefined ? {} : { requires: [...requires] } } },
  }))
  writeFileSync(join(source, 'package', 'cordis.patch.yml'), '[]\n')
  writeFileSync(join(source, 'package', 'index.js'), `export const packageName = ${JSON.stringify(name)}\n`)
  const built = join(sourceRoot, file)
  execFileSync('tar', ['-czf', built, '-C', source, 'package'])
  const body = readFileSync(built)
  return {
    body,
    record: {
      name, version: VERSION, file, bytes: body.byteLength,
      integrity: `sha512-${createHash('sha512').update(body).digest('base64')}`,
    },
  }
}

/** Stage a packaged layout where every installation path lies below a virtual `app.asar` file. */
function writeAsarInstall(root: string, entries: readonly { readonly record: BundledPluginRecord; readonly body: Buffer }[]): string {
  const resources = join(root, 'resources')
  const backing = join(resources, 'app.asar.d')
  state.backingRoot = backing
  const packageDir = join(backing, 'dsh')
  mkdirSync(join(packageDir, 'plugin-packages'), { recursive: true })
  writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: VERSION }))
  for (const entry of entries) writeFileSync(join(packageDir, 'plugin-packages', entry.record.file), entry.body)
  writeFileSync(join(packageDir, 'plugin-packages', 'bundled-plugins.json'), `${JSON.stringify({
    schemaVersion: 1, plugins: entries.map(entry => entry.record),
  })}\n`)
  return join(resources, 'app.asar', 'dsh', 'package.json')
}

function writeProfile(root: string, profileName: string): string {
  const dir = join(root, 'profiles', profileName)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify({
    name: `dsh-profile-${profileName}`, private: true, dependencies: {},
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } },
  }, undefined, 2)}\n`)
  return dir
}

describe('bundled plugins below an app.asar virtual path', () => {
  it('reads requires and copies verified bytes through Electron-compatible fs, then extracts only the real profile copy', () => {
    const root = tmp()
    const sources = join(root, 'sources')
    mkdirSync(sources, { recursive: true })
    const core = buildTarball(sources, CORE_BUNDLE, 'core-asar.tgz')
    const token = buildTarball(sources, TOKEN_BUNDLE, 'token-asar.tgz', [CORE_BUNDLE])
    const anchor = writeAsarInstall(root, [core, token])
    const profileDir = writeProfile(root, 'web')
    vi.mocked(spawnSync).mockClear()
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir, installAnchor: anchor }))
      .toEqual([CORE_BUNDLE, TOKEN_BUNDLE])
    for (const name of [CORE_BUNDLE, TOKEN_BUNDLE]) {
      const installed = JSON.parse(readFileSync(join(profileDir, 'node_modules', ...name.split('/'), 'package.json'), 'utf8')) as { version: string }
      expect(installed.version).toBe(VERSION)
    }
    const invocations = tarInvocations()
    expect(invocations).toHaveLength(2)
    for (const args of invocations) {
      expect(args[0]).toBe('-xzf')
      expect(args[1]).toMatch(new RegExp(`^${join(profileDir, 'plugin-packages').replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}`))
      expect(args[2]).toBe('-C')
      expect(args.join('\n')).not.toContain('app.asar')
      expect(args.join('\n')).not.toContain('node_modules')
    }
    expect(invocations.some(args => args[0] === '-xOzf')).toBe(false)
    expect(vi.mocked(spawnSync).mock.calls.every(call => !call[0].includes('app.asar'))).toBe(true)
    expect(existsSync(join(profileDir, 'plugin-packages', 'core-asar.tgz'))).toBe(true)
    expect(existsSync(join(profileDir, 'plugin-packages', 'token-asar.tgz'))).toBe(true)

    vi.mocked(spawnSync).mockClear()
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir, installAnchor: anchor })).toEqual([])
    expect(tarInvocations()).toEqual([])
  })

  it('fails explicitly when app.asar bytes are corrupt without passing the virtual path to tar', () => {
    const root = tmp()
    const sources = join(root, 'sources')
    mkdirSync(sources, { recursive: true })
    const valid = buildTarball(sources, CORE_BUNDLE, 'corrupt-asar.tgz')
    const corrupt = Buffer.from('corrupted tarball bytes')
    const record: BundledPluginRecord = {
      ...valid.record,
      bytes: corrupt.byteLength,
      integrity: `sha512-${createHash('sha512').update(corrupt).digest('base64')}`,
    }
    const anchor = writeAsarInstall(root, [{ record, body: corrupt }])
    const profileDir = writeProfile(root, 'web')
    const before = readFileSync(join(profileDir, 'package.json'), 'utf8')
    vi.mocked(spawnSync).mockClear()
    expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir, installAnchor: anchor }))
      .toThrow(BundledPluginError)
    expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir, installAnchor: anchor }))
      .toThrow(/cannot read package\.json from corrupt-asar\.tgz/)
    expect(tarInvocations()).toEqual([])
    expect(readFileSync(join(profileDir, 'package.json'), 'utf8')).toBe(before)
  })
})
