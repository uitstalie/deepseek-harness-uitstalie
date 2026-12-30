/**
 * Build-produced tarball artifacts for self-developed built-in plugin bundles.
 *
 * A packaged DSH installation carries its self-developed plugin tarballs and a descriptor
 * (`name`, `version`, `file`, `bytes`, `integrity`) beside its runtime, outside the dependency
 * closure. A source checkout resolves the same bundle to a workspace directory link. This
 * package reads both forms, verifies tarball integrity, resolves the local install target used
 * by the Plugins catalog, and installs Web/Desktop defaults as profile dependencies.
 *
 * @module @deepseek-ai/dsh-bundled-plugins
 */

import { createHash } from 'node:crypto'
import {
  existsSync, globSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync,
  symlinkSync, writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { spawnSync } from 'node:child_process'
import { gunzipSync } from 'node:zlib'
import type { DshBundleCleanupEntry, DshBundleExternalCleanupEntry } from '@deepseek-ai/dsh-package-manifest'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { removeGeneratedTree, renameWithRetry } from './retry.ts'

/** Directory beside the running DSH package that carries bundled plugin tarballs. */
export const BUNDLED_PLUGINS_DIR = 'plugin-packages'

/** Descriptor file naming every self-developed built-in plugin tarball. */
export const BUNDLED_PLUGINS_DESCRIPTOR = 'bundled-plugins.json'

/** Marker recording the self-developed default plugins a profile already received. */
export const PROFILE_BUNDLED_PLUGINS_FILE = '.dsh-bundled-plugins.json'

/** Self-developed bundle installed and selected by default in these shipped profile names. */
export const DEFAULT_BUNDLED_PLUGINS: Readonly<Record<string, readonly string[]>> = {
  web: [
    '@deepseek-ai/dsh-uitstalie-fwk-core',
    '@deepseek-ai/dsh-uitstalie-models',
    '@deepseek-ai/dsh-uitstalie-token-calculator',
    '@deepseek-ai/dsh-uitstalie-home-backup',
    '@deepseek-ai/dsh-uitstalie-memory',
    '@deepseek-ai/dsh-uitstalie-personality',
    '@deepseek-ai/dsh-uitstalie-writing-lint',
    '@deepseek-ai/dsh-uitstalie-workspace',
  ],
  desktop: [
    '@deepseek-ai/dsh-uitstalie-fwk-core',
    '@deepseek-ai/dsh-uitstalie-models',
    '@deepseek-ai/dsh-uitstalie-token-calculator',
    '@deepseek-ai/dsh-uitstalie-home-backup',
    '@deepseek-ai/dsh-uitstalie-memory',
    '@deepseek-ai/dsh-uitstalie-personality',
    '@deepseek-ai/dsh-uitstalie-writing-lint',
    '@deepseek-ai/dsh-uitstalie-workspace',
  ],
}

/** One tarball in the self-developed built-in plugin artifact set. */
export interface BundledPluginRecord {
  readonly name: string
  readonly version: string
  readonly file: string
  readonly bytes: number
  readonly integrity: string
  /** Embedded offline display metadata copied from the bundle package at build time. */
  readonly meta?: {
    readonly title: { readonly en: string; readonly [locale: string]: string }
    readonly description: { readonly en: string; readonly [locale: string]: string }
    readonly icon: string
  }
}

/** Descriptor placed beside the tarballs in `plugin-packages`. */
export interface BundledPluginSet {
  readonly schemaVersion: 1
  readonly plugins: readonly BundledPluginRecord[]
}

/** One bundle the running installation offers from its source build or a source checkout. */
export interface BundledPluginArtifact {
  readonly name: string
  readonly version: string
  readonly meta?: BundledPluginRecord['meta']
  /** Packaged tarball form; absent for a source checkout link target. */
  readonly tarball?: BundledPluginRecord & { readonly path: string }
  /** Absolute workspace package directory used by source Web and development Desktop. */
  readonly directory?: string
}

/** Resolved local install target for one bundled plugin. */
export interface BundledPluginTarget {
  readonly name: string
  readonly version: string
  /** Package-manager spec: an absolute `file:` tarball or a source `link:` directory. */
  readonly spec: string
  readonly kind: 'tarball' | 'link'
}

/** One cleanup entry a bundle declares for its own data below `$DSH_HOME`. */
export type BundleCleanupEntry = DshBundleCleanupEntry

/** One configuration-named directory outside `$DSH_HOME` whose verified plugin entries removal may offer separately. */
export type BundleExternalCleanupEntry = DshBundleExternalCleanupEntry

/** Failure reading or installing a self-developed bundled plugin artifact. */
export class BundledPluginError extends HarnessError {
  /**
   * @param message - Explicit user-facing diagnostic.
   * @param code - Stable error code for callers and tests.
   */
  constructor(message: string, override readonly code: 'missing-descriptor' | 'invalid-descriptor' | 'missing-tarball' | 'missing-requirement' | 'integrity' | 'materialize' | 'selected-without-code' | 'invalid-cleanup') {
    super(message, code)
    this.name = 'BundledPluginError'
  }
}

const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/[a-z0-9][a-z0-9._~-]*|[a-z0-9][a-z0-9._~-]*)$/u
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+_-]*$/u
const FILE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.tgz$/u
const INTEGRITY = /^sha512-[A-Za-z0-9+/]+={0,2}$/u

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readJson(path: string): unknown {
  const value: unknown = JSON.parse(readFileSync(path, 'utf8'))
  return value
}

/**
 * Validate a `bundled-plugins.json` descriptor.
 * @param value - Parsed descriptor JSON.
 * @returns The normalized descriptor in name order.
 * @throws {BundledPluginError} For a malformed descriptor or duplicate name/file.
 */
export function parseBundledPluginSet(value: unknown): BundledPluginSet {
  if (!isRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.plugins)) {
    throw new BundledPluginError('bundled-plugins: invalid descriptor', 'invalid-descriptor')
  }
  const plugins = value.plugins.map((entry): BundledPluginRecord => {
    if (!isRecord(entry) || typeof entry.name !== 'string' || !PACKAGE_NAME.test(entry.name)
      || typeof entry.version !== 'string' || !VERSION.test(entry.version)
      || typeof entry.file !== 'string' || !FILE.test(entry.file)
      || typeof entry.bytes !== 'number' || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0
      || typeof entry.integrity !== 'string' || !INTEGRITY.test(entry.integrity)) {
      throw new BundledPluginError('bundled-plugins: invalid plugin record', 'invalid-descriptor')
    }
    let meta: BundledPluginRecord['meta']
    if (entry.meta !== undefined) {
      if (!isRecord(entry.meta) || !isRecord(entry.meta.title) || !isRecord(entry.meta.description)
        || typeof entry.meta.title.en !== 'string' || typeof entry.meta.description.en !== 'string'
        || typeof entry.meta.icon !== 'string' || !entry.meta.icon.startsWith('data:image/')) {
        throw new BundledPluginError('bundled-plugins: invalid plugin metadata', 'invalid-descriptor')
      }
      meta = {
        title: entry.meta.title as Record<string, string> & { en: string },
        description: entry.meta.description as Record<string, string> & { en: string },
        icon: entry.meta.icon,
      }
    }
    return { name: entry.name, version: entry.version, file: entry.file, bytes: entry.bytes, integrity: entry.integrity,
      ...meta === undefined ? {} : { meta } }
  })
  const names = new Set(plugins.map(entry => entry.name))
  const files = new Set(plugins.map(entry => entry.file))
  if (names.size !== plugins.length || files.size !== plugins.length) {
    throw new BundledPluginError('bundled-plugins: duplicate package name or filename', 'invalid-descriptor')
  }
  return { schemaVersion: 1, plugins: [...plugins].sort((left, right) => left.name.localeCompare(right.name)) }
}

/** Resolve the installation as a source checkout root, when its anchor is `<root>/apps/cli/package.json`. */
function sourceCheckoutRoot(installAnchor: string): string | undefined {
  let anchor: string
  try { anchor = realpathSync(installAnchor) } catch (_error) { return undefined }
  const root = resolve(dirname(anchor), '..', '..')
  if (anchor !== join(root, 'apps', 'cli', 'package.json')) return undefined
  try {
    const rootIsh = readJson(join(root, 'package.json'))
    const cli = readJson(anchor)
    if (!isRecord(rootIsh) || rootIsh.name !== '@deepseek-ai/dsh-root') return undefined
    if (!isRecord(cli) || cli.name !== '@deepseek-ai/dsh' || !isRecord(cli.dependencies)
      || !Object.values(cli.dependencies).some(value => typeof value === 'string' && value.startsWith('workspace:'))) return undefined
    return root
  } catch (_error) { return undefined }
}

/** Whether the anchor uses the installed `node_modules/@deepseek-ai/dsh` layout of a packaged DSH. */
function packagedInstallation(installAnchor: string): boolean {
  const parts = installAnchor.replaceAll('\\', '/').split('/')
  return parts.at(-1) === 'package.json' && parts.at(-2) === 'dsh' && parts.at(-3) === '@deepseek-ai' && parts.at(-4) === 'node_modules'
}

/** Candidate directories that may hold the bundled-plugin descriptor, in lookup order. */
function descriptorDirectories(installAnchor: string): string[] {
  const packageDir = dirname(installAnchor)
  const runtimeRoot = resolve(packageDir, '..', '..', '..')
  return [...new Set([join(runtimeRoot, BUNDLED_PLUGINS_DIR), join(packageDir, BUNDLED_PLUGINS_DIR)])]
}

/**
 * Locate the self-developed plugin artifact set the running installation offers.
 * Source checkouts resolve workspace directories; packaged installations read their tarball descriptor.
 * @param installAnchor - Absolute package.json path of the running `@deepseek-ai/dsh`.
 * @returns The artifacts offered by this installation, or undefined for a test installation that carries neither form.
 */
export function readBundledPluginArtifacts(installAnchor: string): readonly BundledPluginArtifact[] | undefined {
  const root = sourceCheckoutRoot(installAnchor)
  if (root !== undefined) {
    const defaults = new Set(Object.values(DEFAULT_BUNDLED_PLUGINS).flat())
    const artifacts: BundledPluginArtifact[] = []
    for (const name of defaults) {
      const matches = globSync('packages/*/*/package.json', { cwd: root })
        .map(file => ({ file: join(root, file), manifest: readJson(join(root, file)) }))
        .filter(entry => isRecord(entry.manifest) && entry.manifest.name === name)
      const selected = matches[0]
      if (matches.length !== 1 || selected === undefined || !isRecord(selected.manifest)) continue
      if (typeof selected.manifest.version !== 'string' || !isRecord(selected.manifest.dsh)
        || !isRecord(selected.manifest.dsh.bundle) || selected.manifest.dsh.bundle.patch === undefined) continue
      const directory = realpathSync(dirname(selected.file))
      const meta = readWorkspaceBundleMeta(directory, selected.manifest)
      artifacts.push({ name, version: selected.manifest.version, directory, ...meta === undefined ? {} : { meta } })
    }
    return artifacts
  }
  for (const directory of descriptorDirectories(installAnchor)) {
    const descriptor = join(directory, BUNDLED_PLUGINS_DESCRIPTOR)
    if (!existsSync(descriptor)) continue
    let set: BundledPluginSet
    try { set = parseBundledPluginSet(readJson(descriptor)) } catch (error) {
      if (error instanceof BundledPluginError) throw error
      throw new BundledPluginError(`bundled-plugins: cannot read ${descriptor}: ${String(error)}`, 'invalid-descriptor')
    }
    return set.plugins.map(record => ({
      name: record.name, version: record.version, ...record.meta === undefined ? {} : { meta: record.meta },
      tarball: { ...record, path: join(directory, record.file) },
    }))
  }
  return undefined
}

/** Read offline display metadata from a source workspace bundle directory. */
function readWorkspaceBundleMeta(directory: string, manifest: Record<string, unknown>): BundledPluginRecord['meta'] {
  if (typeof manifest.icon !== 'string') return undefined
  const iconPath = resolve(directory, manifest.icon)
  if (!existsSync(iconPath)) return undefined
  const extension = iconPath.slice(iconPath.lastIndexOf('.') + 1).toLowerCase()
  let mime = 'jpeg'
  if (extension === 'svg') mime = 'svg+xml'
  else if (extension === 'png') mime = 'png'
  else if (extension === 'webp') mime = 'webp'
  const icon = `data:image/${mime};base64,${readFileSync(iconPath).toString('base64')}`
  const title: Record<string, string> = {}
  const description: Record<string, string> = {}
  const localeDir = join(directory, 'locale')
  if (!existsSync(localeDir)) return undefined
  for (const entry of readdirSync(localeDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    const language = entry.name.slice(0, -'.json'.length)
    let locale: unknown
    try { locale = readJson(join(localeDir, entry.name)) } catch (_error) {
      // An unreadable locale file contributes no metadata; English still decides whether metadata exists.
      continue
    }
    if (!isRecord(locale) || !isRecord(locale.meta)) continue
    if (typeof locale.meta.title === 'string') title[language] = locale.meta.title
    if (typeof locale.meta.description === 'string') description[language] = locale.meta.description
  }
  if (title.en === undefined || description.en === undefined) return undefined
  return {
    title: title as Record<string, string> & { en: string },
    description: description as Record<string, string> & { en: string },
    icon,
  }
}

/** Read and verify the bytes of one packaged bundled-plugin tarball through the runtime Node fs. */
function readVerifiedTarball(record: BundledPluginRecord, directory: string): { readonly path: string; readonly body: Buffer } {
  const path = join(directory, record.file)
  let stat
  try { stat = lstatSync(path) } catch (_error) {
    throw new BundledPluginError(`bundled-plugins: missing tarball ${record.file} for ${record.name}@${record.version}`, 'missing-tarball')
  }
  if (!stat.isFile()) throw new BundledPluginError(`bundled-plugins: ${record.file} is not a regular file`, 'missing-tarball')
  const body = readFileSync(path)
  const integrity = `sha512-${createHash('sha512').update(body).digest('base64')}`
  if (body.byteLength !== record.bytes || integrity !== record.integrity) {
    throw new BundledPluginError(`bundled-plugins: integrity check failed for ${record.file} (${record.name}@${record.version})`, 'integrity')
  }
  return { path, body }
}

/**
 * Verify bytes and sha512 integrity of one packaged bundled-plugin tarball.
 * @param record - Descriptor record naming the file.
 * @param directory - Directory containing the tarball.
 * @returns The tarball's absolute path.
 * @throws {BundledPluginError} When the file is absent, not regular, or its bytes/integrity differ.
 */
export function verifyBundledPluginTarball(record: BundledPluginRecord, directory: string): string {
  return readVerifiedTarball(record, directory).path
}

/**
 * Resolve the local install spec of one self-developed bundled plugin.
 * @param installAnchor - Absolute package.json path of the running `@deepseek-ai/dsh`.
 * @param name - Bundle package name.
 * @returns The target spec and exact version, or undefined when this installation does not offer the bundle.
 * @throws {BundledPluginError} When the packaged tarball fails validation.
 */
export function bundledPluginTarget(installAnchor: string, name: string): BundledPluginTarget | undefined {
  const artifacts = readBundledPluginArtifacts(installAnchor)
  const artifact = artifacts?.find(item => item.name === name)
  if (artifact === undefined) return undefined
  if (artifact.directory !== undefined) {
    return { name, version: artifact.version, spec: `link:${artifact.directory}`, kind: 'link' }
  }
  if (artifact.tarball === undefined) return undefined
  const directory = dirname(artifact.tarball.path)
  const path = verifyBundledPluginTarball(artifact.tarball, directory)
  return { name, version: artifact.version, spec: `file:${path}`, kind: 'tarball' }
}

/**
 * Default bundled plugin package names for one shipped profile name.
 * @param profileName - Shipped profile directory name, such as `web` or `desktop`.
 * @returns Bundle package names the profile installs by default; empty for other profiles.
 */
export function defaultBundledPluginsFor(profileName: string): readonly string[] {
  return DEFAULT_BUNDLED_PLUGINS[profileName] ?? []
}

interface ProfileManifestShape {
  name?: string
  private?: boolean
  dependencies?: Record<string, string>
  dsh?: { profile?: { bundles?: string[] }; [key: string]: unknown }
  [key: string]: unknown
}

function writeJsonAtomic(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(temporary, `${JSON.stringify(value, undefined, 2)}\n`, { mode: 0o600 })
  renameWithRetry(temporary, path)
}

interface ProfileMarker {
  schemaVersion?: 1
  plugins?: Record<string, { version?: string; spec?: string; kind?: string }>
}

function readMarker(path: string): ProfileMarker {
  if (!existsSync(path)) return {}
  try {
    const value = readJson(path)
    if (!isRecord(value)) return {}
    return value
  } catch (error) {
    throw new BundledPluginError(`bundled-plugins: profile marker ${path} is unreadable: ${String(error)}`, 'invalid-descriptor')
  }
}

/** Internal tar parser diagnostic, wrapped into `BundledPluginError` by the archive reader. */
class TarParseError extends /* plain-error: wrapped into BundledPluginError by the archive reader. */ Error {}

const TAR_BLOCK = 512

function tarField(block: Buffer, start: number, length: number): string {
  const field = block.subarray(start, start + length)
  const end = field.indexOf(0)
  return field.subarray(0, end === -1 ? field.length : end).toString('utf8')
}

function tarNumber(block: Buffer, start: number, length: number, label: string): number {
  const field = block.subarray(start, start + length)
  const first = field[0] ?? 0
  if (first >= 0x80) {
    if ((first & 0x40) !== 0) throw new TarParseError(`${label} is negative`)
    let value = first & 0x3f
    for (let index = 1; index < field.length; index += 1) {
      value = value * 256 + (field[index] ?? 0)
      if (!Number.isSafeInteger(value)) throw new TarParseError(`${label} is out of range`)
    }
    return value
  }
  const text = tarField(block, start, length).trim()
  if (text === '') return 0
  if (!/^[0-7]+$/u.test(text)) throw new TarParseError(`${label} is malformed`)
  const value = Number.parseInt(text, 8)
  if (!Number.isSafeInteger(value)) throw new TarParseError(`${label} is out of range`)
  return value
}

function tarHeaderChecksum(block: Buffer): number {
  let total = 0
  for (let index = 0; index < TAR_BLOCK; index += 1) {
    total += index >= 148 && index < 156 ? 0x20 : (block[index] ?? 0)
  }
  return total
}

function parsePaxRecords(content: Buffer): Map<string, string> {
  const records = new Map<string, string>()
  let offset = 0
  while (offset < content.length) {
    const space = content.indexOf(0x20, offset)
    if (space <= offset) throw new TarParseError('PAX record has no length')
    const lengthText = content.subarray(offset, space).toString('ascii')
    if (!/^[0-9]+$/u.test(lengthText)) throw new TarParseError('PAX record length is malformed')
    const length = Number(lengthText)
    if (!Number.isSafeInteger(length) || length <= space - offset + 1 || offset + length > content.length) {
      throw new TarParseError('PAX record length is out of range')
    }
    const record = content.subarray(space + 1, offset + length)
    if (record[record.length - 1] !== 0x0a) throw new TarParseError('PAX record is not newline-terminated')
    const text = record.subarray(0, record.length - 1).toString('utf8')
    const separator = text.indexOf('=')
    if (separator <= 0) throw new TarParseError('PAX record has no key')
    records.set(text.slice(0, separator), text.slice(separator + 1))
    offset += length
  }
  return records
}

function tarContentString(content: Buffer): string {
  const end = content.indexOf(0)
  return content.subarray(0, end === -1 ? content.length : end).toString('utf8')
}

function normalizeTarPath(raw: string, label: string): string {
  if (raw === '' || raw.includes('\0') || raw.includes('\\') || raw.includes(':')) {
    throw new TarParseError(`${label} path ${JSON.stringify(raw)} is unsafe`)
  }
  let text = raw
  while (text.startsWith('./')) text = text.slice(2)
  if (text.startsWith('/') || /^[A-Za-z]:/u.test(text)) {
    throw new TarParseError(`${label} path ${JSON.stringify(raw)} is absolute`)
  }
  text = text.replace(/\/+$/u, '')
  const parts = text === '' ? [] : text.split('/')
  if (parts.length === 0 || parts.some(part => part === '' || part === '.' || part === '..')) {
    throw new TarParseError(`${label} path ${JSON.stringify(raw)} escapes the package directory`)
  }
  if (parts[0] !== 'package') {
    throw new TarParseError(`${label} path ${JSON.stringify(raw)} is outside package/`)
  }
  return parts.join('/')
}

function assertTarSymlinkTarget(entryPath: string, raw: string): void {
  if (raw === '' || raw.includes('\0') || raw.includes('\\') || raw.includes(':') || raw.startsWith('/')) {
    throw new TarParseError(`tar symlink ${JSON.stringify(entryPath)} has unsafe target ${JSON.stringify(raw)}`)
  }
  const parts = entryPath.split('/').slice(0, -1)
  for (const part of raw.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (parts.length <= 1) {
        throw new TarParseError(`tar symlink ${JSON.stringify(entryPath)} escapes the package directory`)
      }
      parts.pop()
      continue
    }
    parts.push(part)
  }
  if (parts.length === 0 || parts[0] !== 'package') {
    throw new TarParseError(`tar symlink ${JSON.stringify(entryPath)} escapes the package directory`)
  }
}

/** Inspect gzip-compressed tar bytes read through the runtime fs, rejecting unsafe entries before extraction. */
function inspectTarball(body: Buffer): { readonly manifest?: Buffer } {
  let archive: Buffer
  try {
    archive = gunzipSync(body)
  } catch (error) {
    throw new TarParseError(`gzip archive is unreadable: ${error instanceof Error ? error.message : String(error)}`)
  }
  const globalPax = new Map<string, string>()
  let pendingPax = new Map<string, string>()
  let pendingPath: string | undefined
  let pendingLink: string | undefined
  let manifest: Buffer | undefined
  let offset = 0
  let terminated = false
  while (offset < archive.length) {
    if (offset + TAR_BLOCK > archive.length) throw new TarParseError('tar header is truncated')
    const header = archive.subarray(offset, offset + TAR_BLOCK)
    if (header.every(byte => byte === 0)) {
      terminated = true
      break
    }
    if (tarNumber(header, 148, 8, 'tar header checksum') !== tarHeaderChecksum(header)) {
      throw new TarParseError('tar header checksum mismatch')
    }
    const rawName = tarField(header, 0, 100)
    const prefix = tarField(header, 345, 155)
    const headerName = prefix === '' ? rawName : `${prefix}/${rawName}`
    const headerLink = tarField(header, 157, 100)
    const headerSize = tarNumber(header, 124, 12, 'tar entry size')
    const type = String.fromCharCode(header[156] ?? 0)
    const bodyStart = offset + TAR_BLOCK
    if (bodyStart + headerSize + ((TAR_BLOCK - (headerSize % TAR_BLOCK)) % TAR_BLOCK) > archive.length) {
      throw new TarParseError('tar entry data is truncated')
    }
    const headerContent = archive.subarray(bodyStart, bodyStart + headerSize)
    offset = bodyStart + headerSize + ((TAR_BLOCK - (headerSize % TAR_BLOCK)) % TAR_BLOCK)
    if (type === 'x' || type === 'g') {
      const records = parsePaxRecords(headerContent)
      if (type === 'g') {
        for (const [key, value] of records) globalPax.set(key, value)
      } else {
        pendingPax = records
      }
      continue
    }
    if (type === 'L') {
      pendingPath = tarContentString(headerContent)
      continue
    }
    if (type === 'K') {
      pendingLink = tarContentString(headerContent)
      continue
    }
    const rawEntryPath = pendingPath ?? pendingPax.get('path') ?? globalPax.get('path') ?? headerName
    const rawEntryLink = pendingLink ?? pendingPax.get('linkpath') ?? globalPax.get('linkpath') ?? headerLink
    const paxSize = pendingPax.get('size') ?? globalPax.get('size')
    pendingPax = new Map()
    pendingPath = undefined
    pendingLink = undefined
    let entryContent = headerContent
    if (paxSize !== undefined) {
      if (!/^[0-9]+$/u.test(paxSize)) throw new TarParseError('PAX entry size is malformed')
      const entrySize = Number(paxSize)
      if (!Number.isSafeInteger(entrySize) || bodyStart + entrySize > archive.length) {
        throw new TarParseError('PAX entry data is truncated')
      }
      const nextOffset = bodyStart + entrySize + ((TAR_BLOCK - (entrySize % TAR_BLOCK)) % TAR_BLOCK)
      if (nextOffset > archive.length) throw new TarParseError('PAX entry data is truncated')
      entryContent = archive.subarray(bodyStart, bodyStart + entrySize)
      offset = nextOffset
    }
    const entryPath = normalizeTarPath(rawEntryPath, 'tar entry')
    if (type === '0' || type === '\0' || type === '7') {
      if (entryPath === 'package/package.json') {
        if (manifest !== undefined) throw new TarParseError('tar has duplicate package/package.json entries')
        manifest = Buffer.from(entryContent)
      }
    } else if (type === '5') {
      // Directory entries carry no payload to validate beyond their path.
    } else if (type === '2') {
      assertTarSymlinkTarget(entryPath, rawEntryLink)
    } else if (type === '1') {
      normalizeTarPath(rawEntryLink, 'tar hard link')
    } else {
      throw new TarParseError(`tar entry ${JSON.stringify(rawEntryPath)} has unsupported type ${JSON.stringify(type)}`)
    }
  }
  if (!terminated) throw new TarParseError('tar archive is truncated')
  return manifest === undefined ? {} : { manifest }
}

function readTarballPackageJson(body: Buffer, file: string): Buffer {
  let inspected: { readonly manifest?: Buffer }
  try {
    inspected = inspectTarball(body)
  } catch (error) {
    throw new BundledPluginError(`bundled-plugins: cannot read package.json from ${file}: ${String(error)}`, 'materialize')
  }
  if (inspected.manifest === undefined) {
    throw new BundledPluginError(`bundled-plugins: cannot read package.json from ${file}: package/package.json was not found in the archive`, 'materialize')
  }
  return inspected.manifest
}

function validateTarballForExtraction(body: Buffer, file: string): void {
  let inspected: { readonly manifest?: Buffer }
  try {
    inspected = inspectTarball(body)
  } catch (error) {
    throw new BundledPluginError(`bundled-plugins: cannot extract ${file}: ${String(error)}`, 'materialize')
  }
  if (inspected.manifest === undefined) {
    throw new BundledPluginError(`bundled-plugins: cannot extract ${file}: package/package.json was not found in the archive`, 'materialize')
  }
}

/** Extract the bundled tarball beneath `node_modules/<name>` as the npm package directory. */
function materializeTarball(tarball: string, profileDir: string, record: BundledPluginRecord): void {
  const destination = join(profileDir, 'node_modules', ...record.name.split('/'))
  const staging = join(profileDir, `.bundled-plugins-staging-${process.pid}-${Date.now()}`)
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging, { recursive: true })
  try {
    let body: Buffer
    try {
      body = readFileSync(tarball)
    } catch (error) {
      throw new BundledPluginError(`bundled-plugins: cannot extract ${record.file}: ${String(error)}`, 'materialize')
    }
    validateTarballForExtraction(body, record.file)
    const result = spawnSync('tar', ['-xzf', tarball, '-C', staging], { encoding: 'utf8' })
    if (result.status !== 0) {
      const detail = result.stderr.trim() !== '' ? result.stderr.trim() : String(result.error ?? '')
      throw new BundledPluginError(`bundled-plugins: cannot extract ${record.file}: ${detail}`, 'materialize')
    }
    const extracted = join(staging, 'package')
    let manifest: unknown
    try { manifest = readJson(join(extracted, 'package.json')) } catch (error) {
      throw new BundledPluginError(`bundled-plugins: extracted ${record.file} has no readable package.json: ${String(error)}`, 'materialize')
    }
    if (!isRecord(manifest) || manifest.name !== record.name || manifest.version !== record.version) {
      throw new BundledPluginError(`bundled-plugins: extracted ${record.file} is not ${record.name}@${record.version}`, 'materialize')
    }
    // A new host process has no reuse record, but the installed tree may already match this tarball exactly.
    // Reusing it avoids replacing a directory that another process may still have open on Windows.
    const extractedDigest = digestMaterializedTree(extracted)
    if (existsSync(destination)) {
      let currentDigest: string | undefined
      try {
        currentDigest = digestMaterializedTree(destination)
      } catch {
        // Missing, unreadable, or altered installed content cannot be reused and is replaced below.
      }
      if (currentDigest === extractedDigest) return
    }
    mkdirSync(dirname(destination), { recursive: true })
    const backup = `${destination}.old-${process.pid}-${Date.now()}`
    const hadDestination = existsSync(destination)
    if (hadDestination) {
      try {
        renameWithRetry(destination, backup)
      } catch (error) {
        throw new BundledPluginError(`bundled-plugins: cannot move the existing ${record.name} aside for replacement: ${String(error)}`, 'materialize')
      }
    }
    try {
      renameWithRetry(extracted, destination)
    } catch (error) {
      if (hadDestination) {
        try {
          renameWithRetry(backup, destination)
        } catch (rollbackError) {
          throw new BundledPluginError(
            `bundled-plugins: cannot place ${record.name} in the profile: ${String(error)}; restoring the previous package also failed: ${String(rollbackError)}; the previous package remains at ${backup}`,
            'materialize',
          )
        }
      }
      throw new BundledPluginError(`bundled-plugins: cannot place ${record.name} in the profile: ${String(error)}`, 'materialize')
    }
    if (hadDestination) {
      try {
        removeGeneratedTree(backup)
      } catch (error) {
        // The new package is already in place; a lingering backup is reported for cleanup and must not abort startup.
        console.warn(`bundled-plugins: installed ${record.name}@${record.version} but could not remove the previous copy at ${backup}: ${String(error)}`)
      }
    }
  } finally {
    try {
      removeGeneratedTree(staging)
    } catch (error) {
      console.warn(`bundled-plugins: cannot remove materialization staging directory ${staging}: ${String(error)}`)
    }
  }
}

interface VerifiedMaterialization {
  readonly artifactKey: string
  readonly treeDigest: string
}

/**
 * Process-local record of a tarball this process verified, copied, and extracted into a profile.
 * Reuse is limited to the current process; a new process or profile materializes from its verified source.
 */
const verifiedMaterializations = new Map<string, VerifiedMaterialization>()

function materializationKey(profileDir: string, name: string): string {
  return `${resolve(profileDir)}\0${name}`
}

/** Bind a verification record to the artifact bytes, version, file name, and source location. */
function tarballArtifactKey(artifact: BundledPluginRecord & { readonly path: string }): string {
  return JSON.stringify([
    artifact.name, artifact.version, artifact.file, artifact.bytes, artifact.integrity, resolve(artifact.path),
  ])
}

/** Hash every extracted entry so reuse detects deleted, replaced, or modified package files. */
function digestMaterializedTree(root: string): string {
  const hash = createHash('sha512')
  const visit = (directory: string, relativeDirectory: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const relativePath = relativeDirectory === '' ? name : `${relativeDirectory}/${name}`
      const absolutePath = join(directory, name)
      const stat = lstatSync(absolutePath)
      if (stat.isSymbolicLink()) {
        hash.update(`link\0${relativePath}\0${readlinkSync(absolutePath)}\0`)
      } else if (stat.isDirectory()) {
        hash.update(`directory\0${relativePath}\0`)
        visit(absolutePath, relativePath)
      } else {
        /* v8 ignore next -- tar extraction yields files, links, and directories; other node types fail digesting. */
        if (!stat.isFile()) throw new BundledPluginError(`bundled-plugins: materialized ${relativePath} is not a regular file, directory, or symbolic link`, 'materialize')
        hash.update(`file\0${relativePath}\0${stat.size}\0`)
        hash.update(readFileSync(absolutePath))
        hash.update('\0')
      }
    }
  }
  visit(root, '')
  return hash.digest('base64')
}

/**
 * Whether this process already verified and materialized the current artifact as this profile's tree.
 * The profile copy and extracted tree are re-read on every check; any deviation requires rematerialization.
 */
function hasVerifiedMaterialization(profileDir: string, artifact: BundledPluginRecord & { readonly path: string }): boolean {
  const verified = verifiedMaterializations.get(materializationKey(profileDir, artifact.name))
  if (verified === undefined || verified.artifactKey !== tarballArtifactKey(artifact)) return false
  try {
    verifyBundledPluginTarball(artifact, join(profileDir, BUNDLED_PLUGINS_DIR))
    return digestMaterializedTree(join(profileDir, 'node_modules', ...artifact.name.split('/'))) === verified.treeDigest
  } catch (_error) {
    // A missing, altered, or unreadable profile copy or extracted tree is not a valid cache hit.
    return false
  }
}

/** Link a source workspace bundle directory as the profile package. */
function materializeLink(directory: string, profileDir: string, name: string, version: string): void {
  const destination = join(profileDir, 'node_modules', ...name.split('/'))
  mkdirSync(dirname(destination), { recursive: true })
  if (existsSync(destination)) {
    const manifest = join(destination, 'package.json')
    let current: unknown
    try { current = readJson(manifest) } catch (_error) {
      // An unreadable existing link is replaced below.
      current = undefined
    }
    if (isRecord(current) && current.name === name && current.version === version) return
    rmSync(destination, { recursive: true, force: true })
  }
  symlinkSync(directory, destination, process.platform === 'win32' ? 'junction' : 'dir')
}

function copyTarball(source: string, profileDir: string, file: string): string {
  const directory = join(profileDir, BUNDLED_PLUGINS_DIR)
  mkdirSync(directory, { recursive: true })
  const destination = join(directory, file)
  if (existsSync(destination)) {
    const sourceBody = readFileSync(source)
    const currentBody = readFileSync(destination)
    if (sourceBody.equals(currentBody)) return destination
  }
  const temporary = `${destination}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(temporary, readFileSync(source))
  renameWithRetry(temporary, destination)
  return destination
}

/** Read the bundle requirement names declared inside one offered source or tarball artifact. */
function readBundleArtifactRequires(artifact: BundledPluginArtifact): readonly string[] {
  let manifest: unknown
  if (artifact.directory !== undefined) {
    try {
      manifest = readJson(join(artifact.directory, 'package.json'))
    } catch (error) {
      throw new BundledPluginError(`bundled-plugins: cannot read package.json for ${artifact.name}: ${String(error)}`, 'invalid-descriptor')
    }
  } else if (artifact.tarball !== undefined) {
    const verified = readVerifiedTarball(artifact.tarball, dirname(artifact.tarball.path))
    const manifestBody = readTarballPackageJson(verified.body, artifact.tarball.file)
    try {
      manifest = JSON.parse(manifestBody.toString('utf8'))
    } catch (error) {
      throw new BundledPluginError(`bundled-plugins: package.json inside ${artifact.tarball.file} is unreadable: ${String(error)}`, 'materialize')
    }
    if (!isRecord(manifest) || manifest.name !== artifact.name || manifest.version !== artifact.version) {
      throw new BundledPluginError(
        `bundled-plugins: package.json inside ${artifact.tarball.file} is not ${artifact.name}@${artifact.version}`,
        'materialize',
      )
    }
  } else {
    return []
  }
  if (!isRecord(manifest) || !isRecord(manifest.dsh) || !isRecord(manifest.dsh.bundle)) return []
  const requires = manifest.dsh.bundle.requires
  if (requires === undefined) return []
  if (!Array.isArray(requires) || requires.some(item => typeof item !== 'string' || item === '')) {
    throw new BundledPluginError(`bundled-plugins: ${artifact.name} declares malformed dsh.bundle.requires`, 'invalid-descriptor')
  }
  return requires as readonly string[]
}

/** Required bundles of one bundle, dependencies first and excluding the bundle itself. */
function bundleRequirementClosure(name: string, requiresByBundle: ReadonlyMap<string, readonly string[]>): string[] {
  const order: string[] = []
  const visiting = new Set<string>()
  const done = new Set<string>()
  const visit = (current: string): void => {
    if (done.has(current) || visiting.has(current)) return
    visiting.add(current)
    for (const required of requiresByBundle.get(current) ?? []) visit(required)
    visiting.delete(current)
    done.add(current)
    order.push(current)
  }
  visit(name)
  return order.filter(item => item !== name)
}

/** Order default bundles so every required bundle precedes the defaults that require it. */
function orderDefaultBundles(wanted: readonly string[], requiresByBundle: ReadonlyMap<string, readonly string[]>): string[] {
  const order: string[] = []
  const visiting = new Set<string>()
  const done = new Set<string>()
  const visit = (name: string): void => {
    if (!wanted.includes(name) || done.has(name) || visiting.has(name)) return
    visiting.add(name)
    for (const required of requiresByBundle.get(name) ?? []) visit(required)
    visiting.delete(name)
    done.add(name)
    order.push(name)
  }
  for (const name of wanted) visit(name)
  return order
}

/**
 * Install or migrate the self-developed default plugins of a Web or Desktop profile.
 *
 * A new profile receives the bundle as a profile dependency, its local target materialized under
 * `node_modules`, and its name appended to `dsh.profile.bundles`. A profile that already recorded
 * the default keeps a user's removal. An installed dependency follows the running DSH version:
 * the tarball copy and package directory are replaced and the recorded `file:` dependency updated.
 * A selected bundle whose dependency or package files are missing fails explicitly.
 * @param options - Profile name, profile directory, and the running installation anchor.
 * @returns Names of plugins installed or upgraded by this call.
 * @throws {BundledPluginError} When a packaged artifact is missing or invalid, or an installed default cannot be materialized.
 */
export function ensureDefaultBundledPlugins(options: {
  readonly profileName: string
  readonly profileDir: string
  readonly installAnchor: string
}): readonly string[] {
  const wanted = defaultBundledPluginsFor(options.profileName)
  if (wanted.length === 0) return []
  const manifestPath = join(options.profileDir, 'package.json')
  if (!existsSync(manifestPath)) return []
  const markerPath = join(options.profileDir, PROFILE_BUNDLED_PLUGINS_FILE)
  const marker = readMarker(markerPath)
  const artifacts = readBundledPluginArtifacts(options.installAnchor)
  const installedLayout = packagedInstallation(options.installAnchor)
  const source = sourceCheckoutRoot(options.installAnchor) !== undefined
  if (artifacts === undefined) {
    if (installedLayout) {
      throw new BundledPluginError(`bundled-plugins: packaged DSH installation at ${options.installAnchor} carries no ${BUNDLED_PLUGINS_DIR}/${BUNDLED_PLUGINS_DESCRIPTOR}`, 'missing-descriptor')
    }
    return []
  }
  if ((installedLayout || source) && artifacts.length === 0) {
    throw new BundledPluginError('bundled-plugins: the installation offers no self-developed plugin artifacts', 'missing-descriptor')
  }
  let manifest: ProfileManifestShape
  try {
    const parsed = readJson(manifestPath)
    if (!isRecord(parsed)) throw /* plain-error: wrapped as invalid-descriptor below */ new Error('manifest is not an object')
    manifest = parsed
  } catch (error) {
    throw new BundledPluginError(`bundled-plugins: cannot read profile manifest ${manifestPath}: ${String(error)}`, 'invalid-descriptor')
  }
  manifest.dependencies ??= {}
  manifest.dsh ??= {}
  manifest.dsh.profile ??= {}
  manifest.dsh.profile.bundles ??= []
  const bundles = manifest.dsh.profile.bundles
  const plugins = marker.plugins ?? {}
  const pendingWork = wanted.some((name) => {
    const artifact = artifacts.find(item => item.name === name)
    if (artifact === undefined) return false
    const recorded = plugins[name]
    return recorded === undefined
      ? manifest.dependencies?.[name] === undefined
      : recorded.version !== artifact.version
  })
  const requiresByBundle = new Map<string, readonly string[]>()
  if (pendingWork) {
    for (const name of wanted) {
      const artifact = artifacts.find(item => item.name === name)
      if (artifact === undefined) continue
      const requires = readBundleArtifactRequires(artifact)
      if (requires.length > 0) requiresByBundle.set(name, requires)
    }
    for (const [name, requires] of requiresByBundle) {
      for (const required of requires) {
        if (!artifacts.some(item => item.name === required) && manifest.dependencies[required] === undefined) {
          throw new BundledPluginError(`bundled-plugins: ${name} requires ${required}, which this installation does not offer and the profile does not provide`, 'missing-requirement')
        }
      }
    }
  }
  const changed: string[] = []
  let manifestChanged = false
  let markerChanged = false
  for (const name of orderDefaultBundles(wanted, requiresByBundle)) {
    const artifact = artifacts.find(item => item.name === name)
    if (artifact === undefined) {
      if (marker.plugins?.[name] !== undefined && manifest.dependencies[name] !== undefined) {
        throw new BundledPluginError(`bundled-plugins: bundled plugin ${name} is missing from this DSH installation`, 'missing-tarball')
      }
      continue
    }
    const dependency = manifest.dependencies[name]
    const hadDependency = dependency !== undefined
    const selected = bundles.includes(name)
    const recorded = plugins[name]
    if (recorded === undefined && dependency === undefined) {
      // First installation: materialize the target, then record the file:/link: dependency and selection.
      const requirements = bundleRequirementClosure(name, requiresByBundle)
      // A required default the user explicitly removed stays removed; leave the dependent uninstalled until it returns.
      if (requirements.some(required => manifest.dependencies?.[required] === undefined)) continue
      // An installed but deselected required default is selected again before the dependent that defaults to on.
      for (const required of requirements) {
        if (manifest.dependencies[required] !== undefined && !bundles.includes(required)) {
          bundles.push(required)
          manifestChanged = true
        }
      }
    } else if (recorded !== undefined && dependency === undefined) {
      if (selected) {
        throw new BundledPluginError(`bundled-plugins: profile ${options.profileName} selects ${name} but its dependency was removed; reinstall it from the Plugins catalog or deselect it`, 'selected-without-code')
      }
      continue
    }
    let spec: string
    let kind: 'tarball' | 'link'
    if (artifact.directory !== undefined) {
      spec = `link:${artifact.directory}`
      kind = 'link'
      materializeLink(artifact.directory, options.profileDir, name, artifact.version)
    } else if (artifact.tarball !== undefined) {
      const directory = dirname(artifact.tarball.path)
      const tarball = verifyBundledPluginTarball(artifact.tarball, directory)
      if (!hasVerifiedMaterialization(options.profileDir, artifact.tarball)) {
        const cacheKey = materializationKey(options.profileDir, name)
        verifiedMaterializations.delete(cacheKey)
        const copied = copyTarball(tarball, options.profileDir, artifact.tarball.file)
        materializeTarball(copied, options.profileDir, artifact.tarball)
        verifiedMaterializations.set(cacheKey, {
          artifactKey: tarballArtifactKey(artifact.tarball),
          treeDigest: digestMaterializedTree(join(options.profileDir, 'node_modules', ...name.split('/'))),
        })
      }
      spec = `file:./${BUNDLED_PLUGINS_DIR}/${artifact.tarball.file}`
      kind = 'tarball'
    } else {
      throw new BundledPluginError(`bundled-plugins: ${name} has no installable artifact`, 'missing-tarball')
    }
    if (dependency !== spec) {
      manifest.dependencies[name] = spec
      manifestChanged = true
    }
    const upgrading = recorded !== undefined && (recorded.version !== artifact.version || recorded.spec !== spec)
    if (recorded === undefined || upgrading) {
      if (recorded === undefined && !hadDependency && !selected) {
        bundles.push(name)
        manifestChanged = true
      }
      plugins[name] = { version: artifact.version, spec, kind }
      markerChanged = true
      changed.push(name)
    } else if (!existsSync(join(options.profileDir, 'node_modules', ...name.split('/'), 'package.json'))) {
      throw new BundledPluginError(`bundled-plugins: profile ${options.profileName} records ${name}@${artifact.version} but its package files are missing; reinstall it from the Plugins catalog`, 'selected-without-code')
    }
  }
  if (manifestChanged) writeJsonAtomic(manifestPath, manifest)
  if (markerChanged || !existsSync(markerPath)) {
    writeJsonAtomic(markerPath, { schemaVersion: 1, plugins })
  }
  return changed
}

/**
 * Convert declared cleanup paths into safe absolute paths below the Harness home.
 * @param home - Harness home root.
 * @param entries - Cleanup entries declared by a bundle.
 * @returns Absolute paths with validated containment.
 * @throws {BundledPluginError} For an absolute path, traversal, or a path outside the Harness home.
 */
export function resolveCleanupPaths(
  home: string,
  entries: readonly BundleCleanupEntry[],
): readonly (BundleCleanupEntry & { readonly absolute: string })[] {
  const root = resolve(home)
  const ids = new Set<string>()
  return entries.map((entry) => {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u.test(entry.id) || ids.has(entry.id)) {
      throw new BundledPluginError(`bundled-plugins: invalid or duplicate cleanup id ${JSON.stringify(entry.id)}`, 'invalid-cleanup')
    }
    ids.add(entry.id)
    if (entry.path === '' || isAbsolute(entry.path) || entry.path.includes('\\') || entry.path.includes(':')) {
      throw new BundledPluginError(`bundled-plugins: cleanup path ${JSON.stringify(entry.path)} must be relative to the Harness home`, 'invalid-cleanup')
    }
    const parts = entry.path.split('/')
    if (parts.some(part => part === '' || part === '.' || part === '..')) {
      throw new BundledPluginError(`bundled-plugins: cleanup path ${JSON.stringify(entry.path)} escapes the Harness home`, 'invalid-cleanup')
    }
    const absolute = resolve(root, ...parts)
    const normalized = relative(root, absolute)
    if (normalized === '' || normalized.startsWith('..') || isAbsolute(normalized) || !absolute.startsWith(root + sep)) {
      throw new BundledPluginError(`bundled-plugins: cleanup path ${JSON.stringify(entry.path)} is outside the Harness home`, 'invalid-cleanup')
    }
    return { ...entry, absolute }
  })
}

/**
 * Measure a regular file or directory tree without following links outside it.
 * @param path - Absolute path to measure.
 * @returns Total bytes and file count; zero when absent.
 */
export function measureCleanupPath(path: string): { bytes: number; files: number; exists: boolean } {
  let stat
  try { stat = lstatSync(path) } catch (_error) { return { bytes: 0, files: 0, exists: false } }
  if (stat.isFile()) return { bytes: stat.size, files: 1, exists: true }
  if (!stat.isDirectory()) return { bytes: 0, files: 0, exists: true }
  let bytes = 0
  let files = 0
  const visit = (directory: string): void => {
    const entries = readdirSync(directory, { withFileTypes: true })
    for (const entry of entries) {
      const child = join(directory, entry.name)
      let childStat
      try { childStat = lstatSync(child) } catch (_error) { continue }
      if (childStat.isSymbolicLink()) continue
      if (childStat.isDirectory()) visit(child)
      else if (childStat.isFile()) { bytes += childStat.size; files += 1 }
    }
  }
  visit(path)
  return { bytes, files, exists: true }
}

/**
 * Validate bundle cleanup metadata from a bundle's `package.json` `dsh.bundle.cleanup` declaration.
 * @param value - Raw declaration value.
 * @returns Validated entries; empty when absent.
 * @throws {BundledPluginError} For a malformed declaration.
 */
export function parseBundleCleanupEntries(value: unknown): readonly BundleCleanupEntry[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new BundledPluginError('bundled-plugins: dsh.bundle.cleanup must be an array', 'invalid-cleanup')
  return value.map((entry) => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.path !== 'string'
      || (entry.kind !== 'file' && entry.kind !== 'directory')
      || (typeof entry.title !== 'string' && !(isRecord(entry.title) && typeof entry.title.en === 'string'))) {
      throw new BundledPluginError('bundled-plugins: invalid dsh.bundle.cleanup entry', 'invalid-cleanup')
    }
    return { id: entry.id, path: entry.path, kind: entry.kind, title: entry.title as BundleCleanupEntry['title'] }
  })
}

const CLEANUP_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u
const CLEANUP_CONFIG_FIELD = /^[A-Za-z_$][A-Za-z0-9_$]*$/u
const CLEANUP_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u

/**
 * Validate bundle external cleanup metadata from a bundle's `package.json` `dsh.bundle.externalCleanup` declaration.
 * Entries name a profile row and config field whose resolved directory lies outside the Harness home; removal keeps it
 * unless the person selects the item, and even then only verified plugin-written entries inside it are removed.
 * @param value - Raw declaration value.
 * @returns Validated entries; empty when absent.
 * @throws {BundledPluginError} For a malformed declaration.
 */
export function parseBundleExternalCleanupEntries(value: unknown): readonly BundleExternalCleanupEntry[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    throw new BundledPluginError('bundled-plugins: dsh.bundle.externalCleanup must be an array', 'invalid-cleanup')
  }
  const ids = new Set<string>()
  return value.map((entry): BundleExternalCleanupEntry => {
    if (!isRecord(entry)
      || typeof entry.id !== 'string' || !CLEANUP_ID.test(entry.id) || ids.has(entry.id)
      || typeof entry.rowId !== 'string' || entry.rowId === ''
      || typeof entry.field !== 'string' || !CLEANUP_CONFIG_FIELD.test(entry.field)
      || typeof entry.defaultDirectory !== 'string'
      || typeof entry.entryPrefix !== 'string' || !CLEANUP_SEGMENT.test(entry.entryPrefix)
      || typeof entry.entryManifest !== 'string' || !CLEANUP_SEGMENT.test(entry.entryManifest)
      || (typeof entry.title !== 'string' && !(isRecord(entry.title) && typeof entry.title.en === 'string'))) {
      throw new BundledPluginError('bundled-plugins: invalid dsh.bundle.externalCleanup entry', 'invalid-cleanup')
    }
    const parts = entry.defaultDirectory.split('/')
    if (entry.defaultDirectory === '' || isAbsolute(entry.defaultDirectory) || entry.defaultDirectory.includes('\\')
      || entry.defaultDirectory.includes(':') || parts.some(part => !CLEANUP_SEGMENT.test(part))) {
      throw new BundledPluginError('bundled-plugins: externalCleanup defaultDirectory must stay below the user home', 'invalid-cleanup')
    }
    ids.add(entry.id)
    return {
      id: entry.id,
      title: entry.title as BundleExternalCleanupEntry['title'],
      rowId: entry.rowId,
      field: entry.field,
      defaultDirectory: entry.defaultDirectory,
      entryPrefix: entry.entryPrefix,
      entryManifest: entry.entryManifest,
    }
  })
}

export {
  DEFAULT_SNAPSHOT_MANIFEST, DEFAULT_SNAPSHOT_PREFIX, SnapshotPathError, canonicalizeSnapshotPath,
  inspectSnapshotDirectory, isOwnedSnapshotDirectory, isUnsafeSnapshotDestination, pathKey,
  scanOwnedSnapshots, scanSnapshotCandidates,
} from './snapshot-ownership.ts'
export type { OwnedSnapshot, SnapshotOwnership, SnapshotProblem, SnapshotScanOptions } from './snapshot-ownership.ts'
