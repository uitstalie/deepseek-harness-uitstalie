import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_BUNDLED_PLUGINS, BundledPluginError, bundledPluginTarget, ensureDefaultBundledPlugins, measureCleanupPath,
  parseBundledPluginSet, parseBundleCleanupEntries, parseBundleExternalCleanupEntries, readBundledPluginArtifacts, resolveCleanupPaths,
  verifyBundledPluginTarball, type BundledPluginRecord,
} from '../src/index.ts'

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  return { ...actual, spawnSync: vi.fn(actual.spawnSync) }
})

const roots: string[] = []
beforeEach(() => {
  vi.mocked(spawnSync).mockClear()
})
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
const tmp = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-bundled-plugins-'))
  roots.push(root)
  return root
}

const BUNDLE = '@deepseek-ai/dsh-uitstalie-models'
const CORE_BUNDLE = '@deepseek-ai/dsh-uitstalie-fwk-core'
const TOKEN_BUNDLE = '@deepseek-ai/dsh-uitstalie-token-calculator'
const HOME_BUNDLE = '@deepseek-ai/dsh-uitstalie-home-backup'
const MEMORY_BUNDLE = '@deepseek-ai/dsh-uitstalie-memory'
const PERSONALITY_BUNDLE = '@deepseek-ai/dsh-uitstalie-personality'
const WRITING_BUNDLE = '@deepseek-ai/dsh-uitstalie-writing-lint'
const WORKSPACE_BUNDLE = '@deepseek-ai/dsh-uitstalie-workspace'
const DEFAULT_BUNDLES = [
  CORE_BUNDLE, BUNDLE, TOKEN_BUNDLE, HOME_BUNDLE, MEMORY_BUNDLE, PERSONALITY_BUNDLE, WRITING_BUNDLE, WORKSPACE_BUNDLE,
] as const
const BUNDLE_REQUIREMENTS: Readonly<Record<string, readonly string[]>> = {
  [BUNDLE]: [CORE_BUNDLE],
  [TOKEN_BUNDLE]: [CORE_BUNDLE],
  [HOME_BUNDLE]: [CORE_BUNDLE],
  [MEMORY_BUNDLE]: [CORE_BUNDLE],
  [PERSONALITY_BUNDLE]: [CORE_BUNDLE],
  [WRITING_BUNDLE]: [CORE_BUNDLE],
  [WORKSPACE_BUNDLE]: [CORE_BUNDLE],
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

function writeWorkspaceBundle(root: string, version: string): string {
  const dir = join(root, 'packages', 'uitstalie', 'models')
  mkdirSync(join(dir, 'locale'), { recursive: true })
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-root' }))
  mkdirSync(join(root, 'apps', 'cli'), { recursive: true })
  writeFileSync(join(root, 'apps', 'cli', 'package.json'), JSON.stringify({
    name: '@deepseek-ai/dsh', version: '0.3.0-rc.4', dependencies: { '@deepseek-ai/dsh-app-boot': 'workspace:*' },
  }))
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: BUNDLE, version, icon: './icon.svg',
    dsh: { bundle: { patch: './cordis.patch.yml', requires: [CORE_BUNDLE] } },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '[]\n')
  writeFileSync(join(dir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  writeFileSync(join(dir, 'locale', 'en.json'), JSON.stringify({ meta: { title: 'FWK models', description: 'Models catalog' } }))
  return join(root, 'apps', 'cli', 'package.json')
}

/** Write only the installation anchor and root manifest, offering no bundle artifacts yet. */
function writeBareAnchor(root: string): string {
  mkdirSync(join(root, 'apps', 'cli'), { recursive: true })
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-root' }))
  writeFileSync(join(root, 'apps', 'cli', 'package.json'), JSON.stringify({
    name: '@deepseek-ai/dsh', version: '0.3.0-rc.4', dependencies: { '@deepseek-ai/dsh-app-boot': 'workspace:*' },
  }))
  return join(root, 'apps', 'cli', 'package.json')
}

function writeCoreWorkspaceBundle(root: string, version: string): void {
  const dir = join(root, 'packages', 'uitstalie', 'fwk-core')
  mkdirSync(join(dir, 'locale'), { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: CORE_BUNDLE, version, icon: './icon.svg', dsh: { bundle: { patch: './cordis.patch.yml' } },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '[]\n')
  writeFileSync(join(dir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  writeFileSync(join(dir, 'locale', 'en.json'), JSON.stringify({ meta: { title: 'FWK core', description: 'FWK core bundle' } }))
}

function writeTokenWorkspaceBundle(root: string, version: string): void {
  const dir = join(root, 'packages', 'uitstalie', 'token-calculator-bundle')
  mkdirSync(join(dir, 'locale'), { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: TOKEN_BUNDLE, version, icon: './icon.svg',
    dsh: { bundle: { patch: './cordis.patch.yml', requires: [CORE_BUNDLE] } },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '[]\n')
  writeFileSync(join(dir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  writeFileSync(join(dir, 'locale', 'en.json'), JSON.stringify({ meta: { title: 'Token calculator', description: 'Token calculator bundle' } }))
}

function writeHomeWorkspaceBundle(root: string, version: string): void {
  const dir = join(root, 'packages', 'uitstalie', 'home-backup-bundle')
  mkdirSync(join(dir, 'locale'), { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: HOME_BUNDLE, version, icon: './icon.svg',
    dsh: {
      bundle: {
        patch: './cordis.patch.yml',
        requires: [CORE_BUNDLE],
        externalCleanup: [{
          id: 'backup-snapshots', rowId: 'home-backup', field: 'destination', defaultDirectory: 'dsh-backups',
          entryPrefix: 'snapshot-', entryManifest: 'manifest.json', title: { en: 'Home-backup snapshots' },
        }],
      },
    },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '[]\n')
  writeFileSync(join(dir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  writeFileSync(join(dir, 'locale', 'en.json'), JSON.stringify({ meta: { title: 'Home backup', description: 'Home backup bundle' } }))
}

function writeMemoryWorkspaceBundle(root: string, version: string): void {
  const dir = join(root, 'packages', 'uitstalie', 'memory-bundle')
  mkdirSync(join(dir, 'locale'), { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: MEMORY_BUNDLE, version, icon: './icon.svg',
    dsh: {
      bundle: {
        patch: './cordis.patch.yml',
        requires: [CORE_BUNDLE],
        cleanup: [{ id: 'memory-data', path: 'memory', kind: 'directory', title: { en: 'Global memory store' } }],
      },
    },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '[]\n')
  writeFileSync(join(dir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  writeFileSync(join(dir, 'locale', 'en.json'), JSON.stringify({ meta: { title: 'Memory', description: 'Memory bundle' } }))
}

function writePersonalityWorkspaceBundle(root: string, version: string): void {
  const dir = join(root, 'packages', 'uitstalie', 'personality-bundle')
  mkdirSync(join(dir, 'locale'), { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: PERSONALITY_BUNDLE, version, icon: './icon.svg',
    dsh: {
      bundle: {
        patch: './cordis.patch.yml',
        requires: [CORE_BUNDLE],
        cleanup: [
          { id: 'personality-data', path: 'personality', kind: 'directory', title: { en: 'Global personality data' } },
          { id: 'persona-cards', path: 'persona', kind: 'directory', title: { en: 'Role-play persona cards' } },
        ],
      },
    },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '[]\n')
  writeFileSync(join(dir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  writeFileSync(join(dir, 'locale', 'en.json'), JSON.stringify({ meta: { title: 'Personality', description: 'Personality bundle' } }))
}

function writeWritingWorkspaceBundle(root: string, version: string): void {
  const dir = join(root, 'packages', 'uitstalie', 'writing-lint-bundle')
  mkdirSync(join(dir, 'locale'), { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: WRITING_BUNDLE, version, icon: './icon.svg',
    dsh: { bundle: { patch: './cordis.patch.yml', requires: [CORE_BUNDLE] } },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '[]\n')
  writeFileSync(join(dir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  writeFileSync(join(dir, 'locale', 'en.json'), JSON.stringify({ meta: { title: 'Writing lint', description: 'Writing lint bundle' } }))
}

function writeWorkspaceWorkspaceBundle(root: string, version: string): void {
  const dir = join(root, 'packages', 'uitstalie', 'workspace-bundle')
  mkdirSync(join(dir, 'locale'), { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: WORKSPACE_BUNDLE, version, icon: './icon.svg',
    dsh: { bundle: { patch: './cordis.patch.yml', requires: [CORE_BUNDLE] } },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '[]\n')
  writeFileSync(join(dir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  writeFileSync(join(dir, 'locale', 'en.json'), JSON.stringify({ meta: { title: 'Workspace', description: 'Workspace bundle' } }))
}

function makeTarball(
  root: string,
  name: string,
  version: string,
  options: { readonly file?: string; readonly requires?: readonly string[]; readonly manifest?: unknown } = {},
): { path: string; record: BundledPluginRecord } {
  const source = join(root, `tarball-source-${name.replaceAll('/', '_').replace('@', '')}`)
  mkdirSync(join(source, 'package'), { recursive: true })
  const manifest = options.manifest ?? {
    name, version,
    dsh: { bundle: { patch: './cordis.patch.yml', ...options.requires === undefined ? {} : { requires: [...options.requires] } } },
  }
  writeFileSync(join(source, 'package', 'package.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest))
  writeFileSync(join(source, 'package', 'cordis.patch.yml'), '[]\n')
  writeFileSync(join(source, 'package', 'index.js'), `export const packageName = ${JSON.stringify(name)}\n`)
  mkdirSync(join(source, 'package', 'lib'), { recursive: true })
  writeFileSync(join(source, 'package', 'lib', 'nested.js'), `export const version = ${JSON.stringify(version)}\n`)
  const file = options.file ?? 'dsh-uitstalie-models-test.tgz'
  const path = join(root, file)
  execFileSync('tar', ['-czf', path, '-C', source, 'package'])
  const body = readFileSync(path)
  return {
    path,
    record: { name, version, file, bytes: body.byteLength, integrity: `sha512-${createHash('sha512').update(body).digest('base64')}` },
  }
}

function writePackagedInstall(root: string, version = '0.3.0-rc.4'): { anchor: string; tarball: ReturnType<typeof makeTarball> } {
  const packageDir = join(root, 'node_modules', '@deepseek-ai', 'dsh')
  mkdirSync(join(packageDir, 'plugin-packages'), { recursive: true })
  writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version }))
  const tarball = makeTarball(root, BUNDLE, version)
  const coreTarball = makeTarball(root, CORE_BUNDLE, version, { file: 'dsh-uitstalie-fwk-core-test.tgz' })
  writeFileSync(join(packageDir, 'plugin-packages', tarball.record.file), readFileSync(tarball.path))
  writeFileSync(join(packageDir, 'plugin-packages', coreTarball.record.file), readFileSync(coreTarball.path))
  writeFileSync(join(packageDir, 'plugin-packages', 'bundled-plugins.json'), `${JSON.stringify({
    schemaVersion: 1, plugins: [
      { ...coreTarball.record, meta: { title: { en: 'FWK core' }, description: { en: 'FWK core bundle' }, icon: 'data:image/svg+xml;base64,PHN2Zy8+' } },
      { ...tarball.record, meta: { title: { en: 'FWK models' }, description: { en: 'Models catalog' }, icon: 'data:image/svg+xml;base64,PHN2Zy8+' } },
    ],
  })}\n`)
  return { anchor: join(packageDir, 'package.json'), tarball }
}

function writePackagedDefaults(root: string, version = '0.3.0-rc.4'): { anchor: string; tarballs: ReturnType<typeof makeTarball>[] } {
  const packageDir = join(root, 'node_modules', '@deepseek-ai', 'dsh')
  mkdirSync(join(packageDir, 'plugin-packages'), { recursive: true })
  writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version }))
  const tarballs = DEFAULT_BUNDLES.map((name) => {
    const slug = name.slice('@deepseek-ai/'.length)
    const requires = BUNDLE_REQUIREMENTS[name]
    return makeTarball(root, name, version, {
      file: `${slug}-${version}.tgz`,
      ...requires === undefined ? {} : { requires },
    })
  })
  for (const tarball of tarballs) writeFileSync(join(packageDir, 'plugin-packages', tarball.record.file), readFileSync(tarball.path))
  writeFileSync(join(packageDir, 'plugin-packages', 'bundled-plugins.json'), `${JSON.stringify({
    schemaVersion: 1,
    plugins: tarballs.map(tarball => ({
      ...tarball.record,
      meta: {
        title: { en: tarball.record.name }, description: { en: 'Bundled plugin' },
        icon: 'data:image/svg+xml;base64,PHN2Zy8+',
      },
    })),
  })}\n`)
  return { anchor: join(packageDir, 'package.json'), tarballs }
}

function packagedRecord(name: string, version: string, file: string, body: Buffer): BundledPluginRecord {
  return {
    name, version, file, bytes: body.byteLength,
    integrity: `sha512-${createHash('sha512').update(body).digest('base64')}`,
  }
}

/** Stage descriptor and tarball bytes under the packaged `node_modules/@deepseek-ai/dsh` layout. */
function writePackagedEntries(
  root: string,
  entries: readonly { readonly record: BundledPluginRecord; readonly body: Buffer }[],
  version = '0.3.0-rc.4',
): string {
  const packageDir = join(root, 'node_modules', '@deepseek-ai', 'dsh')
  mkdirSync(join(packageDir, 'plugin-packages'), { recursive: true })
  writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version }))
  for (const entry of entries) writeFileSync(join(packageDir, 'plugin-packages', entry.record.file), entry.body)
  writeFileSync(join(packageDir, 'plugin-packages', 'bundled-plugins.json'), `${JSON.stringify({
    schemaVersion: 1, plugins: entries.map(entry => entry.record),
  })}\n`)
  return join(packageDir, 'package.json')
}

function tarHeader(name: string, size: number, type = '0', linkname = ''): Buffer {
  const header = Buffer.alloc(512)
  header.write(name, 0, 100, 'utf8')
  header.write('0000644\0', 100, 8, 'ascii')
  header.write('0000000\0', 108, 8, 'ascii')
  header.write('0000000\0', 116, 8, 'ascii')
  header.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii')
  header.write('00000000000\0', 136, 12, 'ascii')
  for (let index = 148; index < 156; index += 1) header[index] = 0x20
  header.write(type, 156, 1, 'ascii')
  header.write(linkname, 157, 100, 'utf8')
  header.write('ustar\0', 257, 6, 'ascii')
  header.write('00', 263, 2, 'ascii')
  let sum = 0
  for (const byte of header) sum += byte
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii')
  return header
}

/** Build a gzip tar archive from explicit entries, including entries tar itself would reject. */
interface RawTarEntry {
  readonly name: string
  readonly content?: string
  readonly type?: string
  readonly linkname?: string
}

function rawTarGz(entries: readonly RawTarEntry[]): Buffer {
  const parts: Buffer[] = []
  for (const entry of entries) {
    const content = Buffer.from(entry.content ?? '')
    parts.push(tarHeader(entry.name, content.length, entry.type, entry.linkname))
    if (content.length > 0) {
      parts.push(content)
      const padding = (512 - (content.length % 512)) % 512
      if (padding > 0) parts.push(Buffer.alloc(padding))
    }
  }
  parts.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(parts))
}

/** Tar invocations issued through the production `spawnSync` call site. */
function tarInvocations(): string[][] {
  return vi.mocked(spawnSync).mock.calls
    .filter(call => call[0] === 'tar')
    .map(call => Array.from(call[1] as readonly string[]))
}

function extractionInvocations(): string[][] {
  return tarInvocations().filter(args => args[0] === '-xzf')
}

function packageDir(profileDir: string, name: string): string {
  return join(profileDir, 'node_modules', ...name.split('/'))
}

describe('bundled plugin descriptor', () => {
  it('validates records and rejects duplicate names', () => {
    const record = { name: BUNDLE, version: '1.0.0', file: 'a.tgz', bytes: 1, integrity: 'sha512-AA==' }
    expect(parseBundledPluginSet({ schemaVersion: 1, plugins: [record] }).plugins).toEqual([record])
    expect(() => parseBundledPluginSet({ schemaVersion: 1, plugins: [record, record] })).toThrow(BundledPluginError)
    expect(() => parseBundledPluginSet({ schemaVersion: 2, plugins: [] })).toThrow(/invalid descriptor/)
  })

  it('verifies bytes and sha512 integrity and reports a corrupt tarball', () => {
    const root = tmp()
    const tarball = makeTarball(root, BUNDLE, '1.0.0')
    expect(() => verifyBundledPluginTarball(tarball.record, root)).not.toThrow()
    expect(() => verifyBundledPluginTarball({ ...tarball.record, bytes: 1 }, root)).toThrow(/integrity check failed/)
    expect(() => verifyBundledPluginTarball({ ...tarball.record, file: 'missing.tgz' }, root)).toThrow(/missing tarball/)
  })
})

describe('workspace bundle dependency parity', () => {
  it('declares fwk-core first for Web/Desktop and requires it from every other self-developed bundle', () => {
    const workspaceRoot = resolve(import.meta.dirname, '../../../..')
    const directories: Readonly<Record<string, string>> = {
      '@deepseek-ai/dsh-uitstalie-models': 'models',
      '@deepseek-ai/dsh-uitstalie-token-calculator': 'token-calculator-bundle',
      '@deepseek-ai/dsh-uitstalie-home-backup': 'home-backup-bundle',
      '@deepseek-ai/dsh-uitstalie-memory': 'memory-bundle',
      '@deepseek-ai/dsh-uitstalie-personality': 'personality-bundle',
      '@deepseek-ai/dsh-uitstalie-writing-lint': 'writing-lint-bundle',
      '@deepseek-ai/dsh-uitstalie-workspace': 'workspace-bundle',
    }
    for (const profile of ['web', 'desktop']) {
      expect(DEFAULT_BUNDLED_PLUGINS[profile]?.[0]).toBe(CORE_BUNDLE)
      expect(DEFAULT_BUNDLED_PLUGINS[profile]).toHaveLength(8)
    }
    for (const [name, directory] of Object.entries(directories)) {
      const manifest = JSON.parse(readFileSync(join(workspaceRoot, 'packages', 'uitstalie', directory, 'package.json'), 'utf8')) as {
        dsh?: { bundle?: { requires?: readonly string[] } }
      }
      expect(manifest.dsh?.bundle?.requires, name).toEqual([CORE_BUNDLE])
    }
    const core = JSON.parse(readFileSync(join(workspaceRoot, 'packages', 'uitstalie', 'fwk-core', 'package.json'), 'utf8')) as {
      dsh?: { bundle?: { requires?: readonly string[] } }
    }
    expect(core.dsh?.bundle?.requires).toBeUndefined()
  })
})

describe('default Web/Desktop profile installation', () => {
  it('installs all eight Web/Desktop default bundles in dependency order and migrates existing profiles without duplicates', () => {
    const root = tmp()
    const anchor = writeWorkspaceBundle(root, '0.3.0-rc.4')
    writeCoreWorkspaceBundle(root, '0.3.0-rc.4')
    writeTokenWorkspaceBundle(root, '0.3.0-rc.4')
    writeHomeWorkspaceBundle(root, '0.3.0-rc.4')
    writeMemoryWorkspaceBundle(root, '0.3.0-rc.4')
    writePersonalityWorkspaceBundle(root, '0.3.0-rc.4')
    writeWritingWorkspaceBundle(root, '0.3.0-rc.4')
    writeWorkspaceWorkspaceBundle(root, '0.3.0-rc.4')
    const dir = writeProfile(root, 'web')
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
      .toEqual([CORE_BUNDLE, BUNDLE, TOKEN_BUNDLE, HOME_BUNDLE, MEMORY_BUNDLE, PERSONALITY_BUNDLE, WRITING_BUNDLE, WORKSPACE_BUNDLE])
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    expect(manifest.dsh.profile.bundles.filter(name => name === BUNDLE)).toHaveLength(1)
    expect(manifest.dsh.profile.bundles.filter(name => name === CORE_BUNDLE)).toHaveLength(1)
    expect(manifest.dsh.profile.bundles.filter(name => name === TOKEN_BUNDLE)).toHaveLength(1)
    expect(manifest.dsh.profile.bundles.filter(name => name === HOME_BUNDLE)).toHaveLength(1)
    expect(manifest.dsh.profile.bundles.filter(name => name === MEMORY_BUNDLE)).toHaveLength(1)
    expect(manifest.dsh.profile.bundles.filter(name => name === PERSONALITY_BUNDLE)).toHaveLength(1)
    expect(manifest.dsh.profile.bundles.filter(name => name === WRITING_BUNDLE)).toHaveLength(1)
    expect(manifest.dsh.profile.bundles.filter(name => name === WORKSPACE_BUNDLE)).toHaveLength(1)
    expect(manifest.dsh.profile.bundles.indexOf(CORE_BUNDLE)).toBeLessThan(manifest.dsh.profile.bundles.indexOf(TOKEN_BUNDLE))
    expect(manifest.dsh.profile.bundles.indexOf(TOKEN_BUNDLE)).toBeLessThan(manifest.dsh.profile.bundles.indexOf(HOME_BUNDLE))
    expect(manifest.dsh.profile.bundles.indexOf(CORE_BUNDLE)).toBeLessThan(manifest.dsh.profile.bundles.indexOf(MEMORY_BUNDLE))
    expect(manifest.dsh.profile.bundles.indexOf(HOME_BUNDLE)).toBeLessThan(manifest.dsh.profile.bundles.indexOf(MEMORY_BUNDLE))
    expect(manifest.dsh.profile.bundles.indexOf(CORE_BUNDLE)).toBeLessThan(manifest.dsh.profile.bundles.indexOf(PERSONALITY_BUNDLE))
    expect(manifest.dsh.profile.bundles.indexOf(MEMORY_BUNDLE)).toBeLessThan(manifest.dsh.profile.bundles.indexOf(PERSONALITY_BUNDLE))
    expect(manifest.dsh.profile.bundles.indexOf(PERSONALITY_BUNDLE)).toBeLessThan(manifest.dsh.profile.bundles.indexOf(WRITING_BUNDLE))
    expect(manifest.dsh.profile.bundles.indexOf(CORE_BUNDLE)).toBeLessThan(manifest.dsh.profile.bundles.indexOf(WORKSPACE_BUNDLE))
    expect(manifest.dependencies[CORE_BUNDLE]).toMatch(/^link:/)
    expect(manifest.dependencies[TOKEN_BUNDLE]).toMatch(/^link:/)
    expect(manifest.dependencies[HOME_BUNDLE]).toMatch(/^link:/)
    expect(manifest.dependencies[MEMORY_BUNDLE]).toMatch(/^link:/)
    expect(manifest.dependencies[PERSONALITY_BUNDLE]).toMatch(/^link:/)
    expect(manifest.dependencies[WRITING_BUNDLE]).toMatch(/^link:/)
    expect(manifest.dependencies[WORKSPACE_BUNDLE]).toMatch(/^link:/)
    expect(existsSync(join(dir, 'node_modules', ...CORE_BUNDLE.split('/'), 'package.json'))).toBe(true)
    expect(existsSync(join(dir, 'node_modules', ...TOKEN_BUNDLE.split('/'), 'package.json'))).toBe(true)
    expect(existsSync(join(dir, 'node_modules', ...HOME_BUNDLE.split('/'), 'package.json'))).toBe(true)
    expect(existsSync(join(dir, 'node_modules', ...MEMORY_BUNDLE.split('/'), 'package.json'))).toBe(true)
    expect(existsSync(join(dir, 'node_modules', ...PERSONALITY_BUNDLE.split('/'), 'package.json'))).toBe(true)
    expect(existsSync(join(dir, 'node_modules', ...WRITING_BUNDLE.split('/'), 'package.json'))).toBe(true)
    expect(existsSync(join(dir, 'node_modules', ...WORKSPACE_BUNDLE.split('/'), 'package.json'))).toBe(true)
    const desktop = writeProfile(root, 'desktop')
    expect(ensureDefaultBundledPlugins({ profileName: 'desktop', profileDir: desktop, installAnchor: anchor }))
      .toEqual([CORE_BUNDLE, BUNDLE, TOKEN_BUNDLE, HOME_BUNDLE, MEMORY_BUNDLE, PERSONALITY_BUNDLE, WRITING_BUNDLE, WORKSPACE_BUNDLE])

    // A profile installed by the models stage keeps its models dependency and gains core and token-calculator in that order.
    const older = writeProfile(root, 'web-old')
    const modelsSpec = `link:${readBundledPluginArtifacts(anchor)?.find(artifact => artifact.name === BUNDLE)?.directory ?? ''}`
    mkdirSync(join(older, 'node_modules', ...BUNDLE.split('/')), { recursive: true })
    writeFileSync(join(older, 'node_modules', ...BUNDLE.split('/'), 'package.json'), JSON.stringify({
      name: BUNDLE, version: '0.3.0-rc.4',
    }))
    const marker = {
      schemaVersion: 1,
      plugins: { [BUNDLE]: { version: '0.3.0-rc.4', spec: modelsSpec, kind: 'link' } },
    }
    writeFileSync(join(older, '.dsh-bundled-plugins.json'), JSON.stringify(marker))
    writeFileSync(join(older, 'package.json'), JSON.stringify({
      name: 'dsh-profile-web-old', private: true,
      dependencies: { [BUNDLE]: modelsSpec },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', BUNDLE] } },
    }))
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: older, installAnchor: anchor }))
      .toEqual([CORE_BUNDLE, TOKEN_BUNDLE, HOME_BUNDLE, MEMORY_BUNDLE, PERSONALITY_BUNDLE, WRITING_BUNDLE, WORKSPACE_BUNDLE])
    const migrated = JSON.parse(readFileSync(join(older, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    expect(migrated.dsh.profile.bundles).toEqual(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', BUNDLE, CORE_BUNDLE, TOKEN_BUNDLE, HOME_BUNDLE, MEMORY_BUNDLE, PERSONALITY_BUNDLE, WRITING_BUNDLE, WORKSPACE_BUNDLE])
    expect(migrated.dependencies[BUNDLE]).toBe(modelsSpec)
    expect(migrated.dependencies[CORE_BUNDLE]).toMatch(/^link:/)

    // A profile from the core stage gains only token-calculator and keeps the models/core rows and selections.
    const coreStage = writeProfile(root, 'web-core')
    const coreSpec = `link:${readBundledPluginArtifacts(anchor)?.find(artifact => artifact.name === CORE_BUNDLE)?.directory ?? ''}`
    for (const name of [BUNDLE, CORE_BUNDLE]) {
      mkdirSync(join(coreStage, 'node_modules', ...name.split('/')), { recursive: true })
      writeFileSync(join(coreStage, 'node_modules', ...name.split('/'), 'package.json'), JSON.stringify({ name, version: '0.3.0-rc.4' }))
    }
    writeFileSync(join(coreStage, '.dsh-bundled-plugins.json'), JSON.stringify({
      schemaVersion: 1,
      plugins: {
        [BUNDLE]: { version: '0.3.0-rc.4', spec: modelsSpec, kind: 'link' },
        [CORE_BUNDLE]: { version: '0.3.0-rc.4', spec: coreSpec, kind: 'link' },
      },
    }))
    writeFileSync(join(coreStage, 'package.json'), JSON.stringify({
      name: 'dsh-profile-web-core', private: true,
      dependencies: { [BUNDLE]: modelsSpec, [CORE_BUNDLE]: coreSpec },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', BUNDLE, CORE_BUNDLE] } },
    }))
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: coreStage, installAnchor: anchor }))
      .toEqual([TOKEN_BUNDLE, HOME_BUNDLE, MEMORY_BUNDLE, PERSONALITY_BUNDLE, WRITING_BUNDLE, WORKSPACE_BUNDLE])
    const fromCore = JSON.parse(readFileSync(join(coreStage, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    expect(fromCore.dsh.profile.bundles).toEqual(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', BUNDLE, CORE_BUNDLE, TOKEN_BUNDLE, HOME_BUNDLE, MEMORY_BUNDLE, PERSONALITY_BUNDLE, WRITING_BUNDLE, WORKSPACE_BUNDLE])
    expect(fromCore.dependencies[BUNDLE]).toBe(modelsSpec)
    expect(fromCore.dependencies[CORE_BUNDLE]).toBe(coreSpec)
    expect(fromCore.dependencies[TOKEN_BUNDLE]).toMatch(/^link:/)

    // A profile from the token-calculator stage gains home-backup and memory; existing rows and dependencies stay single.
    const tokenStage = writeProfile(root, 'web-token')
    const tokenSpec = `link:${readBundledPluginArtifacts(anchor)?.find(artifact => artifact.name === TOKEN_BUNDLE)?.directory ?? ''}`
    for (const name of [BUNDLE, CORE_BUNDLE, TOKEN_BUNDLE]) {
      mkdirSync(join(tokenStage, 'node_modules', ...name.split('/')), { recursive: true })
      writeFileSync(join(tokenStage, 'node_modules', ...name.split('/'), 'package.json'), JSON.stringify({ name, version: '0.3.0-rc.4' }))
    }
    writeFileSync(join(tokenStage, '.dsh-bundled-plugins.json'), JSON.stringify({
      schemaVersion: 1,
      plugins: {
        [BUNDLE]: { version: '0.3.0-rc.4', spec: modelsSpec, kind: 'link' },
        [CORE_BUNDLE]: { version: '0.3.0-rc.4', spec: coreSpec, kind: 'link' },
        [TOKEN_BUNDLE]: { version: '0.3.0-rc.4', spec: tokenSpec, kind: 'link' },
      },
    }))
    writeFileSync(join(tokenStage, 'package.json'), JSON.stringify({
      name: 'dsh-profile-web-token', private: true,
      dependencies: { [BUNDLE]: modelsSpec, [CORE_BUNDLE]: coreSpec, [TOKEN_BUNDLE]: tokenSpec },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', BUNDLE, CORE_BUNDLE, TOKEN_BUNDLE] } },
    }))
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: tokenStage, installAnchor: anchor })).toEqual([HOME_BUNDLE, MEMORY_BUNDLE, PERSONALITY_BUNDLE, WRITING_BUNDLE, WORKSPACE_BUNDLE])
    const fromToken = JSON.parse(readFileSync(join(tokenStage, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    expect(fromToken.dsh.profile.bundles).toEqual(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', BUNDLE, CORE_BUNDLE, TOKEN_BUNDLE, HOME_BUNDLE, MEMORY_BUNDLE, PERSONALITY_BUNDLE, WRITING_BUNDLE, WORKSPACE_BUNDLE])
    expect(fromToken.dependencies[BUNDLE]).toBe(modelsSpec)
    expect(fromToken.dependencies[CORE_BUNDLE]).toBe(coreSpec)
    expect(fromToken.dependencies[TOKEN_BUNDLE]).toBe(tokenSpec)
    expect(fromToken.dependencies[HOME_BUNDLE]).toMatch(/^link:/)
    expect(fromToken.dependencies[MEMORY_BUNDLE]).toMatch(/^link:/)
    expect(fromToken.dependencies[PERSONALITY_BUNDLE]).toMatch(/^link:/)
    expect(fromToken.dependencies[WRITING_BUNDLE]).toMatch(/^link:/)
    expect(fromToken.dependencies[WORKSPACE_BUNDLE]).toMatch(/^link:/)

    // A profile from the home-backup stage gains only memory; existing rows and dependencies stay single.
    const homeStage = writeProfile(root, 'web-home')
    const homeSpec = `link:${readBundledPluginArtifacts(anchor)?.find(artifact => artifact.name === HOME_BUNDLE)?.directory ?? ''}`
    for (const name of [BUNDLE, CORE_BUNDLE, TOKEN_BUNDLE, HOME_BUNDLE]) {
      mkdirSync(join(homeStage, 'node_modules', ...name.split('/')), { recursive: true })
      writeFileSync(join(homeStage, 'node_modules', ...name.split('/'), 'package.json'), JSON.stringify({ name, version: '0.3.0-rc.4' }))
    }
    writeFileSync(join(homeStage, '.dsh-bundled-plugins.json'), JSON.stringify({
      schemaVersion: 1,
      plugins: {
        [BUNDLE]: { version: '0.3.0-rc.4', spec: modelsSpec, kind: 'link' },
        [CORE_BUNDLE]: { version: '0.3.0-rc.4', spec: coreSpec, kind: 'link' },
        [TOKEN_BUNDLE]: { version: '0.3.0-rc.4', spec: tokenSpec, kind: 'link' },
        [HOME_BUNDLE]: { version: '0.3.0-rc.4', spec: homeSpec, kind: 'link' },
      },
    }))
    writeFileSync(join(homeStage, 'package.json'), JSON.stringify({
      name: 'dsh-profile-web-home', private: true,
      dependencies: { [BUNDLE]: modelsSpec, [CORE_BUNDLE]: coreSpec, [TOKEN_BUNDLE]: tokenSpec, [HOME_BUNDLE]: homeSpec },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', BUNDLE, CORE_BUNDLE, TOKEN_BUNDLE, HOME_BUNDLE] } },
    }))
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: homeStage, installAnchor: anchor })).toEqual([MEMORY_BUNDLE, PERSONALITY_BUNDLE, WRITING_BUNDLE, WORKSPACE_BUNDLE])
    const fromHome = JSON.parse(readFileSync(join(homeStage, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    expect(fromHome.dsh.profile.bundles).toEqual(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', BUNDLE, CORE_BUNDLE, TOKEN_BUNDLE, HOME_BUNDLE, MEMORY_BUNDLE, PERSONALITY_BUNDLE, WRITING_BUNDLE, WORKSPACE_BUNDLE])
    expect(fromHome.dependencies[BUNDLE]).toBe(modelsSpec)
    expect(fromHome.dependencies[CORE_BUNDLE]).toBe(coreSpec)
    expect(fromHome.dependencies[TOKEN_BUNDLE]).toBe(tokenSpec)
    expect(fromHome.dependencies[HOME_BUNDLE]).toBe(homeSpec)
    expect(fromHome.dependencies[MEMORY_BUNDLE]).toMatch(/^link:/)
    expect(fromHome.dependencies[PERSONALITY_BUNDLE]).toMatch(/^link:/)
    expect(fromHome.dependencies[WRITING_BUNDLE]).toMatch(/^link:/)
    expect(fromHome.dependencies[WORKSPACE_BUNDLE]).toMatch(/^link:/)

    // A profile from the memory stage gains only personality; existing rows and dependencies stay single.
    const memoryStage = writeProfile(root, 'web-memory')
    const memorySpec = `link:${readBundledPluginArtifacts(anchor)?.find(artifact => artifact.name === MEMORY_BUNDLE)?.directory ?? ''}`
    for (const name of [BUNDLE, CORE_BUNDLE, TOKEN_BUNDLE, HOME_BUNDLE, MEMORY_BUNDLE]) {
      mkdirSync(join(memoryStage, 'node_modules', ...name.split('/')), { recursive: true })
      writeFileSync(join(memoryStage, 'node_modules', ...name.split('/'), 'package.json'), JSON.stringify({ name, version: '0.3.0-rc.4' }))
    }
    writeFileSync(join(memoryStage, '.dsh-bundled-plugins.json'), JSON.stringify({
      schemaVersion: 1,
      plugins: {
        [BUNDLE]: { version: '0.3.0-rc.4', spec: modelsSpec, kind: 'link' },
        [CORE_BUNDLE]: { version: '0.3.0-rc.4', spec: coreSpec, kind: 'link' },
        [TOKEN_BUNDLE]: { version: '0.3.0-rc.4', spec: tokenSpec, kind: 'link' },
        [HOME_BUNDLE]: { version: '0.3.0-rc.4', spec: homeSpec, kind: 'link' },
        [MEMORY_BUNDLE]: { version: '0.3.0-rc.4', spec: memorySpec, kind: 'link' },
      },
    }))
    writeFileSync(join(memoryStage, 'package.json'), JSON.stringify({
      name: 'dsh-profile-web-memory', private: true,
      dependencies: {
        [BUNDLE]: modelsSpec, [CORE_BUNDLE]: coreSpec, [TOKEN_BUNDLE]: tokenSpec,
        [HOME_BUNDLE]: homeSpec, [MEMORY_BUNDLE]: memorySpec,
      },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', BUNDLE, CORE_BUNDLE, TOKEN_BUNDLE, HOME_BUNDLE, MEMORY_BUNDLE] } },
    }))
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: memoryStage, installAnchor: anchor })).toEqual([PERSONALITY_BUNDLE, WRITING_BUNDLE, WORKSPACE_BUNDLE])
    const fromMemory = JSON.parse(readFileSync(join(memoryStage, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    expect(fromMemory.dsh.profile.bundles).toEqual(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', BUNDLE, CORE_BUNDLE, TOKEN_BUNDLE, HOME_BUNDLE, MEMORY_BUNDLE, PERSONALITY_BUNDLE, WRITING_BUNDLE, WORKSPACE_BUNDLE])
    expect(fromMemory.dependencies[BUNDLE]).toBe(modelsSpec)
    expect(fromMemory.dependencies[CORE_BUNDLE]).toBe(coreSpec)
    expect(fromMemory.dependencies[TOKEN_BUNDLE]).toBe(tokenSpec)
    expect(fromMemory.dependencies[HOME_BUNDLE]).toBe(homeSpec)
    expect(fromMemory.dependencies[MEMORY_BUNDLE]).toBe(memorySpec)
    expect(fromMemory.dependencies[PERSONALITY_BUNDLE]).toMatch(/^link:/)
    expect(fromMemory.dependencies[WRITING_BUNDLE]).toMatch(/^link:/)
    expect(fromMemory.dependencies[WORKSPACE_BUNDLE]).toMatch(/^link:/)

    // A profile from the personality stage gains only writing-lint; existing rows and dependencies stay single.
    const personalityStage = writeProfile(root, 'web-personality')
    const personalitySpec = `link:${readBundledPluginArtifacts(anchor)?.find(artifact => artifact.name === PERSONALITY_BUNDLE)?.directory ?? ''}`
    for (const name of [BUNDLE, CORE_BUNDLE, TOKEN_BUNDLE, HOME_BUNDLE, MEMORY_BUNDLE, PERSONALITY_BUNDLE]) {
      mkdirSync(join(personalityStage, 'node_modules', ...name.split('/')), { recursive: true })
      writeFileSync(join(personalityStage, 'node_modules', ...name.split('/'), 'package.json'), JSON.stringify({ name, version: '0.3.0-rc.4' }))
    }
    writeFileSync(join(personalityStage, '.dsh-bundled-plugins.json'), JSON.stringify({
      schemaVersion: 1,
      plugins: {
        [BUNDLE]: { version: '0.3.0-rc.4', spec: modelsSpec, kind: 'link' },
        [CORE_BUNDLE]: { version: '0.3.0-rc.4', spec: coreSpec, kind: 'link' },
        [TOKEN_BUNDLE]: { version: '0.3.0-rc.4', spec: tokenSpec, kind: 'link' },
        [HOME_BUNDLE]: { version: '0.3.0-rc.4', spec: homeSpec, kind: 'link' },
        [MEMORY_BUNDLE]: { version: '0.3.0-rc.4', spec: memorySpec, kind: 'link' },
        [PERSONALITY_BUNDLE]: { version: '0.3.0-rc.4', spec: personalitySpec, kind: 'link' },
      },
    }))
    writeFileSync(join(personalityStage, 'package.json'), JSON.stringify({
      name: 'dsh-profile-web-personality', private: true,
      dependencies: {
        [BUNDLE]: modelsSpec, [CORE_BUNDLE]: coreSpec, [TOKEN_BUNDLE]: tokenSpec,
        [HOME_BUNDLE]: homeSpec, [MEMORY_BUNDLE]: memorySpec, [PERSONALITY_BUNDLE]: personalitySpec,
      },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', BUNDLE, CORE_BUNDLE, TOKEN_BUNDLE, HOME_BUNDLE, MEMORY_BUNDLE, PERSONALITY_BUNDLE] } },
    }))
    const writingStage = writeProfile(root, 'web-writing')
    cpSync(personalityStage, writingStage, { recursive: true })
    const writingManifest = JSON.parse(readFileSync(join(writingStage, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    const writingSpec = `link:${readBundledPluginArtifacts(anchor)?.find(artifact => artifact.name === WRITING_BUNDLE)?.directory ?? ''}`
    mkdirSync(join(writingStage, 'node_modules', ...WRITING_BUNDLE.split('/')), { recursive: true })
    writeFileSync(join(writingStage, 'node_modules', ...WRITING_BUNDLE.split('/'), 'package.json'), JSON.stringify({ name: WRITING_BUNDLE, version: '0.3.0-rc.4' }))
    writingManifest.dependencies[WRITING_BUNDLE] = writingSpec
    writingManifest.dsh.profile.bundles.push(WRITING_BUNDLE)
    writeFileSync(join(writingStage, 'package.json'), JSON.stringify(writingManifest, undefined, 2))
    const writingMarker = JSON.parse(readFileSync(join(writingStage, '.dsh-bundled-plugins.json'), 'utf8')) as {
      schemaVersion: number
      plugins: Record<string, { version: string; spec: string; kind: string }>
    }
    writingMarker.plugins[WRITING_BUNDLE] = { version: '0.3.0-rc.4', spec: writingSpec, kind: 'link' }
    writeFileSync(join(writingStage, '.dsh-bundled-plugins.json'), JSON.stringify(writingMarker, undefined, 2))
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: writingStage, installAnchor: anchor })).toEqual([WORKSPACE_BUNDLE])
    const fromWriting = JSON.parse(readFileSync(join(writingStage, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    expect(fromWriting.dependencies[WRITING_BUNDLE]).toBe(writingSpec)
    expect(fromWriting.dependencies[WORKSPACE_BUNDLE]).toMatch(/^link:/)
    expect(fromWriting.dsh.profile.bundles.filter(name => name === WRITING_BUNDLE)).toHaveLength(1)
    expect(fromWriting.dsh.profile.bundles).toEqual(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', BUNDLE, CORE_BUNDLE, TOKEN_BUNDLE, HOME_BUNDLE, MEMORY_BUNDLE, PERSONALITY_BUNDLE, WRITING_BUNDLE, WORKSPACE_BUNDLE])

    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: personalityStage, installAnchor: anchor })).toEqual([WRITING_BUNDLE, WORKSPACE_BUNDLE])
    const fromPersonality = JSON.parse(readFileSync(join(personalityStage, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    expect(fromPersonality.dsh.profile.bundles).toEqual(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', BUNDLE, CORE_BUNDLE, TOKEN_BUNDLE, HOME_BUNDLE, MEMORY_BUNDLE, PERSONALITY_BUNDLE, WRITING_BUNDLE, WORKSPACE_BUNDLE])
    expect(fromPersonality.dependencies[BUNDLE]).toBe(modelsSpec)
    expect(fromPersonality.dependencies[CORE_BUNDLE]).toBe(coreSpec)
    expect(fromPersonality.dependencies[TOKEN_BUNDLE]).toBe(tokenSpec)
    expect(fromPersonality.dependencies[HOME_BUNDLE]).toBe(homeSpec)
    expect(fromPersonality.dependencies[MEMORY_BUNDLE]).toBe(memorySpec)
    expect(fromPersonality.dependencies[PERSONALITY_BUNDLE]).toBe(personalitySpec)
    expect(fromPersonality.dependencies[WRITING_BUNDLE]).toMatch(/^link:/)
    expect(fromPersonality.dependencies[WORKSPACE_BUNDLE]).toMatch(/^link:/)
  })

  it('installs writing-lint as a Web default that requires core without personality artifacts', () => {
    const root = tmp()
    const anchor = writeBareAnchor(root)
    writeCoreWorkspaceBundle(root, '0.3.0-rc.4')
    writeWritingWorkspaceBundle(root, '0.3.0-rc.4')
    const dir = writeProfile(root, 'web')
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
      .toEqual([CORE_BUNDLE, WRITING_BUNDLE])
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    expect(manifest.dependencies[WRITING_BUNDLE]).toMatch(/^link:/)
    expect(manifest.dsh.profile.bundles).toContain(WRITING_BUNDLE)
    expect(manifest.dependencies[CORE_BUNDLE]).toMatch(/^link:/)
    expect(manifest.dependencies[PERSONALITY_BUNDLE]).toBeUndefined()
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor })).toEqual([])
  })

  it('links source workspace bundles into new Web profiles and respects a later removal', () => {
    const root = tmp()
    const anchor = writeWorkspaceBundle(root, '0.3.0-rc.4')
    writeCoreWorkspaceBundle(root, '0.3.0-rc.4')
    const dir = writeProfile(root, 'web')
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
      .toEqual([CORE_BUNDLE, BUNDLE])
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    expect(manifest.dsh.profile.bundles).toContain(BUNDLE)
    expect(manifest.dependencies[BUNDLE]).toMatch(/^link:/)
    expect(existsSync(join(dir, 'node_modules', ...BUNDLE.split('/'), 'package.json'))).toBe(true)
    // A second run keeps the installed link and selection unchanged.
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor })).toEqual([])
    // Removing the dependency after the marker records it stays removed.
    manifest.dependencies = Object.fromEntries(
      Object.entries(manifest.dependencies).filter(([name]) => name !== BUNDLE && name !== CORE_BUNDLE),
    )
    manifest.dsh.profile.bundles = manifest.dsh.profile.bundles.filter(name => name !== BUNDLE && name !== CORE_BUNDLE)
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest, undefined, 2))
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor })).toEqual([])
    expect((JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }).dependencies).toEqual({})
  })

  it('does not default Headless, ACP, or SDK profiles', () => {
    const root = tmp()
    const anchor = writeWorkspaceBundle(root, '0.3.0-rc.4')
    writeWritingWorkspaceBundle(root, '0.3.0-rc.4')
    writeWorkspaceWorkspaceBundle(root, '0.3.0-rc.4')
    for (const profile of ['headless', 'acp', 'sdk']) {
      const dir = writeProfile(root, profile)
      expect(ensureDefaultBundledPlugins({ profileName: profile, profileDir: dir, installAnchor: anchor })).toEqual([])
      const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
      expect(manifest.dependencies).toEqual({})
    }
  })

  it('upgrades an installed default to the new DSH version while keeping a disabled selection off', () => {
    const root = tmp()
    let anchor = writeWorkspaceBundle(root, '0.3.0-rc.4')
    writeCoreWorkspaceBundle(root, '0.3.0-rc.4')
    const dir = writeProfile(root, 'desktop')
    ensureDefaultBundledPlugins({ profileName: 'desktop', profileDir: dir, installAnchor: anchor })
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { dsh: { profile: { bundles: string[] } } }
    manifest.dsh.profile.bundles = manifest.dsh.profile.bundles.filter(name => name !== BUNDLE)
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest, undefined, 2))
    anchor = writeWorkspaceBundle(root, '0.4.0')
    expect(ensureDefaultBundledPlugins({ profileName: 'desktop', profileDir: dir, installAnchor: anchor })).toEqual([BUNDLE])
    const after = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { dsh: { profile: { bundles: string[] } } }
    expect(after.dsh.profile.bundles).not.toContain(BUNDLE)
    expect((JSON.parse(readFileSync(join(dir, 'node_modules', ...BUNDLE.split('/'), 'package.json'), 'utf8')) as { version: string }).version).toBe('0.4.0')
  })

  it('installs a packaged tarball into the profile, verifies integrity, and fails loudly when absent', () => {
    const root = tmp()
    const { anchor, tarball } = writePackagedInstall(root)
    expect(readBundledPluginArtifacts(anchor)?.find(artifact => artifact.name === BUNDLE)?.tarball?.bytes).toBe(tarball.record.bytes)
    expect(bundledPluginTarget(anchor, BUNDLE)).toMatchObject({ version: '0.3.0-rc.4', kind: 'tarball' })
    const dir = writeProfile(root, 'web')
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
      .toEqual([CORE_BUNDLE, BUNDLE])
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
    expect(manifest.dependencies[BUNDLE]).toBe('file:./plugin-packages/dsh-uitstalie-models-test.tgz')
    expect(existsSync(join(dir, 'plugin-packages', 'dsh-uitstalie-models-test.tgz'))).toBe(true)
    expect((JSON.parse(readFileSync(join(dir, 'node_modules', ...BUNDLE.split('/'), 'package.json'), 'utf8')) as { version: string }).version).toBe('0.3.0-rc.4')

    // Corrupting the packaged tarball fails explicitly instead of leaving a selected bundle without code.
    writeFileSync(join(dirname(anchor), 'plugin-packages', 'dsh-uitstalie-models-test.tgz'), 'broken')
    const other = writeProfile(tmp(), 'web')
    expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir: other, installAnchor: anchor })).toThrow(/integrity check failed/)
    rmSync(join(dirname(anchor), 'plugin-packages', 'bundled-plugins.json'))
    expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir: other, installAnchor: anchor }))
      .toThrow(/carries no plugin-packages\/bundled-plugins.json/)
  })

  it('installs the eight packaged default tarballs into the profile in requirement order', () => {
    const root = tmp()
    const { anchor, tarballs } = writePackagedDefaults(root)
    const dir = writeProfile(root, 'web')
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
      .toEqual([CORE_BUNDLE, BUNDLE, TOKEN_BUNDLE, HOME_BUNDLE, MEMORY_BUNDLE, PERSONALITY_BUNDLE, WRITING_BUNDLE, WORKSPACE_BUNDLE])
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    expect(manifest.dependencies[TOKEN_BUNDLE]).toBe('file:./plugin-packages/dsh-uitstalie-token-calculator-0.3.0-rc.4.tgz')
    expect(manifest.dependencies[HOME_BUNDLE]).toBe('file:./plugin-packages/dsh-uitstalie-home-backup-0.3.0-rc.4.tgz')
    expect(manifest.dependencies[MEMORY_BUNDLE]).toBe('file:./plugin-packages/dsh-uitstalie-memory-0.3.0-rc.4.tgz')
    expect(manifest.dependencies[PERSONALITY_BUNDLE]).toBe('file:./plugin-packages/dsh-uitstalie-personality-0.3.0-rc.4.tgz')
    expect(manifest.dependencies[WRITING_BUNDLE]).toBe('file:./plugin-packages/dsh-uitstalie-writing-lint-0.3.0-rc.4.tgz')
    expect(manifest.dependencies[WORKSPACE_BUNDLE]).toBe('file:./plugin-packages/dsh-uitstalie-workspace-0.3.0-rc.4.tgz')
    expect(manifest.dsh.profile.bundles.indexOf(CORE_BUNDLE)).toBeLessThan(manifest.dsh.profile.bundles.indexOf(TOKEN_BUNDLE))
    expect(manifest.dsh.profile.bundles.indexOf(TOKEN_BUNDLE)).toBeLessThan(manifest.dsh.profile.bundles.indexOf(HOME_BUNDLE))
    expect(manifest.dsh.profile.bundles.indexOf(CORE_BUNDLE)).toBeLessThan(manifest.dsh.profile.bundles.indexOf(MEMORY_BUNDLE))
    expect(manifest.dsh.profile.bundles.indexOf(HOME_BUNDLE)).toBeLessThan(manifest.dsh.profile.bundles.indexOf(MEMORY_BUNDLE))
    expect(manifest.dsh.profile.bundles.indexOf(CORE_BUNDLE)).toBeLessThan(manifest.dsh.profile.bundles.indexOf(PERSONALITY_BUNDLE))
    expect(manifest.dsh.profile.bundles.indexOf(MEMORY_BUNDLE)).toBeLessThan(manifest.dsh.profile.bundles.indexOf(PERSONALITY_BUNDLE))
    expect(manifest.dsh.profile.bundles.indexOf(PERSONALITY_BUNDLE)).toBeLessThan(manifest.dsh.profile.bundles.indexOf(WRITING_BUNDLE))
    expect(manifest.dsh.profile.bundles.indexOf(CORE_BUNDLE)).toBeLessThan(manifest.dsh.profile.bundles.indexOf(WORKSPACE_BUNDLE))
    for (const tarball of tarballs) {
      expect(existsSync(join(dir, 'plugin-packages', tarball.record.file))).toBe(true)
      expect(existsSync(join(dir, 'node_modules', ...tarball.record.name.split('/'), 'package.json'))).toBe(true)
    }
  })

  it('fails explicitly when a new default requires an unoffered core artifact', () => {
    const root = tmp()
    const anchor = writeWorkspaceBundle(root, '0.3.0-rc.4')
    writeTokenWorkspaceBundle(root, '0.3.0-rc.4')
    const dir = writeProfile(root, 'web')
    const before = readFileSync(join(dir, 'package.json'), 'utf8')
    expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
      .toThrow(/requires @deepseek-ai\/dsh-uitstalie-fwk-core/)
    expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(before)

    writeCoreWorkspaceBundle(root, '0.3.0-rc.4')
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
      .toEqual([CORE_BUNDLE, BUNDLE, TOKEN_BUNDLE])
  })

  it('fails explicitly when memory requires an unoffered core artifact and keeps the profile manifest unchanged', () => {
    const root = tmp()
    const anchor = writeBareAnchor(root)
    writeMemoryWorkspaceBundle(root, '0.3.0-rc.4')
    const dir = writeProfile(root, 'web')
    const before = readFileSync(join(dir, 'package.json'), 'utf8')
    expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
      .toThrow(/requires @deepseek-ai\/dsh-uitstalie-fwk-core/)
    expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(before)
  })

  it('fails explicitly when personality requires an unoffered core artifact and keeps the profile manifest unchanged', () => {
    const root = tmp()
    const anchor = writeBareAnchor(root)
    writePersonalityWorkspaceBundle(root, '0.3.0-rc.4')
    const dir = writeProfile(root, 'web')
    const before = readFileSync(join(dir, 'package.json'), 'utf8')
    expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
      .toThrow(/requires @deepseek-ai\/dsh-uitstalie-fwk-core/)
    expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(before)
  })

  it('fails explicitly when workspace requires an unoffered core artifact and keeps the profile manifest unchanged', () => {
    const root = tmp()
    const anchor = writeBareAnchor(root)
    writeWorkspaceWorkspaceBundle(root, '0.3.0-rc.4')
    const dir = writeProfile(root, 'web')
    const before = readFileSync(join(dir, 'package.json'), 'utf8')
    expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
      .toThrow(/requires @deepseek-ai\/dsh-uitstalie-fwk-core/)
    expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(before)
  })

  it('rejects a selected default whose dependency was removed', () => {
    const root = tmp()
    const anchor = writeWorkspaceBundle(root, '0.3.0-rc.4')
    writeCoreWorkspaceBundle(root, '0.3.0-rc.4')
    const dir = writeProfile(root, 'web')
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    manifest.dsh.profile.bundles.push(BUNDLE)
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    writeFileSync(join(dir, '.dsh-bundled-plugins.json'), JSON.stringify({ schemaVersion: 1, plugins: { [BUNDLE]: { version: '0.3.0-rc.4' } } }))
    expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
      .toThrow(/selects .* but its dependency was removed/)
  })
})

describe('verified tarball materialization reuse', () => {
  it('materializes the eight packaged bundles once per process and reuses the verified tree on repeat loads', () => {
    const root = tmp()
    const { anchor, tarballs } = writePackagedDefaults(root)
    const dir = writeProfile(root, 'web')
    vi.mocked(spawnSync).mockClear()
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor })).toEqual([...DEFAULT_BUNDLES])
    expect(extractionInvocations()).toHaveLength(8)
    expect(tarInvocations()).toHaveLength(8)
    for (const tarball of tarballs) {
      expect(existsSync(join(dir, 'plugin-packages', tarball.record.file))).toBe(true)
      const installed = JSON.parse(readFileSync(join(packageDir(dir, tarball.record.name), 'package.json'), 'utf8')) as { version: string }
      expect(installed.version).toBe('0.3.0-rc.4')
    }

    // A rewrite would replace these files and advance their modification times.
    const old = new Date('2020-01-02T03:04:05.000Z')
    const readyFiles = [
      ...tarballs.map(tarball => join(dir, 'plugin-packages', tarball.record.file)),
      ...DEFAULT_BUNDLES.map(name => join(packageDir(dir, name), 'package.json')),
    ]
    for (const path of readyFiles) utimesSync(path, old, old)
    const mtimes = new Map(readyFiles.map(path => [path, statSync(path).mtimeMs]))
    const manifestPath = join(dir, 'package.json')
    const markerPath = join(dir, '.dsh-bundled-plugins.json')
    const manifestBefore = readFileSync(manifestPath, 'utf8')
    const markerBefore = readFileSync(markerPath, 'utf8')
    for (let load = 2; load <= 3; load += 1) {
      vi.mocked(spawnSync).mockClear()
      expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor })).toEqual([])
      expect(tarInvocations()).toEqual([])
      for (const path of readyFiles) expect(statSync(path).mtimeMs).toBe(mtimes.get(path))
      expect(readFileSync(manifestPath, 'utf8')).toBe(manifestBefore)
      expect(readFileSync(markerPath, 'utf8')).toBe(markerBefore)
    }

    // A different profile has no materialization yet, so its first load still performs the full cold path.
    const desktop = writeProfile(root, 'desktop')
    vi.mocked(spawnSync).mockClear()
    expect(ensureDefaultBundledPlugins({ profileName: 'desktop', profileDir: desktop, installAnchor: anchor })).toEqual([...DEFAULT_BUNDLES])
    expect(extractionInvocations()).toHaveLength(8)
    expect(tarInvocations()).toHaveLength(8)
    expect(existsSync(join(packageDir(desktop, WRITING_BUNDLE), 'package.json'))).toBe(true)
  })

  it('keeps an existing identical installed tree on a cold process instead of replacing it', () => {
    const root = tmp()
    const { anchor } = writePackagedDefaults(root)
    const source = writeProfile(root, 'web')
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: source, installAnchor: anchor })).toEqual([...DEFAULT_BUNDLES])

    // Simulate a later application process: a new profile path has no process-local reuse record.
    const dir = join(root, 'profiles', 'cold-process')
    cpSync(source, dir, { recursive: true })
    const readyFiles = DEFAULT_BUNDLES.map(name => join(packageDir(dir, name), 'package.json'))
    const old = new Date('2020-01-02T03:04:05.000Z')
    for (const path of readyFiles) utimesSync(path, old, old)
    const mtimes = new Map(readyFiles.map(path => [path, statSync(path).mtimeMs]))

    vi.mocked(spawnSync).mockClear()
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor })).toEqual([])
    // A cold process still verifies and extracts to staging; identical installed trees are never moved or replaced.
    expect(extractionInvocations()).toHaveLength(8)
    for (const path of readyFiles) expect(statSync(path).mtimeMs).toBe(mtimes.get(path))
    expect(readdirSync(dirname(packageDir(dir, BUNDLE))).filter(name => name.includes('.old-'))).toEqual([])
  })

  it('rejects missing, non-regular, and modified source tarballs before reusing a verified tree', () => {
    const root = tmp()
    const { anchor, tarballs } = writePackagedDefaults(root)
    const dir = writeProfile(root, 'web')
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor })).toEqual([...DEFAULT_BUNDLES])
    const sourcePath = join(dirname(anchor), 'plugin-packages', tarballs[0]!.record.file)
    const original = readFileSync(sourcePath)
    const tampered = Buffer.from(original)
    tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 0xff

    vi.mocked(spawnSync).mockClear()
    writeFileSync(sourcePath, tampered)
    expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
      .toThrow(/integrity check failed/)
    rmSync(sourcePath)
    expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
      .toThrow(/missing tarball/)
    mkdirSync(sourcePath)
    expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
      .toThrow(/not a regular file/)
    expect(tarInvocations()).toEqual([])

    rmSync(sourcePath, { recursive: true, force: true })
    writeFileSync(sourcePath, original)
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor })).toEqual([])
    expect(tarInvocations()).toEqual([])
  })

  it('rebuilds only a package whose copied tarball or extracted tree is missing, altered, or another version', () => {
    const root = tmp()
    const { anchor, tarballs } = writePackagedDefaults(root)
    const dir = writeProfile(root, 'web')
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor })).toEqual([...DEFAULT_BUNDLES])
    const fileFor = (name: string): string => tarballs.find(tarball => tarball.record.name === name)!.record.file
    const expectSingleRebuild = (name: string, corrupt: () => void, verify: () => void): void => {
      corrupt()
      vi.mocked(spawnSync).mockClear()
      expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor })).toEqual([])
      const extractions = extractionInvocations()
      expect(extractions).toHaveLength(1)
      expect(extractions[0]![1]).toBe(join(dir, 'plugin-packages', fileFor(name)))
      expect(tarInvocations()).toHaveLength(1)
      verify()
    }

    expectSingleRebuild(BUNDLE, () => {
      rmSync(join(packageDir(dir, BUNDLE), 'index.js'))
    }, () => {
      expect(readFileSync(join(packageDir(dir, BUNDLE), 'index.js'), 'utf8')).toBe(`export const packageName = ${JSON.stringify(BUNDLE)}\n`)
    })

    expectSingleRebuild(MEMORY_BUNDLE, () => {
      writeFileSync(join(packageDir(dir, MEMORY_BUNDLE), 'lib', 'nested.js'), 'tampered\n')
    }, () => {
      expect(readFileSync(join(packageDir(dir, MEMORY_BUNDLE), 'lib', 'nested.js'), 'utf8'))
        .toBe('export const version = "0.3.0-rc.4"\n')
    })

    expectSingleRebuild(TOKEN_BUNDLE, () => {
      writeFileSync(join(packageDir(dir, TOKEN_BUNDLE), 'package.json'), JSON.stringify({ name: TOKEN_BUNDLE, version: '9.9.9' }))
    }, () => {
      const restored = JSON.parse(readFileSync(join(packageDir(dir, TOKEN_BUNDLE), 'package.json'), 'utf8')) as { version: string }
      expect(restored.version).toBe('0.3.0-rc.4')
    })

    expectSingleRebuild(WORKSPACE_BUNDLE, () => {
      rmSync(packageDir(dir, WORKSPACE_BUNDLE), { recursive: true, force: true })
    }, () => {
      expect(existsSync(join(packageDir(dir, WORKSPACE_BUNDLE), 'lib', 'nested.js'))).toBe(true)
    })

    expectSingleRebuild(CORE_BUNDLE, () => {
      writeFileSync(join(dir, 'plugin-packages', fileFor(CORE_BUNDLE)), 'broken copy')
    }, () => {
      expect(readFileSync(join(dir, 'plugin-packages', fileFor(CORE_BUNDLE))))
        .toEqual(readFileSync(join(dirname(anchor), 'plugin-packages', fileFor(CORE_BUNDLE))))
    })

    expectSingleRebuild(HOME_BUNDLE, () => {
      rmSync(join(dir, 'plugin-packages', fileFor(HOME_BUNDLE)))
    }, () => {
      expect(existsSync(join(dir, 'plugin-packages', fileFor(HOME_BUNDLE)))).toBe(true)
    })

    const linkTarget = join(root, 'other-package')
    mkdirSync(linkTarget, { recursive: true })
    writeFileSync(join(linkTarget, 'nested.js'), 'other version\n')
    expectSingleRebuild(PERSONALITY_BUNDLE, () => {
      const library = join(packageDir(dir, PERSONALITY_BUNDLE), 'lib')
      rmSync(library, { recursive: true, force: true })
      symlinkSync(linkTarget, library, process.platform === 'win32' ? 'junction' : 'dir')
    }, () => {
      const library = join(packageDir(dir, PERSONALITY_BUNDLE), 'lib')
      expect(lstatSync(library).isSymbolicLink()).toBe(false)
      expect(readFileSync(join(library, 'nested.js'), 'utf8')).toBe('export const version = "0.3.0-rc.4"\n')
    })
  })

  it('rematerializes every upgraded packaged default once and reports each upgrade once', () => {
    const root = tmp()
    const { anchor } = writePackagedDefaults(root)
    const dir = writeProfile(root, 'web')
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor })).toEqual([...DEFAULT_BUNDLES])
    writePackagedDefaults(root, '0.4.0')
    vi.mocked(spawnSync).mockClear()
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor })).toEqual([...DEFAULT_BUNDLES])
    expect(extractionInvocations()).toHaveLength(8)
    expect(tarInvocations()).toHaveLength(8)
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    const marker = JSON.parse(readFileSync(join(dir, '.dsh-bundled-plugins.json'), 'utf8')) as {
      plugins: Record<string, { version: string; spec: string }>
    }
    for (const name of DEFAULT_BUNDLES) {
      const installed = JSON.parse(readFileSync(join(packageDir(dir, name), 'package.json'), 'utf8')) as { version: string }
      expect(installed.version).toBe('0.4.0')
      expect(manifest.dependencies[name]).toMatch(/^file:\.\/plugin-packages\/.*-0\.4\.0\.tgz$/)
      expect(marker.plugins[name]?.version).toBe('0.4.0')
    }
    const order = manifest.dsh.profile.bundles
    expect(order.indexOf(CORE_BUNDLE)).toBeLessThan(order.indexOf(TOKEN_BUNDLE))
    expect(order.indexOf(CORE_BUNDLE)).toBeLessThan(order.indexOf(MEMORY_BUNDLE))
    expect(order.indexOf(CORE_BUNDLE)).toBeLessThan(order.indexOf(PERSONALITY_BUNDLE))
    expect(order.indexOf(CORE_BUNDLE)).toBeLessThan(order.indexOf(WORKSPACE_BUNDLE))
    expect(order.indexOf(HOME_BUNDLE)).toBeLessThan(order.indexOf(MEMORY_BUNDLE))
    expect(order.indexOf(MEMORY_BUNDLE)).toBeLessThan(order.indexOf(PERSONALITY_BUNDLE))
    expect(order.indexOf(PERSONALITY_BUNDLE)).toBeLessThan(order.indexOf(WRITING_BUNDLE))

    vi.mocked(spawnSync).mockClear()
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor })).toEqual([])
    expect(tarInvocations()).toEqual([])
  })

  it('keeps deselected and removed defaults untouched without rematerializing them', () => {
    const root = tmp()
    const { anchor, tarballs } = writePackagedDefaults(root)
    const dir = writeProfile(root, 'web')
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor })).toEqual([...DEFAULT_BUNDLES])
    const manifestPath = join(dir, 'package.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    manifest.dsh.profile.bundles = manifest.dsh.profile.bundles.filter(name => name !== WRITING_BUNDLE && name !== MEMORY_BUNDLE)
    manifest.dependencies = Object.fromEntries(Object.entries(manifest.dependencies).filter(([name]) => name !== MEMORY_BUNDLE))
    writeFileSync(manifestPath, JSON.stringify(manifest, undefined, 2))
    const memoryFile = tarballs.find(tarball => tarball.record.name === MEMORY_BUNDLE)!.record.file
    rmSync(packageDir(dir, MEMORY_BUNDLE), { recursive: true, force: true })
    rmSync(join(dir, 'plugin-packages', memoryFile))

    vi.mocked(spawnSync).mockClear()
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor })).toEqual([])
    expect(tarInvocations()).toEqual([])
    const after = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    expect(after.dsh.profile.bundles).not.toContain(WRITING_BUNDLE)
    expect(after.dsh.profile.bundles).not.toContain(MEMORY_BUNDLE)
    expect(after.dependencies[WRITING_BUNDLE]).toBe(`file:./plugin-packages/${tarballs.find(tarball => tarball.record.name === WRITING_BUNDLE)!.record.file}`)
    expect(after.dependencies[MEMORY_BUNDLE]).toBeUndefined()
    expect(existsSync(packageDir(dir, MEMORY_BUNDLE))).toBe(false)
    expect(existsSync(join(dir, 'plugin-packages', memoryFile))).toBe(false)
    expect(existsSync(join(packageDir(dir, WRITING_BUNDLE), 'package.json'))).toBe(true)
  })
})

describe('bundled tarball byte parsing', () => {
  it('reads requires from verified tarball bytes in requirement order without external tar manifest reads', () => {
    const root = tmp()
    const version = '0.3.0-rc.4'
    const core = makeTarball(root, CORE_BUNDLE, version, { file: 'core-bytes.tgz' })
    const token = makeTarball(root, TOKEN_BUNDLE, version, { file: 'token-bytes.tgz', requires: [CORE_BUNDLE] })
    const writing = makeTarball(root, WRITING_BUNDLE, version, { file: 'writing-bytes.tgz' })
    const anchor = writePackagedEntries(root, [
      { record: core.record, body: readFileSync(core.path) },
      { record: token.record, body: readFileSync(token.path) },
      { record: writing.record, body: readFileSync(writing.path) },
    ], version)
    const dir = writeProfile(root, 'web')
    vi.mocked(spawnSync).mockClear()
    expect(ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
      .toEqual([CORE_BUNDLE, TOKEN_BUNDLE, WRITING_BUNDLE])
    expect(extractionInvocations()).toHaveLength(3)
    expect(tarInvocations()).toHaveLength(3)
    for (const args of extractionInvocations()) {
      expect(args[0]).toBe('-xzf')
      expect(args[1]).toMatch(new RegExp(`^${join(dir, 'plugin-packages').replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}`))
      expect(args[2]).toBe('-C')
      expect(args[1]).not.toContain('node_modules')
    }
    expect(tarInvocations().flat().join('\n')).not.toContain(dirname(anchor))
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    expect(manifest.dsh.profile.bundles.indexOf(CORE_BUNDLE)).toBeLessThan(manifest.dsh.profile.bundles.indexOf(TOKEN_BUNDLE))
    expect(manifest.dependencies[WRITING_BUNDLE]).toBe('file:./plugin-packages/writing-bytes.tgz')
  })

  it('fails explicitly on empty, corrupt, truncated, wrong, or mismatched tarball package manifests without external tar', () => {
    const version = '0.3.0-rc.4'
    const sourceRoot = tmp()
    const valid = makeTarball(sourceRoot, BUNDLE, version, { file: 'valid-src.tgz' })
    const validBody = readFileSync(valid.path)
    const badBodies: { readonly body: Buffer; readonly pattern: RegExp }[] = [
      { body: Buffer.alloc(0), pattern: /cannot read package\.json from bad\.tgz/ },
      { body: validBody.subarray(0, 20), pattern: /cannot read package\.json from bad\.tgz/ },
      { body: Buffer.from('not a tarball'), pattern: /cannot read package\.json from bad\.tgz/ },
      { body: gzipSync(Buffer.alloc(128)), pattern: /cannot read package\.json from bad\.tgz/ },
      { body: rawTarGz([{ name: 'package/package.json', content: JSON.stringify({ name: BUNDLE, version }) }])
        .subarray(0, 40), pattern: /cannot read package\.json from bad\.tgz/ },
    ]
    for (const { body, pattern } of badBodies) {
      const root = tmp()
      const record = packagedRecord(BUNDLE, version, 'bad.tgz', body)
      const anchor = writePackagedEntries(root, [{ record, body }], version)
      const dir = writeProfile(root, 'web')
      const before = readFileSync(join(dir, 'package.json'), 'utf8')
      vi.mocked(spawnSync).mockClear()
      expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
        .toThrow(BundledPluginError)
      expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
        .toThrow(pattern)
      expect(tarInvocations()).toEqual([])
      expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(before)
    }

    const wrongManifests: { readonly manifest: unknown; readonly pattern: RegExp }[] = [
      { manifest: { name: 'wrong-package', version, dsh: { bundle: {} } }, pattern: /is not @deepseek-ai\/dsh-uitstalie-models@0\.3\.0-rc\.4/ },
      { manifest: { name: BUNDLE, version: '9.9.9', dsh: { bundle: {} } }, pattern: /is not @deepseek-ai\/dsh-uitstalie-models@0\.3\.0-rc\.4/ },
      { manifest: '{not json', pattern: /package\.json inside wrong\.tgz is unreadable/ },
      {
        manifest: { name: BUNDLE, version, dsh: { bundle: { patch: './cordis.patch.yml', requires: 'core' } } },
        pattern: /declares malformed dsh\.bundle\.requires/,
      },
    ]
    for (const { manifest, pattern } of wrongManifests) {
      const root = tmp()
      const source = makeTarball(root, BUNDLE, version, { file: 'wrong.tgz', manifest })
      const body = readFileSync(source.path)
      const anchor = writePackagedEntries(root, [{ record: source.record, body }], version)
      const dir = writeProfile(root, 'web')
      const before = readFileSync(join(dir, 'package.json'), 'utf8')
      vi.mocked(spawnSync).mockClear()
      expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
        .toThrow(BundledPluginError)
      expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
        .toThrow(pattern)
      expect(tarInvocations()).toEqual([])
      expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(before)
    }
  })

  it('rejects traversal, absolute, symlink, hard-link, and truncated extraction inputs before invoking external tar', () => {
    const version = '0.3.0-rc.4'
    const packageManifest = { name: 'package/package.json', content: JSON.stringify({ name: BUNDLE, version, dsh: { bundle: { patch: './cordis.patch.yml' } } }) }
    const unsafeEntries: readonly (readonly RawTarEntry[])[] = [
      [{ name: '../escape.txt', content: 'bad' }],
      [{ name: 'package/../../escape.txt', content: 'bad' }],
      [{ name: '/escape.txt', content: 'bad' }],
      [{ name: 'package/link', type: '2', linkname: '../outside' }],
      [{ name: 'package/hard', type: '1', linkname: '../../outside' }],
    ]
    for (const entries of unsafeEntries) {
      const root = tmp()
      const body = rawTarGz([packageManifest, ...entries])
      const record = packagedRecord(BUNDLE, version, 'unsafe.tgz', body)
      const anchor = writePackagedEntries(root, [{ record, body }], version)
      const dir = writeProfile(root, 'web')
      const spec = `file:./plugin-packages/${record.file}`
      const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
        dependencies: Record<string, string>
        dsh: { profile: { bundles: string[] } }
      }
      manifest.dependencies[BUNDLE] = spec
      manifest.dsh.profile.bundles.push(BUNDLE)
      writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest, undefined, 2))
      writeFileSync(join(dir, '.dsh-bundled-plugins.json'), JSON.stringify({
        schemaVersion: 1, plugins: { [BUNDLE]: { version, spec, kind: 'tarball' } },
      }))
      vi.mocked(spawnSync).mockClear()
      expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
        .toThrow(BundledPluginError)
      expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
        .toThrow(/cannot extract unsafe\.tgz/)
      expect(tarInvocations()).toEqual([])
      expect(existsSync(join(root, 'escape.txt'))).toBe(false)
      expect(existsSync(join(root, 'outside'))).toBe(false)
    }

    const root = tmp()
    const validBody = rawTarGz([packageManifest])
    const truncated = validBody.subarray(0, 40)
    const record = packagedRecord(BUNDLE, version, 'truncated.tgz', truncated)
    const anchor = writePackagedEntries(root, [{ record, body: truncated }], version)
    const dir = writeProfile(root, 'web')
    const spec = `file:./plugin-packages/${record.file}`
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    manifest.dependencies[BUNDLE] = spec
    manifest.dsh.profile.bundles.push(BUNDLE)
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest, undefined, 2))
    writeFileSync(join(dir, '.dsh-bundled-plugins.json'), JSON.stringify({
      schemaVersion: 1, plugins: { [BUNDLE]: { version, spec, kind: 'tarball' } },
    }))
    vi.mocked(spawnSync).mockClear()
    expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
      .toThrow(BundledPluginError)
    expect(() => ensureDefaultBundledPlugins({ profileName: 'web', profileDir: dir, installAnchor: anchor }))
      .toThrow(/cannot extract truncated\.tgz/)
    expect(tarInvocations()).toEqual([])
  })
})

describe('cleanup path rules', () => {
  it('resolves bundle-owned paths below the Harness home and rejects escapes', () => {
    const root = tmp()
    const entries = parseBundleCleanupEntries([
      { id: 'models-cache', path: 'cache/models-dev.json', kind: 'file', title: 'Models cache' },
    ])
    expect(resolveCleanupPaths(root, entries)[0]?.absolute).toBe(join(root, 'cache', 'models-dev.json'))
    for (const path of ['../outside', 'C:/outside', '/outside', 'cache/../../outside', '']) {
      expect(() => resolveCleanupPaths(root, [{ ...entries[0]!, path }])).toThrow(BundledPluginError)
    }
  })

  it('measures files and directory trees', () => {
    const root = tmp()
    const file = join(root, 'cache', 'models-dev.json')
    mkdirSync(join(root, 'cache'), { recursive: true })
    writeFileSync(file, '12345')
    expect(measureCleanupPath(file)).toEqual({ bytes: 5, files: 1, exists: true })
    expect(measureCleanupPath(join(root, 'absent'))).toEqual({ bytes: 0, files: 0, exists: false })
  })

  it('resolves the declared memory directory below the Harness home and rejects escapes', () => {
    const root = tmp()
    const entries = parseBundleCleanupEntries([
      { id: 'memory-data', path: 'memory', kind: 'directory', title: { en: 'Global memory store' } },
    ])
    expect(resolveCleanupPaths(root, entries)[0]?.absolute).toBe(join(root, 'memory'))
    mkdirSync(join(root, 'memory', 'migration'), { recursive: true })
    writeFileSync(join(root, 'memory', 'GLOBAL.md'), '1234567')
    writeFileSync(join(root, 'memory', 'migration', 'journal.json'), '{}')
    expect(measureCleanupPath(join(root, 'memory'))).toEqual({ bytes: 9, files: 2, exists: true })
    for (const path of ['../memory', 'memory/../../outside', '/memory', 'C:/memory', 'memory\\escape']) {
      expect(() => resolveCleanupPaths(root, [{ ...entries[0]!, path }])).toThrow(BundledPluginError)
    }
  })

  it('resolves the declared personality and persona directories below the Harness home and rejects escapes', () => {
    const root = tmp()
    const entries = parseBundleCleanupEntries([
      { id: 'personality-data', path: 'personality', kind: 'directory', title: { en: 'Global personality data' } },
      { id: 'persona-cards', path: 'persona', kind: 'directory', title: { en: 'Role-play persona cards' } },
    ])
    expect(resolveCleanupPaths(root, entries).map(entry => entry.absolute))
      .toEqual([join(root, 'personality'), join(root, 'persona')])
    mkdirSync(join(root, 'personality', 'legacy'), { recursive: true })
    writeFileSync(join(root, 'personality', 'PERSONALITY.md'), '12345')
    writeFileSync(join(root, 'personality', 'OUTPUT_STYLE.yaml'), 'tone: direct\n')
    mkdirSync(join(root, 'persona'), { recursive: true })
    writeFileSync(join(root, 'persona', 'xiaojingyu.md'), 'card')
    expect(measureCleanupPath(join(root, 'personality'))).toEqual({ bytes: 18, files: 2, exists: true })
    expect(measureCleanupPath(join(root, 'persona'))).toEqual({ bytes: 4, files: 1, exists: true })
    for (const path of ['../personality', 'personality/../../outside', '/persona', 'C:/persona', 'persona\\escape']) {
      expect(() => resolveCleanupPaths(root, [{ ...entries[1]!, path }])).toThrow(BundledPluginError)
    }
  })

  it('validates configuration-named external cleanup declarations and rejects unsupported shapes', () => {
    const entry = {
      id: 'backup-snapshots', rowId: 'home-backup', field: 'destination', defaultDirectory: 'dsh-backups',
      entryPrefix: 'snapshot-', entryManifest: 'manifest.json',
      title: { en: 'Home-backup snapshots', zh: 'home 备份快照' },
    }
    expect(parseBundleExternalCleanupEntries(undefined)).toEqual([])
    expect(parseBundleExternalCleanupEntries([entry])).toEqual([entry])
    expect(parseBundleExternalCleanupEntries([{ ...entry, title: 'Snapshots' }])[0]?.title).toBe('Snapshots')
    for (const invalid of [
      [entry, entry],
      [null],
      [{ ...entry, id: 1 }],
      [{ ...entry, id: '../escape' }],
      [{ ...entry, rowId: 1 }],
      [{ ...entry, rowId: '' }],
      [{ ...entry, field: 1 }],
      [{ ...entry, field: 'nested.field' }],
      [{ ...entry, defaultDirectory: 1 }],
      [{ ...entry, field: undefined }],
      [{ ...entry, defaultDirectory: '..' }],
      [{ ...entry, defaultDirectory: '' }],
      [{ ...entry, defaultDirectory: '/outside' }],
      [{ ...entry, defaultDirectory: 'a\\b' }],
      [{ ...entry, defaultDirectory: 'a:b' }],
      [{ ...entry, defaultDirectory: '../outside' }],
      [{ ...entry, defaultDirectory: 'a/./b' }],
      [{ ...entry, entryPrefix: 1 }],
      [{ ...entry, entryPrefix: '.hidden' }],
      [{ ...entry, entryManifest: 1 }],
      [{ ...entry, entryManifest: '../manifest.json' }],
      [{ ...entry, title: 1 }],
      [{ ...entry, title: { en: 1 } }],
      [{ ...entry, title: { zh: '缺少英文' } }],
      'not-an-array',
    ]) {
      expect(() => parseBundleExternalCleanupEntries(invalid)).toThrow(BundledPluginError)
    }
  })
})
