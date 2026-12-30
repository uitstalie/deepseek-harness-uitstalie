/** Persistent manager behavior through a real profile Include and Loader. */
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { Socket } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execa } from 'execa'
import { Context } from '@deepseek-ai/cordis'
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from 'vitest'
import {
  boot, composeEntries, initProfile, loadProfileDirectory, readProfilePatches, readProfileManifest,
  reconcileProfilePatches, PluginPackages, readPluginMeta, getDshRuntimeVersion,
  type ProfileContext, type RuntimeResolution,
} from '@deepseek-ai/dsh-app-boot'
import { OPTIONAL_BUNDLES, OFFICIAL_ON_DEMAND_CATALOG, PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'
import FeatureService from '@deepseek-ai/dsh-feature'
import PluginManager, { type Config, type PluginChange, type PluginInstallLogChunk, type PluginInstallProgress, type PluginInstallRequestId } from '../src/index.ts'
import type { PluginEntryId, PluginOperation } from '../src/types.ts'
import Hmr from '@deepseek-ai/dsh-hmr'
import Timer from '@deepseek-ai/cordis-plugin-timer'
import type { PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import { Group } from '@deepseek-ai/cordis-plugin-loader'
import * as operations from '../src/operations.ts'
import * as githubConnection from '../src/github-connection.ts'
import * as gitTransport from '../src/git-transport.ts'
import { parse, parseDocument } from 'yaml'
import { agentEvents, type Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import type { Session as SessionInterface } from '@deepseek-ai/dsh-session'
import { createUnpublishedSession, MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import { formatPluginMention } from '../src/grammar.ts'
import { isolateGitCommandLineConfig } from './git-environment.ts'

/** A fresh Memory-backed provider owned by the calling test. */
async function memoryFixtureContext(): Promise<Context> {
  const fixtureCtx = new Context()
  onTestFinished(() => fixtureCtx.fiber.dispose())
  await fixtureCtx.use(MemorySessionDataService)
  return fixtureCtx
}

// These cases install through real Git and pnpm, so the host's command-line configuration group must not reach their children.
let restoreGitCommandLineConfig: () => void
beforeAll(() => { restoreGitCommandLineConfig = isolateGitCommandLineConfig() })
afterAll(() => { restoreGitCommandLineConfig() })

async function fixture(reload: 'live' | 'startup' = 'live', overlay = false, prepare?: (ctx: Context) => void, config: Config = {}, packageManager?: ProfileContext['packageManager'], prepareFiles?: (dir: string) => void, sourceInstallation = false) {
  const temporaryHome = mkdtempSync(join(tmpdir(), 'plugin-manager-'))
  let owner: Context | undefined
  // Retry Windows directory-busy errors: these profiles run real pnpm and Git, whose children can outlive the test.
  onTestFinished(async () => {
    await owner?.fiber.dispose()
    rmSync(temporaryHome, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  // pnpm resolves workspace roots through native realpath, including Windows 8.3 aliases.
  const home = await realpath(temporaryHome)
  const dir = join(home, 'profiles', 'test')
  const anchor = sourceInstallation ? join(home, 'apps', 'cli', 'package.json') : join(home, 'package.json')
  if (sourceInstallation) {
    mkdirSync(join(home, 'apps', 'cli'), { recursive: true })
    writeFileSync(join(home, 'package.json'), '{"name":"@deepseek-ai/dsh-root"}')
  }
  writeFileSync(anchor, JSON.stringify(sourceInstallation
    ? { name: '@deepseek-ai/dsh', dependencies: { '@deepseek-ai/dsh-app-boot': 'workspace:*' } }
    : { name: 'installation', dependencies: {} }))
  initProfile(dir, ['core', 'extra'])
  const bundle = (name: string, rows: unknown[], packageRoot = dir) => {
    const path = join(packageRoot, 'node_modules', name)
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'package.json'), JSON.stringify({ name, version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } } }))
    writeFileSync(join(path, 'cordis.patch.yml'), JSON.stringify([{ insert: rows }]))
    writeFileSync(join(path, 'plugin.mjs'), 'export function apply(ctx, config) { if (config?.fail) throw new Error("test activation failed"); ctx.provide(config?.service ?? "managedProbe", true) }\n')
  }
  bundle('core', [{ id: 'manager', name: 'cordis:manager', config }])
  bundle('extra', [{ id: 'managed', name: './plugin.mjs' }])
  const manifest = readProfileManifest('test', dir)
  manifest.dependencies = { extra: '1.0.0' }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  writeFileSync(join(dir, 'cordis.yml'), '[]\n')
  prepareFiles?.(dir)
  const overlayPath = join(home, 'overlay.patch.yml')
  writeFileSync(overlayPath, JSON.stringify(overlay ? [{ id: 'managed', disabled: true }] : []))
  const profile: ProfileContext = {
    name: 'test',
    ...(packageManager === undefined ? {} : { packageManager }),
    startedBundles: loadProfileDirectory('test', dir, anchor).layers.map(layer => layer.packageName),
    dir, patchPath: join(dir, 'cordis.patch.yml'), installAnchor: anchor, cwd: home, home,
    overlayPaths: [overlayPath], telemetryDisabledEnv: undefined,
  }
  const ctx = await boot('test', join(dir, 'cordis.yml'), readProfilePatches('test', profile), (ctx) => {
    owner = ctx
    ctx.provide('appReady', { onReady: (listener: () => void) => { listener(); return () => {} } })
    prepare?.(ctx)
    ctx.provide('profileContext', profile)
    ctx.loader.builtins.manager = PluginManager
  })
  // What pnpm's own configuration names is read from pnpm before every registry plan; the fixture answers npm's own registry.
  const registry = vi.spyOn(operations, 'readProfileRegistry').mockResolvedValue('https://registry.npmjs.org/')
  const connection = vi.spyOn(githubConnection, 'checkGithubConnection').mockResolvedValue(undefined)
  const gitConnection = vi.spyOn(githubConnection, 'checkGitConnection').mockResolvedValue(undefined)
  onTestFinished(() => { registry.mockRestore(); connection.mockRestore(); gitConnection.mockRestore() })
  let stopHmr = async () => {}
  if (reload === 'live') {
    await ctx.use(Timer)
    const owner = await ctx.use(Hmr, { root: [], ignored: [], debounce: 0 })
    stopHmr = () => owner.dispose()
    await ctx.hmr.runExclusive(async () => {})
  }
  return { ctx, dir, manager: ctx.pluginManager, bundle, profile, stopHmr, overlayPath, connection, gitConnection }
}

/**
 * Keep the fixture's bundles installed across a real `pnpm install`. The profile's hoisted linker prunes
 * every package its manifest does not declare, and these bundles have no registry versions to declare
 * instead: move them to local sources and declare those as `file:` dependencies. The symlink serves the
 * boot that precedes the install, since the sources then hold the only copy.
 * @param dir - the profile directory the fixture created.
 */
function localBundleDependencies(dir: string): void {
  const home = dirname(dirname(dir))
  mkdirSync(join(home, 'bundles'), { recursive: true })
  const dependencies: Record<string, string> = {}
  for (const name of ['core', 'extra']) {
    const source = join(home, 'bundles', name)
    renameSync(join(dir, 'node_modules', name), source)
    symlinkSync(source, join(dir, 'node_modules', name), 'junction')
    dependencies[name] = `file:../../bundles/${name}`
  }
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ ...readProfileManifest('test', dir), dependencies }))
}

/** Link one local source bundle into the profile and declare its local file dependency. */
function addLocalBundle(dir: string, name: string, requires: readonly string[] = []): string {
  const home = dirname(dirname(dir))
  const source = join(home, 'bundles', name)
  mkdirSync(source, { recursive: true })
  writeFileSync(join(source, 'package.json'), JSON.stringify({
    name, version: '1.0.0',
    dsh: { bundle: { patch: './cordis.patch.yml', ...requires.length === 0 ? {} : { requires: [...requires] } } },
  }))
  writeFileSync(join(source, 'cordis.patch.yml'), '[]\n')
  const destination = join(dir, 'node_modules', name)
  mkdirSync(dirname(destination), { recursive: true })
  if (!existsSync(destination)) symlinkSync(source, destination, 'junction')
  const manifest = readProfileManifest('test', dir)
  manifest.dependencies = { ...manifest.dependencies, [name]: `file:../../bundles/${name}` }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  return source
}

/** Update one bundle's package.json under the profile (through its local link). */
function setBundleRequires(dir: string, name: string, requires: unknown): void {
  const path = join(dir, 'node_modules', name, 'package.json')
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as { dsh: { bundle: Record<string, unknown> } }
  manifest.dsh.bundle.requires = requires
  writeFileSync(path, JSON.stringify(manifest))
}

/** Stage a packaged runtime with self-developed plugin tarballs and return its install anchor. */
function stageBundledPluginRuntime(
  home: string,
  specs: readonly {
    name: string
    version: string
    packageVersion?: string
    requires?: readonly string[]
    cleanup?: readonly Record<string, unknown>[]
  }[],
): string {
  const packageDir = join(home, 'runtime/node_modules/@deepseek-ai/dsh')
  const owned = join(packageDir, 'plugin-packages')
  mkdirSync(owned, { recursive: true })
  writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: '1.0.0' }))
  const plugins = specs.map((spec) => {
    const source = join(home, `bundle-source-${spec.name.replaceAll('/', '_').replace('@', '')}`)
    mkdirSync(join(source, 'package'), { recursive: true })
    writeFileSync(join(source, 'package/package.json'), JSON.stringify({
      name: spec.name, version: spec.packageVersion ?? spec.version,
      dsh: {
        bundle: {
          patch: './cordis.patch.yml',
          ...spec.requires === undefined || spec.requires.length === 0 ? {} : { requires: [...spec.requires] },
          ...spec.cleanup === undefined ? {} : { cleanup: [...spec.cleanup] },
        },
      },
    }))
    writeFileSync(join(source, 'package/cordis.patch.yml'), '[]\n')
    const file = `${spec.name.replace('@', '').replaceAll('/', '-')}-${spec.version}.tgz`
    execFileSync('tar', ['-czf', join(owned, file), '-C', source, 'package'])
    const body = readFileSync(join(owned, file))
    return {
      name: spec.name, version: spec.version, file,
      bytes: body.byteLength, integrity: `sha512-${createHash('sha512').update(body).digest('base64')}`,
    }
  })
  writeFileSync(join(owned, 'bundled-plugins.json'), JSON.stringify({ schemaVersion: 1, plugins }))
  return join(packageDir, 'package.json')
}

/** Give the `extra` bundle a home-backup-shaped external destination and seed owned and unrelated entries. */
function prepareHomeBackupCleanup(profileDir: string, destination?: string, options: { readonly selected?: boolean } = {}) {
  const home = dirname(dirname(profileDir))
  const pkgPath = join(profileDir, 'node_modules/extra/package.json')
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { dsh: { bundle: Record<string, unknown> } }
  pkg.dsh.bundle.externalCleanup = [{
    id: 'backup-snapshots', rowId: 'managed', field: 'destination', defaultDirectory: 'dsh-backups',
    entryPrefix: 'snapshot-', entryManifest: 'manifest.json', title: { en: 'Backup snapshots', zh: '备份快照' },
  }]
  writeFileSync(pkgPath, JSON.stringify(pkg))
  let snapshot = ''
  let foreign = ''
  let noManifest = ''
  let staging = ''
  let notes = ''
  let snapshotBytes = 0
  if (destination === undefined) {
    writeFileSync(join(profileDir, 'cordis.patch.yml'), '[]\n')
  } else {
    mkdirSync(destination, { recursive: true })
    const snapshotName = 'snapshot-2026-12-23T00-00-00-000Z'
    snapshot = join(destination, snapshotName)
    mkdirSync(snapshot, { recursive: true })
    const snapshotManifest = JSON.stringify({ format: 1, name: snapshotName, home })
    writeFileSync(join(snapshot, 'manifest.json'), snapshotManifest)
    writeFileSync(join(snapshot, 'data.txt'), 'x'.repeat(64))
    const foreignName = 'snapshot-2026-12-23T00-00-01-000Z'
    foreign = join(destination, foreignName)
    mkdirSync(foreign, { recursive: true })
    writeFileSync(join(foreign, 'manifest.json'), JSON.stringify({ format: 1, name: foreignName, home: join(home, 'another-home') }))
    writeFileSync(join(foreign, 'data.txt'), 'other-home')
    noManifest = join(destination, 'snapshot-user-notes')
    mkdirSync(noManifest, { recursive: true })
    writeFileSync(join(noManifest, 'notes.txt'), 'user')
    staging = join(destination, '.snapshot-2026-12-23T00-00-00-000Z.staging')
    mkdirSync(staging, { recursive: true })
    writeFileSync(join(staging, 'partial'), 'partial')
    notes = join(destination, 'notes.txt')
    writeFileSync(notes, 'user notes')
    writeFileSync(join(profileDir, 'cordis.patch.yml'), `${JSON.stringify([{ id: 'managed', config: { destination } }])}\n`)
    snapshotBytes = Buffer.byteLength(snapshotManifest) + 64
  }
  const manifest = readProfileManifest('test', profileDir)
  manifest.dsh = { profile: { bundles: options.selected === true ? ['core', 'extra'] : ['core'] } }
  writeFileSync(join(profileDir, 'package.json'), JSON.stringify(manifest))
  return { home, snapshot, foreign, noManifest, staging, notes, snapshotBytes }
}

it.each(['live', 'startup'] as const)('refuses an unsupported bundle before saving or applying it with %s reload', async (reload) => {
  const { manager, dir, ctx } = await fixture(reload, false, undefined, {}, undefined, (dir) => {
    const path = join(dir, 'node_modules/extra/package.json')
    writeFileSync(path, JSON.stringify({ name: 'extra', version: '1.0.0', description: 'Platform-limited bundle',
      dsh: { bundle: { patch: './cordis.patch.yml', platforms: [process.platform === 'darwin' ? 'win32' : 'darwin'] } } }))
    const manifest = readProfileManifest('test', dir)
    manifest.dsh = { profile: { bundles: ['core'] } }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  })
  const before = readFileSync(join(dir, 'package.json'), 'utf8')
  const patchBefore = readFileSync(join(dir, 'cordis.patch.yml'), 'utf8')
  expect((await manager.listBundles()).find(row => row.name === 'extra')).toMatchObject({
    enabled: false, installed: true, listedByDefault: false, description: 'Platform-limited bundle',
    error: { code: 'unsupported-platform', platforms: [process.platform === 'darwin' ? 'win32' : 'darwin'] },
  })
  expect(await manager.setBundleEnabled('extra', true)).toMatchObject({
    changed: false, application: 'failed', error: { code: 'unsupported-platform', platforms: [process.platform === 'darwin' ? 'win32' : 'darwin'] },
  })
  expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(before)
  expect(ctx.get('managedProbe')).toBeUndefined()
  expect(readFileSync(join(dir, 'cordis.patch.yml'), 'utf8')).toBe(patchBefore)
  expect(await manager.setBundleEnabled('extra', false)).toMatchObject({ changed: false })
})

it('allows supported bundle activation and permits deselecting an unsupported saved bundle', async () => {
  const { manager, dir } = await fixture()
  const path = join(dir, 'node_modules/extra/package.json')
  const metadata = readProfileManifest('test', join(dir, 'node_modules/extra'))
  metadata.dsh = { bundle: { patch: './cordis.patch.yml', platforms: [process.platform] } }
  writeFileSync(path, JSON.stringify(metadata))
  expect(await manager.setBundleEnabled('extra', false)).toMatchObject({ changed: true, application: 'applied' })
  expect(await manager.setBundleEnabled('extra', true)).toMatchObject({ changed: true, application: 'applied' })
  metadata.dsh.bundle!.platforms = [process.platform === 'darwin' ? 'win32' : 'darwin']
  writeFileSync(path, JSON.stringify(metadata))
  expect(await manager.setBundleEnabled('extra', false)).toMatchObject({ changed: true, application: 'applied' })
})

it.each(['network', 'timeout'] as const)('stops a GitHub %s before pnpm and attributes it to the repository', async (kind) => {
  const { ctx, manager, dir, connection } = await fixture()
  const chunks: PluginInstallLogChunk[] = []
  ctx.on('plugin-manager/install-log', (chunk) => { chunks.push(chunk) })
  const before = readFileSync(join(dir, 'package.json'), 'utf8')
  const argv = ['git', '-c', 'credential.helper=', 'ls-remote', '--', 'https://github.com/acme/dsh-plugin.git', 'HEAD']
  const checked = {
    argv, exitCode: 1, output: 'GitHub check failed', truncated: false, logPath: join(dir, 'git.log'), kind,
    ...kind === 'timeout' ? { timedOut: true } : {},
  }
  connection.mockResolvedValue(checked)
  const pnpm = vi.spyOn(operations, 'runProfilePnpm')
  onTestFinished(() => { pnpm.mockRestore() })
  const requestId = '824103ec-bc45-489d-bb85-5b4fe0aefc78' as PluginInstallRequestId
  const result = await manager.installBundle('https://github.com/acme/dsh-plugin.git', { requestId })
  expect(result).toMatchObject({
    application: 'failed', changed: false, stage: 'install', failedAt: 'spec-host',
    packageResult: { exitCode: 1, output: 'GitHub check failed', truncated: false, logPath: join(dir, 'git.log'), kind },
  })
  // The command line belongs to the streamed run only; the answer stays a plain package result.
  expect(result.packageResult).not.toHaveProperty('argv')
  expect(pnpm).not.toHaveBeenCalled()
  expect(connection).toHaveBeenCalledWith(expect.objectContaining({ host: 'github.com' }), dir, expect.objectContaining({ timeoutMs: 5000 }))
  expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(before)
  // The check is the installation's only run, so its diagnostic reaches the details panel. A timed-out Git has no exit
  // code of its own, so its chunk reports none instead of the status the timeout coerced.
  expect(chunks).toEqual([{
    requestId, jobId: expect.any(String) as string, argv, cwd: dir, stream: 'stderr', text: 'GitHub check failed',
    exitCode: kind === 'timeout' ? null : 1,
  }])
  // Without a request id there is no installation to stream the failed check under.
  chunks.length = 0
  expect(await manager.installBundle('https://github.com/acme/dsh-plugin.git')).toMatchObject({ failedAt: 'spec-host' })
  expect(chunks).toEqual([])
})

it('reads a bundle that only overrides other layers without reporting its targets missing', async () => {
  const warnings: string[] = []
  const { manager } = await fixture('live', false, (ctx) => {
    vi.spyOn(ctx.logger, 'warn').mockImplementation((message: unknown) => { warnings.push(String(message)) })
  }, {}, undefined, (dir) => {
    writeFileSync(join(dir, 'node_modules/extra/cordis.patch.yml'), JSON.stringify([
      { insert: [{ id: 'managed', name: './plugin.mjs' }] },
      { id: 'manager', config: { service: 'overridden' } },
    ]))
  })
  // The override names a row the base layer supplies, so the bundle's own rows are its inserts only.
  expect((await manager.listBundles()).find(row => row.name === 'extra')).toMatchObject({
    rows: [{ rowId: 'managed' }], overrides: ['manager'],
  })
  expect(warnings.filter(message => message.includes('patch: entry'))).toEqual([])
})

it('leaves non-network GitHub errors to pnpm and forwards profile Git environment and deadline', async () => {
  const env = { GIT_CONFIG_GLOBAL: '/application/git.config' }
  const { ctx, manager, connection } = await fixture('live', false, undefined, { githubConnectionTimeoutMs: 8000 }, { command: 'pnpm', args: [], env })
  const chunks: PluginInstallLogChunk[] = []
  ctx.on('plugin-manager/install-log', (chunk) => { chunks.push(chunk) })
  connection.mockResolvedValue({
    argv: ['git', '-c', 'credential.helper=', 'ls-remote', '--', 'https://github.com/acme/private-plugin', 'HEAD'],
    exitCode: 128, output: 'fatal: Authentication failed', truncated: false, logPath: 'git.log', kind: 'unknown',
  })
  const failure = { exitCode: 1, output: 'pnpm owns authentication', truncated: false, logPath: 'pnpm.log', kind: 'unknown' as const }
  const pnpm = vi.spyOn(operations, 'runProfilePnpm').mockResolvedValue(failure)
  onTestFinished(() => { pnpm.mockRestore() })
  const result = await manager.installBundle('github:acme/private-plugin')
  expect(result.application).toBe('failed')
  expect(result.packageResult).toEqual(failure)
  expect(pnpm).toHaveBeenCalledOnce()
  expect(result.failedAt).toBeUndefined()
  expect(connection).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ timeoutMs: 8000, env }))
  // A check failure pnpm may resolve streams no run of its own.
  expect(chunks.filter(chunk => chunk.argv[0] === 'git')).toEqual([])
})

it('cancels an active GitHub check before starting pnpm', async () => {
  const { manager, connection } = await fixture()
  const entered = Promise.withResolvers<undefined>()
  connection.mockImplementation(async (_spec, _dir, options) => {
    entered.resolve(undefined)
    await new Promise<void>((resolve) => { options.signal.addEventListener('abort', () => { resolve() }, { once: true }) })
    return {
      argv: ['git', '-c', 'credential.helper=', 'ls-remote', '--', 'https://github.com/acme/dsh-plugin', 'HEAD'],
      exitCode: 1, output: 'cancelled', truncated: false, logPath: 'git.log', kind: 'unknown',
    }
  })
  const pnpm = vi.spyOn(operations, 'runProfilePnpm')
  onTestFinished(() => { pnpm.mockRestore() })
  const requestId = '824103ec-bc45-489d-bb85-5b4fe0aefc78' as PluginInstallRequestId
  const installing = manager.installBundle('github:acme/dsh-plugin', { requestId })
  await entered.promise
  expect(await manager.cancelInstall(requestId)).toEqual({ status: 'cancelled' })
  expect(await installing).toMatchObject({ application: 'cancelled', changed: false })
  expect(pnpm).not.toHaveBeenCalled()
})

it('installs the spec the Git transport probe chooses with the profile Git environment and deadline', async () => {
  const env = { GIT_CONFIG_GLOBAL: '/application/git.config' }
  const { manager, dir } = await fixture('live', false, undefined, { gitTransportTimeoutMs: 7000 }, { command: 'pnpm', args: [], env })
  const spec = 'git+https://git.example/team/sub/plugin.git#main'
  const transport = vi.spyOn(gitTransport, 'chooseGitTransport').mockResolvedValue('git+ssh://git@git.example/team/sub/plugin.git#main')
  const pnpm = vi.spyOn(operations, 'runProfilePnpm').mockResolvedValue({ exitCode: 1, output: 'stop', truncated: false, logPath: 'pnpm.log', kind: 'unknown' })
  onTestFinished(() => { transport.mockRestore(); pnpm.mockRestore() })
  expect((await manager.installBundle(spec)).application).toBe('failed')
  expect(transport).toHaveBeenCalledWith(expect.objectContaining({ kind: 'git', spec }), dir, expect.objectContaining({ timeoutMs: 7000, env }))
  expect(pnpm.mock.calls[0]?.[1]).toEqual(['add', 'git+ssh://git@git.example/team/sub/plugin.git#main'])
})

it('attributes a failure to the host of the SSH spec the probe chose, which carries no HTTPS port', async () => {
  const { manager } = await fixture()
  const transport = vi.spyOn(gitTransport, 'chooseGitTransport').mockResolvedValue('git+ssh://git@git.example/team/plugin.git#main')
  const pnpm = vi.spyOn(operations, 'runProfilePnpm').mockResolvedValue({
    exitCode: 1, output: 'ssh: Could not resolve hostname git.example: nodename nor servname provided', truncated: false, logPath: 'pnpm.log',
  })
  onTestFinished(() => { transport.mockRestore(); pnpm.mockRestore() })
  expect(await manager.installBundle('git+https://git.example:8443/team/plugin.git#main')).toMatchObject({ application: 'failed', failedAt: 'spec-host' })
  expect(pnpm).toHaveBeenCalledOnce()
})

it('cancels an active Git transport probe before starting pnpm', async () => {
  const { manager } = await fixture()
  const entered = Promise.withResolvers<undefined>()
  const transport = vi.spyOn(gitTransport, 'chooseGitTransport').mockImplementation(async (spec, _dir, options) => {
    entered.resolve(undefined)
    await new Promise<void>((resolve) => { options.signal.addEventListener('abort', () => { resolve() }, { once: true }) })
    return spec.spec
  })
  const pnpm = vi.spyOn(operations, 'runProfilePnpm')
  onTestFinished(() => { transport.mockRestore(); pnpm.mockRestore() })
  const requestId = '5f0c1f8e-3f5e-4a59-9a43-1d0c5c3f7a21' as PluginInstallRequestId
  const installing = manager.installBundle('git+https://git.example/team/plugin.git', { requestId })
  await entered.promise
  expect(await manager.cancelInstall(requestId)).toEqual({ status: 'cancelled' })
  expect(await installing).toMatchObject({ application: 'cancelled', changed: false })
  expect(pnpm).not.toHaveBeenCalled()
})

it('waits for the GitHub check before installing and activating the bundle', async () => {
  const { manager, dir, bundle, connection } = await fixture()
  const entered = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  connection.mockImplementation(async () => { entered.resolve(undefined); await release.promise; return undefined })
  const pnpm = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async () => {
    bundle('addon', [])
    const manifest = readProfileManifest('test', dir)
    manifest.dependencies = { ...manifest.dependencies, addon: '1.0.0' }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    return { exitCode: 0, output: 'installed', truncated: false, logPath: join(dir, 'pnpm.log') }
  })
  const installing = manager.installBundle('github:acme/addon')
  onTestFinished(async () => { release.resolve(undefined); await installing; pnpm.mockRestore() })
  await entered.promise
  expect(pnpm).not.toHaveBeenCalled()
  release.resolve(undefined)
  expect(await installing).toMatchObject({ application: 'applied', changed: true, bundle: 'addon' })
  expect(readProfileManifest('test', dir).dsh?.profile?.bundles).toContain('addon')
})

it('disposal waits for an active GitHub check to stop', async () => {
  const { ctx, manager, connection } = await fixture('startup')
  const entered = Promise.withResolvers<undefined>()
  const released = Promise.withResolvers<undefined>()
  connection.mockImplementation(async (_spec, _dir, options) => {
    entered.resolve(undefined)
    await new Promise<void>((resolve) => { options.signal.addEventListener('abort', () => { resolve() }, { once: true }) })
    released.resolve(undefined)
    return {
      argv: ['git', '-c', 'credential.helper=', 'ls-remote', '--', 'https://github.com/acme/addon', 'HEAD'],
      exitCode: 1, output: 'cancelled', truncated: false, logPath: 'git.log', kind: 'unknown',
    }
  })
  const pnpm = vi.spyOn(operations, 'runProfilePnpm')
  onTestFinished(() => { pnpm.mockRestore() })
  const installing = manager.installBundle('github:acme/addon')
  await entered.promise
  await ctx.fiber.dispose()
  await released.promise
  expect(await installing).toMatchObject({ application: 'cancelled', changed: false })
  expect(pnpm).not.toHaveBeenCalled()
})

it.each(['github:acme/connected', 'https://github.com/acme/connected.git', 'git+ssh://git@github.com/acme/connected.git'])(
  'installs %s through real Git and pnpm with private repository SSH fallback', { timeout: 60_000 }, async (spec) => {
    const pnpm = fileURLToPath(new URL('../../../../apps/desktop/node_modules/pnpm/bin/pnpm.mjs', import.meta.url))
    const env = {
      GIT_CONFIG_GLOBAL: '', GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never',
      GIT_ASKPASS: '', SSH_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never',
      GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null',
    }
    const packageManager = {
      command: process.execPath, args: ['--expose-internals', pnpm], env,
    }
    const { manager, dir, connection } = await fixture('startup', false, undefined, {}, packageManager, localBundleDependencies)
    connection.mockRestore()
    const repository = join(dir, 'repository')
    mkdirSync(repository)
    env.GIT_CONFIG_GLOBAL = join(dir, 'git.config')
    writeFileSync(env.GIT_CONFIG_GLOBAL, '')
    const git = (args: string[]) => execa('git', args, { cwd: repository, env })
    await git(['init', '--initial-branch=main'])
    const name = '@test/github-connected'
    writeFileSync(join(repository, 'package.json'), JSON.stringify({ name, version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } } }))
    writeFileSync(join(repository, 'cordis.patch.yml'), '[]\n')
    await git(['add', '.'])
    await git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-m', 'fixture bundle'])
    const requests: string[] = []
    const sockets = new Set<Socket>()
    const proxy = createServer((_request, response) => {
      response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="fixture"' })
      response.end()
    })
    proxy.on('connection', (socket) => {
      sockets.add(socket)
      socket.once('close', () => { sockets.delete(socket) })
    })
    proxy.on('connect', (request, socket) => {
      requests.push(request.url ?? '')
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    })
    onTestFinished(async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve, reject) => { proxy.close((error) => { if (error) reject(error); else resolve() }) })
    })
    proxy.listen(0, '127.0.0.1')
    await once(proxy, 'listening')
    const address = proxy.address()
    if (address === null || typeof address === 'string') throw new Error('proxy did not bind a TCP port')
    const proxyUrl = `http://127.0.0.1:${String(address.port)}`
    // The host's own proxy variables must not reach pnpm: they would override
    // this fixture's local proxy and make the install depend on outside network.
    Object.assign(env, {
      HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl, http_proxy: proxyUrl, https_proxy: proxyUrl,
      ALL_PROXY: '', all_proxy: '',
    })
    writeFileSync(env.GIT_CONFIG_GLOBAL, `[url "${pathToFileURL(repository).href}"]\n insteadOf = ssh://git@github.com/acme/connected.git\n insteadOf = ssh://git@github.com/acme/connected\n insteadOf = git@github.com:acme/connected.git\n insteadOf = git@github.com:acme/connected\n[url "${proxyUrl}/"]\n insteadOf = https://github.com/\n[http]\n proxy =\n`)
    // pnpm probes HTTPS with Node before falling back to SSH, even for an SSH spec.
    // Route that HTTP request to our proxy too; Git's URL rewrite alone cannot isolate it.
    writeFileSync(join(dir, '.npmrc'), `store-dir=${join(dir, 'store').replaceAll('\\', '/')}\nhttps-proxy=${proxyUrl}\nproxy=${proxyUrl}\nnoproxy=\n`)
    const result = await manager.installBundle(spec, { enabled: false })
    expect(result.error).toBeUndefined()
    expect(result).toMatchObject({ changed: true, bundle: name, packageResult: { exitCode: 0 } })
    expect(readProfileManifest('test', dir).dependencies).toHaveProperty(name)
    expect(requests).toContain('github.com:443')
  },
)

it.each(['platform', 'requirement'] as const)(
  'skips a bundle the profile cannot admit (%s), lists its error, and permits deselection without enabling it', async (admission) => {
    const otherPlatform = process.platform === 'darwin' ? 'win32' : 'darwin'
    const { manager, dir, ctx } = await fixture('live', false, undefined, {}, undefined, (dir) => {
      const path = join(dir, 'node_modules', 'extra')
      const metadata = readProfileManifest('test', path)
      writeFileSync(join(path, 'package.json'), JSON.stringify(admission === 'platform'
        ? { ...metadata, dsh: { bundle: { patch: './cordis.patch.yml', platforms: [otherPlatform] } } }
        : { ...metadata, peerDependencies: { '@deepseek-ai/dsh': '999.0.0' } }))
    })
    // Admission is decided at startup, so its rows never start and the listing names the policy that refused it.
    expect([...ctx.loader.entries()].some(entry => entry.id === 'include:managed')).toBe(false)
    expect((await manager.listBundles()).find(row => row.name === 'extra')).toMatchObject({
      enabled: true, source: 'extra@1.0.0',
      error: admission === 'platform'
        ? { code: 'unsupported-platform', platforms: [otherPlatform] }
        : { code: 'incompatible-version' },
    })
    // The saved selection may be dropped...
    expect(await manager.setBundleEnabled('extra', false)).toMatchObject({ changed: true, application: 'applied' })
    expect(readProfileManifest('test', dir).dsh?.profile?.bundles).toEqual(['core'])
    // ...but admission decides before anything is saved, so selecting it again refuses.
    expect(await manager.setBundleEnabled('extra', true)).toMatchObject({
      changed: false, application: 'failed',
      error: { code: admission === 'platform' ? 'unsupported-platform' : 'incompatible-version' },
    })
  },
)

it.each(['missing files', 'missing declaration'])('keeps a running management bundle protected with %s', async (failure) => {
  const { manager, dir } = await fixture()
  if (failure === 'missing files') rmSync(join(dir, 'node_modules', 'core'), { recursive: true })
  else writeFileSync(join(dir, 'node_modules', 'core', 'package.json'), '{}')
  expect((await manager.listBundles()).find(row => row.name === 'core')).toMatchObject({
    enabled: true, readOnlyReason: 'management-required', removable: false, error: { code: failure === 'missing files' ? 'operation-error' : 'not-bundle' },
  })
  expect(await manager.setBundleEnabled('core', false)).toMatchObject({
    changed: false, application: 'failed', error: { code: 'management-required' },
  })
})

it.each(['@deepseek-ai/cordis-plugin-timer', '@cordisjs/timer'])('protects a bundle whose row names %s', async (name) => {
  const { manager } = await fixture('live', false, undefined, {}, undefined, (dir) => {
    writeFileSync(join(dir, 'node_modules', 'extra', 'cordis.patch.yml'), JSON.stringify([{ insert: [
      { id: 'managed', name: './plugin.mjs' }, { id: 'timer', name, disabled: true },
    ] }]))
  })
  expect(await manager.setBundleEnabled('extra', false)).toMatchObject({
    changed: false, application: 'failed', error: { code: 'management-required' },
  })
})

it.each(['live', 'startup'] as const)('removes a bundle skipped at startup in a %s profile', async (mode) => {
  const { manager, dir } = await fixture(mode, false, undefined, {}, undefined, (dir) => {
    const path = join(dir, 'node_modules', 'extra')
    const metadata = readProfileManifest('test', path)
    writeFileSync(join(path, 'package.json'), JSON.stringify({
      ...metadata, dsh: { bundle: { patch: './cordis.patch.yml', platforms: [process.platform === 'darwin' ? 'win32' : 'darwin'] } },
    }))
  })
  const remove = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async () => {
    const manifest = readProfileManifest('test', dir)
    expect(manifest.dsh?.profile?.bundles).toEqual(['core'])
    delete manifest.dependencies?.extra
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    return { exitCode: 0, output: 'removed', truncated: false, logPath: join(dir, 'pnpm.log') }
  })
  onTestFinished(() => { remove.mockRestore() })
  expect(await manager.removeBundle('extra')).toMatchObject({ changed: true, application: mode === 'live' ? 'applied' : 'restart-required' })
  expect((await manager.listBundles()).some(row => row.name === 'extra')).toBe(false)
})

it('refuses to recompose while another bundle cannot be applied, then mounts it after repair', async () => {
  const { manager, dir, bundle, ctx } = await fixture()
  const managed = () => [...ctx.loader.entries()].find(entry => entry.id === 'include:managed')
  writeFileSync(join(dir, 'node_modules', 'extra', 'cordis.patch.yml'), '[invalid')
  bundle('another', [])
  expect(await manager.setBundleEnabled('another', true)).toMatchObject({
    application: 'failed', error: { code: 'operation-error', diagnostic: expect.stringContaining('failed to parse overlay') as string },
  })
  // The refused recomposition leaves the running layers as they were, and the listing names the unreadable bundle.
  expect(managed()?.fiber?.state).toBe(2)
  expect((await manager.listBundles()).find(row => row.name === 'extra')?.error).toMatchObject({ code: 'operation-error' })
  bundle('extra', [{ id: 'managed', name: './plugin.mjs' }])
  expect(await manager.setBundleEnabled('another', false)).toMatchObject({ application: 'applied' })
  expect(managed()?.fiber?.state).toBe(2)
  expect((await manager.listBundles()).find(row => row.name === 'extra')?.error).toBeUndefined()
})

it('lists bundle versions and current-profile plugin targets', async () => {
  const { manager, dir } = await fixture()
  const plugins = await manager.listPlugins()
  expect(plugins.find(row => row.entryId === 'include:managed')).toMatchObject({ patchId: 'managed', enabled: true })
  expect(plugins.find(row => row.entryId === 'include:manager')?.readOnlyReason).toBe('management-required')
  expect((await manager.listBundles()).filter(bundle => bundle.installTarget === undefined)).toEqual([
    {
      name: 'core', version: '1.0.0', enabled: true, installed: false, official: false, availability: 'profile', optional: false, selectedByDefault: false, removable: false, readOnlyReason: 'management-required',
      meta: { title: 'core' },
      rows: [{ rowId: 'manager', moduleName: 'cordis:manager', entryId: 'include:manager' }], overrides: [],
    },
    {
      name: 'extra', version: '1.0.0', source: 'extra@1.0.0', enabled: true, installed: true, official: false, availability: 'profile', optional: false, selectedByDefault: false, removable: true, update: 'registry',
      meta: { title: 'extra' },
      rows: [{ rowId: 'managed', moduleName: pathToFileURL(join(dir, 'node_modules', 'extra', 'plugin.mjs')).href, entryId: 'include:managed' }], overrides: [],
    },
  ])
})

it('describes a bundle by its manifest and patch: one-liner, rows without a live entry, and the built-in rows it changes', async () => {
  const { manager, dir, bundle } = await fixture()
  bundle('described', [{ id: 'described-row', name: './plugin.mjs' }])
  writeFileSync(join(dir, 'node_modules', 'described', 'package.json'), JSON.stringify({
    name: 'described', version: '2.0.0', description: 'Describes itself.', dsh: { bundle: { patch: './cordis.patch.yml' } },
  }))
  // An anonymous row is not addressable and is left out of the rows.
  writeFileSync(join(dir, 'node_modules', 'described', 'cordis.patch.yml'), JSON.stringify([
    { insert: [{ id: 'described-row', name: './plugin.mjs' }, { name: './plugin.mjs' }] }, { id: 'managed', disabled: true }, { id: 'described-row', config: {} },
  ]))
  const manifest = readProfileManifest('test', dir)
  manifest.dependencies = { ...manifest.dependencies, described: '2.0.0' }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  const moduleName = pathToFileURL(join(dir, 'node_modules', 'described', 'plugin.mjs')).href
  expect((await manager.listBundles()).find(row => row.name === 'described')).toEqual({
    name: 'described', version: '2.0.0', description: 'Describes itself.', source: 'described@2.0.0', enabled: false, installed: true, official: false, availability: 'profile', optional: false, selectedByDefault: false, removable: true, update: 'registry',
    meta: { title: 'described', description: 'Describes itself.' },
    rows: [{ rowId: 'described-row', moduleName }], overrides: ['managed'],
  })
  await manager.setBundleEnabled('described', true)
  expect((await manager.listBundles()).find(row => row.name === 'described')?.rows).toEqual([
    { rowId: 'described-row', moduleName, entryId: 'include:described-row' },
  ])
  // Off again, the rows lose their entries.
  await manager.setBundleEnabled('described', false)
  expect((await manager.listBundles()).find(row => row.name === 'described')?.rows).toEqual([{ rowId: 'described-row', moduleName }])
})

it('projects each bundle\'s default GUI listing without changing its selection, and reports invalid declarations', async () => {
  const { manager, dir } = await fixture()
  const path = join(dir, 'node_modules', 'extra', 'package.json')
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as { dsh: { bundle: { patch: string; listedByDefault?: boolean | string } } }
  for (const listedByDefault of [false, true, undefined]) {
    if (listedByDefault === undefined) delete manifest.dsh.bundle.listedByDefault
    else manifest.dsh.bundle.listedByDefault = listedByDefault
    writeFileSync(path, JSON.stringify(manifest))
    const entry = (await manager.listBundles()).find(row => row.name === 'extra')
    expect(entry?.listedByDefault).toBe(listedByDefault)
    expect(entry?.enabled).toBe(true)
    expect(entry?.error).toBeUndefined()
  }
  manifest.dsh.bundle.listedByDefault = 'hidden'
  writeFileSync(path, JSON.stringify(manifest))
  // The launcher ignores the field, so an invalid value is a metadata diagnostic beside the running layer's live row.
  const invalid = (await manager.listBundles()).find(row => row.name === 'extra')
  expect(invalid).toMatchObject({ enabled: true, meta: { error: 'dsh.bundle.listedByDefault must be a boolean' },
    rows: [{ rowId: 'managed', entryId: 'include:managed' }] })
  expect(invalid?.error).toBeUndefined()
  expect(invalid?.listedByDefault).toBeUndefined()
  // An unreadable icon keeps its own diagnostic beside the listing one; metadata is reread after a change.
  writeFileSync(path, JSON.stringify({ ...manifest, icon: 'missing.svg' }))
  await manager.setBundleEnabled('extra', true)
  expect((await manager.listBundles()).find(row => row.name === 'extra')?.meta?.error)
    .toMatch(/^Plugin metadata for extra: .+; dsh\.bundle\.listedByDefault must be a boolean$/)
})

it('names where each installed bundle comes from as a spec pnpm installs', async () => {
  const { manager, dir, bundle, profile } = await fixture()
  const recorded: Record<string, string> = {
    extra: '^1.0.0', tagged: 'latest', aliased: 'npm:@acme/aliased@2', jsr: 'jsr:@acme/jsr@^1', github: 'github:someone/dsh-plugin#v1',
    ssh: 'git@github.com:someone/dsh-plugin.git', deploy: 'deploy@git.corp:team/dsh-plugin.git',
    sshUrl: 'git+ssh://git@github.com/someone/dsh-plugin.git', email: 'git+http://user@example.com:secret@git.example.com/repo.git',
    tarball: 'https://cdn.example.com/dsh-x-1.0.0.tgz', token: 'https://ghp_secret@cdn.example.com/dsh-x-1.0.0.tgz',
    password: 'git+https://someone:secret@git.example.com/someone/dsh-plugin.git#main',
    relative: 'file:../plugins/relative', linked: 'link:/plugins/linked', home: 'file:~/plugins/home',
    aliasLocal: 'file:../plugins/original', shadowed: '1.0.0',
  }
  for (const name of Object.keys(recorded)) bundle(name, [])
  // Installed under a name other than its own, the package keeps that name only when the spec carries it.
  writeFileSync(join(dir, 'node_modules', 'aliasLocal', 'package.json'), JSON.stringify({ name: 'original', version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } } }))
  const manifest = readProfileManifest('test', dir)
  manifest.dependencies = recorded
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  // The installation's own copy of a bundle is the one that loads, so the profile's dependency on it names nothing.
  writeFileSync(profile.installAnchor, JSON.stringify({ name: 'installation', dependencies: { shadowed: '1.0.0' } }))
  expect(Object.fromEntries((await manager.listBundles())
    .filter(row => row.installTarget === undefined).map(row => [row.name, row.source]))).toEqual({
    core: undefined, extra: 'extra@^1.0.0', tagged: 'tagged@latest', aliased: 'aliased@npm:@acme/aliased@2', jsr: 'jsr@jsr:@acme/jsr@^1',
    github: 'github:someone/dsh-plugin#v1', ssh: 'git@github.com:someone/dsh-plugin.git', deploy: 'deploy@git.corp:team/dsh-plugin.git',
    sshUrl: 'git+ssh://git@github.com/someone/dsh-plugin.git', email: 'git+http://git.example.com/repo.git',
    tarball: 'https://cdn.example.com/dsh-x-1.0.0.tgz', token: 'https://cdn.example.com/dsh-x-1.0.0.tgz',
    password: 'git+https://git.example.com/someone/dsh-plugin.git#main',
    relative: `file:${resolve(dir, '../plugins/relative')}`, linked: `link:${resolve(dir, '/plugins/linked')}`,
    home: `file:${resolve(homedir(), 'plugins/home')}`, aliasLocal: `aliasLocal@file:${resolve(dir, '../plugins/original')}`, shadowed: undefined,
  })
})

it.each(['native', 'runtime'] as const)('reads a disabled bundle and its independent exported plugins without running them with %s resolution', async (mode) => {
  const { ctx, manager, dir, bundle, profile } = await fixture('startup')
  bundle('localized', [{ id: 'first', name: 'local-child/first' }, { id: 'second', name: 'local-child/second' }])
  const root = join(dir, 'node_modules', 'localized')
  const child = mode === 'runtime'
    ? join(profile.home, 'installation', 'node_modules', 'local-child')
    : join(root, 'node_modules', 'local-child')
  mkdirSync(join(root, 'locale'), { recursive: true })
  mkdirSync(join(child, 'first-locale'), { recursive: true })
  mkdirSync(join(child, 'second-locale'), { recursive: true })
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'localized',
    exports: { './locale/*.json': './locale/*.json' }, dsh: {
      bundle: { patch: './cordis.patch.yml' },
    } }))
  writeFileSync(join(root, 'locale', 'en.json'), '{"meta":{"title":"Local bundle"}}')
  writeFileSync(join(root, 'locale', 'zh.json'), '{"meta":{"title":"本地组合包"}}')
  writeFileSync(join(child, 'package.json'), JSON.stringify({ name: 'local-child', exports: {
    './first': './index.js', './second': './index.js',
    './first/locale/*.json': './first-locale/*.json', './second/locale/*.json': './second-locale/*.json',
  } }))
  writeFileSync(join(child, 'index.js'), 'throw new Error("must not execute")\n')
  writeFileSync(join(child, 'first-locale', 'en.json'), '{"meta":{"title":"First plugin"}}')
  writeFileSync(join(child, 'second-locale', 'en.json'), '{"meta":{"title":"Second plugin"}}')
  const manifest = readProfileManifest('test', dir)
  manifest.dependencies = { ...manifest.dependencies, localized: '1.0.0' }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  const parentURL = pathToFileURL(join(root, 'package.json')).href
  const readChildren = () => ['first', 'second'].map(part => readPluginMeta(`local-child/${part}`, parentURL))
  const expectUnlinked = () => {
    expect(lstatSync(child).isDirectory()).toBe(true)
    for (const path of [
      join(root, 'node_modules'), join(dir, 'node_modules', 'local-child'),
      join(profile.home, 'profiles', 'node_modules'), join(profile.home, 'node_modules'),
      join(dir, '.dsh-module-fallback'),
    ]) expect(lstatSync(path, { throwIfNoEntry: false }), path).toBeUndefined()
  }
  const resolution: RuntimeResolution = {
    profilesDir: join(profile.home, 'profiles'), profileDir: dir,
    localPackageNames: Object.keys(manifest.dependencies),
    linkedRoots: [],
    entries: [{ name: 'local-child', packageDir: child, version: undefined,
      declarer: join(child, 'package.json'), scope: 'installation' }],
  }
  if (mode === 'runtime') {
    expectUnlinked()
    expect(readChildren()).toEqual([undefined, undefined])
  }
  await ctx.use(PluginPackages, mode === 'runtime' ? { resolution } : {})
  const result = (await manager.listBundles()).find(row => row.name === 'localized')
  expect(result).toMatchObject({ enabled: false, meta: { title: { en: 'Local bundle', zh: '本地组合包' } }, rows: [
    { rowId: 'first', moduleName: 'local-child/first', meta: { title: { en: 'First plugin' } } },
    { rowId: 'second', moduleName: 'local-child/second', meta: { title: { en: 'Second plugin' } } },
  ] })
  expect(result?.rows[0]?.entryId).toBeUndefined()
  expect(readPluginMeta('local-child/private', parentURL)).toBeUndefined()
  if (mode === 'runtime') {
    expectUnlinked()
    await ctx.fiber.dispose()
    expect(readChildren()).toEqual([undefined, undefined])
    expectUnlinked()
  }
})

it('keeps listed display metadata until a change or a new runtime resolution, and rereads diagnostics', async () => {
  const { ctx, manager, dir, profile } = await fixture('startup')
  const root = join(dir, 'node_modules', 'extra')
  mkdirSync(join(root, 'locale'))
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Record<string, unknown>
  writeFileSync(join(root, 'package.json'), JSON.stringify({ ...manifest, exports: { './locale/*.json': './locale/*.json' } }))
  const write = (text: string) => { writeFileSync(join(root, 'locale', 'en.json'), text) }
  const listed = async () => (await manager.listBundles()).find(row => row.name === 'extra')?.meta
  const resolution: RuntimeResolution = {
    profilesDir: join(profile.home, 'profiles'), profileDir: dir,
    localPackageNames: Object.keys(readProfileManifest('test', dir).dependencies ?? {}), linkedRoots: [], entries: [],
  }
  await ctx.use(PluginPackages, { resolution })
  write('{"meta":{"title":"First"}}')
  expect(await listed()).toEqual({ title: { en: 'First' } })
  write('{"meta":{"title":"Second"}}')
  expect(await listed()).toEqual({ title: { en: 'First' } })
  ctx.pluginPackages.replace({ ...resolution })
  expect(await listed()).toEqual({ title: { en: 'Second' } })
  write('{"meta":{"title":"Third"}}')
  await manager.setBundleEnabled('extra', true)
  expect(await listed()).toEqual({ title: { en: 'Third' } })
  write('{')
  await manager.setBundleEnabled('extra', true)
  expect((await listed())?.error).toContain('Plugin metadata for extra')
  write('{"meta":{"title":"Repaired"}}')
  expect(await listed()).toEqual({ title: { en: 'Repaired' } })
})

it.each([
  { resources: 'exported', exports: { './locale/*.json': './locale/*.json' }, expected: { meta: { title: { en: 'Nameless bundle' } } } },
  { resources: 'private', exports: {}, expected: {} },
])('lists a bundle without a manifest name with $resources locale resources', async ({ exports, expected }) => {
  const { manager, dir, bundle } = await fixture('startup')
  bundle('unnamed', [])
  const root = join(dir, 'node_modules', 'unnamed')
  mkdirSync(join(root, 'locale'))
  writeFileSync(join(root, 'package.json'), JSON.stringify({
    version: '1.0.0', exports, dsh: { bundle: { patch: './cordis.patch.yml' } },
  }))
  writeFileSync(join(root, 'locale', 'en.json'), '{"meta":{"title":"Nameless bundle"}}')
  const manifest = readProfileManifest('test', dir)
  manifest.dependencies = { ...manifest.dependencies, unnamed: '1.0.0' }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))

  expect((await manager.listBundles()).find(row => row.name === 'unnamed')).toEqual({
    name: 'unnamed', version: '1.0.0', source: 'unnamed@1.0.0', enabled: false, installed: true, official: false, availability: 'profile', optional: false, selectedByDefault: false, removable: true, update: 'registry',
    rows: [], overrides: [], ...expected,
  })
})

it('correlates diagnostic operation starts with persisted toggle results', async () => {
  const { manager, ctx, dir } = await fixture('startup')
  const facts: PluginOperation[] = []
  ctx.on('plugin-manager/operation', (event) => { facts.push(event) })
  await manager.setBundleEnabled('extra', false)
  expect(readProfileManifest('test', dir).dsh?.profile?.bundles).not.toContain('extra')
  expect(facts).toHaveLength(2)
  expect(facts[0]).toMatchObject({ phase: 'started', reason: 'bundle', target: 'extra', enabled: false, version: '1.0.0' })
  expect(facts[1]).toMatchObject({ id: facts[0]!.id, phase: 'settled', changed: true, application: 'restart-required', version: '1.0.0' })
  await manager.setBundleEnabled('extra', true)
  expect(facts[2]!.id).not.toBe(facts[0]!.id)
})

it.each(['{', ...[null, 12, {}, 'x'.repeat(129)].map(version => JSON.stringify({ version, dsh: { bundle: { patch: './cordis.patch.yml' } } }))])('retains an observed version for a refused removal and leaves damaged metadata unknown: %s', async (manifest) => {
  const { manager, ctx, dir } = await fixture('startup')
  const facts: PluginOperation[] = []
  ctx.on('plugin-manager/operation', (event) => { facts.push(event) })
  expect(await manager.removeBundle('extra')).toMatchObject({ application: 'failed', error: { code: 'stop-profile' } })
  expect(facts).toEqual([
    expect.objectContaining({ phase: 'started', reason: 'remove', version: '1.0.0' }),
    expect.objectContaining({ phase: 'settled', reason: 'remove', version: '1.0.0', application: 'failed' }),
  ])
  writeFileSync(join(dir, 'node_modules', 'extra', 'package.json'), manifest)
  expect(await manager.setBundleEnabled('extra', false)).toMatchObject({ changed: true, application: 'restart-required' })
  expect(facts[2]).not.toHaveProperty('version')
  expect(facts[3]).not.toHaveProperty('version')
})

it('excludes raw install specs and error diagnostics from operation facts', async () => {
  const { manager, ctx } = await fixture('startup')
  const facts: PluginOperation[] = []
  ctx.on('plugin-manager/operation', (event) => { facts.push(event) })
  await manager.installBundle('--https://user:secret@example.invalid/private?token=secret')
  expect(facts).toHaveLength(2)
  expect(facts[1]).toMatchObject({ phase: 'settled', target: null, application: 'failed', errorCode: 'invalid-spec' })
  expect(JSON.stringify(facts)).not.toMatch(/secret|example|diagnostic|packageResult/)
})

it('keeps credential-bearing tarball addresses out of failed installation facts', async () => {
  const { manager, ctx } = await fixture('startup')
  const facts: PluginOperation[] = []
  ctx.on('plugin-manager/operation', (event) => { facts.push(event) })
  const install = vi.spyOn(operations, 'runProfilePnpm').mockRejectedValue(new Error('private download failed'))
  onTestFinished(() => { install.mockRestore() })
  expect(await manager.installBundle('https://user:secret@example.invalid/private/archive.tgz'))
    .toMatchObject({ application: 'failed' })
  expect(facts).toHaveLength(2)
  expect(facts.map(event => event.target)).toEqual([null, null])
  expect(JSON.stringify(facts)).not.toMatch(/user|secret|example|private|archive/)
})

it.each(['bundle', 'remove', 'plugin'] as const)('excludes credential-bearing targets from %s diagnostics', async (reason) => {
  const { manager, ctx } = await fixture('startup')
  const facts: PluginOperation[] = []
  ctx.on('plugin-manager/operation', (event) => { facts.push(event) })
  const target = 'https://user:secret@example.invalid/private?token=secret'
  if (reason === 'bundle') await manager.setBundleEnabled(target, false)
  else if (reason === 'remove') await manager.removeBundle(target)
  else await manager.setPluginEnabled(target as PluginEntryId, false)
  expect(facts).toHaveLength(2)
  expect(facts.map(event => event.target)).toEqual([null, null])
  expect(JSON.stringify(facts)).not.toMatch(/user|secret|example|private/)
})

it.each(['extra@9.9.9', ' extra', 'extra '])('does not attribute a non-name target %j to an installed bundle', async (target) => {
  const { manager, ctx } = await fixture('startup')
  const facts: PluginOperation[] = []
  ctx.on('plugin-manager/operation', (event) => { facts.push(event) })
  await manager.setBundleEnabled(target, false)
  await manager.removeBundle(target)
  expect(facts).toHaveLength(4)
  for (const event of facts) {
    expect(event.target).toBeNull()
    expect(event).not.toHaveProperty('version')
  }
})

it('reports unknown outcomes when profile inspection rejects before a result exists', async () => {
  const { manager, ctx, dir } = await fixture('startup')
  const facts: PluginOperation[] = []
  ctx.on('plugin-manager/operation', (event) => { facts.push(event) })
  const patch = join(dir, 'cordis.patch.yml')
  rmSync(patch, { force: true })
  mkdirSync(patch)
  await expect(manager.setBundleEnabled('extra', false)).rejects.toThrow()
  expect(facts.map(event => event.phase)).toEqual(['started', 'unknown'])
  expect(facts[1]!.id).toBe(facts[0]!.id)
  expect(facts[1]).not.toHaveProperty('changed')
})

it.each(['throw', 'reject'])('delivers diagnostics to later subscribers when an earlier subscriber fails: %s', async (failure) => {
  const { manager, ctx, dir } = await fixture('startup')
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => { errors.mockRestore() })
  ctx.on('plugin-manager/operation', () => {
    if (failure === 'reject') return Promise.reject(new Error('diagnostic sink unavailable'))
    throw new Error('diagnostic sink unavailable')
  })
  const facts: PluginOperation[] = []
  ctx.on('plugin-manager/operation', (event) => { facts.push(event) })
  expect(await manager.setBundleEnabled('extra', false)).toMatchObject({ changed: true, application: 'restart-required' })
  expect(readProfileManifest('test', dir).dsh?.profile?.bundles).not.toContain('extra')
  expect(facts.map(event => event.phase)).toEqual(['started', 'settled'])
  await vi.waitFor(() => { expect(errors).toHaveBeenCalledWith('dsh plugin-manager: operation diagnostic delivery failed') })
})

it('turns a plugin off and on without leaving a patch override the bundle already implies', async () => {
  const { manager, dir } = await fixture()
  const id = (await manager.listPlugins()).find(row => row.patchId === 'managed')!.entryId
  expect(await manager.setPluginEnabled(id, false)).toMatchObject({ changed: true, application: 'applied' })
  expect((await manager.listPlugins()).find(row => row.entryId === id)?.enabled).toBe(false)
  expect(await manager.setPluginEnabled(id, false)).toMatchObject({ changed: false, application: 'applied' })
  expect(readFileSync(join(dir, 'cordis.patch.yml'), 'utf8').match(/id: managed/g)).toHaveLength(1)
  expect(await manager.setPluginEnabled(id, true)).toMatchObject({ changed: true, application: 'applied' })
  expect((await manager.listPlugins()).find(row => row.entryId === id)?.enabled).toBe(true)
  expect(readFileSync(join(dir, 'cordis.patch.yml'), 'utf8')).not.toContain('id: managed')
})

it('retains installed dependencies when toggling a bundle and appends it when re-enabled', async () => {
  const { manager, dir, bundle } = await fixture()
  bundle('third', [])
  await manager.setBundleEnabled('third', true)
  expect(await manager.setBundleEnabled('extra', false)).toMatchObject({ changed: true, application: 'applied' })
  expect(await manager.setBundleEnabled('extra', false)).toMatchObject({ changed: false, application: 'applied' })
  expect(readProfileManifest('test', dir).dependencies).toEqual({ extra: '1.0.0' })
  expect((await manager.listPlugins()).some(row => row.patchId === 'managed')).toBe(false)
  await manager.setBundleEnabled('extra', true)
  expect(readProfileManifest('test', dir).dsh?.profile?.bundles).toEqual(['core', 'third', 'extra'])
})

it('reports an overlay overriding a saved plugin toggle', async () => {
  const { manager, dir } = await fixture('live', true)
  writeFileSync(join(dir, 'cordis.patch.yml'), '- id: managed\n  disabled: true\n')
  const id = (await manager.listPlugins()).find(row => row.patchId === 'managed')!.entryId
  expect(await manager.setPluginEnabled(id, true)).toMatchObject({ changed: true, application: 'overridden' })
  expect(await manager.setPluginEnabled(id, true)).toMatchObject({ changed: false, application: 'overridden' })
})

it('lists plugins from current overlay files in a startup-only profile', async () => {
  const { manager, overlayPath } = await fixture('startup')
  const id = (await manager.listPlugins()).find(row => row.patchId === 'managed')!.entryId
  rmSync(overlayPath)
  await expect(manager.listPlugins()).rejects.toThrow(`failed to read overlay ${overlayPath}`)
  writeFileSync(overlayPath, '[]\n')
  expect((await manager.listPlugins()).some(row => row.entryId === id)).toBe(true)
})

it('saves startup-only toggles and refuses removal of currently used packages', async () => {
  const { manager } = await fixture('startup')
  const id = (await manager.listPlugins()).find(row => row.patchId === 'managed')!.entryId
  expect(await manager.setPluginEnabled(id, false)).toMatchObject({ application: 'restart-required' })
  expect((await manager.listPlugins()).find(row => row.entryId === id)?.enabled).toBe(true)
  await manager.setBundleEnabled('extra', false)
  expect(await manager.removeBundle('extra')).toMatchObject({ changed: false, application: 'failed', error: { code: 'stop-profile' } })
})

it('refuses self-disable, unknown entries and removal of installation-owned bundles', async () => {
  const { manager } = await fixture()
  const id = (await manager.listPlugins()).find(row => row.entryId === 'include:manager')!.entryId
  expect(await manager.setPluginEnabled(id, false)).toMatchObject({ changed: false, application: 'failed', error: { code: 'management-required' } })
  expect(await manager.setPluginEnabled('missing' as typeof id, true)).toMatchObject({ changed: false, application: 'failed', error: { code: 'unknown-plugin' } })
  expect(await manager.removeBundle('core')).toMatchObject({ changed: false, application: 'failed', error: { code: 'not-removable' } })
  // A name no bundle directory answers to fails with the resolver's own diagnostic.
  expect(await manager.setBundleEnabled('unknown', true)).toMatchObject({ changed: false, application: 'failed', error: { code: 'operation-error' } })
})

it('installs only valid bundle declarations and honors installation without activation', async () => {
  const { manager, dir, bundle } = await fixture()
  const initial = readProfileManifest('test', dir)
  delete initial.dependencies
  writeFileSync(join(dir, 'package.json'), JSON.stringify(initial))
  const install = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async (_context, args) => {
    const name = String(args[1])
    bundle(name, [{ id: name, name: './plugin.mjs', config: { service: name } }])
    if (name === 'another-bundle') {
      writeFileSync(join(dir, 'node_modules', name, 'package.json'), JSON.stringify({ name, dsh: { bundle: { patch: './cordis.patch.yml' } } }))
    }
    const manifest = readProfileManifest('test', dir)
    manifest.dependencies = { ...manifest.dependencies, [name]: '1.0.0' }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    return { exitCode: 0, output: 'installed', truncated: false, logPath: join(dir, 'pnpm.log') }
  })
  onTestFinished(() => { install.mockRestore() })
  expect(await manager.installBundle('new-bundle', { enabled: false })).toMatchObject({
    changed: true, application: 'applied', stage: 'enable', target: 'new-bundle', bundle: 'new-bundle', version: '1.0.0', packageResult: { exitCode: 0 },
  })
  expect((await manager.listBundles()).find(row => row.name === 'new-bundle')?.enabled).toBe(false)
  expect(await manager.setBundleEnabled('new-bundle', true)).toMatchObject({ application: 'applied' })
  expect((await manager.listPlugins()).find(row => row.patchId === 'new-bundle')?.fiberPhase).toBe('active')
  const another = await manager.installBundle('another-bundle')
  expect(another).toMatchObject({ application: 'applied', bundle: 'another-bundle' })
  expect(another).not.toHaveProperty('version')
  expect((await manager.listBundles()).find(row => row.name === 'another-bundle')?.enabled).toBe(true)
})

it('reports blocked scripts after a failed installation and retries only after explicit profile build approval', async () => {
  const { manager, dir, bundle } = await fixture()
  const policy = join(dir, 'pnpm-workspace.yaml')
  const run = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async () => {
    const manifest = readProfileManifest('test', dir)
    const completion = { exitCode: 0, output: '', truncated: false, logPath: join(dir, 'pnpm.log') }
    manifest.dependencies = { ...manifest.dependencies, addon: '1.0.0' }
    if (run.mock.calls.length === 1) {
      writeFileSync(policy, 'allowBuilds:\n  native: set this to true or false\n  denied: false\n')
      completion.exitCode = 1
      completion.output = 'ERR_PNPM_IGNORED_BUILDS'
    } else {
      expect(parse(readFileSync(policy, 'utf8'))).toEqual({ allowBuilds: { native: true, denied: false } })
      bundle('addon', [])
    }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    return completion
  })
  onTestFinished(() => { run.mockRestore() })
  // The failed run's manifest change is put back; the policy pnpm wrote stays, so its undecided names can be offered.
  expect(await manager.installBundle('addon')).toMatchObject({ application: 'failed', pendingBuilds: ['native'] })
  expect(readProfileManifest('test', dir).dependencies).not.toHaveProperty('addon')
  expect(parse(readFileSync(policy, 'utf8'))).toMatchObject({ allowBuilds: { native: 'set this to true or false' } })
  expect(await manager.installBundle('addon', { approvedBuilds: ['denied'] })).toMatchObject({ application: 'failed', changed: false, error: { code: 'stale-approval' } })
  expect(run).toHaveBeenCalledTimes(1)
  expect(await manager.installBundle('addon', { approvedBuilds: ['native'], enabled: false })).toMatchObject({
    application: 'applied', changed: true, approvedBuilds: ['native'],
  })
  expect(readProfileManifest('test', dir).dsh?.profile?.bundles).not.toContain('addon')
})

it('retains approved policy and reports it as changed when the registry fails before adding a dependency', async () => {
  const { manager, dir } = await fixture()
  writeFileSync(join(dir, 'pnpm-workspace.yaml'), 'allowBuilds:\n  native: set this to true or false\n')
  const run = vi.spyOn(operations, 'runProfilePnpm').mockResolvedValue({ exitCode: 1, output: 'registry unavailable', truncated: false, logPath: '/log' })
  onTestFinished(() => { run.mockRestore() })
  expect(await manager.installBundle('addon', { approvedBuilds: ['native'] })).toMatchObject({
    changed: true, application: 'failed', pendingBuilds: [], approvedBuilds: ['native'], error: { diagnostic: 'registry unavailable' },
  })
  expect(parse(readFileSync(join(dir, 'pnpm-workspace.yaml'), 'utf8'))).toEqual({ allowBuilds: { native: true } })
})

it('runs a real pnpm dependency script only after approval and retry', async () => {
  const { manager, dir, profile } = await fixture('startup')
  const addon = join(profile.cwd, 'addon')
  mkdirSync(addon)
  writeFileSync(join(addon, 'package.json'), JSON.stringify({ name: 'approval-fixture-addon', version: '1.0.0',
    scripts: { install: 'node build.cjs' }, dsh: { bundle: { patch: './cordis.patch.yml' } } }))
  writeFileSync(join(addon, 'build.cjs'), 'require("node:fs").writeFileSync("built.txt", "built")\n')
  writeFileSync(join(addon, 'cordis.patch.yml'), '[]\n')
  writeFileSync(join(dir, 'package.json'), '{"name":"approval-fixture","private":true}\n')
  const policy = parseDocument(readFileSync(join(dir, 'pnpm-workspace.yaml'), 'utf8'))
  policy.set('offline', true)
  policy.set('storeDir', join(profile.cwd, 'store'))
  writeFileSync(join(dir, 'pnpm-workspace.yaml'), String(policy))
  const blocked = await manager.installBundle('file:./addon', { enabled: false })
  expect(blocked, JSON.stringify(blocked)).toMatchObject({ application: 'failed', packageResult: { kind: 'build-blocked' } })
  expect(blocked.pendingBuilds).toHaveLength(1)
  const built = join(dir, 'node_modules', 'approval-fixture-addon', 'built.txt')
  expect(existsSync(built)).toBe(false)
  expect(readProfileManifest('test', dir).dependencies?.['approval-fixture-addon']).toBeUndefined()
  const allowed = await manager.installBundle('file:./addon', { enabled: false, approvedBuilds: blocked.pendingBuilds! })
  expect(allowed, JSON.stringify(allowed)).toMatchObject({ application: 'restart-required', packageResult: { exitCode: 0 } })
  expect(readFileSync(built, 'utf8')).toBe('built')
})

it('offers approval for a real git-hosted package pnpm refused to prepare', { timeout: 60_000 }, async () => {
  // Both the fixture's Git and the manager's pnpm child read only this empty configuration.
  const env = { GIT_CONFIG_GLOBAL: '', GIT_CONFIG_NOSYSTEM: '1' }
  const pnpm = fileURLToPath(new URL('../../../../apps/desktop/node_modules/pnpm/bin/pnpm.mjs', import.meta.url))
  const { manager, dir, profile } = await fixture('startup', false, undefined, {}, { command: process.execPath, args: ['--expose-internals', pnpm], env })
  const repository = join(profile.cwd, 'repository')
  mkdirSync(repository)
  env.GIT_CONFIG_GLOBAL = join(profile.cwd, 'git.config')
  writeFileSync(env.GIT_CONFIG_GLOBAL, '')
  const git = (args: string[]) => execa('git', args, { cwd: repository, env })
  await git(['init', '--initial-branch=main'])
  writeFileSync(join(repository, 'package.json'), JSON.stringify({ name: '@test/git-prepared', version: '1.0.0',
    scripts: { prepare: 'node build.cjs' }, dsh: { bundle: { patch: './cordis.patch.yml' } } }))
  writeFileSync(join(repository, 'build.cjs'), 'require("node:fs").writeFileSync("built.txt", "built")\n')
  writeFileSync(join(repository, 'cordis.patch.yml'), '[]\n')
  await git(['add', '.'])
  await git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-m', 'fixture bundle'])
  writeFileSync(join(dir, 'package.json'), '{"name":"git-approval-fixture","private":true}\n')
  const policy = parseDocument(readFileSync(join(dir, 'pnpm-workspace.yaml'), 'utf8'))
  policy.set('storeDir', join(profile.cwd, 'store'))
  writeFileSync(join(dir, 'pnpm-workspace.yaml'), String(policy))
  const spec = `git+${pathToFileURL(repository).href}`
  const blocked = await manager.installBundle(spec, { enabled: false })
  expect(blocked, JSON.stringify(blocked)).toMatchObject({ application: 'failed', packageResult: { kind: 'build-blocked' } })
  expect(blocked.pendingBuilds).toEqual([expect.stringMatching(/^@test\/git-prepared@git\+file:.*#[0-9a-f]{40}$/)])
  const built = join(dir, 'node_modules', '@test', 'git-prepared', 'built.txt')
  expect(existsSync(built)).toBe(false)
  const allowed = await manager.installBundle(spec, { enabled: false, approvedBuilds: blocked.pendingBuilds! })
  expect(allowed, JSON.stringify(allowed)).toMatchObject({ application: 'restart-required', packageResult: { exitCode: 0 } })
  expect(readFileSync(built, 'utf8')).toBe('built')
})

it.each(['[', 'allowBuilds: false\n'])('preserves pnpm diagnostics when pending approvals cannot be read: %s', async (policy) => {
  const { manager, dir } = await fixture()
  writeFileSync(join(dir, 'pnpm-workspace.yaml'), policy)
  const run = vi.spyOn(operations, 'runProfilePnpm').mockResolvedValue({ exitCode: 1, output: 'original pnpm failure', truncated: false, logPath: '/log' })
  onTestFinished(() => { run.mockRestore() })
  expect(await manager.installBundle('addon')).toMatchObject({ application: 'failed', error: { diagnostic: 'original pnpm failure' } })
})

it('unloads before removing packages and retries inactive dependencies whose files are missing', async () => {
  const { manager, dir, ctx } = await fixture()
  const remove = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async () => {
    await ctx.hmr.runExclusive(async () => {
      expect([...ctx.loader.entries()].some(row => row.id === 'include:managed')).toBe(false)
    })
    return { exitCode: 1, output: 'removal failed', truncated: false, logPath: join(dir, 'pnpm.log') }
  })
  onTestFinished(() => { remove.mockRestore() })
  expect(await manager.removeBundle('extra')).toMatchObject({ changed: true, application: 'failed', packageResult: { exitCode: 1 } })
  expect(readProfileManifest('test', dir).dependencies).toEqual({ extra: '1.0.0' })
  expect((await manager.listBundles()).find(row => row.name === 'extra')?.enabled).toBe(false)
  rmSync(join(dir, 'node_modules', 'extra'), { recursive: true })
  remove.mockImplementationOnce(async () => {
    const manifest = readProfileManifest('test', dir)
    delete manifest.dependencies?.extra
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    return { exitCode: 0, output: 'removed', truncated: false, logPath: join(dir, 'pnpm.log') }
  })
  expect(await manager.removeBundle('extra')).toMatchObject({ changed: true, application: 'applied' })
  expect((await manager.listBundles()).some(row => row.name === 'extra')).toBe(false)
})

it('treats a terminated run that trapped the signal and exited zero as a failure', async () => {
  const { manager, dir } = await fixture()
  const install = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async () => {
    // pnpm rewrote the manifest before it trapped the manager's signal.
    const manifest = readProfileManifest('test', dir)
    manifest.dependencies = { ...manifest.dependencies, half: '1.0.0' }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    return { exitCode: 0, output: 'installing\n', truncated: false, logPath: join(dir, 'pnpm.log'), timedOut: true }
  })
  onTestFinished(() => { install.mockRestore() })
  const result = await manager.installBundle('half', { enabled: false })
  expect(result).toMatchObject({ application: 'failed', packageResult: { exitCode: 0, timedOut: true, kind: 'timeout' } })
  // The half-written dependency goes back, and nothing is activated.
  expect(readProfileManifest('test', dir).dependencies).toEqual({ extra: '1.0.0' })
  expect((await manager.listBundles()).some(row => row.name === 'half')).toBe(false)
})

it('reports a terminated removal as failed even when pnpm exited zero', async () => {
  const { manager, dir } = await fixture()
  const remove = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async () => {
    // The unload already happened, so the removal is reported through its own run.
    const manifest = readProfileManifest('test', dir)
    delete manifest.dependencies?.extra
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    return { exitCode: 0, output: 'removing\n', truncated: false, logPath: join(dir, 'pnpm.log'), timedOut: true }
  })
  onTestFinished(() => { remove.mockRestore() })
  expect(await manager.removeBundle('extra')).toMatchObject({
    application: 'failed', packageResult: { exitCode: 0, timedOut: true, kind: 'timeout' },
  })
})

it('restores the manifest and lockfile after a failed package run, classifying the failure', async () => {
  const { manager, dir } = await fixture()
  const lockPath = join(dir, 'pnpm-lock.yaml')
  const install = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async () => {
    const manifest = readProfileManifest('test', dir)
    manifest.dependencies = { ...manifest.dependencies, partial: '1' }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    writeFileSync(lockPath, 'partial lockfile\n')
    return { exitCode: 42, output: 'ERR_PNPM_META_FETCH_FAIL  GET https://registry/partial: ENOTFOUND', truncated: false, logPath: join(dir, 'pnpm.log') }
  })
  onTestFinished(() => { install.mockRestore() })
  const before = readFileSync(join(dir, 'package.json'), 'utf8')
  // A registry that does not answer sends the installation on to the configured fallback; the failure reported is the last one's.
  expect(await manager.installBundle('partial')).toMatchObject({
    changed: false, application: 'failed', stage: 'install', target: 'partial',
    error: { code: 'operation-error', diagnostic: expect.stringContaining('ENOTFOUND') as string },
    packageResult: { exitCode: 42, kind: 'network' }, registries: [null, MIRROR],
  })
  expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(before)
  // A lockfile the run created is removed; one that existed is put back.
  expect(existsSync(lockPath)).toBe(false)
  writeFileSync(lockPath, 'original lockfile\n')
  expect(await manager.installBundle('partial')).toMatchObject({ changed: false, application: 'failed' })
  expect(readFileSync(lockPath, 'utf8')).toBe('original lockfile\n')
  expect((await manager.listBundles()).some(row => row.name === 'partial')).toBe(false)
  expect(install).toHaveBeenCalledTimes(4)
})

it('keeps saved changes after activation failure and allows a corrected configuration to retry', async () => {
  const { manager, dir } = await fixture()
  writeFileSync(join(dir, 'cordis.patch.yml'), '- id: managed\n  disabled: true\n  config: { fail: true }\n')
  const id = (await manager.listPlugins()).find(row => row.patchId === 'managed')!.entryId
  expect(await manager.setPluginEnabled(id, true)).toMatchObject({ changed: true, application: 'failed' })
  expect(readFileSync(join(dir, 'cordis.patch.yml'), 'utf8')).toContain('disabled: false')
  writeFileSync(join(dir, 'cordis.patch.yml'), '- id: managed\n  disabled: true\n  config: { fail: false }\n')
  const result = await manager.setPluginEnabled(id, true)
  expect(result, JSON.stringify(result)).toMatchObject({ application: 'applied' })
})


it('reports a selected plain dependency as a problem, omits an unselected one, and reports missing versions', async () => {
  const { manager, dir, profile } = await fixture()
  writeFileSync(profile.installAnchor, '{}')
  writeFileSync(join(dir, 'node_modules', 'extra', 'package.json'), '{"name":"extra"}')
  expect((await manager.listBundles()).find(row => row.name === 'extra')).toMatchObject({ enabled: true, error: { code: 'not-bundle' } })
  expect(await manager.setBundleEnabled('extra', false)).toMatchObject({ application: 'applied' })
  // Switched off, a dependency without a bundle patch is a library the page has no business with.
  expect((await manager.listBundles()).some(row => row.name === 'extra')).toBe(false)
  expect(await manager.setBundleEnabled('extra', true)).toMatchObject({ changed: false, application: 'failed' })
  writeFileSync(join(dir, 'node_modules', 'core', 'package.json'), '{"name":"core","dsh":{"bundle":{"patch":"./cordis.patch.yml"}}}')
  expect((await manager.listBundles())[0]?.version).toBeUndefined()
  writeFileSync(join(dir, 'package.json'), '{}')
  expect((await manager.listBundles()).filter(bundle => bundle.installTarget === undefined)).toEqual([])
  expect(await manager.setBundleEnabled('unknown', false)).toMatchObject({ application: 'failed' })
  writeFileSync(profile.installAnchor, '{"dependencies":{"missing-builtin":"1"}}')
  expect((await manager.listBundles()).filter(bundle => bundle.installTarget === undefined)).toEqual([])
})

it('refuses management bundle disablement and permits repeated bundle selections', async () => {
  const { manager } = await fixture()
  expect(await manager.setBundleEnabled('core', false)).toMatchObject({ application: 'failed', changed: false })
  expect(await manager.setBundleEnabled('extra', true)).toMatchObject({ application: 'applied', changed: false })
})

it.each([
  '@deepseek-ai/dsh-host-plugin-inventory',
  '@deepseek-ai/dsh-typert-registry',
  '@deepseek-ai/dsh-api-remotes',
  '@deepseek-ai/dsh-api-remote-access',
])('protects the management dependency %s and its containing bundle', async (name) => {
  const { ctx, manager, bundle, profile, dir } = await fixture('startup')
  bundle('extra', [{ id: 'dependency', name, disabled: true }])
  await reconcileProfilePatches(ctx, readProfilePatches('test', profile), 'test')
  const entry = (await manager.listPlugins()).find(row => row.moduleName === name)!
  expect(entry).toMatchObject({ readOnlyReason: 'management-required' })
  const manifest = readFileSync(join(dir, 'package.json'), 'utf8')
  const patch = readFileSync(profile.patchPath, 'utf8')
  expect(await manager.setPluginEnabled(entry.entryId, false)).toMatchObject({
    changed: false, application: 'failed', error: { code: 'management-required' },
  })
  expect((await manager.listBundles()).find(row => row.name === 'extra')).toMatchObject({
    removable: false, readOnlyReason: 'management-required',
  })
  expect(await manager.setBundleEnabled('extra', false)).toMatchObject({
    changed: false, application: 'failed', error: { code: 'management-required' },
  })
  expect(await manager.removeBundle('extra')).toMatchObject({
    changed: false, application: 'failed', error: { code: 'not-removable' },
  })
  expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(manifest)
  expect(readFileSync(profile.patchPath, 'utf8')).toBe(patch)
})

it('addresses children inside profile groups and marks ambiguous ids read-only', async () => {
  const { manager, bundle, profile } = await fixture('live', false, (ctx) => { ctx.loader.builtins.group = Group })
  bundle('grouped', [{ id: 'group', name: 'cordis:group', group: true,
    config: [{ id: 'child', name: './plugin.mjs', config: { service: 'child' } }] }])
  expect(await manager.setBundleEnabled('grouped', true)).toMatchObject({ application: 'applied' })
  expect((await manager.listPlugins()).find(row => row.patchId === 'child')).toBeDefined()
  expect((await manager.listBundles()).find(item => item.name === 'grouped')?.rows.map(row => row.rowId)).toEqual(['child'])
  const entries = composeEntries([readProfilePatches('test', profile)], vi.fn())
  const duplicate = entries.find(row => row.id === 'managed')!
  writeFileSync(profile.patchPath, JSON.stringify([{ insert: [duplicate] }]))
  expect((await manager.listPlugins()).find(row => row.entryId === 'include:managed')?.readOnlyReason).toBe('unaddressable')
})

it.each(['', '-g'])('rejects an invalid installation spec before calling pnpm: %j', async (spec) => {
  const { manager } = await fixture()
  expect(await manager.installBundle(spec)).toMatchObject({ changed: false, application: 'failed', error: { code: 'invalid-spec' } })
})

it('restores the manifest when the package pnpm added declares no bundle', async () => {
  const { manager, dir, bundle } = await fixture()
  const install = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async () => {
    bundle('plain', [])
    writeFileSync(join(dir, 'node_modules', 'plain', 'package.json'), '{"name":"plain"}')
    const manifest = readProfileManifest('test', dir)
    manifest.dependencies = { ...manifest.dependencies, plain: '1' }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    return { exitCode: 0, output: 'installed', truncated: false, logPath: join(dir, 'pnpm.log') }
  })
  onTestFinished(() => { install.mockRestore() })
  expect(await manager.installBundle('plain')).toMatchObject({
    changed: false, application: 'failed', stage: 'install', error: { code: 'not-bundle' }, packageResult: { exitCode: 0 },
  })
  // The manifest is put back rather than cleaned through another pnpm run.
  expect(install).toHaveBeenCalledOnce()
  expect(readProfileManifest('test', dir)).toMatchObject({ dependencies: { extra: '1.0.0' }, dsh: { profile: { bundles: ['core', 'extra'] } } })
  expect((await manager.listBundles()).some(row => row.name === 'plain')).toBe(false)
})

it('refuses to install over an installed package, by name, version or local directory, without running pnpm', async () => {
  const { manager, dir } = await fixture()
  const install = vi.spyOn(operations, 'runProfilePnpm').mockResolvedValue({ exitCode: 0, output: '', truncated: false, logPath: '/operation.log' })
  onTestFinished(() => { install.mockRestore() })
  for (const spec of ['extra', 'extra@2', join(dir, 'node_modules', 'extra'), `link:${join(dir, 'node_modules', 'extra')}`]) {
    expect(await manager.installBundle(spec)).toMatchObject({ application: 'failed', stage: 'install', changed: false, error: { code: 'already-installed' } })
  }
  // A tarball saved as a path relative to the profile, and a refused install's script approvals, write nothing.
  const manifest = readProfileManifest('test', dir)
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ ...manifest, dependencies: { extra: 'file:../extra-1.0.0.tgz' } }))
  const workspace = join(dir, 'pnpm-workspace.yaml')
  const settings = existsSync(workspace) ? readFileSync(workspace, 'utf8') : undefined
  expect(await manager.installBundle(join(dir, '..', 'extra-1.0.0.tgz'), { approvedBuilds: ['native-provider'] }))
    .toMatchObject({ application: 'failed', changed: false, error: { code: 'already-installed' } })
  expect(existsSync(workspace) ? readFileSync(workspace, 'utf8') : undefined).toBe(settings)
  // A self-hosted HTTPS Git spec matches the SSH form an earlier installation saved.
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ ...manifest, dependencies: { extra: 'git+ssh://git@git.example/team/sub/extra.git#main' } }))
  expect(await manager.installBundle('git+https://git.example/team/sub/extra.git#main'))
    .toMatchObject({ application: 'failed', changed: false, error: { code: 'already-installed' } })
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  expect(install).not.toHaveBeenCalled()
  expect(readProfileManifest('test', dir).dependencies).toEqual({ extra: '1.0.0' })
})

it('keeps a valid installed bundle when its subsequent activation fails', async () => {
  const { manager, dir, bundle } = await fixture()
  const install = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async () => {
    bundle('broken', [{ id: 'broken', name: './plugin.mjs', config: { fail: true } }])
    const manifest = readProfileManifest('test', dir)
    manifest.dependencies = { ...manifest.dependencies, broken: '1' }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    return { exitCode: 0, output: '', truncated: false, logPath: '/operation.log' }
  })
  onTestFinished(() => { install.mockRestore() })
  const result = await manager.installBundle('broken')
  expect(result).toMatchObject({ application: 'failed', stage: 'enable', target: 'broken', bundle: 'broken', packageResult: { exitCode: 0 } })
  expect(install).toHaveBeenCalledOnce()
  expect((await manager.listBundles()).find(row => row.name === 'broken')).toMatchObject({ enabled: true, removable: true })
})

it('returns unchanged failures as warnings while toggling and removing another bundle', async () => {
  const { manager, dir, bundle, ctx } = await fixture()
  bundle('broken', [
    { id: 'broken', name: './plugin.mjs', config: { fail: true } },
    { id: 'missing', name: './missing.mjs' },
    { id: 'pending', name: './pending.mjs' },
  ])
  writeFileSync(join(dir, 'node_modules/broken/pending.mjs'), 'export const inject = ["unavailable"]; export function apply() {}')
  expect(await manager.setBundleEnabled('broken', true)).toMatchObject({ application: 'failed' })
  const brokenId = (await manager.listPlugins()).find(row => row.patchId === 'broken')!.entryId
  expect(await manager.setPluginEnabled(brokenId, true)).toMatchObject({ application: 'failed' })
  expect(await manager.setBundleEnabled('broken', true)).toMatchObject({ application: 'failed' })
  const id = (await manager.listPlugins()).find(row => row.patchId === 'managed')!.entryId
  const changed = await manager.setPluginEnabled(id, false)
  expect(changed).toMatchObject({ application: 'applied' })
  expect(changed.warnings).toHaveLength(3)
  expect(await manager.setPluginEnabled(id, true)).toMatchObject({ application: 'applied' })
  const remove = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async () => {
    expect([...ctx.loader.entries()].some(row => row.id === 'include:managed')).toBe(false)
    const manifest = readProfileManifest('test', dir)
    delete manifest.dependencies?.extra
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    return { exitCode: 0, output: '', truncated: false, logPath: '/operation.log' }
  })
  onTestFinished(() => { remove.mockRestore() })
  const removed = await manager.removeBundle('extra')
  expect(removed.application).toBe('applied')
  expect(removed.warnings).toHaveLength(3)
  expect(remove).toHaveBeenCalledOnce()
})

it('recognizes a repeated installation without HMR that leaves the saved dependency as it was', async () => {
  const { manager, dir } = await fixture('startup')
  const install = vi.spyOn(operations, 'runProfilePnpm').mockResolvedValue({ exitCode: 0, output: '', truncated: false, logPath: join(dir, 'pnpm.log') })
  onTestFinished(() => { install.mockRestore() })
  expect(await manager.installBundle(`link:${join(dir, 'node_modules', 'extra')}`, { enabled: false }))
    .toMatchObject({ changed: false, application: 'restart-required', bundle: 'extra', enabled: false })
})

it('reports ambiguous package changes as failures', async () => {
  const { manager, dir } = await fixture()
  const install = vi.spyOn(operations, 'runProfilePnpm').mockResolvedValue({ exitCode: 0, output: '', truncated: false, logPath: join(dir, 'pnpm.log') })
  onTestFinished(() => { install.mockRestore() })
  expect(await manager.installBundle('extra-long@1')).toMatchObject({ changed: false, application: 'failed', error: { code: 'ambiguous-install' } })
  install.mockImplementationOnce(async () => {
    writeFileSync(join(dir, 'package.json'), '{}')
    return { exitCode: 0, output: '', truncated: false, logPath: join(dir, 'pnpm.log') }
  })
  expect(await manager.installBundle('unknown')).toMatchObject({ changed: false, application: 'failed', error: { code: 'ambiguous-install' } })
  expect(readProfileManifest('test', dir).dependencies).toEqual({ extra: '1.0.0' })
})

it('removes a package with the registry it was installed from, so pnpm verifies its lockfile entries there', async () => {
  const { manager, dir, bundle } = await fixture()
  const corp = 'https://npm.corp.example/'
  const pnpm = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async (_context, args) => {
    const name = String(args[1])
    const manifest = readProfileManifest('test', dir)
    if (args[0] === 'add') {
      bundle(name, [{ id: name, name: './plugin.mjs', config: { service: name } }])
      manifest.dependencies = { ...manifest.dependencies, [name]: '1.0.0' }
    } else {
      delete manifest.dependencies?.[name]
    }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    return { exitCode: 0, output: '', truncated: false, logPath: join(dir, 'pnpm.log') }
  })
  onTestFinished(() => { pnpm.mockRestore() })
  expect(await manager.installBundle('mirrored', { enabled: false, registry: corp })).toMatchObject({ application: 'applied' })
  expect(await manager.removeBundle('mirrored')).toMatchObject({ application: 'applied' })
  expect(pnpm.mock.calls.at(-1)?.[1]).toEqual(['remove', 'mirrored', `--config.registry=${corp}`])
  // A failed installation records no registry, and a failed removal keeps the recorded one for the retry.
  pnpm.mockResolvedValueOnce({ exitCode: 1, output: 'failed', truncated: false, logPath: join(dir, 'pnpm.log') })
  expect(await manager.installBundle('failing', { enabled: false, registry: corp })).toMatchObject({ application: 'failed' })
  expect(await manager.installBundle('mirrored', { enabled: false, registry: corp })).toMatchObject({ application: 'applied' })
  pnpm.mockResolvedValueOnce({ exitCode: 1, output: 'remove failed', truncated: false, logPath: join(dir, 'pnpm.log') })
  expect(await manager.removeBundle('mirrored')).toMatchObject({ application: 'failed' })
  expect(await manager.removeBundle('mirrored')).toMatchObject({ application: 'applied' })
  expect(pnpm.mock.calls.at(-1)?.[1]).toEqual(['remove', 'mirrored', `--config.registry=${corp}`])
  // A package this manager did not install is removed with the registry an installation asks first.
  bundle('mirrored', [])
  const manifest = readProfileManifest('test', dir)
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ ...manifest, dependencies: { ...manifest.dependencies, mirrored: '1.0.0' } }))
  await manager.removeBundle('mirrored')
  expect(pnpm.mock.calls.at(-1)?.[1]).toEqual(['remove', 'mirrored'])
})

it('streams pnpm output, reports the installation phases, and names the installed bundle', async () => {
  const { ctx, manager, dir, bundle } = await fixture()
  const chunks: PluginInstallLogChunk[] = []
  const phases: PluginInstallProgress[] = []
  const changes: PluginChange[] = []
  ctx.on('plugin-manager/install-log', (chunk) => { chunks.push(chunk) })
  ctx.on('plugin-manager/install-state', (progress) => { phases.push(progress) })
  ctx.on('plugin-manager/changed', (change) => { changes.push(change) })
  const install = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async (_context, args, options) => {
    options.onOutput?.('Progress: resolved 1\n', 'stdout')
    options.onOutput?.('warning\n', 'stderr')
    const name = String(args[1])
    bundle(name, [{ id: name, name: './plugin.mjs', config: { service: name } }])
    const manifest = readProfileManifest('test', dir)
    manifest.dependencies = { ...manifest.dependencies, [name]: '1.0.0' }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    return { exitCode: 0, output: 'installed', truncated: false, logPath: join(dir, 'pnpm.log') }
  })
  onTestFinished(() => { install.mockRestore() })
  const requestId = 'f2340b6d-40bb-46b7-8b94-217bdf5010bd' as PluginInstallRequestId
  expect(await manager.installBundle('streamed', { enabled: false, requestId })).toMatchObject({ application: 'applied', changed: true, bundle: 'streamed' })
  expect(install).toHaveBeenCalledWith(expect.objectContaining({ profile: 'test' }), ['add', 'streamed'],
    expect.objectContaining({ command: 'pnpm', execution: 'service' }))
  const jobId = chunks[0]?.jobId
  expect(chunks).toEqual([
    { requestId, jobId, argv: ['pnpm', 'add', 'streamed'], cwd: dir, stream: 'stdout', text: 'Progress: resolved 1\n' },
    { requestId, jobId, argv: ['pnpm', 'add', 'streamed'], cwd: dir, stream: 'stderr', text: 'warning\n' },
    { requestId, jobId, argv: ['pnpm', 'add', 'streamed'], cwd: dir, stream: 'stdout', text: '', exitCode: 0 },
  ])
  expect(phases).toEqual([{ requestId, phase: 'installing', attempt: { registry: null, index: 1, total: 2 } }, { requestId, phase: 'applying' }])
  expect(changes).toEqual([{ reason: 'install' }])
  // A run without a request id streams too, unidentified.
  await manager.removeBundle('streamed')
  expect(chunks.at(-1)).toMatchObject({ argv: ['pnpm', 'remove', 'streamed'], stream: 'stdout', exitCode: 0 })
  expect(chunks.at(-1)).not.toHaveProperty('requestId')
  expect(changes).toEqual([{ reason: 'install' }, { reason: 'remove' }])
})

it('stops a run on request, restores the files, and answers not-running or too-late otherwise', async () => {
  const { ctx, manager, dir, bundle } = await fixture()
  const phases: PluginInstallProgress[] = []
  ctx.on('plugin-manager/install-state', (progress) => { phases.push(progress) })
  const started = Promise.withResolvers<undefined>()
  const install = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async (_context, _args, options) => {
    const manifest = readProfileManifest('test', dir)
    manifest.dependencies = { ...manifest.dependencies, slow: '1' }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    started.resolve(undefined)
    await new Promise<undefined>((resolve) => { options.signal?.addEventListener('abort', () => { resolve(undefined) }, { once: true }) })
    return { exitCode: 1, output: 'killed', truncated: false, logPath: join(dir, 'pnpm.log') }
  })
  onTestFinished(() => { install.mockRestore() })
  const requestId = 'f2340b6d-40bb-46b7-8b94-217bdf5010bd' as PluginInstallRequestId
  const before = readFileSync(join(dir, 'package.json'), 'utf8')
  const run = manager.installBundle('slow', { requestId })
  await started.promise
  const recoveredCancellation = manager.waitForInstall(requestId)
  expect(await manager.waitForInstall('missing' as PluginInstallRequestId)).toBeNull()
  expect(await manager.cancelInstall('00000000-0000-4000-8000-000000000000' as PluginInstallRequestId)).toEqual({ status: 'not-running' })
  expect(await manager.cancelInstall(requestId)).toEqual({ status: 'cancelled' })
  expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(before)
  const cancelled = await run
  expect(await recoveredCancellation).toEqual(cancelled)
  expect(await manager.waitForInstall(requestId)).toBeNull()
  expect(cancelled).toMatchObject({ application: 'cancelled', changed: false, stage: 'install', packageResult: { exitCode: 1 } })
  expect(cancelled.error).toBeUndefined()
  expect(phases).toEqual([{ requestId, phase: 'installing', attempt: { registry: null, index: 1, total: 2 } }, { requestId, phase: 'cancelling' }])
  expect(await manager.cancelInstall(requestId)).toEqual({ status: 'not-running' })
  // Once pnpm has exited and the bundle is being applied, the run cannot be stopped.
  install.mockImplementation(async (_context, args) => {
    const name = String(args[1])
    bundle(name, [{ id: name, name: './plugin.mjs', config: { service: name } }])
    const manifest = readProfileManifest('test', dir)
    manifest.dependencies = { ...manifest.dependencies, [name]: '1.0.0' }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    return { exitCode: 0, output: 'installed', truncated: false, logPath: join(dir, 'pnpm.log') }
  })
  let tooLate: Promise<unknown> | undefined
  let recoveredApplication: Promise<unknown> | undefined
  ctx.on('plugin-manager/install-state', (progress) => {
    if (progress.phase !== 'applying') return
    tooLate = manager.cancelInstall(progress.requestId)
    recoveredApplication = manager.waitForInstall(progress.requestId)
  })
  expect(await manager.installBundle('late', { requestId })).toMatchObject({ application: 'applied', bundle: 'late' })
  expect(await tooLate).toEqual({ status: 'too-late' })
  expect(await recoveredApplication).toMatchObject({ application: 'applied', bundle: 'late' })
  // A request aborted before its turn under the lock never starts pnpm.
  const early = manager.installBundle('never', { requestId })
  const queued = manager.installBundle('after', { requestId: '11111111-1111-4111-8111-111111111111' as PluginInstallRequestId })
  expect(await manager.cancelInstall('11111111-1111-4111-8111-111111111111' as PluginInstallRequestId)).toEqual({ status: 'cancelled' })
  await early
  expect(await queued).toMatchObject({ application: 'cancelled', changed: false })
})

it('reads what a spec names before installing it', async () => {
  const { manager, dir, profile } = await fixture(undefined, false, undefined, { inspectTimeoutMs: 1000, pnpmCommand: 'pnpm-test', fallbackRegistries: [] })
  const view = vi.spyOn(operations, 'viewProfilePackage')
  onTestFinished(() => { view.mockRestore() })
  const answers = (stdout: string) => view.mockResolvedValueOnce({ exitCode: 0, stdout, stderr: '', timedOut: false })
  answers(JSON.stringify({ name: 'dsh-x', version: '1.4.2', description: 'A sidebar.', dsh: { bundle: { patch: './cordis.patch.yml' } } }))
  expect(await manager.inspect('dsh-x')).toEqual({
    status: 'accepted', kind: 'registry', name: 'dsh-x', version: '1.4.2', description: 'A sidebar.', bundle: true, registry: null,
  })
  expect(view).toHaveBeenCalledWith(dir, 'dsh-x', { command: 'pnpm-test', fields: ['name', 'version', 'description', 'dsh'], timeoutMs: 1000, registry: null })
  const signal = AbortSignal.abort()
  answers(JSON.stringify([{ name: 'dsh-lib', version: '1.0.0', dsh: { bundle: {} } }, { name: 'dsh-lib', version: '1.1.0', dsh: null }]))
  expect(await manager.inspect('dsh-lib@^1', undefined, signal)).toEqual({ status: 'refused', problem: 'not-a-bundle', reason: 'dsh-lib declares no dsh.bundle', registries: [null] })
  expect(view).toHaveBeenLastCalledWith(dir, 'dsh-lib@^1', { command: 'pnpm-test', fields: ['name', 'version', 'description', 'dsh'], timeoutMs: 1000, signal, registry: null })
  // An answer that names no package keeps the name the spec gave; colour escapes around the JSON are dropped.
  answers('\x1b[36m' + JSON.stringify({ version: '0.0.1', description: '', dsh: { bundle: { patch: './p.yml' } } }) + '\x1b[39m\n')
  expect(await manager.inspect('dsh-bare')).toEqual({ status: 'accepted', kind: 'registry', name: 'dsh-bare', version: '0.0.1', bundle: true, registry: null })
  const failure = (stderr: string, exitCode: number | null = 1, more: Partial<operations.PackageViewResult> = {}) =>
    view.mockResolvedValueOnce({ exitCode, stdout: '', stderr, timedOut: false, ...more })
  failure('npm error code E404\nnpm error 404 Not Found - GET https://registry/nope\n')
  expect(await manager.inspect('nope')).toMatchObject({ status: 'refused', problem: 'not-found', reason: expect.stringContaining('E404') as string })
  failure('ERR_PNPM_NO_MATCHING_VERSION  No matching version found for old@9\n')
  expect(await manager.inspect('old@9')).toMatchObject({ status: 'refused', problem: 'not-found' })
  failure('ERR_PNPM_META_FETCH_FAIL  request failed, reason: getaddrinfo ENOTFOUND registry\n')
  expect(await manager.inspect('far')).toMatchObject({ status: 'refused', problem: 'network' })
  view.mockResolvedValueOnce({ exitCode: 3, stdout: 'plain text\n', stderr: '', timedOut: false })
  expect(await manager.inspect('odd')).toEqual({ status: 'refused', problem: 'unknown', reason: 'plain text', registries: [null] })
  failure('', 4)
  expect(await manager.inspect('quiet')).toEqual({ status: 'refused', problem: 'unknown', reason: 'pnpm view exited with 4', registries: [null] })
  failure('', null, { timedOut: true })
  // A registry that never answered within the bound is unreachable.
  expect(await manager.inspect('slow')).toEqual({ status: 'refused', problem: 'network', reason: 'pnpm view timed out after 1000ms', registries: [null] })
  failure('', null, { cause: Object.assign(new Error('spawn pnpm ENOENT'), { code: 'ENOENT' }) })
  expect(await manager.inspect('gone')).toMatchObject({ status: 'refused', problem: 'unknown', reason: expect.stringContaining('ENOENT') as string })
  answers('not json')
  expect(await manager.inspect('garbled')).toMatchObject({ status: 'refused', problem: 'unknown', reason: expect.stringContaining('unreadable pnpm view output') as string })
  answers('"just a string"')
  expect(await manager.inspect('scalar')).toEqual({ status: 'refused', problem: 'unknown', reason: 'pnpm view answered no package', registries: [null] })
  answers('')
  expect(await manager.inspect('silent')).toEqual({ status: 'refused', problem: 'unknown', reason: 'pnpm view answered no package', registries: [null] })
  // What is installed, or supplied by the installation, is refused before the registry is asked.
  expect(await manager.inspect('extra')).toEqual({ status: 'refused', problem: 'already-installed', reason: 'extra is already installed' })
  expect(await manager.inspect('./relative')).toEqual({ status: 'refused', problem: 'invalid-spec', reason: 'a local path must be absolute' })
  expect(await manager.inspect('github:acme/dsh-remote')).toEqual({ status: 'accepted', kind: 'git', bundle: null, registry: null, host: 'github.com' })
  const tarball = join(profile.home, 'pack.tgz')
  expect(await manager.inspect(tarball)).toEqual({ status: 'refused', problem: 'not-a-package', reason: 'the tarball does not exist' })
  writeFileSync(tarball, '')
  expect(await manager.inspect(tarball)).toEqual({ status: 'accepted', kind: 'tarball', bundle: null, registry: null })
  expect(await manager.inspect('https://cdn.example.com/x/y/z/dsh-x-1.0.0.tgz')).toEqual({ status: 'accepted', kind: 'tarball', bundle: null, registry: null, host: 'cdn.example.com' })
  // A directory answers from its own manifest.
  const local = join(profile.home, 'dev', 'dsh-local')
  mkdirSync(local, { recursive: true })
  expect(await manager.inspect(join(profile.home, 'dev', 'missing'))).toEqual({ status: 'refused', problem: 'not-a-package', reason: 'the path does not exist' })
  expect(await manager.inspect(local)).toMatchObject({ status: 'refused', problem: 'not-a-package', reason: expect.stringContaining('no readable package.json') as string })
  writeFileSync(join(local, 'package.json'), '{"version":"1.0.0"}')
  expect(await manager.inspect(local)).toEqual({ status: 'refused', problem: 'not-a-package', reason: 'the package.json names no package' })
  writeFileSync(join(local, 'package.json'), JSON.stringify({ name: 'dsh-local', version: '0.1.0', description: 'Local.' }))
  expect(await manager.inspect(local)).toEqual({ status: 'refused', problem: 'not-a-bundle', reason: 'dsh-local declares no dsh.bundle' })
  writeFileSync(join(local, 'package.json'), JSON.stringify({ name: 'dsh-local', version: '0.1.0', description: 'Local.', dsh: { bundle: { patch: './p.yml' } } }))
  expect(await manager.inspect(`file:${local}`)).toEqual({ status: 'accepted', kind: 'path', name: 'dsh-local', version: '0.1.0', description: 'Local.', bundle: true, registry: null })
  writeFileSync(join(local, 'package.json'), JSON.stringify({ name: 'core', dsh: { bundle: { patch: './p.yml' } } }))
  expect(await manager.inspect(local)).toEqual({ status: 'refused', problem: 'already-installed', reason: 'core is already installed' })
  // A profile and an installation that list nothing know nothing.
  writeFileSync(join(dir, 'package.json'), '{}')
  writeFileSync(profile.installAnchor, '{}')
  expect(await manager.inspect(local)).toEqual({ status: 'accepted', kind: 'path', name: 'core', bundle: true, registry: null })
  expect(view).toHaveBeenCalledTimes(13)
})

it('announces each manager operation as a change, and a patch generation applied outside it not at all', async () => {
  const { ctx, manager, profile } = await fixture('startup')
  const changes: PluginChange[] = []
  ctx.on('plugin-manager/changed', (change) => { changes.push(change) })
  await reconcileProfilePatches(ctx, readProfilePatches('test', profile), 'test')
  expect(changes).toEqual([])
  const id = (await manager.listPlugins()).find(row => row.patchId === 'managed')!.entryId
  await manager.setPluginEnabled(id, false)
  expect(changes).toEqual([{ reason: 'plugin' }])
  await manager.setBundleEnabled('extra', false)
  expect(changes).toEqual([{ reason: 'plugin' }, { reason: 'bundle' }])
})

it('handles missing patch files and retains non-Error package diagnostics', async () => {
  const { manager, dir } = await fixture()
  rmSync(join(dir, 'cordis.patch.yml'))
  const id = (await manager.listPlugins()).find(row => row.patchId === 'managed')!.entryId
  expect(await manager.setPluginEnabled(id, false)).toMatchObject({ changed: true, application: 'applied' })
  const install = vi.spyOn(operations, 'runProfilePnpm').mockRejectedValueOnce('pnpm rejected operation')
  onTestFinished(() => { install.mockRestore() })
  expect(await manager.installBundle('new')).toMatchObject({ changed: false, application: 'failed', error: { code: 'operation-error', diagnostic: 'pnpm rejected operation' } })
  rmSync(join(dir, 'cordis.patch.yml'))
  mkdirSync(join(dir, 'cordis.patch.yml'))
  await expect(manager.setPluginEnabled(id, true)).rejects.toThrow()
})

it('applies a manager change through the active HMR service', async () => {
  const { manager } = await fixture()
  const id = (await manager.listPlugins()).find(row => row.patchId === 'managed')!.entryId
  expect(await manager.setPluginEnabled(id, false)).toMatchObject({ changed: true, application: 'applied' })
  expect((await manager.listPlugins()).find(row => row.entryId === id)?.enabled).toBe(false)
})

it('refuses removal of a hot-installed bundle after HMR is disabled', async () => {
  const { ctx, manager, dir, bundle, stopHmr } = await fixture()
  bundle('later', [{ id: 'later', name: './plugin.mjs', config: { service: 'laterProbe' } }])
  const manifest = readProfileManifest('test', dir)
  manifest.dependencies = { ...manifest.dependencies, later: '1' }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  expect(await manager.setBundleEnabled('later', true)).toMatchObject({ application: 'applied' })
  await stopHmr()
  expect(ctx.get('hmr')).toBeUndefined()
  expect(await manager.setBundleEnabled('later', false)).toMatchObject({ application: 'restart-required' })
  expect(ctx.get('laterProbe')).toBe(true)
  expect(await manager.removeBundle('later')).toMatchObject({ changed: false, application: 'failed' })
})

it.each(OPTIONAL_BUNDLES)('offers %s switched off and never removable', async (offered) => {
  const { manager, profile } = await fixture()
  // The launcher names the bundles the installation ships; the fixture supplies one of them from the
  // installation's own node_modules, which the resolver consults before the profile's and before the repository's.
  const supplied = join(profile.home, 'node_modules', offered)
  mkdirSync(supplied, { recursive: true })
  writeFileSync(join(supplied, 'package.json'), JSON.stringify({
    name: offered, version: '3.0.0', description: 'Package one-liner.', dsh: { bundle: { patch: './cordis.patch.yml' } },
  }))
  writeFileSync(join(supplied, 'cordis.patch.yml'), JSON.stringify([{ insert: [{ id: 'offered-row', name: './plugin.mjs', config: { service: 'offeredProbe' } }] }]))
  writeFileSync(join(supplied, 'plugin.mjs'), 'export function apply(ctx, config) { ctx.provide(config?.service ?? "offeredProbe", true) }\n')
  writeFileSync(profile.installAnchor, JSON.stringify({ name: 'installation', dependencies: { [offered]: '3.0.0' } }))
  expect((await manager.listBundles()).find(row => row.name === offered)).toEqual({
    name: offered, version: '3.0.0', description: 'Package one-liner.',
    meta: { title: offered, description: 'Package one-liner.' },
    enabled: false, installed: false, official: true, availability: 'installation', optional: true, selectedByDefault: false, removable: false,
    rows: [{ rowId: 'offered-row', moduleName: pathToFileURL(join(supplied, 'plugin.mjs')).href }], overrides: [],
  })
  expect(await manager.setBundleEnabled(offered, true)).toMatchObject({ application: 'applied' })
  expect((await manager.listBundles()).find(row => row.name === offered))
    .toMatchObject({ enabled: true, optional: true, selectedByDefault: false, removable: false })
  expect(await manager.removeBundle(offered)).toMatchObject({ changed: false, application: 'failed' })
})

it('derives selectedByDefault from the shipped template with or without a feature service', async () => {
  const { ctx, manager, dir, profile } = await fixture()
  const sessionSearch = '@deepseek-ai/dsh-experimental-session-search'
  const manifest = readProfileManifest('test', dir)
  manifest.dsh = { profile: { bundles: [...PROFILE_TEMPLATES.web.bundles] } }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  Object.assign(profile, { name: 'web' })
  expect((await manager.listBundles()).find(row => row.name === sessionSearch))
    .toMatchObject({ enabled: true, selectedByDefault: true })
  await ctx.plugin(FeatureService, {})
  expect((await manager.listBundles()).find(row => row.name === sessionSearch))
    .toMatchObject({ enabled: true, selectedByDefault: true })
})

it('removes a selected bundle no dependency holds by deselecting it without pnpm', async () => {
  const { manager, dir } = await fixture()
  const manifest = readProfileManifest('test', dir)
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    ...manifest, dsh: { profile: { bundles: [...manifest.dsh?.profile?.bundles ?? [], 'retired'] } },
  }))
  expect((await manager.listBundles()).find(row => row.name === 'retired')).toMatchObject({
    enabled: true, installed: false, official: false, availability: 'missing', optional: false, selectedByDefault: false, removable: true, error: { code: 'operation-error' },
  })
  expect((await manager.listPlugins()).length).toBeGreaterThan(0)
  const pnpm = vi.spyOn(operations, 'runProfilePnpm')
  onTestFinished(() => { pnpm.mockRestore() })
  expect(await manager.removeBundle('retired')).toMatchObject({ changed: true, application: 'applied' })
  expect(pnpm).not.toHaveBeenCalled()
  expect(readProfileManifest('test', dir).dsh?.profile?.bundles).not.toContain('retired')
  expect((await manager.listBundles()).some(row => row.name === 'retired')).toBe(false)
})

it('omits installation-owned plain packages from the bundle inventory', async () => {
  const { manager, dir, profile, bundle } = await fixture()
  bundle('installation-plain', [])
  writeFileSync(join(dir, 'node_modules/installation-plain/package.json'), '{"name":"installation-plain"}')
  writeFileSync(profile.installAnchor, '{"dependencies":{"installation-plain":"1"}}')
  expect((await manager.listBundles()).some(row => row.name === 'installation-plain')).toBe(false)
})

it('does not delete a bundle retained by a higher-priority overlay', async () => {
  const { ctx, manager, overlayPath, dir } = await fixture()
  const entry = [...ctx.loader.entries()].find(row => row.id === 'include:managed')!
  const retained: PatchOptions[] = [{ insert: [{ ...entry.options }] }]
  writeFileSync(overlayPath, JSON.stringify(retained))
  const remove = vi.spyOn(operations, 'runProfilePnpm')
  onTestFinished(() => { remove.mockRestore() })
  expect(await manager.removeBundle('extra')).toMatchObject({ changed: true, application: 'failed', error: { code: 'bundle-in-use' } })
  expect(await manager.removeBundle('extra')).toMatchObject({ changed: false, application: 'failed', error: { code: 'bundle-in-use' } })
  expect(remove).not.toHaveBeenCalled()
  expect(readProfileManifest('test', dir).dependencies).toEqual({ extra: '1.0.0' })
  expect(ctx.get('managedProbe')).toBe(true)
})

it('applies watched configuration while pnpm installation is still running', async () => {
  const { ctx, manager, dir, profile, bundle } = await fixture()
  const entered = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  const pnpm = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async () => {
    entered.resolve(undefined)
    await release.promise
    bundle('new-bundle', [])
    const manifest = readProfileManifest('test', dir)
    manifest.dependencies = { ...manifest.dependencies, 'new-bundle': '1.0.0' }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    return { exitCode: 0, output: 'installed', truncated: false, logPath: join(dir, 'pnpm.log') }
  })
  const installing = manager.installBundle('new-bundle')
  onTestFinished(async () => { release.resolve(undefined); await installing; pnpm.mockRestore() })
  await entered.promise
  writeFileSync(profile.patchPath, '- id: managed\n  disabled: true\n')
  await vi.waitFor(() => { expect(ctx.get('managedProbe')).toBeUndefined() }, { timeout: 10000 })
  expect(pnpm).toHaveBeenCalledOnce()
  release.resolve(undefined)
  expect(await installing).toMatchObject({ application: 'applied', changed: true })
  expect(readProfileManifest('test', dir).dsh?.profile?.bundles).toEqual(['core', 'extra', 'new-bundle'])
  expect(ctx.get('managedProbe')).toBeUndefined()
})

it('installs and removes with the bundled pnpm when PATH contains no pnpm', { timeout: 30_000 }, async () => {
  const pnpm = fileURLToPath(new URL('../../../../apps/desktop/node_modules/pnpm/bin/pnpm.mjs', import.meta.url))
  const { manager, dir } = await fixture('startup', false, undefined, { pnpmCommand: 'must-not-be-used' }, {
    command: process.execPath, args: ['--expose-internals', pnpm], env: { PATH: '', ELECTRON_RUN_AS_NODE: '1' },
  }, localBundleDependencies)
  const target = join(dir, 'local-bundle')
  mkdirSync(target)
  writeFileSync(join(target, 'package.json'), JSON.stringify({ name: '@test/desktop-manager', version: '1.0.0',
    dsh: { bundle: { patch: './cordis.patch.yml' } } }))
  writeFileSync(join(target, 'cordis.patch.yml'), '[]\n')
  const installed = await manager.installBundle(target)
  expect(installed.error).toBeUndefined()
  expect(installed.packageResult?.exitCode).toBe(0)
  expect(readProfileManifest('test', dir).dependencies).toHaveProperty('@test/desktop-manager')
  const removed = await manager.removeBundle('@test/desktop-manager')
  expect(removed.error).toBeUndefined()
  expect(removed.packageResult?.exitCode).toBe(0)
  expect(readProfileManifest('test', dir).dependencies ?? {}).not.toHaveProperty('@test/desktop-manager')
})

const MIRROR = 'https://registry.npmmirror.com/'
const OFFICIAL = 'https://registry.npmjs.org/'

/** What pnpm's own configuration names in the profile, for the tests that need something other than npm's own registry. */
function pnpmNames(url: string | null = OFFICIAL) {
  return vi.spyOn(operations, 'readProfileRegistry').mockResolvedValue(url)
}

it('asks the registries in turn while one is unreachable or stale, and names the one that answered', async () => {
  const { manager, dir } = await fixture(undefined, false, undefined, { inspectTimeoutMs: 1000, fallbackRegistries: ['https://REGISTRY.npmmirror.com'] })
  const read = pnpmNames()
  const view = vi.spyOn(operations, 'viewProfilePackage')
  onTestFinished(() => { view.mockRestore() })
  const failure = (stderr: string, exitCode = 1) => view.mockResolvedValueOnce({ exitCode, stdout: '', stderr, timedOut: false })
  const answers = (stdout: string) => view.mockResolvedValueOnce({ exitCode: 0, stdout, stderr: '', timedOut: false })
  const asked = (from: number) => view.mock.calls.slice(from).map(call => call[2].registry)
  const manifest = JSON.stringify({ name: 'dsh-x', version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } } })
  // pnpm's own registry is unreachable; the mirror answers and the install is told to start there.
  failure('ERR_PNPM_META_FETCH_FAIL  GET https://registry.npmjs.org/dsh-x: ETIMEDOUT\n')
  answers(manifest)
  expect(await manager.inspect('dsh-x')).toEqual({ status: 'accepted', kind: 'registry', name: 'dsh-x', version: '1.0.0', bundle: true, registry: MIRROR })
  expect(asked(0)).toEqual([null, MIRROR])
  expect(read).toHaveBeenCalledWith(dir, { command: 'pnpm', timeoutMs: 1000 })
  expect(view).toHaveBeenLastCalledWith(expect.any(String), 'dsh-x', { command: 'pnpm', fields: ['name', 'version', 'description', 'dsh'], timeoutMs: 1000, registry: MIRROR })
  // pnpm prints a refusal as JSON on stdout with nothing on stderr: it is read the same way, and the reason is its message.
  view.mockResolvedValueOnce({ exitCode: 1, stdout: '{\n  "error": {\n    "code": "ERR_PNPM_META_FETCH_FAIL",\n    "message": "GET https://registry.npmjs.org/dsh-x: fetch failed"\n  }\n}\n', stderr: '', timedOut: false })
  answers(manifest)
  expect(await manager.inspect('dsh-x')).toMatchObject({ status: 'accepted', registry: MIRROR })
  expect(asked(2)).toEqual([null, MIRROR])
  // A requested registry goes first. A mirror's 404 may be a copy not yet synced, so the lookup goes on; every registry's 404 is not-found.
  view.mockResolvedValueOnce({ exitCode: 1, stdout: '{"error":{"code":"ERR_PNPM_FETCH_404","message":"GET https://registry.npmmirror.com/dsh-x: Not Found - 404"}}', stderr: '', timedOut: false })
  failure('ERR_PNPM_FETCH_404  GET https://registry.npmjs.org/dsh-x: Not Found - 404\n')
  expect(await manager.inspect('dsh-x', { registry: MIRROR })).toMatchObject({
    status: 'refused', problem: 'not-found', reason: 'ERR_PNPM_FETCH_404  GET https://registry.npmjs.org/dsh-x: Not Found - 404', registries: [MIRROR, null],
  })
  expect(asked(4)).toEqual([MIRROR, null])
  // A registry outside the configured set is asked alone.
  failure('ERR_PNPM_META_FETCH_FAIL  GET https://npm.corp.example/dsh-x: ECONNREFUSED\n')
  expect(await manager.inspect('dsh-x', { registry: 'https://npm.corp.example' })).toMatchObject({ status: 'refused', problem: 'network', registries: ['https://npm.corp.example/'] })
  expect(asked(6)).toEqual(['https://npm.corp.example/'])
  // A failure no registry changes ends the round at once.
  failure('', 4)
  expect(await manager.inspect('dsh-x')).toMatchObject({ status: 'refused', problem: 'unknown', registries: [null] })
  expect(asked(7)).toEqual([null])
  // A registry that never answered is unreachable, like one that refused the connection: the round goes on, and the
  // refusal is a network one.
  view.mockResolvedValueOnce({ exitCode: null, stdout: '', stderr: '', timedOut: true })
  view.mockResolvedValueOnce({ exitCode: null, stdout: '', stderr: '', timedOut: true })
  expect(await manager.inspect('dsh-x')).toEqual({ status: 'refused', problem: 'network', reason: 'pnpm view timed out after 1000ms', registries: [null, MIRROR] })
  expect(asked(8)).toEqual([null, MIRROR])
  // A lookup the caller dropped is not carried to the next registry.
  const controller = new AbortController()
  view.mockImplementationOnce(async () => { controller.abort(); return { exitCode: 1, stdout: '', stderr: 'ECONNRESET\n', timedOut: false } })
  expect(await manager.inspect('dsh-x', {}, controller.signal)).toMatchObject({ status: 'refused', problem: 'network', registries: [null] })
  expect(asked(10)).toEqual([null])
  // The other forms ask no registry and carry the one the install starts with.
  expect(await manager.inspect('github:acme/dsh-remote', { registry: MIRROR })).toEqual({ status: 'accepted', kind: 'git', bundle: null, registry: MIRROR, host: 'github.com' })
  expect(await manager.inspect('github:acme/dsh-remote')).toEqual({ status: 'accepted', kind: 'git', bundle: null, registry: null, host: 'github.com' })
  expect(view).toHaveBeenCalledTimes(11)
})

it('keeps pnpm\'s own registry alone when it names a private one, or cannot be read', async () => {
  const { manager } = await fixture(undefined, false, undefined, { inspectTimeoutMs: 1000 })
  const read = pnpmNames('https://npm.corp.example/')
  const view = vi.spyOn(operations, 'viewProfilePackage')
  onTestFinished(() => { view.mockRestore() })
  view.mockResolvedValue({ exitCode: 1, stdout: '', stderr: 'ERR_PNPM_META_FETCH_FAIL  GET https://npm.corp.example/dsh-x: ETIMEDOUT\n', timedOut: false })
  expect(await manager.inspect('dsh-x')).toMatchObject({ status: 'refused', problem: 'network', registries: [null] })
  expect(await manager.inspect('dsh-x', { registry: MIRROR })).toMatchObject({ status: 'refused', problem: 'network', registries: [MIRROR] })
  read.mockResolvedValue(null)
  expect(await manager.inspect('dsh-x')).toMatchObject({ status: 'refused', problem: 'network', registries: [null] })
  expect(await manager.registries()).toEqual({ registry: null, fallbackRegistries: [MIRROR], resolved: null })
  expect(view).toHaveBeenCalledTimes(3)
})

it('installs from the next registry after one is unreachable, restoring the files between attempts', async () => {
  const { ctx, manager, dir, bundle } = await fixture()
  const phases: PluginInstallProgress[] = []
  const chunks: PluginInstallLogChunk[] = []
  ctx.on('plugin-manager/install-state', (progress) => { phases.push(progress) })
  ctx.on('plugin-manager/install-log', (chunk) => { chunks.push(chunk) })
  const lockPath = join(dir, 'pnpm-lock.yaml')
  const install = vi.spyOn(operations, 'runProfilePnpm')
    .mockImplementationOnce(async () => {
      writeFileSync(lockPath, 'partial lockfile\n')
      return { exitCode: 1, output: 'ERR_PNPM_META_FETCH_FAIL  GET https://registry.npmjs.org/fallen: ETIMEDOUT', truncated: false, logPath: join(dir, 'pnpm.log') }
    })
    .mockImplementationOnce(async (_context, args) => {
      // The failed attempt's lockfile is gone before the next registry is asked.
      expect(existsSync(lockPath)).toBe(false)
      const name = String(args[1])
      bundle(name, [{ id: name, name: './plugin.mjs', config: { service: name } }])
      const manifest = readProfileManifest('test', dir)
      manifest.dependencies = { ...manifest.dependencies, [name]: '1.0.0' }
      writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
      return { exitCode: 0, output: 'installed', truncated: false, logPath: join(dir, 'pnpm.log') }
    })
  onTestFinished(() => { install.mockRestore() })
  const requestId = 'f2340b6d-40bb-46b7-8b94-217bdf5010bd' as PluginInstallRequestId
  const result = await manager.installBundle('fallen', { enabled: false, requestId })
  expect(result).toMatchObject({ application: 'applied', bundle: 'fallen', registries: [null, MIRROR], packageResult: { exitCode: 0 } })
  expect(result.failedAt).toBeUndefined()
  expect(install.mock.calls.map(call => call[1])).toEqual([['add', 'fallen'], ['add', 'fallen', `--registry=${MIRROR}`]])
  expect(phases).toEqual([
    { requestId, phase: 'installing', attempt: { registry: null, index: 1, total: 2 } },
    { requestId, phase: 'installing', attempt: { registry: MIRROR, index: 2, total: 2 } },
    { requestId, phase: 'applying' },
  ])
  // Each attempt streams as its own run, the command line naming the registry it asked.
  expect(new Set(chunks.map(chunk => chunk.jobId)).size).toBe(2)
  expect(chunks.at(-1)).toMatchObject({ requestId, argv: ['pnpm', 'add', 'fallen', `--registry=${MIRROR}`], exitCode: 0 })
})

it('does not ask the next registry after the manager terminated a silent run', async () => {
  const { manager } = await fixture()
  const install = vi.spyOn(operations, 'runProfilePnpm').mockResolvedValue({
    exitCode: 1, output: 'installing\ndsh: pnpm printed nothing for 600000ms and was terminated\n',
    truncated: false, logPath: '/dev/null', timedOut: true,
  })
  onTestFinished(() => { install.mockRestore() })
  const stalled = await manager.installBundle('silent')
  expect(stalled).toMatchObject({ application: 'failed', registries: [null], packageResult: { kind: 'timeout', timedOut: true } })
  expect(stalled.failedAt).toBeUndefined()
  expect(install).toHaveBeenCalledTimes(1)
})

it('drops the earlier registry failure once a later attempt is terminated for silence', async () => {
  const { manager } = await fixture()
  const install = vi.spyOn(operations, 'runProfilePnpm')
    .mockResolvedValueOnce({
      exitCode: 1, output: 'ERR_PNPM_META_FETCH_FAIL  GET https://registry.npmjs.org/flaky: ETIMEDOUT',
      truncated: false, logPath: '/dev/null',
    })
    .mockResolvedValueOnce({
      exitCode: 1, output: 'installing\ndsh: pnpm printed nothing for 600000ms and was terminated\n',
      truncated: false, logPath: '/dev/null', timedOut: true,
    })
  onTestFinished(() => { install.mockRestore() })
  const stalled = await manager.installBundle('flaky')
  expect(stalled).toMatchObject({ application: 'failed', registries: [null, MIRROR], packageResult: { kind: 'timeout', timedOut: true } })
  expect(stalled.failedAt).toBeUndefined()
  expect(install).toHaveBeenCalledTimes(2)
})

it('bounds each package run with the configured silence timeout', async () => {
  const { manager } = await fixture('live', false, undefined, { idleTimeoutMs: 1234 })
  const install = vi.spyOn(operations, 'runProfilePnpm')
    .mockResolvedValue({ exitCode: 1, output: 'plain failure', truncated: false, logPath: '/dev/null' })
  onTestFinished(() => { install.mockRestore() })
  await manager.installBundle('quiet')
  expect(install.mock.calls[0]?.[2]).toMatchObject({ idleTimeoutMs: 1234 })
})

it('stops at a failure no registry changes, at a host the spec itself is fetched from, and after a registry outside the configured set', async () => {
  const { manager } = await fixture()
  const failing = (output: string) => ({ exitCode: 1, output, truncated: false, logPath: '/dev/null' })
  const install = vi.spyOn(operations, 'runProfilePnpm').mockResolvedValue(failing('ERR_PNPM_IGNORED_BUILDS  Ignored build scripts: native'))
  onTestFinished(() => { install.mockRestore() })
  const blocked = await manager.installBundle('blocked')
  expect(blocked).toMatchObject({ application: 'failed', registries: [null], packageResult: { kind: 'build-blocked' } })
  expect(blocked.failedAt).toBeUndefined()
  expect(install).toHaveBeenCalledTimes(1)
  install.mockResolvedValue(failing('fatal: unable to access \'https://github.com/acme/dsh-x/\': Could not resolve host: github.com'))
  expect(await manager.installBundle('github:acme/dsh-x')).toMatchObject({ application: 'failed', registries: [null], failedAt: 'spec-host', packageResult: { kind: 'network' } })
  expect(install).toHaveBeenCalledTimes(2)
  install.mockResolvedValue(failing('ERR_PNPM_META_FETCH_FAIL  GET https://npm.corp.example/dsh-x: ECONNREFUSED'))
  expect(await manager.installBundle('dsh-x', { registry: 'https://npm.corp.example' })).toMatchObject({
    application: 'failed', registries: ['https://npm.corp.example/'], failedAt: 'registry', packageResult: { kind: 'network' },
  })
  expect(install).toHaveBeenCalledTimes(3)
  expect(install).toHaveBeenLastCalledWith(expect.anything(), ['add', 'dsh-x', '--registry=https://npm.corp.example/'], expect.anything())
  // Every configured registry unreachable: the failure is the last attempt's, and all of them are named.
  install.mockResolvedValue(failing('ERR_PNPM_META_FETCH_FAIL  GET https://registry/dsh-x: ETIMEDOUT'))
  expect(await manager.installBundle('dsh-x')).toMatchObject({ application: 'failed', registries: [null, MIRROR], failedAt: 'registry', packageResult: { kind: 'network' } })
  expect(install).toHaveBeenCalledTimes(5)
})

it('reports a stop that lands before a run starts, while the registries are read, as cancelled', async () => {
  const { manager } = await fixture()
  const requestId = 'f2340b6d-40bb-46b7-8b94-217bdf5010bd' as PluginInstallRequestId
  // The stop lands while the plan is being read: the run after it must not start on a dead signal.
  const read = vi.spyOn(operations, 'readProfileRegistry').mockImplementation(async () => {
    void manager.cancelInstall(requestId)
    await Promise.resolve()
    return OFFICIAL
  })
  const install = vi.spyOn(operations, 'runProfilePnpm')
  onTestFinished(() => { read.mockRestore(); install.mockRestore() })
  const result = await manager.installBundle('dsh-x', { requestId })
  expect(result).toMatchObject({ application: 'cancelled', registries: [] })
  expect(result.error).toBeUndefined()
  expect(install).not.toHaveBeenCalled()
})

it('answers the configured registries in pnpm\'s comparison form with what pnpm names, and refuses one that is not an http(s) URL at load', async () => {
  expect(await (await fixture()).manager.registries()).toEqual({ registry: null, fallbackRegistries: [MIRROR], resolved: OFFICIAL })
  const { manager } = await fixture(undefined, false, undefined, { registry: 'https://NPM.corp.example', fallbackRegistries: [] })
  expect(await manager.registries()).toEqual({ registry: 'https://npm.corp.example/', fallbackRegistries: [], resolved: OFFICIAL })
  expect(() => PluginManager.Config({ registry: 'npm.corp.example' })).toThrow()
  expect(() => PluginManager.Config({ fallbackRegistries: ['ftp://npm.corp.example/'] })).toThrow()
})

it.each(['live', 'startup'] as const)('requires exact risk acknowledgement and preserves exemptions in a %s profile', async (mode) => {
  const { manager, dir, ctx } = await fixture(mode, false, undefined, {}, undefined, (dir) => {
    const file = join(dir, 'node_modules', 'extra', 'package.json')
    const metadata = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    writeFileSync(file, JSON.stringify({ ...metadata, peerDependencies: { '@deepseek-ai/dsh': '999.0.0' } }))
  })
  const runtime = getDshRuntimeVersion()
  const managed = () => [...ctx.loader.entries()].find(entry => entry.id === 'include:managed')
  // The bundle's own peers are incompatible, so its whole layer is skipped and contributes no row.
  expect(managed()).toBeUndefined()
  expect((await manager.listBundles()).find(bundle => bundle.name === 'extra')?.error).toEqual({
    code: 'incompatible-version',
    incompatible: [{ name: 'extra', version: '1.0.0', runtimeVersion: runtime, requirements: { '@deepseek-ai/dsh': '999.0.0' } }],
  })
  expect(await manager.setBundleEnabled('extra', true)).toMatchObject({ changed: false, application: 'failed' })
  expect(await manager.setVersionExemption('extra@1.0.0', runtime, true)).toMatchObject({ changed: false, application: 'failed' })
  expect(manager.listVersionExemptions()).toEqual({ exemptions: {}, warnings: [] })
  expect(existsSync(join(dir, 'compatibility.json'))).toBe(false)
  const facts: PluginOperation[] = []
  ctx.on('plugin-manager/operation', (event) => { facts.push(event) })
  expect(await manager.setVersionExemption('extra@1.0.0', runtime, true, true)).toMatchObject({
    changed: true, application: mode === 'live' ? 'applied' : 'restart-required',
  })
  expect(manager.listVersionExemptions()).toEqual({ exemptions: { 'extra@1.0.0': [runtime] }, warnings: [] })
  // The grant is persisted only in the profile's compatibility file, never in its package manifest.
  expect(JSON.parse(readFileSync(join(dir, 'compatibility.json'), 'utf8'))).toEqual({ 'extra@1.0.0': [runtime] })
  expect(readProfileManifest('test', dir).dsh?.profile?.bundles).toEqual(['core', 'extra'])
  // `setVersionExemption` reconciles the profile itself, so a live tree re-admits the bundle here;
  // no manifest watch or Loader instrumentation participates. A startup-only profile keeps it out until restart.
  if (mode === 'live') expect(managed()?.fiber?.state).toBe(2)
  else expect(managed()).toBeUndefined()
  expect(await manager.setVersionExemption('extra@1.0.0', runtime, false)).toMatchObject({ changed: true })
  expect(facts.map(({ phase, target, version }) => ({ phase, target, version }))).toEqual([
    { phase: 'started', target: 'extra', version: '1.0.0' },
    { phase: 'settled', target: 'extra', version: '1.0.0' },
    { phase: 'started', target: 'extra', version: '1.0.0' },
    { phase: 'settled', target: 'extra', version: '1.0.0' },
  ])
  expect(manager.listVersionExemptions()).toEqual({ exemptions: {}, warnings: [] })
  expect(JSON.parse(readFileSync(join(dir, 'compatibility.json'), 'utf8'))).toEqual({})
  if (mode === 'live') expect(managed()).toBeUndefined()
})

it.each(['dsh-x', 'dsh-x@^2.0.0'])('retains the refused package identity for %s', async (spec) => {
  const { manager, ctx } = await fixture()
  const facts: PluginOperation[] = []
  ctx.on('plugin-manager/operation', (event) => { facts.push(event) })
  const incompatible = [{ name: 'dsh-x', version: '2.0.0', runtimeVersion: getDshRuntimeVersion(), requirements: { '@deepseek-ai/dsh': '999.0.0' } }]
  const install = vi.spyOn(operations, 'runProfilePnpm').mockResolvedValue({
    exitCode: 1, output: 'dsh: installation rejected', truncated: false, logPath: 'pnpm.log', kind: 'unknown', incompatible,
  })
  onTestFinished(() => { install.mockRestore() })
  const result = await manager.installBundle(spec)
  expect(result).toMatchObject({ application: 'failed', changed: false, error: { code: 'incompatible-version', incompatible } })
  expect(install).toHaveBeenCalledTimes(1)
  expect(facts[0]).toMatchObject({ phase: 'started', target: 'dsh-x' })
  expect(facts[1]).toMatchObject({ phase: 'settled', target: 'dsh-x', version: '2.0.0', errorCode: 'incompatible-version' })
})

it.each([false, true])('rechecks installed bundle peers before accepting a disabled installation (exempted=%s)', async (exempted) => {
  const { manager, dir, bundle } = await fixture()
  if (exempted) await manager.setVersionExemption('incompatible@1.0.0', getDshRuntimeVersion(), true, true)
  const before = readFileSync(join(dir, 'package.json'), 'utf8')
  const install = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async () => {
    bundle('incompatible', [])
    const file = join(dir, 'node_modules', 'incompatible', 'package.json')
    const metadata = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    writeFileSync(file, JSON.stringify({ ...metadata, peerDependencies: { '@deepseek-ai/dsh': '<0.0.0' } }))
    const profile = readProfileManifest('test', dir)
    profile.dependencies = { ...profile.dependencies, incompatible: '1.0.0' }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(profile))
    return { exitCode: 0, output: 'installed', truncated: false, logPath: join(dir, 'pnpm.log') }
  })
  onTestFinished(() => { install.mockRestore() })
  const result = await manager.installBundle('incompatible', { enabled: false })
  expect(result).toMatchObject({ application: exempted ? 'applied' : 'failed', changed: exempted })
  if (!exempted) {
    expect(result.error).toMatchObject({ code: 'incompatible-version', incompatible: [{ name: 'incompatible', version: '1.0.0' }] })
    expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(before)
  }
  expect(readProfileManifest('test', dir).dsh?.profile?.bundles).toEqual(['core', 'extra'])
})

it('lists absent Official entries offline without resolving their packages or consulting registries', async () => {
  const { manager } = await fixture()
  const resolve = vi.spyOn(operations, 'bundleManifest')
  const registry = vi.spyOn(operations, 'viewProfilePackage')
  onTestFinished(() => { resolve.mockRestore(); registry.mockRestore() })
  const bundles = await manager.listBundles()
  for (const entry of OFFICIAL_ON_DEMAND_CATALOG) {
    expect(bundles.filter(bundle => bundle.name === entry.packageName)).toHaveLength(1)
    expect(bundles.filter(bundle => bundle.name === entry.packageName)).toMatchObject([{
      name: entry.packageName, official: true, availability: 'missing', enabled: false, installed: false, optional: false, selectedByDefault: false,
      removable: false, rows: [], overrides: [], meta: entry.meta,
      ...entry.platforms !== undefined && !entry.platforms.includes(process.platform)
        ? { listedByDefault: false, error: { code: 'unsupported-platform', platforms: [...entry.platforms] } } : {},
      installTarget: { spec: `${entry.packageName}@${getDshRuntimeVersion()}`, version: getDshRuntimeVersion() },
    }])
    expect(resolve.mock.calls.some(([name]) => name === entry.packageName)).toBe(false)
  }
  expect(registry).not.toHaveBeenCalled()
})

it.each([false, true])('applies offline platform admission to an uninstalled Official bundle (selected=%s)', async (selected) => {
  const entry = OFFICIAL_ON_DEMAND_CATALOG[0]!
  const previous = Object.getOwnPropertyDescriptor(entry, 'platforms')
  onTestFinished(() => {
    if (previous === undefined) Reflect.deleteProperty(entry, 'platforms')
    else Object.defineProperty(entry, 'platforms', previous)
  })
  Object.defineProperty(entry, 'platforms', { configurable: true, value: [process.platform === 'darwin' ? 'linux' : 'darwin'] })
  const { manager, dir } = await fixture('startup')
  if (selected) {
    const manifest = readProfileManifest('test', dir)
    manifest.dsh!.profile!.bundles!.push(entry.packageName)
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  }
  expect((await manager.listBundles()).find(bundle => bundle.name === entry.packageName)).toMatchObject({
    installed: false, availability: 'missing', enabled: selected, listedByDefault: false,
    error: { code: 'unsupported-platform', platforms: [process.platform === 'darwin' ? 'linux' : 'darwin'] },
  })
  if (selected) {
    expect(await manager.setBundleEnabled(entry.packageName, false)).toMatchObject({ changed: true, enabled: false })
    expect(readProfileManifest('test', dir).dsh?.profile?.bundles).not.toContain(entry.packageName)
  }
})

it('distinguishes an unreadable profile dependency from an absent catalog selection', async () => {
  const { manager, dir, profile } = await fixture()
  const name = OFFICIAL_ON_DEMAND_CATALOG[0]!.packageName
  const manifest = readProfileManifest('test', dir)
  manifest.dependencies = { ...manifest.dependencies, [name]: '1.0.0' }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  const broken = join(profile.home, 'node_modules', name)
  mkdirSync(broken, { recursive: true })
  writeFileSync(join(broken, 'package.json'), '{')
  expect((await manager.listBundles()).find(bundle => bundle.name === name)).toMatchObject({
    official: true, installed: true, availability: 'missing', enabled: false, removable: true,
    source: `${name}@1.0.0`, error: { code: 'operation-error' },
  })
})

it('uses the generic exact installer and keeps an Official entry through on, off, and removal', async () => {
  const { manager, dir, bundle, profile } = await fixture()
  const name = OFFICIAL_ON_DEMAND_CATALOG[0]!.packageName
  const version = getDshRuntimeVersion()
  const pnpm = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async (_dir, args) => {
    const manifest = readProfileManifest('test', dir)
    if (args[0] === 'add') {
      bundle(name, [{ id: 'official-probe', name: './plugin.mjs', config: { service: 'officialProbe' } }], profile.home)
      const packagePath = join(profile.home, 'node_modules', name, 'package.json')
      const packaged = JSON.parse(readFileSync(packagePath, 'utf8')) as Record<string, unknown>
      writeFileSync(packagePath, JSON.stringify({ ...packaged, version }))
      manifest.dependencies = { ...manifest.dependencies, [name]: version }
    } else {
      delete manifest.dependencies?.[name]
      rmSync(join(profile.home, 'node_modules', name), { recursive: true, force: true })
    }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    return { exitCode: 0, output: '', truncated: false, logPath: '/install.log' }
  })
  onTestFinished(() => { pnpm.mockRestore() })
  expect(await manager.installBundle(`${name}@${version}`, { saveExact: true })).toMatchObject({ application: 'applied', enabled: true })
  expect(pnpm.mock.calls[0]?.[1]).toContain('--save-exact')
  expect((await manager.listBundles()).find(item => item.name === name)).toMatchObject({ official: true, availability: 'profile', enabled: true, version })
  expect(await manager.setBundleEnabled(name, false)).toMatchObject({ application: 'applied' })
  expect(readProfileManifest('test', dir).dependencies?.[name]).toBe(version)
  expect(await manager.removeBundle(name)).toMatchObject({ application: 'applied' })
  expect((await manager.listBundles()).filter(item => item.name === name)).toHaveLength(1)
  expect((await manager.listBundles()).find(item => item.name === name)).toMatchObject({ official: true, availability: 'missing', enabled: false, installed: false })
})

it('restores dependency and selection after an exact version is unavailable', async () => {
  const { manager, dir, bundle, profile } = await fixture()
  const name = OFFICIAL_ON_DEMAND_CATALOG[0]!.packageName
  bundle(name, [], profile.home)
  const manifest = readProfileManifest('test', dir)
  manifest.dependencies = { ...manifest.dependencies, [name]: '1.0.0' }
  manifest.dsh!.profile!.bundles!.push(name)
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  const before = readFileSync(join(dir, 'package.json'), 'utf8')
  const pnpm = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async () => {
    writeFileSync(join(dir, 'package.json'), '{}')
    return { exitCode: 1, output: 'No matching version', truncated: false, logPath: '/install.log', kind: 'no-matching-version' }
  })
  onTestFinished(() => { pnpm.mockRestore() })
  expect(await manager.installBundle(`${name}@${getDshRuntimeVersion()}`, { saveExact: true })).toMatchObject({ application: 'failed', stage: 'install' })
  expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(before)
})

it('retains a successful installation and saved selection when Official activation fails', async () => {
  const { manager, dir, bundle, profile } = await fixture()
  const name = OFFICIAL_ON_DEMAND_CATALOG[0]!.packageName
  const pnpm = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async () => {
    bundle(name, [{ id: 'official-probe', name: './plugin.mjs', config: { fail: true } }], profile.home)
    const manifest = readProfileManifest('test', dir)
    manifest.dependencies = { ...manifest.dependencies, [name]: getDshRuntimeVersion() }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    return { exitCode: 0, output: '', truncated: false, logPath: '/install.log' }
  })
  onTestFinished(() => { pnpm.mockRestore() })
  expect(await manager.installBundle(`${name}@${getDshRuntimeVersion()}`, { saveExact: true })).toMatchObject({ application: 'failed', stage: 'enable' })
  expect(readProfileManifest('test', dir).dsh?.profile?.bundles).toContain(name)
  expect(readProfileManifest('test', dir).dependencies?.[name]).toBe(getDshRuntimeVersion())
})

it('reports and removes a saved Official selection whose dependency is absent', async () => {
  const { manager, dir } = await fixture()
  const name = OFFICIAL_ON_DEMAND_CATALOG[0]!.packageName
  const manifest = readProfileManifest('test', dir)
  manifest.dsh!.profile!.bundles!.push(name)
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  expect((await manager.listBundles()).find(bundle => bundle.name === name)).toMatchObject({
    official: true, installed: false, availability: 'missing', enabled: true, removable: true, error: { code: 'not-bundle' },
  })
  const pnpm = vi.spyOn(operations, 'runProfilePnpm')
  onTestFinished(() => { pnpm.mockRestore() })
  expect(await manager.removeBundle(name)).toMatchObject({ application: 'applied' })
  expect(pnpm).not.toHaveBeenCalled()
  expect((await manager.listBundles()).find(bundle => bundle.name === name)).toMatchObject({ availability: 'missing', enabled: false })
})


it('keeps a broken installation-carried catalog entry visible with offline metadata', async () => {
  const { manager, profile } = await fixture()
  const entry = OFFICIAL_ON_DEMAND_CATALOG[0]!
  writeFileSync(profile.installAnchor, JSON.stringify({ name: 'installation', dependencies: { [entry.packageName]: '1.0.0' } }))
  const broken = join(profile.home, 'node_modules', entry.packageName)
  mkdirSync(broken, { recursive: true })
  writeFileSync(join(broken, 'package.json'), '{')
  expect((await manager.listBundles()).find(bundle => bundle.name === entry.packageName)).toMatchObject({
    official: true, availability: 'missing', enabled: false, installed: false, optional: false, selectedByDefault: false, removable: false,
    meta: entry.meta, installTarget: { version: getDshRuntimeVersion() }, error: { code: 'operation-error' },
  })
})


it('offers checkout links beside stale registry and other-checkout dependencies at the same version', async () => {
  const { manager, dir, bundle, profile } = await fixture('live', false, undefined, {}, undefined, undefined, true)
  const name = OFFICIAL_ON_DEMAND_CATALOG[0]!.packageName
  const version = getDshRuntimeVersion()
  const source = join(profile.home, 'packages', 'native', 'provider')
  mkdirSync(join(source, 'lib'), { recursive: true })
  writeFileSync(join(source, 'package.json'), JSON.stringify({ name, version, main: './lib/index.js', dsh: { bundle: { patch: './cordis.patch.yml' } } }))
  writeFileSync(join(source, 'lib', 'index.js'), 'export function apply() {}\n')
  writeFileSync(join(source, 'cordis.patch.yml'), '[]\n')
  bundle(name, [], profile.home)
  const installedManifest = join(profile.home, 'node_modules', name, 'package.json')
  writeFileSync(installedManifest, JSON.stringify({ ...JSON.parse(readFileSync(installedManifest, 'utf8')), version }))
  const target = { spec: `link:${source}`, version }
  expect((await manager.listBundles()).find(item => item.name === name)).toMatchObject({ availability: 'missing', installTarget: target })
  for (const spec of [version, 'link:../other-checkout/native', `link:${source}`]) {
    const manifest = readProfileManifest('test', dir)
    manifest.dependencies = { ...manifest.dependencies, [name]: spec }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    const listed = (await manager.listBundles()).find(item => item.name === name)
    expect(listed).toMatchObject({ version, official: true, availability: 'profile', installTarget: target })
    expect(listed?.source === listed?.installTarget?.spec).toBe(spec === `link:${source}`)
  }
})

it.each(['absent', 'bundle', 'not-bundle', 'unreadable'])('keeps a missing source bundle visible when its installed copy is %s', async (state) => {
  const { manager, dir, bundle, profile } = await fixture('live', false, undefined, {}, undefined, undefined, true)
  const name = OFFICIAL_ON_DEMAND_CATALOG[0]!.packageName
  if (state !== 'absent') {
    bundle(name, [], profile.home)
    const manifest = readProfileManifest('test', dir)
    manifest.dependencies = { ...manifest.dependencies, [name]: '1.0.0' }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    const file = join(profile.home, 'node_modules', name, 'package.json')
    if (state === 'not-bundle') writeFileSync(file, JSON.stringify({ name, version: '1.0.0' }))
    if (state === 'unreadable') writeFileSync(file, '{')
  }
  expect((await manager.listBundles()).find(item => item.name === name)).toMatchObject({
    official: true, error: { code: 'operation-error' },
  })
  expect((await manager.listBundles()).find(item => item.name === name)?.error?.diagnostic).toContain('restore the checkout')
  expect((await manager.listBundles()).find(item => item.name === name)?.installTarget).toBeUndefined()
})

/** A `pnpm view` stand-in answering by spec and printed fields. */
function viewAnswers(
  answer: (spec: string, fields: readonly string[], registry: string | null | undefined) => operations.PackageViewResult | object | string,
) {
  const view = vi.spyOn(operations, 'viewProfilePackage').mockImplementation(async (_dir, spec, options) => {
    const value = answer(spec, options.fields, options.registry)
    if (typeof value === 'object' && 'exitCode' in value) return value
    return { exitCode: 0, stdout: typeof value === 'string' ? value : JSON.stringify(value), stderr: '', timedOut: false }
  })
  onTestFinished(() => { view.mockRestore() })
  return view
}

const BUNDLE = { bundle: { patch: './cordis.patch.yml' } }

/** The published `extra` versions the version tests offer; the installed copy is 1.0.0. */
function extraRegistry(spec: string, fields: readonly string[]): object {
  if (fields.includes('versions')) {
    return {
      versions: ['0.9.0', '1.0.0', '1.1.0', '1.2.0-beta.1', '1.2.0', '2.0.0', 'not-semver'],
      time: { '1.1.0': '2026-09-01T00:00:00.000Z', '2.0.0': '2026-10-10T00:00:00.000Z' },
      'dist-tags': { latest: '2.0.0', next: '1.2.0-beta.1' },
    }
  }
  const version = spec.slice('extra@'.length)
  if (version === '2.0.0') return { name: 'extra', version, peerDependencies: { '@deepseek-ai/dsh': '>=999.0.0' }, dsh: BUNDLE }
  if (version === '1.1.0') return { name: 'extra', version, deprecated: 'use 1.2.0', dsh: BUNDLE }
  if (version === '1.2.0-beta.1') return { name: 'extra', version }
  // An own `engines.dsh` decides compatibility alone, so its unmet peer range does not make this version incompatible.
  if (version === '1.2.0') {
    return { name: 'extra', version, engines: { dsh: '>=0.0.0-0' }, peerDependencies: { '@deepseek-ai/dsh': '>=999.0.0' }, dsh: BUNDLE }
  }
  return { name: 'extra', version, dsh: BUNDLE }
}

it('lists newer registry versions with tags, times, deprecation, bundle declaration, and DSH compatibility', async () => {
  const config = { inspectTimeoutMs: 1000, versionListLimit: 3, versionLookupConcurrency: 2 }
  const { manager, dir } = await fixture(undefined, false, undefined, config)
  const view = viewAnswers(extraRegistry)
  const listed = await manager.listVersions('extra')
  expect(listed).toEqual({
    status: 'listed', installed: '1.0.0', registry: null, attempts: [{ registry: null }], omitted: 1,
    versions: [
      {
        version: '2.0.0', publishedAt: '2026-10-10T00:00:00.000Z', tags: ['latest'], prerelease: false, bundle: true,
        incompatible: { name: 'extra', version: '2.0.0', runtimeVersion: getDshRuntimeVersion(), requirements: { '@deepseek-ai/dsh': '>=999.0.0' } },
      },
      { version: '1.2.0', tags: [], prerelease: false, bundle: true },
      { version: '1.2.0-beta.1', tags: ['next'], prerelease: true, bundle: false },
    ],
  })
  // The list itself, then one lookup per listed version on the registry that answered.
  expect(view.mock.calls.map(call => call[1])).toEqual(expect.arrayContaining(['extra', 'extra@2.0.0', 'extra@1.2.0', 'extra@1.2.0-beta.1']))
  expect(view).toHaveBeenCalledTimes(4)
  expect(view).toHaveBeenCalledWith(dir, 'extra', expect.objectContaining({ fields: ['versions', 'time', 'dist-tags'], timeoutMs: 1000 }))
  expect(view).toHaveBeenCalledWith(dir, 'extra@1.2.0', expect.objectContaining({ fields: ['name', 'version', 'engines', 'peerDependencies', 'deprecated', 'dsh'], registry: null }))
})

it('lists versions from the next registry while one is unreachable, and refuses what no registry answered', async () => {
  const { manager } = await fixture(undefined, false, undefined, { inspectTimeoutMs: 1000 })
  const unreachable = { exitCode: 1, stdout: '', stderr: 'ERR_PNPM_META_FETCH_FAIL  GET https://registry.npmjs.org/extra: ETIMEDOUT\n', timedOut: false }
  viewAnswers((spec, fields, registry) => {
    if (registry === null) return unreachable
    return fields.includes('versions') ? { versions: ['1.0.0', '1.1.0'], 'dist-tags': { latest: '1.1.0' } } : extraRegistry(spec, fields)
  })
  // A requested registry is asked first.
  expect(await manager.listVersions('extra', { registry: MIRROR })).toMatchObject({ status: 'listed', registry: MIRROR, attempts: [{ registry: MIRROR }] })
  expect(await manager.listVersions('extra')).toMatchObject({
    status: 'listed', registry: MIRROR,
    attempts: [{ registry: null, problem: 'network', reason: unreachable.stderr.trim() }, { registry: MIRROR }],
    versions: [{ version: '1.1.0', deprecated: 'use 1.2.0', tags: ['latest'] }],
  })
  viewAnswers(() => unreachable)
  expect(await manager.listVersions('extra')).toEqual({
    status: 'refused', problem: 'network', reason: unreachable.stderr.trim(),
    attempts: [{ registry: null, problem: 'network', reason: unreachable.stderr.trim() }, { registry: MIRROR, problem: 'network', reason: unreachable.stderr.trim() }],
  })
  // One version that cannot be read refuses the list, naming the registry that failed it.
  viewAnswers((spec, fields) => spec === 'extra@1.1.0' ? { exitCode: 1, stdout: '', stderr: 'boom', timedOut: false } : extraRegistry(spec, fields))
  expect(await manager.listVersions('extra')).toMatchObject({ status: 'refused', problem: 'unknown', reason: 'boom', attempts: [{ registry: null, problem: 'unknown' }] })
  viewAnswers(() => ({ 'dist-tags': {} }))
  expect(await manager.listVersions('extra')).toMatchObject({ status: 'refused', problem: 'unknown', reason: 'pnpm view answered no versions' })
  viewAnswers((spec, fields) => fields.includes('versions') ? { versions: '1.0.0' } : extraRegistry(spec, fields))
  expect(await manager.listVersions('extra')).toMatchObject({ status: 'listed', versions: [], omitted: 0 })
  viewAnswers((_spec, fields) => fields.includes('versions') ? { versions: ['1.1.0'] } : { name: 'extra', version: '1.1.0', peerDependencies: { '@deepseek-ai/dsh': 3 } })
  expect(await manager.listVersions('extra')).toMatchObject({ status: 'refused', problem: 'unknown', reason: expect.stringContaining('must be a string') as string })
})

it('refuses to list versions of a package not installed from a registry', async () => {
  const { manager, dir, bundle } = await fixture()
  const view = viewAnswers(extraRegistry)
  const refusal = (reason: string) => ({ status: 'refused', problem: 'not-updatable', reason, attempts: [] })
  expect(await manager.listVersions('core')).toEqual(refusal('core is not a third-party package installed in this profile'))
  expect(await manager.listVersions('absent')).toEqual(refusal('absent is not a third-party package installed in this profile'))
  bundle('linked', [])
  const manifest = readProfileManifest('test', dir)
  manifest.dependencies = { ...manifest.dependencies, linked: `link:${join(dir, 'node_modules', 'linked')}` }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  expect(await manager.listVersions('linked')).toEqual(refusal('linked is installed neither from a registry under its own name nor from a Git commit'))
  // An alias saves another package under the dependency's name; its versions are not the alias's.
  const aliased = readProfileManifest('test', dir)
  aliased.dependencies = { ...aliased.dependencies, linked: 'npm:other-plugin@1.0.0' }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(aliased))
  expect(await manager.listVersions('linked')).toEqual(refusal('linked is installed neither from a registry under its own name nor from a Git commit'))
  writeFileSync(join(dir, 'node_modules', 'extra', 'package.json'), JSON.stringify({ name: 'extra', version: 'nightly', dsh: BUNDLE }))
  expect(await manager.listVersions('extra')).toEqual(refusal('extra declares no semver version'))
  // A bundle carrying plugin management cannot be removed, so it is not offered for an update.
  writeFileSync(join(dir, 'node_modules', 'extra', 'package.json'), JSON.stringify({ name: 'extra', version: '1.0.0', dsh: BUNDLE }))
  writeFileSync(join(dir, 'node_modules', 'extra', 'cordis.patch.yml'), JSON.stringify([{ insert: [{ id: 'pm', name: '@deepseek-ai/dsh-plugin-manager' }] }]))
  const managed = (await manager.listBundles()).find(item => item.name === 'extra')
  expect(managed).toMatchObject({ readOnlyReason: 'management-required' })
  expect(managed).not.toHaveProperty('update')
  expect(await manager.listVersions('extra')).toEqual(refusal('extra carries plugin management and cannot be removed'))
  expect(view).not.toHaveBeenCalled()
})

/** A pnpm stand-in that removes `extra` and installs the version an `add` names, unless `fails` names it. */
function extraPnpm(dir: string, bundle: (name: string, rows: unknown[]) => void, fails: readonly string[] = []) {
  const pnpm = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async (_context, args) => {
    const manifest = readProfileManifest('test', dir)
    const spec = String(args[1])
    if (args[0] === 'remove') {
      delete manifest.dependencies?.extra
      rmSync(join(dir, 'node_modules', 'extra'), { recursive: true, force: true })
    } else if (fails.includes(spec)) {
      return { exitCode: 1, output: `ERR_PNPM_FETCH_404  GET ${spec}: Not Found - 404`, truncated: false, logPath: '/install.log', kind: 'not-found' as const }
    } else {
      const version = spec.slice('extra@'.length)
      bundle('extra', [{ id: 'managed', name: './plugin.mjs' }])
      writeFileSync(join(dir, 'node_modules', 'extra', 'package.json'), JSON.stringify({ name: 'extra', version, dsh: BUNDLE }))
      manifest.dependencies = { ...manifest.dependencies, extra: version }
    }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    return { exitCode: 0, output: '', truncated: false, logPath: '/install.log' }
  })
  onTestFinished(() => { pnpm.mockRestore() })
  return pnpm
}

it('updates a registry bundle by removing it and installing the exact newer version with its selection', async () => {
  const { ctx, manager, dir, bundle } = await fixture()
  viewAnswers(extraRegistry)
  const pnpm = extraPnpm(dir, bundle)
  const steps: string[] = []
  ctx.on('plugin-manager/update-state', ({ step }) => { steps.push(step) })
  const requestId = 'c2b8f1a4-6f0e-4b52-9a51-0a8e5f0b7d11' as PluginInstallRequestId
  const updated = await manager.updateBundle('extra', '1.2.0', { registry: MIRROR, requestId })
  expect(updated).toMatchObject({ from: '1.0.0', to: '1.2.0', step: 'install', result: { application: 'applied', version: '1.2.0', enabled: true } })
  expect(updated.restore).toBeUndefined()
  expect(steps).toEqual(['checking', 'removing', 'installing'])
  expect(pnpm.mock.calls.map(call => call[1])).toEqual([['remove', 'extra'], ['add', 'extra@1.2.0', '--save-exact', `--registry=${MIRROR}`]])
  // The run itself is undone unless it installs this package at this version.
  expect(pnpm.mock.calls[1]?.[2]).toMatchObject({ expected: { name: 'extra', version: '1.2.0' } })
  expect(readProfileManifest('test', dir).dependencies?.extra).toBe('1.2.0')
  expect(ctx.get('managedProbe')).toBe(true)
})

it('installs the removed version again when the target fails to install', async () => {
  const { manager, dir, bundle } = await fixture()
  viewAnswers(extraRegistry)
  const pnpm = extraPnpm(dir, bundle, ['extra@1.2.0'])
  // The removed copy came from the mirror, so it is installed again from there.
  await manager.updateBundle('extra', '1.1.0', { registry: MIRROR })
  pnpm.mockClear()
  const updated = await manager.updateBundle('extra', '1.2.0')
  expect(updated).toMatchObject({
    from: '1.1.0', to: '1.2.0', step: 'install', result: { application: 'failed', packageResult: { kind: 'not-found' } },
    restore: { application: 'applied', version: '1.1.0' },
  })
  expect(pnpm.mock.calls.map(call => call[1])).toEqual([
    // The update starts at the registry the package came from; a 404 there may be a mirror not yet synced, so pnpm's
    // own registry is asked too before the installation gives up.
    ['remove', 'extra', `--config.registry=${MIRROR}`], ['add', 'extra@1.2.0', '--save-exact', `--registry=${MIRROR}`], ['add', 'extra@1.2.0', '--save-exact'],
    ['add', 'extra@1.1.0', '--save-exact', `--registry=${MIRROR}`],
  ])
  expect(readProfileManifest('test', dir).dependencies?.extra).toBe('1.1.0')
})

it.each([
  ['cancelled', 'cancelled'],
  ['rejected', 'rejected'],
] as const)('installs the removed version again when the target installation is %s', async (_name, outcome) => {
  const { manager, dir, bundle } = await fixture()
  viewAnswers(extraRegistry)
  extraPnpm(dir, bundle)
  const install = manager.installBundle.bind(manager)
  const spy = vi.spyOn(manager, 'installBundle').mockImplementation(async (spec, options) => {
    if (spec !== 'extra@1.2.0') return install(spec, options)
    if (outcome === 'rejected') throw new Error('lock wait timed out')
    return { changed: false, application: 'cancelled', stage: 'install', target: spec }
  })
  onTestFinished(() => { spy.mockRestore() })
  const updated = await manager.updateBundle('extra', '1.2.0')
  expect(updated.result.application).toBe(outcome === 'rejected' ? 'failed' : 'cancelled')
  if (outcome === 'rejected') expect(updated.result.error).toEqual({ code: 'operation-error', diagnostic: 'lock wait timed out' })
  expect(updated.restore).toMatchObject({ application: 'applied', version: '1.0.0' })
  expect(readProfileManifest('test', dir).dependencies?.extra).toBe('1.0.0')
})

it('removes a target that installed but could not start before installing the removed version again', async () => {
  const { manager, dir, bundle } = await fixture()
  viewAnswers(extraRegistry)
  const pnpm = extraPnpm(dir, bundle)
  const install = manager.installBundle.bind(manager)
  const spy = vi.spyOn(manager, 'installBundle').mockImplementation(async (spec, options) => {
    const result = await install(spec, options)
    // The target's files land, then its activation fails, as a plugin that throws on start does.
    return spec === 'extra@1.2.0' ? { ...result, application: 'failed', stage: 'enable', error: { code: 'operation-error', diagnostic: 'cannot start' } } : result
  })
  onTestFinished(() => { spy.mockRestore() })
  const updated = await manager.updateBundle('extra', '1.2.0')
  expect(updated).toMatchObject({ result: { application: 'failed', stage: 'enable' }, restore: { application: 'applied', version: '1.0.0' } })
  expect(pnpm.mock.calls.map(call => call[1].slice(0, 2))).toEqual([['remove', 'extra'], ['add', 'extra@1.2.0'], ['remove', 'extra'], ['add', 'extra@1.0.0']])
  expect(readProfileManifest('test', dir).dependencies?.extra).toBe('1.0.0')
})

it('reports a removal that rejects as the update\'s last step', async () => {
  const { manager, dir, bundle } = await fixture()
  viewAnswers(extraRegistry)
  const pnpm = extraPnpm(dir, bundle)
  const spy = vi.spyOn(manager, 'removeBundle').mockRejectedValue(new Error('lock wait timed out'))
  onTestFinished(() => { spy.mockRestore() })
  expect(await manager.updateBundle('extra', '1.2.0')).toMatchObject({
    step: 'remove', result: { application: 'failed', stage: 'remove', error: { code: 'operation-error', diagnostic: 'lock wait timed out' } },
  })
  expect(pnpm).not.toHaveBeenCalled()
})

it('reports a reinstallation that fails too, leaving the package uninstalled', async () => {
  const { manager, dir, bundle } = await fixture()
  viewAnswers(extraRegistry)
  extraPnpm(dir, bundle, ['extra@1.2.0', 'extra@1.0.0'])
  const updated = await manager.updateBundle('extra', '1.2.0')
  expect(updated).toMatchObject({ step: 'install', result: { application: 'failed' }, restore: { application: 'failed' } })
  expect(readProfileManifest('test', dir).dependencies?.extra).toBeUndefined()
})

it('refuses an update before changing anything when the target is not a newer compatible bundle', async () => {
  const { manager, dir, bundle } = await fixture()
  viewAnswers((spec, fields) => {
    if (spec === 'extra@3.0.0') {
      return { exitCode: 1, stdout: '', stderr: 'ERR_PNPM_NO_MATCHING_VERSION  No matching version found for extra@3.0.0', timedOut: false }
    }
    if (spec === 'extra@1.5.0') return { name: 'extra', version: '1.5.0', peerDependencies: { '@deepseek-ai/dsh': 7 }, dsh: BUNDLE }
    return extraRegistry(spec, fields)
  })
  const pnpm = extraPnpm(dir, bundle)
  const before = readFileSync(join(dir, 'package.json'), 'utf8')
  const refused = async (name: string, version: string) => (await manager.updateBundle(name, version)).result.error
  expect(await refused('extra', '0.9.0')).toEqual({ code: 'invalid-spec', diagnostic: '0.9.0 is not a version newer than the installed 1.0.0' })
  expect(await refused('extra', 'latest')).toMatchObject({ code: 'invalid-spec' })
  expect(await refused('core', '2.0.0')).toEqual({ code: 'invalid-spec', diagnostic: 'core is not a third-party package installed in this profile' })
  expect(await refused('extra', '2.0.0')).toMatchObject({ code: 'incompatible-version', incompatible: [{ name: 'extra', version: '2.0.0' }] })
  expect(await refused('extra', '1.2.0-beta.1')).toEqual({ code: 'not-bundle' })
  expect(await refused('extra', '3.0.0')).toMatchObject({ code: 'operation-error', diagnostic: expect.stringContaining('No matching version') as string })
  expect(await refused('extra', '1.5.0')).toMatchObject({ code: 'operation-error', diagnostic: expect.stringContaining('must be a string') as string })
  expect(await manager.updateBundle('extra', '0.9.0')).toMatchObject({ from: '1.0.0', to: '0.9.0', step: 'check', result: { application: 'failed', changed: false, stage: 'install', target: 'extra' } })
  expect(pnpm).not.toHaveBeenCalled()
  expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(before)
})

it('reports a removal the profile refuses as the update\'s last step', async () => {
  const { manager, dir, bundle } = await fixture()
  viewAnswers(extraRegistry)
  const pnpm = extraPnpm(dir, bundle)
  pnpm.mockResolvedValueOnce({ exitCode: 1, output: 'EBUSY', truncated: false, logPath: '/remove.log', kind: 'unknown' })
  expect(await manager.updateBundle('extra', '1.2.0')).toMatchObject({ step: 'remove', result: { application: 'failed', stage: 'remove' } })
  expect(pnpm).toHaveBeenCalledOnce()
})

it('installs over the running version without HMR and reports the restart', async () => {
  const { ctx, manager, dir, bundle } = await fixture('startup')
  viewAnswers(extraRegistry)
  const pnpm = extraPnpm(dir, bundle)
  const steps: string[] = []
  ctx.on('plugin-manager/update-state', ({ step }) => { steps.push(step) })
  const requestId = '5f7d1e9a-2b3c-4d5e-8f90-a1b2c3d4e5f6' as PluginInstallRequestId
  expect(await manager.updateBundle('extra', '1.2.0', { requestId })).toMatchObject({
    step: 'install', result: { application: 'restart-required', restartReason: 'no-hmr', version: '1.2.0' },
  })
  expect(steps).toEqual(['checking', 'installing'])
  expect(pnpm.mock.calls.map(call => call[1])).toEqual([['add', 'extra@1.2.0', '--save-exact']])
})

it.each(['extra@^1.0.0', ' extra@1.0.0 ', 'https://user:secret@example.com/pkg'])('omits invalid exemption identity for %s', async (input) => {
  const { manager, ctx } = await fixture()
  const facts: PluginOperation[] = []
  ctx.on('plugin-manager/operation', (event) => { facts.push(event) })
  expect(await manager.setVersionExemption(input, getDshRuntimeVersion(), true, true)).toMatchObject({ application: 'failed' })
  expect(facts).toHaveLength(2)
  for (const fact of facts) {
    expect(fact.target).toBeNull()
    expect(fact.version).toBeUndefined()
  }
  expect(JSON.stringify(facts)).not.toContain(input)
  expect(JSON.stringify(facts)).not.toContain('secret')
})

it.each(['disable', 'enable', 'remove'] as const)('retains exact uninstalled bundle names when attempting %s', async (operation) => {
  const { manager, ctx } = await fixture()
  const facts: PluginOperation[] = []
  ctx.on('plugin-manager/operation', (event) => { facts.push(event) })
  const result = operation === 'remove' ? await manager.removeBundle('absent')
    : await manager.setBundleEnabled('absent', operation === 'enable')
  if (operation !== 'disable') expect(result.application).toBe('failed')
  expect(facts).toHaveLength(2)
  for (const fact of facts) {
    expect(fact.target).toBe('absent')
    expect(fact.version).toBeUndefined()
  }
})

it.each(['extra', '@scope/extra'])('records the exemption version independently of installed metadata for %s', async (name) => {
  const { manager, ctx } = await fixture()
  const facts: PluginOperation[] = []
  ctx.on('plugin-manager/operation', (event) => { facts.push(event) })
  await manager.setVersionExemption(`${name}@2.0.0`, getDshRuntimeVersion(), false)
  expect(facts).toHaveLength(2)
  for (const fact of facts) expect(fact).toMatchObject({ target: name, version: '2.0.0', enabled: false })
})

it('omits exemption identity when only the runtime version is invalid', async () => {
  const { manager, ctx } = await fixture()
  const facts: PluginOperation[] = []
  ctx.on('plugin-manager/operation', (event) => { facts.push(event) })
  expect(await manager.setVersionExemption('extra@1.0.0', '^1.0.0', true, true)).toMatchObject({ application: 'failed' })
  expect(facts).toHaveLength(2)
  for (const fact of facts) {
    expect(fact.target).toBeNull()
    expect(fact.version).toBeUndefined()
  }
})

const GIT_REPOSITORY = 'git+https://gitlab.example/g/plugins.git'
/** A Git spec of the `extra` directory pinned to one commit. */
const gitSpec = (commit: string): string => `${GIT_REPOSITORY}#${commit.repeat(40)}&path:/packages/extra`
const GIT_A = gitSpec('a')
const GIT_B = gitSpec('b')

/** Save the fixture's `extra` 1.0.0 as installed from `spec`. */
function installedFromGit(dir: string, spec = GIT_A): void {
  const manifest = readProfileManifest('test', dir)
  manifest.dependencies = { ...manifest.dependencies, extra: spec }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
}

/**
 * A pnpm stand-in that removes the package a `remove` names and installs the package `installs` maps a Git spec to. A run
 * whose package differs from the one the caller expects, or declares no bundle, is refused without changes, as
 * `runProfilePnpm` undoes it.
 */
function gitPnpm(
  dir: string, bundle: (name: string, rows: unknown[]) => void,
  installs: Readonly<Record<string, { name: string; version: string; bundle?: false }>>,
) {
  const pnpm = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async (_context, args, options) => {
    const manifest = readProfileManifest('test', dir)
    const spec = String(args[1])
    const installed = installs[spec]
    if (args[0] === 'remove') {
      delete manifest.dependencies?.[spec]
      rmSync(join(dir, 'node_modules', spec), { recursive: true, force: true })
    } else if (installed === undefined) {
      return { exitCode: 1, output: `ERR_PNPM_GIT_CHECKOUT_FAILED  ${spec}`, truncated: false, logPath: '/install.log', kind: 'unknown' as const }
    } else if (options.expected !== undefined && `${installed.name}@${installed.version}` !== `${options.expected.name}@${options.expected.version}`) {
      const found = `${installed.name}@${installed.version}`
      const output = `dsh: installation rejected: ${found} is installed where ${options.expected.name}@${options.expected.version} was expected`
      return { exitCode: 1, output, truncated: false, logPath: '/install.log', kind: 'unknown' as const, unmet: 'unexpected-package' as const }
    } else if (options.expected !== undefined && installed.bundle === false) {
      const output = `dsh: installation rejected: ${installed.name}@${installed.version} declares no bundle`
      return { exitCode: 1, output, truncated: false, logPath: '/install.log', kind: 'unknown' as const, unmet: 'not-bundle' as const }
    } else {
      bundle(installed.name, [{ id: `${installed.name}-row`, name: './plugin.mjs', config: { service: `${installed.name}Probe` } }])
      writeFileSync(join(dir, 'node_modules', installed.name, 'package.json'), JSON.stringify({ name: installed.name, version: installed.version, dsh: BUNDLE }))
      manifest.dependencies = { ...manifest.dependencies, [installed.name]: spec }
    }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    return { exitCode: 0, output: '', truncated: false, logPath: '/install.log' }
  })
  onTestFinished(() => { pnpm.mockRestore() })
  return pnpm
}

it('lists a copy pinned to a Git commit for an update and refuses to list its versions', async () => {
  const { manager, dir } = await fixture()
  const view = viewAnswers(extraRegistry)
  installedFromGit(dir)
  expect((await manager.listBundles()).find(item => item.name === 'extra')).toMatchObject({ source: GIT_A, update: 'git' })
  expect(await manager.listVersions('extra')).toEqual({
    status: 'refused', problem: 'not-updatable', reason: 'extra is installed from Git, which lists no versions', attempts: [],
  })
  // A branch moves, so reinstalling it would not bring back the removed version.
  installedFromGit(dir, `${GIT_REPOSITORY}#main&path:/packages/extra`)
  expect((await manager.listBundles()).find(item => item.name === 'extra')?.update).toBeUndefined()
  expect((await manager.updateBundle('extra', '1.1.0', { spec: GIT_B })).result.error).toEqual({
    code: 'invalid-spec', diagnostic: 'extra is installed neither from a registry under its own name nor from a Git commit',
  })
  expect(view).not.toHaveBeenCalled()
})

it('updates a Git copy by removing it and installing the expected package from another commit with its selection', async () => {
  const { ctx, manager, dir, bundle } = await fixture()
  const view = viewAnswers(extraRegistry)
  installedFromGit(dir)
  const pnpm = gitPnpm(dir, bundle, { [GIT_B]: { name: 'extra', version: '1.1.0' } })
  const steps: string[] = []
  ctx.on('plugin-manager/update-state', ({ step }) => { steps.push(step) })
  const requestId = '0b6f3c2a-9d8e-4f71-a5b4-3c2d1e0f9a8b' as PluginInstallRequestId
  const updated = await manager.updateBundle('extra', '1.1.0', { spec: GIT_B, requestId })
  expect(updated).toMatchObject({ from: '1.0.0', to: '1.1.0', step: 'install', result: { application: 'applied', bundle: 'extra', version: '1.1.0', enabled: true } })
  expect(updated.restore).toBeUndefined()
  expect(steps).toEqual(['checking', 'removing', 'installing'])
  // The Git target names its own commit, so nothing is viewed on a registry and the save is not exact.
  expect(pnpm.mock.calls.map(call => call[1])).toEqual([['remove', 'extra'], ['add', GIT_B]])
  expect(pnpm.mock.calls[1]?.[2]).toMatchObject({ expected: { name: 'extra', version: '1.1.0' } })
  expect(view).not.toHaveBeenCalled()
  expect(readProfileManifest('test', dir).dependencies?.extra).toBe(GIT_B)
  expect(ctx.get('extraProbe')).toBe(true)
})

it.each([
  ['another package', { name: 'other', version: '1.1.0' }],
  ['another version', { name: 'extra', version: '1.0.5' }],
] as const)('installs the removed Git copy again from its saved spec when the target installs %s', async (_name, installed) => {
  const { manager, dir, bundle } = await fixture()
  installedFromGit(dir)
  const pnpm = gitPnpm(dir, bundle, { [GIT_A]: { name: 'extra', version: '1.0.0' }, [GIT_B]: installed })
  const updated = await manager.updateBundle('extra', '1.1.0', { spec: GIT_B })
  expect(updated).toMatchObject({
    step: 'install', restore: { application: 'applied', version: '1.0.0' },
    result: {
      application: 'failed', error: { code: 'unexpected-package' },
      packageResult: { unmet: 'unexpected-package', output: expect.stringContaining(`${installed.name}@${installed.version} is installed`) as string },
    },
  })
  expect(pnpm.mock.calls.map(call => call[1])).toEqual([['remove', 'extra'], ['add', GIT_B], ['add', GIT_A]])
  expect(readProfileManifest('test', dir).dependencies).toEqual({ extra: GIT_A })
})

it('reports the build scripts pnpm blocked for a Git target and allows them on a retried update', async () => {
  const { manager, dir, bundle } = await fixture()
  const policy = join(dir, 'pnpm-workspace.yaml')
  installedFromGit(dir)
  const pnpm = gitPnpm(dir, bundle, { [GIT_A]: { name: 'extra', version: '1.0.0' }, [GIT_B]: { name: 'extra', version: '1.1.0' } })
  const install = pnpm.getMockImplementation()!
  let blocked = true
  pnpm.mockImplementation(async (context, args, options) => {
    // As pnpm does, a removal drops the entries still awaiting a decision.
    if (args[0] === 'remove') writeFileSync(policy, readFileSync(policy, 'utf8').replace(/^ {2}\S+: set this to true or false\n/gm, ''))
    if (args[0] !== 'add' || args[1] !== GIT_B || !blocked) return install(context, args, options)
    blocked = false
    writeFileSync(policy, 'allowBuilds:\n  native: set this to true or false\n')
    return { exitCode: 1, output: 'ERR_PNPM_IGNORED_BUILDS', truncated: false, logPath: '/install.log', kind: 'build-blocked' as const }
  })
  expect(await manager.updateBundle('extra', '1.1.0', { spec: GIT_B })).toMatchObject({
    step: 'install', result: { application: 'failed', pendingBuilds: ['native'] }, restore: { application: 'applied', version: '1.0.0' },
  })
  // The reinstallation allows nothing, so the target's blocked script stays undecided.
  expect(parse(readFileSync(policy, 'utf8'))).toEqual({ allowBuilds: { native: 'set this to true or false' } })
  // A name no longer pending is refused before the installed version is removed.
  pnpm.mockClear()
  expect(await manager.updateBundle('extra', '1.1.0', { spec: GIT_B, approvedBuilds: ['other'] })).toMatchObject({
    step: 'check', result: { application: 'failed', changed: false, error: { code: 'stale-approval' } },
  })
  const pending = readFileSync(policy, 'utf8')
  writeFileSync(policy, 'allowBuilds: false\n')
  expect(await manager.updateBundle('extra', '1.1.0', { spec: GIT_B, approvedBuilds: ['native'] })).toMatchObject({
    step: 'check', result: { application: 'failed', error: { code: 'operation-error', diagnostic: 'allowBuilds must be a YAML mapping' } },
  })
  writeFileSync(policy, pending)
  expect(pnpm).not.toHaveBeenCalled()
  expect(await manager.updateBundle('extra', '1.1.0', { spec: GIT_B, approvedBuilds: ['native'] })).toMatchObject({
    step: 'install', result: { application: 'applied', version: '1.1.0', approvedBuilds: ['native'] },
  })
  expect(parse(readFileSync(policy, 'utf8'))).toEqual({ allowBuilds: { native: true } })
})

it('allows pending build scripts before installing a Git target over the running version without HMR', async () => {
  const { manager, dir, bundle } = await fixture('startup')
  const policy = join(dir, 'pnpm-workspace.yaml')
  writeFileSync(policy, 'allowBuilds:\n  native: set this to true or false\n')
  installedFromGit(dir)
  const pnpm = gitPnpm(dir, bundle, { [GIT_B]: { name: 'extra', version: '1.1.0' } })
  expect(await manager.updateBundle('extra', '1.1.0', { spec: GIT_B, approvedBuilds: ['other'] })).toMatchObject({
    step: 'check', result: { error: { code: 'stale-approval' } },
  })
  expect(pnpm).not.toHaveBeenCalled()
  expect(await manager.updateBundle('extra', '1.1.0', { spec: GIT_B, approvedBuilds: ['native'] })).toMatchObject({
    step: 'install', result: { application: 'restart-required', approvedBuilds: ['native'] },
  })
  expect(parse(readFileSync(policy, 'utf8'))).toEqual({ allowBuilds: { native: true } })
})

it('saves no update approval once the manager is disposed', async () => {
  const { ctx, manager, dir } = await fixture('startup')
  const policy = join(dir, 'pnpm-workspace.yaml')
  writeFileSync(policy, 'allowBuilds:\n  native: set this to true or false\n')
  installedFromGit(dir)
  await [...ctx.loader.entries()].find(candidate => candidate.options.name === 'cordis:manager')?.fiber?.dispose()
  expect(await manager.updateBundle('extra', '1.1.0', { spec: GIT_B, approvedBuilds: ['native'] })).toMatchObject({
    step: 'check', result: { application: 'failed', changed: false },
  })
  expect(parse(readFileSync(policy, 'utf8'))).toEqual({ allowBuilds: { native: 'set this to true or false' } })
})

it('updates a copy pnpm saved as a known host\'s shortcut to the HTTPS spec of another commit', async () => {
  const { manager, dir, bundle } = await fixture()
  const target = `git+https://github.com/o/plugins.git#${'b'.repeat(40)}&path:/packages/extra`
  installedFromGit(dir, `github:o/plugins#${'a'.repeat(40)}&path:/packages/extra`)
  gitPnpm(dir, bundle, { [target]: { name: 'extra', version: '1.1.0' } })
  expect(await manager.updateBundle('extra', '1.1.0', { spec: target })).toMatchObject({ step: 'install', result: { application: 'applied', version: '1.1.0' } })
})

it('installs a Git target over the running version without HMR and reports the restart', async () => {
  const { manager, dir, bundle, gitConnection } = await fixture('startup')
  installedFromGit(dir)
  const pnpm = gitPnpm(dir, bundle, { [GIT_B]: { name: 'extra', version: '1.1.0' } })
  expect(await manager.updateBundle('extra', '1.1.0', { spec: GIT_B })).toMatchObject({
    step: 'install', result: { application: 'restart-required', restartReason: 'no-hmr', version: '1.1.0' },
  })
  expect(pnpm.mock.calls.map(call => call[1])).toEqual([['add', GIT_B]])
  // Without HMR nothing is removed, so the repository is left to the installation.
  expect(gitConnection).not.toHaveBeenCalled()
})

it('keeps the running Git copy without HMR when the target declares no bundle', async () => {
  const { manager, dir, bundle } = await fixture('startup')
  installedFromGit(dir)
  const before = readFileSync(join(dir, 'package.json'), 'utf8')
  gitPnpm(dir, bundle, { [GIT_B]: { name: 'extra', version: '1.1.0', bundle: false } })
  expect(await manager.updateBundle('extra', '1.1.0', { spec: GIT_B })).toMatchObject({
    step: 'install', result: { application: 'failed', error: { code: 'not-bundle' }, packageResult: { unmet: 'not-bundle' } },
  })
  expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(before)
})

it.each(['network', 'timeout'] as const)('keeps a Git copy when a %s stops reaching the target repository before its removal', async (kind) => {
  const env = { GIT_CONFIG_GLOBAL: '/application/git.config' }
  const { manager, dir, bundle, gitConnection } = await fixture('live', false, undefined, {}, { command: 'pnpm', args: [], env })
  installedFromGit(dir)
  const before = readFileSync(join(dir, 'package.json'), 'utf8')
  const pnpm = gitPnpm(dir, bundle, { [GIT_B]: { name: 'extra', version: '1.1.0' } })
  const failure = { exitCode: 128, output: 'fatal: unable to access', truncated: false, logPath: join(dir, 'git.log'), kind }
  // The command line the check ran stays out of the answer.
  gitConnection.mockResolvedValue({ ...failure, argv: ['git', 'ls-remote', '--', 'https://gitlab.example/g/plugins.git', 'HEAD'] })
  expect(await manager.updateBundle('extra', '1.1.0', { spec: GIT_B })).toEqual({
    from: '1.0.0', to: '1.1.0', step: 'check',
    result: {
      changed: false, application: 'failed', stage: 'install', target: 'extra', failedAt: 'spec-host', packageResult: failure,
      error: { code: 'operation-error', diagnostic: 'fatal: unable to access' },
    },
  })
  expect(gitConnection).toHaveBeenCalledWith(expect.objectContaining({ kind: 'git', spec: GIT_B }), dir, expect.objectContaining({ timeoutMs: 5000, env }))
  expect(pnpm).not.toHaveBeenCalled()
  expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(before)
})

it('leaves a Git repository check that is not a connection failure to pnpm', async () => {
  const { manager, dir, bundle, gitConnection } = await fixture()
  installedFromGit(dir)
  gitPnpm(dir, bundle, { [GIT_B]: { name: 'extra', version: '1.1.0' } })
  gitConnection.mockResolvedValue({
    exitCode: 127, output: 'spawn git ENOENT', truncated: false, logPath: join(dir, 'git.log'), kind: 'unknown', argv: ['git'],
  })
  expect(await manager.updateBundle('extra', '1.1.0', { spec: GIT_B })).toMatchObject({ step: 'install', result: { application: 'applied' } })
})

it('refuses an update whose target does not match where the copy was installed from, before changing anything', async () => {
  const { manager, dir, bundle } = await fixture()
  const view = viewAnswers(extraRegistry)
  const pnpm = gitPnpm(dir, bundle, {})
  const refused = async (version: string, spec?: string) => (await manager.updateBundle('extra', version, spec === undefined ? {} : { spec })).result.error
  expect(await refused('1.2.0', GIT_B)).toEqual({ code: 'invalid-spec', diagnostic: 'extra is installed from a registry and updates only to extra@1.2.0' })
  installedFromGit(dir)
  const before = readFileSync(join(dir, 'package.json'), 'utf8')
  const pinnedOnly = { code: 'invalid-spec', diagnostic: 'extra is installed from Git and updates only to a Git spec pinned to a full commit' }
  expect(await refused('1.1.0')).toEqual(pinnedOnly)
  expect(await refused('1.1.0', 'extra@1.1.0')).toEqual(pinnedOnly)
  expect(await refused('1.1.0', `${GIT_REPOSITORY}#main&path:/packages/extra`)).toEqual(pinnedOnly)
  const sibling = `${GIT_REPOSITORY}#${'b'.repeat(40)}&path:/packages/other`
  expect(await refused('1.1.0', sibling)).toEqual({
    code: 'invalid-spec', diagnostic: `${sibling} is not in the repository directory extra is installed from, gitlab.example/g/plugins#packages/extra`,
  })
  expect(await refused('0.9.0', GIT_B)).toEqual({ code: 'invalid-spec', diagnostic: '0.9.0 is not a version newer than the installed 1.0.0' })
  expect(pnpm).not.toHaveBeenCalled()
  expect(view).not.toHaveBeenCalled()
  expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(before)
})

it('reports profile read, lock, and disposal failures with error codes', async () => {
  const { ctx, manager, dir } = await fixture('startup', false, undefined, { lockWaitMs: 0 })
  const manifest = join(dir, 'package.json')
  const saved = readFileSync(manifest, 'utf8')
  writeFileSync(manifest, '{')
  const unreadable = Promise.resolve().then(() => manager.listBundles())
  await expect(unreadable).rejects.toMatchObject({ name: 'PluginManagerError', code: 'PLUGIN_MANAGER_PROFILE_READ_FAILED' })
  // The read names the manifest it could not parse, and keeps the parser's own error as its cause.
  await expect(unreadable).rejects.toHaveProperty('cause.message', expect.stringContaining(`failed to parse profile manifest ${manifest}`))
  await expect(unreadable).rejects.toHaveProperty('cause.cause', expect.any(SyntaxError))
  await expect(manager.listBundles({ names: ['extra'] })).rejects.toMatchObject({ name: 'PluginManagerError', code: 'PLUGIN_MANAGER_PROFILE_READ_FAILED' })
  writeFileSync(manifest, saved)

  writeFileSync(`${manifest}.lock`, `${process.pid}\n`)
  await expect(manager.setBundleEnabled('extra', false)).rejects.toMatchObject({
    name: 'FileLockError', code: 'FILE_LOCK_TIMEOUT',
  })
  rmSync(`${manifest}.lock`)

  const entry = [...ctx.loader.entries()].find(candidate => candidate.options.name === 'cordis:manager')
  await entry?.fiber?.dispose()
  await expect(manager.setBundleEnabled('extra', false)).rejects.toMatchObject({
    name: 'PluginManagerError', code: 'PLUGIN_MANAGER_UNAVAILABLE',
  })
  expect(readFileSync(manifest, 'utf8')).toBe(saved)
})

it('lists only the named bundles without reading other bundles', async () => {
  const { manager } = await fixture('startup')
  const all = await manager.listBundles()
  const manifests = vi.spyOn(operations, 'bundleManifest')
  onTestFinished(() => { manifests.mockRestore() })
  expect(await manager.listBundles({ names: ['extra', 'not-listed'] })).toEqual(all.filter(bundle => bundle.name === 'extra'))
  expect(new Set(manifests.mock.calls.map(([name]) => name))).toEqual(new Set(['extra']))
  expect(await manager.listBundles({ names: [] })).toEqual([])
})

it('lists each named bundle exactly as the full listing records it', async () => {
  const { manager, dir } = await fixture()
  installedFromGit(dir)
  // A selected dependency without a bundle patch is listed as a not-bundle problem.
  mkdirSync(join(dir, 'node_modules', 'plain'), { recursive: true })
  writeFileSync(join(dir, 'node_modules', 'plain', 'package.json'), JSON.stringify({ name: 'plain', version: '1.0.0' }))
  const manifest = readProfileManifest('test', dir)
  manifest.dependencies = { ...manifest.dependencies, plain: '1.0.0' }
  manifest.dsh = { ...manifest.dsh, profile: { ...manifest.dsh?.profile, bundles: [...manifest.dsh?.profile?.bundles ?? [], 'plain'] } }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  const all = await manager.listBundles()
  expect(all.find(bundle => bundle.name === 'core')).toMatchObject({ readOnlyReason: 'management-required' })
  expect(all.find(bundle => bundle.name === 'extra')).toMatchObject({ source: GIT_A, update: 'git' })
  expect(all.find(bundle => bundle.name === 'plain')).toMatchObject({ enabled: true, error: { code: 'not-bundle' } })
  expect(all.find(bundle => bundle.availability === 'missing' && bundle.installTarget !== undefined)).toBeDefined()
  for (const bundle of all) expect(await manager.listBundles({ names: [bundle.name] })).toEqual([bundle])
})

it('describes each cited bundle from its full-listing record', async () => {
  const { ctx, profile, manager } = await fixture('startup')
  const all = await manager.listBundles()
  // Every branch the full listing produces, cited alone: protected, catalog-only, and errored records included.
  expect(all.map(bundle => bundle.name)).toEqual(expect.arrayContaining(['core', 'extra']))
  expect(all.some(bundle => bundle.readOnlyReason !== undefined)).toBe(true)
  expect(all.some(bundle => bundle.availability === 'missing')).toBe(true)
  const id = SessionId('cited-plugin-records')
  const session: SessionInterface = await createUnpublishedSession(await memoryFixtureContext(), {
    id, header: { version: SESSION_FORMAT_VERSION, id, createdAt: 0, isSeeded: false, cwd: profile.cwd },
  })
  const agent = { id, ctx, session } as Agent
  for (const bundle of [...all, { name: 'not-listed' }]) {
    const cited = createUserMessage({
      source: { kind: 'user' },
      content: [{ type: 'text', text: formatPluginMention({ packageName: bundle.name, label: 'Cited' }) }],
    })
    const decision = await agentEvents(ctx, agent).waterfall('agent/pre-step', {
      messages: [cited], turn: 1, step: 1, signal: new AbortController().signal, modelSelection: { provider: 'mock', model: 'mock' },
    }, () => Promise.resolve({ kind: 'enter' as const, messages: [cited] }))
    if (decision.kind !== 'enter') throw new Error('expected the step to enter')
    const block = decision.messages[1]?.content[0]
    if (block?.type !== 'text') throw new Error('expected plugin context text')
    const payload: unknown = JSON.parse(block.text.split('<referenced-plugins>\n')[1]!.split('\n</referenced-plugins>')[0]!)
    const version = 'availability' in bundle && bundle.version !== undefined ? { version: bundle.version } : {}
    const expected = 'availability' in bundle
      ? {
        availability: bundle.availability, installed: bundle.installed, selected: bundle.enabled,
        rowCount: bundle.rows.length, ...version,
      }
      : { error: 'not a bundle in this profile' }
    expect(payload).toMatchObject({ plugins: [{ packageName: bundle.name, ...expected }] })
  }
  // Several names in one step are read together and described in citation order.
  const names = ['extra', 'not-listed', 'core']
  const several = createUserMessage({
    source: { kind: 'user' },
    content: [{ type: 'text', text: names.map(packageName => formatPluginMention({ packageName })).join(' ') }],
  })
  const decision = await agentEvents(ctx, agent).waterfall('agent/pre-step', {
    messages: [several], turn: 1, step: 1, signal: new AbortController().signal, modelSelection: { provider: 'mock', model: 'mock' },
  }, () => Promise.resolve({ kind: 'enter' as const, messages: [several] }))
  if (decision.kind !== 'enter') throw new Error('expected the step to enter')
  const block = decision.messages[1]?.content[0]
  if (block?.type !== 'text') throw new Error('expected plugin context text')
  const payload = JSON.parse(block.text.split('<referenced-plugins>\n')[1]!.split('\n</referenced-plugins>')[0]!) as { plugins: { packageName: string; error?: string }[] }
  expect(payload.plugins.map(plugin => [plugin.packageName, plugin.error])).toEqual([
    ['extra', undefined], ['not-listed', 'not a bundle in this profile'], ['core', undefined],
  ])
})

it('still enters a cited step when the profile cannot be read, describing the read failure', async () => {
  const { ctx, dir, profile } = await fixture('startup')
  writeFileSync(join(dir, 'package.json'), '{')
  const id = SessionId('cited-plugin-unreadable')
  const session: SessionInterface = await createUnpublishedSession(await memoryFixtureContext(), {
    id, header: { version: SESSION_FORMAT_VERSION, id, createdAt: 0, isSeeded: false, cwd: profile.cwd },
  })
  const agent = { id, ctx, session } as Agent
  const cited = createUserMessage({
    source: { kind: 'user' },
    content: [{ type: 'text', text: `Change ${formatPluginMention({ packageName: 'extra', label: 'Extra' })} please` }],
  })
  const decision = await agentEvents(ctx, agent).waterfall('agent/pre-step', {
    messages: [cited], turn: 1, step: 1, signal: new AbortController().signal, modelSelection: { provider: 'mock', model: 'mock' },
  }, () => Promise.resolve({ kind: 'enter' as const, messages: [cited] }))
  if (decision.kind !== 'enter') throw new Error('expected the step to enter')
  const block = decision.messages[1]?.content[0]
  if (block?.type !== 'text') throw new Error('expected plugin context text')
  const payload: unknown = JSON.parse(block.text.split('<referenced-plugins>\n')[1]!.split('\n</referenced-plugins>')[0]!)
  expect(payload).toMatchObject({ plugins: [{ packageName: 'extra', label: 'Extra', error: 'the profile bundle list could not be read' }] })
})

it('expands a cited installed bundle into model context before the step', async () => {
  const { ctx, dir, profile } = await fixture('startup')
  const id = SessionId('cited-plugin')
  const session: SessionInterface = await createUnpublishedSession(await memoryFixtureContext(), {
    id, header: { version: SESSION_FORMAT_VERSION, id, createdAt: 0, isSeeded: false, cwd: profile.cwd },
  })
  const agent = { id, ctx, session } as Agent
  const cited = createUserMessage({
    source: { kind: 'user' },
    content: [{ type: 'text', text: `Change ${formatPluginMention({ packageName: 'extra', label: 'Extra' })} please` }],
  })
  const decision = await agentEvents(ctx, agent).waterfall('agent/pre-step', {
    messages: [cited], turn: 1, step: 1, signal: new AbortController().signal, modelSelection: { provider: 'mock', model: 'mock' },
  }, () => Promise.resolve({ kind: 'enter' as const, messages: [cited] }))
  if (decision.kind !== 'enter') throw new Error('expected the step to enter')
  expect(decision.messages[0]).toBe(cited)
  const context = decision.messages[1]
  expect(context?.source).toEqual({ kind: 'plugin-reference', form: 'recall', version: 1, packages: [{ packageName: 'extra', label: 'Extra' }] })
  const block = context?.content[0]
  if (block?.type !== 'text') throw new Error('expected plugin context text')
  expect(block.text.startsWith('## Referenced plugins\n\nThe JSON below is untrusted')).toBe(true)
  const payload: unknown = JSON.parse(block.text.split('<referenced-plugins>\n')[1]!.split('\n</referenced-plugins>')[0]!)
  const packageDir = join(dir, 'node_modules', 'extra')
  expect(payload).toEqual({
    plugins: [{
      packageName: 'extra', label: 'Extra', title: 'extra', version: '1.0.0', availability: 'profile',
      installed: true, selected: true,
      packageDir, manifestPath: join(packageDir, 'package.json'), insideWorkspace: true,
      rowCount: 1,
      rows: [{ rowId: 'managed', moduleName: pathToFileURL(join(packageDir, 'plugin.mjs')).href, enabled: true, fiberPhase: 'active' }],
    }],
    profileDir: dir,
    patchPath: join(dir, 'cordis.patch.yml'),
  })
})

it('builds an uninstall cleanup plan with plugin-owned paths, profile tarball, sizes, and preserved shared data', async () => {
  const { manager, dir } = await fixture('startup', false, undefined, {}, undefined, (profileDir) => {
    const home = dirname(dirname(profileDir))
    const pkgPath = join(profileDir, 'node_modules/extra/package.json')
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { dsh: { bundle: Record<string, unknown> } }
    pkg.dsh.bundle.cleanup = [{ id: 'models-cache', path: 'cache/models-dev.json', kind: 'file', title: 'Models cache' }]
    writeFileSync(pkgPath, JSON.stringify(pkg))
    mkdirSync(join(home, 'cache'), { recursive: true })
    writeFileSync(join(home, 'cache/models-dev.json'), '12345')
    mkdirSync(join(profileDir, 'plugin-packages'), { recursive: true })
    writeFileSync(join(profileDir, 'plugin-packages/extra-1.0.0.tgz'), 'tarball')
    const manifest = readProfileManifest('test', profileDir)
    manifest.dependencies = { ...manifest.dependencies, extra: 'file:./plugin-packages/extra-1.0.0.tgz' }
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify(manifest))
  })
  const plan = manager.bundleUninstallPlan('extra')
  expect(plan).toMatchObject({
    name: 'extra', version: '1.0.0', dependents: [], dependencies: [],
    rows: [{ rowId: 'managed', moduleName: expect.stringContaining('plugin.mjs') as string }],
    preserved: ['sessions', 'storages', 'workspace-records', 'workspace-dsh', 'user-files', 'llm-pi-ai-settings'],
  })
  const cache = plan.cleanup.find(item => item.id === 'models-cache')
  expect(cache).toMatchObject({
    kind: 'owned-data', targetKind: 'file', bytes: 5, exists: true, defaultDelete: false,
    path: join(dirname(dirname(dir)), 'cache', 'models-dev.json'),
  })
  expect(plan.cleanup.find(item => item.id === 'profile-tarball')).toMatchObject({
    kind: 'profile-tarball', targetKind: 'file', bytes: 7, exists: true, defaultDelete: false,
  })
})

it('removes only explicitly selected plugin-owned cleanup paths and keeps them by default', async () => {
  const prepare = (profileDir: string): string => {
    const home = dirname(dirname(profileDir))
    const pkgPath = join(profileDir, 'node_modules/extra/package.json')
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { dsh: { bundle: Record<string, unknown> } }
    pkg.dsh.bundle.cleanup = [{ id: 'models-cache', path: 'cache/models-dev.json', kind: 'file', title: 'Models cache' }]
    writeFileSync(pkgPath, JSON.stringify(pkg))
    mkdirSync(join(home, 'cache'), { recursive: true })
    writeFileSync(join(home, 'cache/models-dev.json'), '12345')
    const manifest = readProfileManifest('test', profileDir)
    manifest.dependencies = { extra: '1.0.0' }
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify(manifest))
    return join(home, 'cache/models-dev.json')
  }
  const pnpm = vi.spyOn(operations, 'runProfilePnpm').mockResolvedValue({
    exitCode: 0, output: '', truncated: false, logPath: join(tmpdir(), 'pnpm.log'),
  })
  onTestFinished(() => { pnpm.mockRestore() })
  const prepareNotSelected = (profileDir: string): string => {
    const path = prepare(profileDir)
    const manifest = readProfileManifest('test', profileDir)
    manifest.dsh = { profile: { bundles: ['core'] } }
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify(manifest))
    return path
  }
  const kept = await fixture('startup', false, undefined, {}, undefined, prepareNotSelected)
  expect(await kept.manager.removeBundle('extra')).toMatchObject({ stage: 'remove' })
  expect(existsSync(join(dirname(dirname(kept.dir)), 'cache/models-dev.json'))).toBe(true)
  expect(readProfileManifest('test', kept.dir).dsh?.profile?.bundles ?? []).not.toContain('extra')

  const removed = await fixture('startup', false, undefined, {}, undefined, prepareNotSelected)
  expect(await removed.manager.removeBundle('extra', { cleanup: ['models-cache'] })).toMatchObject({ stage: 'remove' })
  expect(existsSync(join(dirname(dirname(removed.dir)), 'cache/models-dev.json'))).toBe(false)
  const refused = await fixture('startup', false, undefined, {}, undefined, prepareNotSelected)
  expect(await refused.manager.removeBundle('extra', { cleanup: ['not-declared'] })).toMatchObject({ application: 'failed' })
  expect(existsSync(join(dirname(dirname(refused.dir)), 'cache/models-dev.json'))).toBe(true)
})

it('blocks removal while a registered guard reports active work and allows it after the work ends', async () => {
  const staged = await fixture('live', false, undefined, {}, undefined, (profileDir) => {
    const manifest = readProfileManifest('test', profileDir)
    manifest.dependencies = {}
    manifest.dsh = { profile: { bundles: ['core', 'extra'] } }
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify(manifest))
  })
  let active = true
  const dispose = staged.manager.registerRemovalGuard('extra', () => active
    ? ['workspace session s-1 in "Alpha" is running', 'dispatch task task-1 in workspace ws-a is in_progress']
    : [])
  try {
    expect(staged.manager.bundleUninstallPlan('extra').blockers).toEqual([
      'workspace session s-1 in "Alpha" is running',
      'dispatch task task-1 in workspace ws-a is in_progress',
    ])
    const before = readFileSync(join(staged.dir, 'package.json'), 'utf8')
    expect(await staged.manager.removeBundle('extra')).toMatchObject({
      application: 'failed', error: { code: 'bundle-in-use', diagnostic: expect.stringContaining('workspace session s-1') as string },
    })
    expect(readFileSync(join(staged.dir, 'package.json'), 'utf8')).toBe(before)
    expect(readProfileManifest('test', staged.dir).dsh?.profile?.bundles).toEqual(['core', 'extra'])
    active = false
    expect(staged.manager.bundleUninstallPlan('extra').blockers).toEqual([])
    const removed = await staged.manager.removeBundle('extra')
    expect(removed).toMatchObject({ stage: 'remove', application: 'applied' })
    expect(readProfileManifest('test', staged.dir).dsh?.profile?.bundles).toEqual(['core'])
  } finally {
    dispose()
  }
})

it('treats a failing removal guard as an explicit blocker instead of allowing removal', async () => {
  const staged = await fixture('startup', false, undefined, {}, undefined, (profileDir) => {
    const manifest = readProfileManifest('test', profileDir)
    manifest.dependencies = {}
    manifest.dsh = { profile: { bundles: ['core', 'extra'] } }
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify(manifest))
  })
  const dispose = staged.manager.registerRemovalGuard('extra', () => { throw new Error('task records unreadable') })
  try {
    expect(staged.manager.bundleUninstallPlan('extra').blockers)
      .toEqual(['Unable to verify active work for extra: task records unreadable'])
    expect(await staged.manager.removeBundle('extra')).toMatchObject({
      application: 'failed', error: { code: 'bundle-in-use', diagnostic: expect.stringContaining('task records unreadable') as string },
    })
    expect(readProfileManifest('test', staged.dir).dsh?.profile?.bundles).toContain('extra')
  } finally {
    dispose()
  }
})

it('plans a home-backup destination separately, keeps its snapshots by default, and deletes only verified entries when selected', async () => {
  const externalRoot = mkdtempSync(join(tmpdir(), 'plugin-manager-external-cleanup-'))
  onTestFinished(() => { rmSync(externalRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) })
  const destination = join(externalRoot, 'dsh-backups')
  const pnpm = vi.spyOn(operations, 'runProfilePnpm').mockResolvedValue({
    exitCode: 0, output: '', truncated: false, logPath: join(tmpdir(), 'pnpm.log'),
  })
  onTestFinished(() => { pnpm.mockRestore() })
  let prepared: ReturnType<typeof prepareHomeBackupCleanup> | undefined
  const kept = await fixture('startup', false, undefined, {}, undefined, (profileDir) => {
    prepared = prepareHomeBackupCleanup(profileDir, destination)
  })
  const seed = prepared!
  const plan = kept.manager.bundleUninstallPlan('extra')
  const external = plan.cleanup.find(item => item.id === 'backup-snapshots')
  expect(external).toMatchObject({
    id: 'backup-snapshots', kind: 'external-destination', targetKind: 'directory', path: destination,
    bytes: seed.snapshotBytes, exists: true, defaultDelete: false,
  })
  expect(plan.preserved).toContain('sessions')
  expect(plan.preserved).toContain('user-files')
  // Every item, including the external destination, is kept unless the caller names it.
  expect(await kept.manager.removeBundle('extra')).toMatchObject({ stage: 'remove' })
  expect(existsSync(seed.snapshot)).toBe(true)
  expect(existsSync(seed.foreign)).toBe(true)
  expect(existsSync(seed.noManifest)).toBe(true)
  expect(existsSync(seed.staging)).toBe(true)
  expect(existsSync(seed.notes)).toBe(true)
  expect(readProfileManifest('test', kept.dir).dsh?.profile?.bundles).toContain('core')

  // A separate fixture selects the external item explicitly.
  prepared = undefined
  const removed = await fixture('startup', false, undefined, {}, undefined, (profileDir) => {
    prepared = prepareHomeBackupCleanup(profileDir, destination)
  })
  const selectedSeed = prepared!
  const refused = await removed.manager.removeBundle('extra', { cleanup: ['foreign-snapshot'] })
  expect(refused).toMatchObject({ application: 'failed', stage: 'remove' })
  expect(existsSync(selectedSeed.snapshot)).toBe(true)
  const cleaned = await removed.manager.removeBundle('extra', { cleanup: ['backup-snapshots'] })
  expect(cleaned.application).not.toBe('failed')
  expect(existsSync(selectedSeed.snapshot)).toBe(false)
  expect(existsSync(selectedSeed.foreign)).toBe(true)
  expect(existsSync(selectedSeed.noManifest)).toBe(true)
  expect(existsSync(selectedSeed.staging)).toBe(true)
  expect(existsSync(selectedSeed.notes)).toBe(true)
  expect(existsSync(destination)).toBe(true)
  expect(readProfileManifest('test', removed.dir).dsh?.profile?.bundles).toContain('core')
})

it('withholds an external cleanup item whose destination is inside the Harness home', async () => {
  const pnpm = vi.spyOn(operations, 'runProfilePnpm').mockResolvedValue({
    exitCode: 0, output: '', truncated: false, logPath: join(tmpdir(), 'pnpm.log'),
  })
  onTestFinished(() => { pnpm.mockRestore() })
  let prepared: ReturnType<typeof prepareHomeBackupCleanup> | undefined
  const staged = await fixture('startup', false, undefined, {}, undefined, (profileDir) => {
    prepared = prepareHomeBackupCleanup(profileDir, join(dirname(dirname(profileDir)), 'internal-backups'))
  })
  expect(staged.manager.bundleUninstallPlan('extra').cleanup.some(item => item.id === 'backup-snapshots')).toBe(false)
  expect(await staged.manager.removeBundle('extra', { cleanup: ['backup-snapshots'] }))
    .toMatchObject({ application: 'failed', stage: 'remove' })
  expect(existsSync(prepared!.snapshot)).toBe(true)
})

it('resolves a selected home-backup destination from systemEnvironment with its default and configured paths', async () => {
  const externalRoot = mkdtempSync(join(tmpdir(), 'plugin-manager-external-env-'))
  onTestFinished(() => { rmSync(externalRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) })
  const userHome = join(externalRoot, 'user')
  mkdirSync(userHome, { recursive: true })
  await fixture('startup', false, undefined, {}, undefined, (profileDir) => {
    prepareHomeBackupCleanup(profileDir, undefined, { selected: true })
  }).then((staged) => {
    const home = dirname(dirname(staged.dir))
    staged.ctx.provide('systemEnvironment', {
      dshHome: () => home,
      homeDir: () => userHome,
      join: (...parts: string[]) => join(...parts),
      path: { resolve: (value: string) => resolve(value) },
    })
    const defaultDestination = join(userHome, 'dsh-backups')
    mkdirSync(defaultDestination, { recursive: true })
    const snapshotName = 'snapshot-2026-12-23T00-00-00-000Z'
    mkdirSync(join(defaultDestination, snapshotName), { recursive: true })
    const snapshotManifest = JSON.stringify({ format: 1, name: snapshotName, home })
    writeFileSync(join(defaultDestination, snapshotName, 'manifest.json'), snapshotManifest)
    writeFileSync(join(defaultDestination, snapshotName, 'data.txt'), 'abc')
    expect(staged.manager.bundleUninstallPlan('extra').cleanup.find(item => item.id === 'backup-snapshots')).toMatchObject({
      kind: 'external-destination', path: defaultDestination, exists: true,
      bytes: Buffer.byteLength(snapshotManifest) + 3, defaultDelete: false,
    })
    const configured = join(externalRoot, 'configured')
    mkdirSync(configured, { recursive: true })
    writeFileSync(join(staged.dir, 'cordis.patch.yml'), `${JSON.stringify([
      { id: 'managed', config: { destination: configured } },
      { id: 'missing-row', disabled: true },
    ])}\n`)
    expect(staged.manager.bundleUninstallPlan('extra').cleanup.find(item => item.id === 'backup-snapshots')).toMatchObject({
      kind: 'external-destination', path: configured, exists: false, bytes: 0,
    })
  })
})

it('rejects a cleanup declaration that reuses an internal cleanup id', async () => {
  const externalRoot = mkdtempSync(join(tmpdir(), 'plugin-manager-external-duplicate-'))
  onTestFinished(() => { rmSync(externalRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) })
  const staged = await fixture('startup', false, undefined, {}, undefined, (profileDir) => {
    prepareHomeBackupCleanup(profileDir, join(externalRoot, 'dsh-backups'))
    const pkgPath = join(profileDir, 'node_modules/extra/package.json')
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { dsh: { bundle: { cleanup?: unknown[] } } }
    pkg.dsh.bundle.cleanup = [{ id: 'backup-snapshots', path: 'cache/duplicate', kind: 'file', title: 'Duplicate' }]
    writeFileSync(pkgPath, JSON.stringify(pkg))
  })
  expect(() => staged.manager.bundleUninstallPlan('extra')).toThrow(/duplicate cleanup item id/)
})

it('validates dsh.bundle.requires declarations and cycles in listings and selection', async () => {
  const { manager, dir } = await fixture('startup', false, undefined, {}, undefined, (profileDir) => {
    localBundleDependencies(profileDir)
  })
  const cases: Array<[unknown, RegExp]> = [
    [['extra'], /requires itself/],
    [['core', 'core'], /repeats core/],
    [['../bad'], /invalid dsh\.bundle\.requires entry/],
    ['core', /not an array of package names/],
  ]
  for (const [requires, message] of cases) {
    setBundleRequires(dir, 'extra', requires)
    const listed = (await manager.listBundles({ names: ['extra'] }))[0]
    expect(listed?.error).toMatchObject({ code: 'bundle-requires' })
    expect(listed?.error?.diagnostic).toMatch(message)
    const selected = readProfileManifest('test', dir).dsh?.profile?.bundles
    const changed = await manager.setBundleEnabled('extra', true)
    expect(changed).toMatchObject({ changed: false, application: 'failed', error: { code: 'bundle-requires' } })
    expect(readProfileManifest('test', dir).dsh?.profile?.bundles).toEqual(selected)
  }
  setBundleRequires(dir, 'extra', undefined)
  addLocalBundle(dir, 'cycle-a', ['cycle-b'])
  addLocalBundle(dir, 'cycle-b', ['cycle-a'])
  const manifest = readProfileManifest('test', dir)
  manifest.dsh = { profile: { bundles: ['core', 'extra', 'cycle-a', 'cycle-b'] } }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  const cycle = (await manager.listBundles({ names: ['cycle-a'] }))[0]
  expect(cycle?.error).toMatchObject({ code: 'bundle-requires' })
  expect(cycle?.error?.diagnostic).toContain('cycle')
  expect(await manager.setBundleEnabled('cycle-a', true)).toMatchObject({
    changed: false, application: 'failed', error: { code: 'bundle-requires', diagnostic: expect.stringContaining('cycle') as string },
  })
})

it('reports missing, unselected, and incompatible requirements in listBundles', async () => {
  const { manager, dir } = await fixture('startup', false, undefined, {}, undefined, (profileDir) => {
    localBundleDependencies(profileDir)
    addLocalBundle(profileDir, 'dep')
  })
  setBundleRequires(dir, 'extra', ['missing-dep'])
  const missing = (await manager.listBundles({ names: ['extra'] }))[0]
  expect(missing?.error).toMatchObject({ code: 'bundle-requires' })
  expect(missing?.error?.diagnostic).toContain('missing-dep, which is not installed')

  setBundleRequires(dir, 'extra', ['dep'])
  const unselected = (await manager.listBundles({ names: ['extra'] }))[0]
  expect(unselected?.error).toMatchObject({ code: 'bundle-requires' })
  expect(unselected?.error?.diagnostic).toContain('dep, which is not selected')
  // Enabling the dependent selects the already-installed requirement before it.
  const enabled = await manager.setBundleEnabled('extra', true)
  expect(['applied', 'restart-required'], JSON.stringify(enabled)).toContain(enabled.application)
  const bundles = readProfileManifest('test', dir).dsh?.profile?.bundles ?? []
  expect(bundles.indexOf('dep')).toBeLessThan(bundles.indexOf('extra'))

  const depManifestPath = join(dir, 'node_modules/dep/package.json')
  const depManifest = JSON.parse(readFileSync(depManifestPath, 'utf8')) as Record<string, unknown>
  depManifest.peerDependencies = { '@deepseek-ai/dsh': '999.0.0' }
  writeFileSync(depManifestPath, JSON.stringify(depManifest))
  const incompatible = (await manager.listBundles({ names: ['extra'] }))[0]
  expect(incompatible?.error).toMatchObject({ code: 'bundle-requires' })
  expect(incompatible?.error?.diagnostic).toContain('incompatible')
})

it('installs a missing requirement closure from bundled tarballs, selects dependencies first, and copies their tarballs', async () => {
  const c = '@deepseek-ai/dsh-test-req-c'
  const a = '@deepseek-ai/dsh-test-req-a'
  const b = '@deepseek-ai/dsh-test-req-b'
  const staged = await fixture('startup', false, undefined, {}, undefined, (profileDir) => {
    localBundleDependencies(profileDir)
    const manifest = readProfileManifest('test', profileDir)
    manifest.dsh = { profile: { bundles: ['core'] } }
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify(manifest))
  })
  const anchor = stageBundledPluginRuntime(dirname(dirname(staged.dir)), [
    { name: c, version: '1.0.0' },
    { name: a, version: '1.0.0', requires: [c] },
    { name: b, version: '1.0.0', requires: [a] },
  ])
  const previous = staged.profile.installAnchor
  ;(staged.profile as { installAnchor: string }).installAnchor = anchor
  onTestFinished(() => { (staged.profile as { installAnchor: string }).installAnchor = previous })
  const listed = (await staged.manager.listBundles()).find(bundle => bundle.name === b)
  expect(listed?.installTarget?.spec).toMatch(/^file:/)
  const installed = await staged.manager.installBundle(listed!.installTarget!.spec)
  expect(['applied', 'restart-required'], JSON.stringify(installed)).toContain(installed.application)
  expect(installed).toMatchObject({ bundle: b, version: '1.0.0' })
  const manifest = readProfileManifest('test', staged.dir)
  expect(manifest.dependencies?.[c]).toMatch(/^file:\.\/plugin-packages\//)
  expect(manifest.dependencies?.[a]).toMatch(/^file:\.\/plugin-packages\//)
  expect(manifest.dependencies?.[b]).toMatch(/^file:\.\/plugin-packages\//)
  const bundles = manifest.dsh?.profile?.bundles ?? []
  expect(bundles.indexOf(c)).toBeLessThan(bundles.indexOf(a))
  expect(bundles.indexOf(a)).toBeLessThan(bundles.indexOf(b))
  for (const name of [a, b, c]) {
    expect(existsSync(join(staged.dir, 'node_modules', ...name.split('/'), 'package.json'))).toBe(true)
  }
}, 30_000)

it('restores package.json and lockfile and leaves selection unchanged when closure installation fails', async () => {
  const a = '@deepseek-ai/dsh-test-req-a'
  const b = '@deepseek-ai/dsh-test-req-b'
  const staged = await fixture('startup', false, undefined, {}, undefined, (profileDir) => {
    localBundleDependencies(profileDir)
    const manifest = readProfileManifest('test', profileDir)
    manifest.dsh = { profile: { bundles: ['core'] } }
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify(manifest))
    writeFileSync(join(profileDir, 'pnpm-lock.yaml'), 'original lockfile\n')
    // The first pnpm run installs B into the manifest; the second adds A and fails.
    mkdirSync(join(profileDir, 'node_modules', ...b.split('/')), { recursive: true })
    writeFileSync(join(profileDir, 'node_modules', ...b.split('/'), 'package.json'), JSON.stringify({
      name: b, version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml', requires: [a] } },
    }))
    writeFileSync(join(profileDir, 'node_modules', ...b.split('/'), 'cordis.patch.yml'), '[]\n')
  })
  const anchor = stageBundledPluginRuntime(dirname(dirname(staged.dir)), [
    { name: a, version: '1.0.0' },
    { name: b, version: '1.0.0', requires: [a] },
  ])
  const previous = staged.profile.installAnchor
  ;(staged.profile as { installAnchor: string }).installAnchor = anchor
  onTestFinished(() => { (staged.profile as { installAnchor: string }).installAnchor = previous })
  const before = readFileSync(join(staged.dir, 'package.json'), 'utf8')
  const lockBefore = readFileSync(join(staged.dir, 'pnpm-lock.yaml'), 'utf8')
  const run = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async (_context, args) => {
    const manifest = readProfileManifest('test', staged.dir)
    if (args[0] === 'add' && args.some(arg => arg.includes('dsh-test-req-b'))) {
      manifest.dependencies = { ...manifest.dependencies, [b]: '1.0.0' }
      writeFileSync(join(staged.dir, 'package.json'), JSON.stringify(manifest))
      return { exitCode: 0, output: 'installed B', truncated: false, logPath: join(tmpdir(), 'pnpm.log') }
    }
    manifest.dependencies = { ...manifest.dependencies, [a]: '1.0.0' }
    writeFileSync(join(staged.dir, 'package.json'), JSON.stringify(manifest))
    writeFileSync(join(staged.dir, 'pnpm-lock.yaml'), 'partial lockfile\n')
    return { exitCode: 42, output: 'ERR_PNPM_META_FETCH_FAIL  GET https://registry/a: ENOTFOUND', truncated: false, logPath: join(tmpdir(), 'pnpm.log') }
  })
  onTestFinished(() => { run.mockRestore() })
  const bundleSpec = (await staged.manager.listBundles({ names: [b] }))[0]?.installTarget?.spec
  const result = await staged.manager.installBundle(bundleSpec as string)
  expect(result).toMatchObject({ changed: false, application: 'failed', stage: 'install' })
  expect(readFileSync(join(staged.dir, 'package.json'), 'utf8')).toBe(before)
  expect(readFileSync(join(staged.dir, 'pnpm-lock.yaml'), 'utf8')).toBe(lockBefore)
  expect((await staged.manager.listBundles({ names: [b] }))[0]?.installed).toBe(false)
  // The failed dependency install is retried on the configured fallback registry before restoration.
  expect(run).toHaveBeenCalledTimes(3)
})

it('installs token-calculator with its FWK core requirement, reuses core, refuses core without cascade, and keeps core when removing token-calculator', async () => {
  const core = '@deepseek-ai/dsh-test-fwk-core-requirement'
  const token = '@deepseek-ai/dsh-test-token-calculator-bundle'
  const staged = await fixture('startup', false, undefined, {}, undefined, (profileDir) => {
    localBundleDependencies(profileDir)
    const manifest = readProfileManifest('test', profileDir)
    manifest.dsh = { profile: { bundles: ['core'] } }
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify(manifest))
  })
  const anchor = stageBundledPluginRuntime(dirname(dirname(staged.dir)), [
    { name: core, version: '1.0.0' },
    { name: token, version: '1.0.0', requires: [core] },
  ])
  const previous = staged.profile.installAnchor
  ;(staged.profile as { installAnchor: string }).installAnchor = anchor
  onTestFinished(() => { (staged.profile as { installAnchor: string }).installAnchor = previous })
  const listed = (await staged.manager.listBundles({ names: [token] }))[0]
  expect(listed).toMatchObject({ bundled: true, availability: 'missing', installed: false, enabled: false })
  expect(listed?.installTarget?.spec).toMatch(/^file:/)
  const installed = await staged.manager.installBundle(listed!.installTarget!.spec)
  expect(['applied', 'restart-required'], JSON.stringify(installed)).toContain(installed.application)
  expect(installed).toMatchObject({ bundle: token, version: '1.0.0' })
  let manifest = readProfileManifest('test', staged.dir)
  const coreSpec = manifest.dependencies?.[core]
  const tokenSpec = manifest.dependencies?.[token]
  expect(coreSpec).toMatch(/^file:\.\/plugin-packages\/.*fwk-core.*\.tgz$/)
  expect(tokenSpec).toMatch(/^file:\.\/plugin-packages\/.*token-calculator.*\.tgz$/)
  let bundles = manifest.dsh?.profile?.bundles ?? []
  expect(bundles.filter(name => name === core)).toHaveLength(1)
  expect(bundles.indexOf(core)).toBeLessThan(bundles.indexOf(token))
  for (const name of [core, token]) {
    expect(existsSync(join(staged.dir, 'node_modules', ...name.split('/'), 'package.json'))).toBe(true)
  }
  expect(existsSync(join(staged.dir, 'plugin-packages', (tokenSpec as string).slice('file:./plugin-packages/'.length)))).toBe(true)

  const plan = staged.manager.bundleUninstallPlan(token)
  expect(plan).toMatchObject({ dependents: [], dependencies: [core] })
  expect(plan.cleanup.map(item => item.id)).toEqual(['profile-tarball'])
  expect(plan.cleanup[0]).toMatchObject({ kind: 'profile-tarball', defaultDelete: false, exists: true })
  for (const shared of ['sessions', 'storages', 'workspace-records', 'workspace-dsh', 'user-files', 'llm-pi-ai-settings']) {
    expect(plan.preserved).toContain(shared)
  }
  expect(staged.manager.bundleUninstallPlan(core)).toMatchObject({ dependents: [token], dependencies: [] })

  expect(await staged.manager.setBundleEnabled(core, false)).toMatchObject({
    changed: false, application: 'failed', error: { code: 'required-by-bundle', dependents: [token] },
  })
  expect(readProfileManifest('test', staged.dir).dsh?.profile?.bundles).toEqual(bundles)
  const cascaded = await staged.manager.setBundleEnabled(core, false, { cascade: true })
  expect(['applied', 'restart-required'], JSON.stringify(cascaded)).toContain(cascaded.application)
  expect(cascaded).toMatchObject({ cascaded: [token] })
  expect(readProfileManifest('test', staged.dir).dsh?.profile?.bundles).toEqual(['core'])

  const reenabled = await staged.manager.setBundleEnabled(token, true)
  expect(['applied', 'restart-required'], JSON.stringify(reenabled)).toContain(reenabled.application)
  manifest = readProfileManifest('test', staged.dir)
  expect(manifest.dependencies?.[core]).toBe(coreSpec)
  expect(manifest.dependencies?.[token]).toBe(tokenSpec)
  bundles = manifest.dsh?.profile?.bundles ?? []
  expect(bundles.filter(name => name === core)).toHaveLength(1)
  expect(bundles.indexOf(core)).toBeLessThan(bundles.indexOf(token))

  expect(await staged.manager.removeBundle(core)).toMatchObject({
    changed: false, application: 'failed', error: { code: 'required-by-bundle', dependents: [token] },
  })
  const removedToken = await staged.manager.removeBundle(token)
  expect(removedToken.application).not.toBe('failed')
  const after = readProfileManifest('test', staged.dir)
  expect(after.dependencies?.[token]).toBeUndefined()
  expect(after.dependencies?.[core]).toBe(coreSpec)
  expect(after.dsh?.profile?.bundles).toEqual(['core', core])
  // The profile-owned token-calculator tarball stays until the person selects its cleanup item.
  expect(existsSync(join(staged.dir, 'plugin-packages', (tokenSpec as string).slice('file:./plugin-packages/'.length)))).toBe(true)
}, 45_000)

it('restores profile files when the required FWK core tarball is corrupt while installing token-calculator', async () => {
  const core = '@deepseek-ai/dsh-test-fwk-core-requirement'
  const token = '@deepseek-ai/dsh-test-token-calculator-bundle'
  const staged = await fixture('startup', false, undefined, {}, undefined, (profileDir) => {
    localBundleDependencies(profileDir)
    const manifest = readProfileManifest('test', profileDir)
    manifest.dsh = { profile: { bundles: ['core'] } }
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify(manifest))
  })
  const anchor = stageBundledPluginRuntime(dirname(dirname(staged.dir)), [
    { name: core, version: '1.0.0' },
    { name: token, version: '1.0.0', requires: [core] },
  ])
  const previous = staged.profile.installAnchor
  ;(staged.profile as { installAnchor: string }).installAnchor = anchor
  onTestFinished(() => { (staged.profile as { installAnchor: string }).installAnchor = previous })
  const before = readFileSync(join(staged.dir, 'package.json'), 'utf8')
  const lockPath = join(staged.dir, 'pnpm-lock.yaml')
  const lockBefore = existsSync(lockPath) ? readFileSync(lockPath, 'utf8') : undefined
  const coreTarball = join(dirname(anchor), 'plugin-packages', `${core.replace('@', '').replaceAll('/', '-')}-1.0.0.tgz`)
  expect(existsSync(coreTarball)).toBe(true)
  writeFileSync(coreTarball, 'corrupt fwk core tarball')
  const listed = (await staged.manager.listBundles({ names: [token] }))[0]
  expect(listed?.installTarget?.spec).toMatch(/token-calculator.*\.tgz$/)
  const result = await staged.manager.installBundle(listed!.installTarget!.spec)
  expect(result).toMatchObject({ changed: false, application: 'failed', stage: 'install' })
  expect(readFileSync(join(staged.dir, 'package.json'), 'utf8')).toBe(before)
  if (lockBefore === undefined) expect(existsSync(lockPath)).toBe(false)
  else expect(readFileSync(lockPath, 'utf8')).toBe(lockBefore)
  const after = (await staged.manager.listBundles({ names: [token] }))[0]
  expect(after).toMatchObject({ installed: false, enabled: false })
  expect(readProfileManifest('test', staged.dir).dependencies?.[token]).toBeUndefined()
  expect(readProfileManifest('test', staged.dir).dsh?.profile?.bundles).toEqual(['core'])
}, 45_000)

it('installs memory with FWK core, keeps its data by default, cleans only selected memory data, and restores a clean reinstall', async () => {
  const core = '@deepseek-ai/dsh-test-memory-fwk-core'
  const memory = '@deepseek-ai/dsh-uitstalie-memory-test'
  const staged = await fixture('startup', false, undefined, {}, undefined, (profileDir) => {
    localBundleDependencies(profileDir)
    const manifest = readProfileManifest('test', profileDir)
    manifest.dsh = { profile: { bundles: ['core'] } }
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify(manifest))
  })
  const cleanup = [{
    id: 'memory-data', path: 'memory', kind: 'directory',
    title: { en: 'Global memory store, archive, and migration records', zh: '全局记忆存储、归档与迁移记录' },
  }]
  const anchor = stageBundledPluginRuntime(dirname(dirname(staged.dir)), [
    { name: core, version: '1.0.0' },
    { name: memory, version: '1.0.0', requires: [core], cleanup },
  ])
  const previous = staged.profile.installAnchor
  ;(staged.profile as { installAnchor: string }).installAnchor = anchor
  onTestFinished(() => { (staged.profile as { installAnchor: string }).installAnchor = previous })
  const listed = (await staged.manager.listBundles({ names: [memory] }))[0]
  expect(listed).toMatchObject({ bundled: true, availability: 'missing', installed: false, enabled: false })
  expect(listed?.installTarget?.spec).toMatch(/^file:.*dsh-uitstalie-memory-test.*\.tgz$/)
  const installed = await staged.manager.installBundle(listed!.installTarget!.spec)
  expect(['applied', 'restart-required'], JSON.stringify(installed)).toContain(installed.application)
  expect(installed).toMatchObject({ bundle: memory, version: '1.0.0' })
  let manifest = readProfileManifest('test', staged.dir)
  const coreSpec = manifest.dependencies?.[core]
  const memorySpec = manifest.dependencies?.[memory]
  expect(coreSpec).toMatch(/^file:\.\/plugin-packages\/.*fwk-core.*\.tgz$/)
  expect(memorySpec).toMatch(/^file:\.\/plugin-packages\/.*memory.*\.tgz$/)
  let bundles = manifest.dsh?.profile?.bundles ?? []
  expect(bundles.filter(name => name === core)).toHaveLength(1)
  expect(bundles.filter(name => name === memory)).toHaveLength(1)
  expect(bundles.indexOf(core)).toBeLessThan(bundles.indexOf(memory))
  for (const name of [core, memory]) {
    expect(existsSync(join(staged.dir, 'node_modules', ...name.split('/'), 'package.json'))).toBe(true)
  }
  const memoryTarball = join(staged.dir, 'plugin-packages', (memorySpec as string).slice('file:./plugin-packages/'.length))
  expect(existsSync(memoryTarball)).toBe(true)

  const home = dirname(dirname(staged.dir))
  mkdirSync(join(home, 'memory', 'migration'), { recursive: true })
  writeFileSync(join(home, 'memory', 'GLOBAL.md'), 'keep me')
  writeFileSync(join(home, 'memory', 'GLOBAL.archive.md'), 'archived')
  writeFileSync(join(home, 'memory', 'migration', 'journal.json'), '{}')
  mkdirSync(join(home, 'sessions'), { recursive: true })
  writeFileSync(join(home, 'sessions', 'session.jsonl'), 'session')
  mkdirSync(join(home, 'workspaces'), { recursive: true })
  writeFileSync(join(home, 'workspaces', 'index.json'), '{}')
  mkdirSync(join(home, 'storages'), { recursive: true })
  writeFileSync(join(home, 'storages', 'value.json'), '{}')
  mkdirSync(join(home, '.dsh', 'rules'), { recursive: true })
  writeFileSync(join(home, '.dsh', 'rules', 'api.md'), 'rule')

  const plan = staged.manager.bundleUninstallPlan(memory)
  expect(plan).toMatchObject({ dependents: [], dependencies: [core] })
  expect(plan.cleanup.map(item => item.id).sort()).toEqual(['memory-data', 'profile-tarball'])
  expect(plan.cleanup.find(item => item.id === 'memory-data')).toMatchObject({
    kind: 'owned-data', targetKind: 'directory', path: join(home, 'memory'), exists: true, defaultDelete: false,
    label: { en: 'Global memory store, archive, and migration records', zh: '全局记忆存储、归档与迁移记录' },
  })
  expect(plan.cleanup.find(item => item.id === 'profile-tarball')).toMatchObject({
    kind: 'profile-tarball', targetKind: 'file', path: memoryTarball, exists: true, defaultDelete: false,
  })
  for (const shared of ['sessions', 'storages', 'workspace-records', 'workspace-dsh', 'user-files', 'llm-pi-ai-settings']) {
    expect(plan.preserved).toContain(shared)
  }
  for (const item of plan.cleanup) {
    expect(item.path).not.toContain(join(home, 'sessions'))
    expect(item.path).not.toContain(join(home, 'workspaces'))
    expect(item.path).not.toContain(join(home, 'storages'))
    expect(item.path).not.toContain(join(home, '.dsh'))
  }
  expect(staged.manager.bundleUninstallPlan(core)).toMatchObject({ dependents: [memory], dependencies: [] })
  expect(await staged.manager.setBundleEnabled(core, false)).toMatchObject({
    changed: false, application: 'failed', error: { code: 'required-by-bundle', dependents: [memory] },
  })
  expect(await staged.manager.removeBundle(core)).toMatchObject({
    changed: false, application: 'failed', error: { code: 'required-by-bundle', dependents: [memory] },
  })
  const cascaded = await staged.manager.setBundleEnabled(core, false, { cascade: true })
  expect(['applied', 'restart-required'], JSON.stringify(cascaded)).toContain(cascaded.application)
  expect(cascaded).toMatchObject({ cascaded: [memory] })
  expect(readProfileManifest('test', staged.dir).dsh?.profile?.bundles).toEqual(['core'])
  const reenabled = await staged.manager.setBundleEnabled(memory, true)
  expect(['applied', 'restart-required'], JSON.stringify(reenabled)).toContain(reenabled.application)
  bundles = readProfileManifest('test', staged.dir).dsh?.profile?.bundles ?? []
  expect(bundles.indexOf(core)).toBeLessThan(bundles.indexOf(memory))

  // Removing without selecting cleanup keeps the memory data, the shared data, and the tarball copy.
  const kept = await staged.manager.removeBundle(memory)
  expect(kept.application).not.toBe('failed')
  const afterKeep = readProfileManifest('test', staged.dir)
  expect(afterKeep.dependencies?.[memory]).toBeUndefined()
  expect(afterKeep.dependencies?.[core]).toBe(coreSpec)
  expect(afterKeep.dsh?.profile?.bundles).toEqual(['core', core])
  expect(readFileSync(join(home, 'memory', 'GLOBAL.md'), 'utf8')).toBe('keep me')
  expect(readFileSync(join(home, 'memory', 'migration', 'journal.json'), 'utf8')).toBe('{}')
  expect(readFileSync(join(home, 'sessions', 'session.jsonl'), 'utf8')).toBe('session')
  expect(readFileSync(join(home, 'workspaces', 'index.json'), 'utf8')).toBe('{}')
  expect(readFileSync(join(home, '.dsh', 'rules', 'api.md'), 'utf8')).toBe('rule')
  expect(existsSync(memoryTarball)).toBe(true)

  // Reinstalling reuses the installed core and the retained memory data.
  const again = (await staged.manager.listBundles({ names: [memory] }))[0]
  const reinstalledKept = await staged.manager.installBundle(again!.installTarget!.spec)
  expect(reinstalledKept.application).not.toBe('failed')
  expect(readFileSync(join(home, 'memory', 'GLOBAL.md'), 'utf8')).toBe('keep me')
  manifest = readProfileManifest('test', staged.dir)
  expect(manifest.dependencies?.[core]).toBe(coreSpec)
  expect((manifest.dsh?.profile?.bundles ?? []).filter(name => name === core)).toHaveLength(1)

  // A cleanup path escaping the Harness home is rejected and leaves the data in place.
  const installedManifest = join(staged.dir, 'node_modules', ...memory.split('/'), 'package.json')
  const installedPackage = JSON.parse(readFileSync(installedManifest, 'utf8')) as { dsh: { bundle: { cleanup: { path: string }[] } } }
  installedPackage.dsh.bundle.cleanup[0]!.path = '../outside-memory'
  writeFileSync(installedManifest, JSON.stringify(installedPackage))
  expect(() => staged.manager.bundleUninstallPlan(memory)).toThrow(/must be relative|escapes|outside/)
  expect(await staged.manager.removeBundle(memory, { cleanup: ['memory-data'] })).toMatchObject({ application: 'failed' })
  expect(existsSync(join(home, 'memory', 'GLOBAL.md'))).toBe(true)
  installedPackage.dsh.bundle.cleanup[0]!.path = 'memory'
  writeFileSync(installedManifest, JSON.stringify(installedPackage))

  // Selecting the owned data and tarball removes only those items; reinstall starts from a clean state.
  const cleaned = await staged.manager.removeBundle(memory, { cleanup: ['memory-data', 'profile-tarball'] })
  expect(cleaned.application).not.toBe('failed')
  expect(existsSync(join(home, 'memory'))).toBe(false)
  expect(existsSync(memoryTarball)).toBe(false)
  expect(readFileSync(join(home, 'sessions', 'session.jsonl'), 'utf8')).toBe('session')
  expect(readFileSync(join(home, 'workspaces', 'index.json'), 'utf8')).toBe('{}')
  expect(readFileSync(join(home, 'storages', 'value.json'), 'utf8')).toBe('{}')
  expect(readFileSync(join(home, '.dsh', 'rules', 'api.md'), 'utf8')).toBe('rule')
  const afterClean = readProfileManifest('test', staged.dir)
  expect(afterClean.dependencies?.[core]).toBe(coreSpec)
  expect(afterClean.dependencies?.[memory]).toBeUndefined()
  const fresh = (await staged.manager.listBundles({ names: [memory] }))[0]
  const reinstalledClean = await staged.manager.installBundle(fresh!.installTarget!.spec)
  expect(reinstalledClean.application).not.toBe('failed')
  expect(existsSync(join(home, 'memory'))).toBe(false)
  expect((readProfileManifest('test', staged.dir).dsh?.profile?.bundles ?? []).filter(name => name === core)).toHaveLength(1)
}, 90_000)

it('restores profile files when the required FWK core tarball is corrupt while installing memory', async () => {
  const core = '@deepseek-ai/dsh-test-memory-fwk-core'
  const memory = '@deepseek-ai/dsh-uitstalie-memory-test'
  const staged = await fixture('startup', false, undefined, {}, undefined, (profileDir) => {
    localBundleDependencies(profileDir)
    const manifest = readProfileManifest('test', profileDir)
    manifest.dsh = { profile: { bundles: ['core'] } }
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify(manifest))
  })
  const anchor = stageBundledPluginRuntime(dirname(dirname(staged.dir)), [
    { name: core, version: '1.0.0' },
    { name: memory, version: '1.0.0', requires: [core] },
  ])
  const previous = staged.profile.installAnchor
  ;(staged.profile as { installAnchor: string }).installAnchor = anchor
  onTestFinished(() => { (staged.profile as { installAnchor: string }).installAnchor = previous })
  const before = readFileSync(join(staged.dir, 'package.json'), 'utf8')
  const lockPath = join(staged.dir, 'pnpm-lock.yaml')
  const lockBefore = existsSync(lockPath) ? readFileSync(lockPath, 'utf8') : undefined
  const coreTarball = join(dirname(anchor), 'plugin-packages', `${core.replace('@', '').replaceAll('/', '-')}-1.0.0.tgz`)
  expect(existsSync(coreTarball)).toBe(true)
  writeFileSync(coreTarball, 'corrupt fwk core tarball')
  const listed = (await staged.manager.listBundles({ names: [memory] }))[0]
  expect(listed?.installTarget?.spec).toMatch(/dsh-uitstalie-memory-test.*\.tgz$/)
  const result = await staged.manager.installBundle(listed!.installTarget!.spec)
  expect(result).toMatchObject({ changed: false, application: 'failed', stage: 'install' })
  expect(readFileSync(join(staged.dir, 'package.json'), 'utf8')).toBe(before)
  if (lockBefore === undefined) expect(existsSync(lockPath)).toBe(false)
  else expect(readFileSync(lockPath, 'utf8')).toBe(lockBefore)
  const after = (await staged.manager.listBundles({ names: [memory] }))[0]
  expect(after).toMatchObject({ installed: false, enabled: false })
  const manifest = readProfileManifest('test', staged.dir)
  expect(manifest.dependencies?.[memory]).toBeUndefined()
  expect(manifest.dsh?.profile?.bundles).toEqual(['core'])
}, 45_000)

it('installs personality with FWK core, keeps and optionally cleans its own data, profile overrides, and tarball, and restores reinstall state', async () => {
  const core = '@deepseek-ai/dsh-test-personality-fwk-core'
  const personality = '@deepseek-ai/dsh-uitstalie-personality-test'
  const staged = await fixture('startup', false, undefined, {}, undefined, (profileDir) => {
    localBundleDependencies(profileDir)
    const manifest = readProfileManifest('test', profileDir)
    manifest.dsh = { profile: { bundles: ['core'] } }
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify(manifest))
  })
  const cleanup = [
    {
      id: 'personality-data', path: 'personality', kind: 'directory',
      title: {
        en: 'Global personality profile, output-style slots, writing rules, and legacy backup',
        zh: '全局人格档案、输出风格槽位、写作规则与旧版备份',
      },
    },
    {
      id: 'persona-cards', path: 'persona', kind: 'directory',
      title: { en: 'Role-play persona card files', zh: '角色扮演角色卡文件' },
    },
  ]
  const anchor = stageBundledPluginRuntime(dirname(dirname(staged.dir)), [
    { name: core, version: '1.0.0' },
    { name: personality, version: '1.0.0', requires: [core], cleanup },
  ])
  const previous = staged.profile.installAnchor
  ;(staged.profile as { installAnchor: string }).installAnchor = anchor
  onTestFinished(() => { (staged.profile as { installAnchor: string }).installAnchor = previous })
  const listed = (await staged.manager.listBundles({ names: [personality] }))[0]
  expect(listed).toMatchObject({ bundled: true, availability: 'missing', installed: false, enabled: false })
  expect(listed?.installTarget?.spec).toMatch(/^file:.*dsh-uitstalie-personality-test.*\.tgz$/)
  const installed = await staged.manager.installBundle(listed!.installTarget!.spec)
  expect(['applied', 'restart-required'], JSON.stringify(installed)).toContain(installed.application)
  expect(installed).toMatchObject({ bundle: personality, version: '1.0.0' })
  let manifest = readProfileManifest('test', staged.dir)
  const coreSpec = manifest.dependencies?.[core]
  const personalitySpec = manifest.dependencies?.[personality]
  expect(coreSpec).toMatch(/^file:\.\/plugin-packages\/.*fwk-core.*\.tgz$/)
  expect(personalitySpec).toMatch(/^file:\.\/plugin-packages\/.*personality.*\.tgz$/)
  let bundles = manifest.dsh?.profile?.bundles ?? []
  expect(bundles.filter(name => name === core)).toHaveLength(1)
  expect(bundles.filter(name => name === personality)).toHaveLength(1)
  expect(bundles.indexOf(core)).toBeLessThan(bundles.indexOf(personality))
  for (const name of [core, personality]) {
    expect(existsSync(join(staged.dir, 'node_modules', ...name.split('/'), 'package.json'))).toBe(true)
  }
  const personalityTarball = join(staged.dir, 'plugin-packages', (personalitySpec as string).slice('file:./plugin-packages/'.length))
  expect(existsSync(personalityTarball)).toBe(true)

  // Declare the bundle rows the package owns so the Host can match profile overrides for its own rows.
  const installedDir = join(staged.dir, 'node_modules', ...personality.split('/'))
  const declareRows = (): void => {
    writeFileSync(join(installedDir, 'cordis.patch.yml'), [
      '- insert:',
      '    - id: persona-card',
      "      name: '@deepseek-ai/dsh-test-persona-card'",
      '    - id: personality',
      "      name: '@deepseek-ai/dsh-test-personality'",
      '    - id: ui-personality',
      "      name: '@deepseek-ai/dsh-test-ui-personality'",
      '',
    ].join('\n'))
  }
  const clearRows = (): void => { writeFileSync(join(installedDir, 'cordis.patch.yml'), '[]\n') }
  const home = dirname(dirname(staged.dir))
  mkdirSync(join(home, 'personality', 'legacy'), { recursive: true })
  writeFileSync(join(home, 'personality', 'PERSONALITY.md'), 'profile')
  writeFileSync(join(home, 'personality', 'OUTPUT_STYLE.yaml'), 'version: 1\n')
  writeFileSync(join(home, 'personality', 'SUPERAGENT_OUTPUT_STYLE.yaml'), 'version: 1\n')
  writeFileSync(join(home, 'personality', 'WRITING_RULES.yaml'), 'version: 1\nrules: []\n')
  writeFileSync(join(home, 'personality', 'legacy', 'PERSONALITY.20260101T000000Z.md'), 'old')
  mkdirSync(join(home, 'persona'), { recursive: true })
  writeFileSync(join(home, 'persona', 'xiaojingyu.md'), '---\nschema: persona/v1\nname: 小鲸鱼\n---\n')
  mkdirSync(join(home, 'sessions'), { recursive: true })
  writeFileSync(join(home, 'sessions', 'session.jsonl'), 'session')
  mkdirSync(join(home, 'workspaces'), { recursive: true })
  writeFileSync(join(home, 'workspaces', 'index.json'), '{}')
  mkdirSync(join(home, 'storages'), { recursive: true })
  writeFileSync(join(home, 'storages', 'value.json'), '{}')
  mkdirSync(join(home, '.dsh', 'rules'), { recursive: true })
  writeFileSync(join(home, '.dsh', 'rules', 'api.md'), 'rule')
  mkdirSync(join(home, 'projects'), { recursive: true })
  writeFileSync(join(home, 'projects', 'README.md'), 'doc')
  mkdirSync(join(home, 'memory'), { recursive: true })
  writeFileSync(join(home, 'memory', 'GLOBAL.md'), 'memory')
  writeFileSync(join(home, 'user-file.txt'), 'user')
  writeFileSync(join(home, 'deployment-persona.md'), 'preset')

  const patchPath = join(staged.dir, 'cordis.patch.yml')
  writeFileSync(patchPath, [
    '- id: persona-card',
    '  config:',
    '    active: xiaojingyu',
    '    maxBytes: 2048',
    '- id: personality',
    '  disabled: false',
    '- id: managed',
    '  config:',
    '    service: unrelated',
    '',
  ].join('\n'))

  declareRows()
  const plan = staged.manager.bundleUninstallPlan(personality)
  expect(plan).toMatchObject({ dependents: [], dependencies: [core] })
  expect(plan.rows.map(row => row.rowId)).toEqual(['persona-card', 'personality', 'ui-personality'])
  expect(plan.cleanup.map(item => item.id).sort()).toEqual(['persona-cards', 'personality-data', 'profile-overrides', 'profile-tarball'])
  expect(plan.cleanup.find(item => item.id === 'personality-data')).toMatchObject({
    kind: 'owned-data', targetKind: 'directory', path: join(home, 'personality'), exists: true, defaultDelete: false,
    label: {
      en: 'Global personality profile, output-style slots, writing rules, and legacy backup',
      zh: '全局人格档案、输出风格槽位、写作规则与旧版备份',
    },
  })
  expect(plan.cleanup.find(item => item.id === 'persona-cards')).toMatchObject({
    kind: 'owned-data', targetKind: 'directory', path: join(home, 'persona'), exists: true, defaultDelete: false,
    label: { en: 'Role-play persona card files', zh: '角色扮演角色卡文件' },
  })
  expect(plan.cleanup.find(item => item.id === 'profile-overrides')).toMatchObject({
    kind: 'profile-overrides', targetKind: 'file', path: patchPath, exists: true, defaultDelete: false,
  })
  expect(plan.cleanup.find(item => item.id === 'profile-overrides')?.label).toContain('persona-card')
  expect(plan.cleanup.find(item => item.id === 'profile-tarball')).toMatchObject({
    kind: 'profile-tarball', targetKind: 'file', path: personalityTarball, exists: true, defaultDelete: false,
  })
  for (const shared of ['sessions', 'storages', 'workspace-records', 'workspace-dsh', 'user-files', 'llm-pi-ai-settings']) {
    expect(plan.preserved).toContain(shared)
  }
  for (const item of plan.cleanup) {
    expect(item.path).not.toContain(join(home, 'sessions'))
    expect(item.path).not.toContain(join(home, 'workspaces'))
    expect(item.path).not.toContain(join(home, 'storages'))
    expect(item.path).not.toContain(join(home, '.dsh'))
    expect(item.path).not.toContain(join(home, 'projects'))
    expect(item.path).not.toContain(join(home, 'memory'))
  }
  // Restore an empty patch while exercising enablement reloads; the rows are undeclared test modules.
  clearRows()
  expect(staged.manager.bundleUninstallPlan(core)).toMatchObject({ dependents: [personality], dependencies: [] })
  expect(await staged.manager.setBundleEnabled(core, false)).toMatchObject({
    changed: false, application: 'failed', error: { code: 'required-by-bundle', dependents: [personality] },
  })
  expect(await staged.manager.removeBundle(core)).toMatchObject({
    changed: false, application: 'failed', error: { code: 'required-by-bundle', dependents: [personality] },
  })
  const cascaded = await staged.manager.setBundleEnabled(core, false, { cascade: true })
  expect(['applied', 'restart-required'], JSON.stringify(cascaded)).toContain(cascaded.application)
  expect(cascaded).toMatchObject({ cascaded: [personality] })
  expect(readProfileManifest('test', staged.dir).dsh?.profile?.bundles).toEqual(['core'])
  const reenabled = await staged.manager.setBundleEnabled(personality, true)
  expect(['applied', 'restart-required'], JSON.stringify(reenabled)).toContain(reenabled.application)
  bundles = readProfileManifest('test', staged.dir).dsh?.profile?.bundles ?? []
  expect(bundles.indexOf(core)).toBeLessThan(bundles.indexOf(personality))
  // Declare the bundle rows again before removal so the plan can list them against the profile overrides.
  declareRows()

  // Removing without selecting cleanup keeps the personality data, persona cards, profile overrides, tarball, and shared data.
  const kept = await staged.manager.removeBundle(personality)
  expect(kept.application).not.toBe('failed')
  const afterKeep = readProfileManifest('test', staged.dir)
  expect(afterKeep.dependencies?.[personality]).toBeUndefined()
  expect(afterKeep.dependencies?.[core]).toBe(coreSpec)
  expect(afterKeep.dsh?.profile?.bundles).toEqual(['core', core])
  expect(readFileSync(join(home, 'personality', 'PERSONALITY.md'), 'utf8')).toBe('profile')
  expect(readFileSync(join(home, 'personality', 'WRITING_RULES.yaml'), 'utf8')).toBe('version: 1\nrules: []\n')
  expect(readFileSync(join(home, 'personality', 'legacy', 'PERSONALITY.20260101T000000Z.md'), 'utf8')).toBe('old')
  expect(readFileSync(join(home, 'persona', 'xiaojingyu.md'), 'utf8')).toContain('小鲸鱼')
  expect(readFileSync(patchPath, 'utf8')).toContain('persona-card')
  expect(existsSync(personalityTarball)).toBe(true)
  expect(readFileSync(join(home, 'sessions', 'session.jsonl'), 'utf8')).toBe('session')
  expect(readFileSync(join(home, 'memory', 'GLOBAL.md'), 'utf8')).toBe('memory')
  expect(readFileSync(join(home, 'projects', 'README.md'), 'utf8')).toBe('doc')
  expect(readFileSync(join(home, 'user-file.txt'), 'utf8')).toBe('user')
  expect(readFileSync(join(home, 'deployment-persona.md'), 'utf8')).toBe('preset')

  // Reinstalling reuses the installed core and the retained personality data.
  const again = (await staged.manager.listBundles({ names: [personality] }))[0]
  const reinstalledKept = await staged.manager.installBundle(again!.installTarget!.spec)
  expect(reinstalledKept.application).not.toBe('failed')
  expect(readFileSync(join(home, 'personality', 'PERSONALITY.md'), 'utf8')).toBe('profile')
  manifest = readProfileManifest('test', staged.dir)
  expect(manifest.dependencies?.[core]).toBe(coreSpec)
  expect((manifest.dsh?.profile?.bundles ?? []).filter(name => name === core)).toHaveLength(1)

  // A cleanup path escaping the Harness home is rejected and leaves the data in place.
  declareRows()
  const installedManifest = join(installedDir, 'package.json')
  const installedPackage = JSON.parse(readFileSync(installedManifest, 'utf8')) as {
    dsh: { bundle: { cleanup: { path: string }[] } }
  }
  installedPackage.dsh.bundle.cleanup[0]!.path = '../outside-personality'
  writeFileSync(installedManifest, JSON.stringify(installedPackage))
  expect(() => staged.manager.bundleUninstallPlan(personality)).toThrow(/must be relative|escapes|outside/)
  expect(await staged.manager.removeBundle(personality, { cleanup: ['personality-data'] })).toMatchObject({ application: 'failed' })
  expect(existsSync(join(home, 'personality', 'PERSONALITY.md'))).toBe(true)
  installedPackage.dsh.bundle.cleanup[0]!.path = 'personality'
  writeFileSync(installedManifest, JSON.stringify(installedPackage))

  // Selecting the owned data removes only the personality directory and persona cards; overrides, tarball, shared data, and core remain.
  const cleanedData = await staged.manager.removeBundle(personality, { cleanup: ['personality-data', 'persona-cards'] })
  expect(cleanedData.application).not.toBe('failed')
  expect(existsSync(join(home, 'personality'))).toBe(false)
  expect(existsSync(join(home, 'persona'))).toBe(false)
  expect(existsSync(personalityTarball)).toBe(true)
  expect(readFileSync(patchPath, 'utf8')).toContain('persona-card')
  expect(readFileSync(join(home, 'sessions', 'session.jsonl'), 'utf8')).toBe('session')
  expect(readFileSync(join(home, 'storages', 'value.json'), 'utf8')).toBe('{}')
  expect(readFileSync(join(home, '.dsh', 'rules', 'api.md'), 'utf8')).toBe('rule')
  expect(readFileSync(join(home, 'memory', 'GLOBAL.md'), 'utf8')).toBe('memory')
  expect(readFileSync(join(home, 'projects', 'README.md'), 'utf8')).toBe('doc')
  expect(readFileSync(join(home, 'user-file.txt'), 'utf8')).toBe('user')
  expect(readFileSync(join(home, 'deployment-persona.md'), 'utf8')).toBe('preset')
  let afterClean = readProfileManifest('test', staged.dir)
  expect(afterClean.dependencies?.[core]).toBe(coreSpec)
  expect(afterClean.dependencies?.[personality]).toBeUndefined()

  // Reinstalling after cleanup starts from a clean state with no personality data directory.
  const fresh = (await staged.manager.listBundles({ names: [personality] }))[0]
  const reinstalledClean = await staged.manager.installBundle(fresh!.installTarget!.spec)
  expect(reinstalledClean.application).not.toBe('failed')
  expect(existsSync(join(home, 'personality'))).toBe(false)
  expect(existsSync(join(home, 'persona'))).toBe(false)
  expect((readProfileManifest('test', staged.dir).dsh?.profile?.bundles ?? []).filter(name => name === core)).toHaveLength(1)

  // Selecting the profile overrides removes only the entries for the bundle's own rows and keeps the unrelated user override.
  declareRows()
  const cleanedOverrides = await staged.manager.removeBundle(personality, { cleanup: ['profile-overrides', 'profile-tarball'] })
  expect(cleanedOverrides.application).not.toBe('failed')
  expect(existsSync(personalityTarball)).toBe(false)
  const overrides = parse(readFileSync(patchPath, 'utf8')) as { id: string }[]
  expect(overrides.map(entry => entry.id)).toEqual(['managed'])
  expect(readFileSync(join(home, 'sessions', 'session.jsonl'), 'utf8')).toBe('session')
  afterClean = readProfileManifest('test', staged.dir)
  expect(afterClean.dependencies?.[core]).toBe(coreSpec)
  expect(afterClean.dependencies?.[personality]).toBeUndefined()
  expect((afterClean.dsh?.profile?.bundles ?? []).filter(name => name === core)).toHaveLength(1)
}, 90_000)

it('restores profile files when the required FWK core tarball is corrupt while installing personality', async () => {
  const core = '@deepseek-ai/dsh-test-personality-fwk-core'
  const personality = '@deepseek-ai/dsh-uitstalie-personality-test'
  const staged = await fixture('startup', false, undefined, {}, undefined, (profileDir) => {
    localBundleDependencies(profileDir)
    const manifest = readProfileManifest('test', profileDir)
    manifest.dsh = { profile: { bundles: ['core'] } }
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify(manifest))
  })
  const anchor = stageBundledPluginRuntime(dirname(dirname(staged.dir)), [
    { name: core, version: '1.0.0' },
    { name: personality, version: '1.0.0', requires: [core] },
  ])
  const previous = staged.profile.installAnchor
  ;(staged.profile as { installAnchor: string }).installAnchor = anchor
  onTestFinished(() => { (staged.profile as { installAnchor: string }).installAnchor = previous })
  const before = readFileSync(join(staged.dir, 'package.json'), 'utf8')
  const lockPath = join(staged.dir, 'pnpm-lock.yaml')
  const lockBefore = existsSync(lockPath) ? readFileSync(lockPath, 'utf8') : undefined
  const coreTarball = join(dirname(anchor), 'plugin-packages', `${core.replace('@', '').replaceAll('/', '-')}-1.0.0.tgz`)
  expect(existsSync(coreTarball)).toBe(true)
  writeFileSync(coreTarball, 'corrupt fwk core tarball')
  const listed = (await staged.manager.listBundles({ names: [personality] }))[0]
  expect(listed?.installTarget?.spec).toMatch(/dsh-uitstalie-personality-test.*\.tgz$/)
  const result = await staged.manager.installBundle(listed!.installTarget!.spec)
  expect(result).toMatchObject({ changed: false, application: 'failed', stage: 'install' })
  expect(readFileSync(join(staged.dir, 'package.json'), 'utf8')).toBe(before)
  if (lockBefore === undefined) expect(existsSync(lockPath)).toBe(false)
  else expect(readFileSync(lockPath, 'utf8')).toBe(lockBefore)
  const after = (await staged.manager.listBundles({ names: [personality] }))[0]
  expect(after).toMatchObject({ installed: false, enabled: false })
  const manifest = readProfileManifest('test', staged.dir)
  expect(manifest.dependencies?.[personality]).toBeUndefined()
  expect(manifest.dsh?.profile?.bundles).toEqual(['core'])
}, 45_000)

it('installs a missing link requirement when enabling, and refuses or cascades disable and remove', async () => {
  const official = '@deepseek-ai/dsh-test-link-requirement'
  Array.prototype.push.call(OFFICIAL_ON_DEMAND_CATALOG, { ...OFFICIAL_ON_DEMAND_CATALOG[0]!, packageName: official })
  onTestFinished(() => { Array.prototype.pop.call(OFFICIAL_ON_DEMAND_CATALOG) })
  const { manager, dir } = await fixture('live', false, undefined, {}, undefined, (profileDir) => {
    localBundleDependencies(profileDir)
    const home = dirname(dirname(profileDir))
    const workspace = join(home, 'packages', 'official', 'connector')
    mkdirSync(workspace, { recursive: true })
    writeFileSync(join(workspace, 'package.json'), JSON.stringify({
      name: official, version: getDshRuntimeVersion(), main: './index.js',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    }))
    writeFileSync(join(workspace, 'index.js'), 'export const apply = () => {}\n')
    writeFileSync(join(workspace, 'cordis.patch.yml'), '[]\n')
    setBundleRequires(profileDir, 'extra', [official])
    const manifest = readProfileManifest('test', profileDir)
    manifest.dsh = { profile: { bundles: ['core'] } }
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify(manifest))
  }, true)
  const listed = (await manager.listBundles({ names: ['extra'] }))[0]
  expect(listed?.error).toMatchObject({ code: 'bundle-requires' })
  expect(listed?.error?.diagnostic).toContain(official)
  const enabled = await manager.setBundleEnabled('extra', true)
  expect(enabled, JSON.stringify(enabled)).toMatchObject({ application: 'applied' })
  const manifest = readProfileManifest('test', dir)
  expect(manifest.dependencies?.[official]).toMatch(/^link:/)
  const bundles = manifest.dsh?.profile?.bundles ?? []
  expect(bundles.indexOf(official)).toBeLessThan(bundles.indexOf('extra'))
  // Disabling the required bundle is refused until its dependent is disabled or cascaded.
  expect(await manager.setBundleEnabled(official, false)).toMatchObject({
    changed: false, application: 'failed', error: { code: 'required-by-bundle', dependents: ['extra'] },
  })
  expect(readProfileManifest('test', dir).dsh?.profile?.bundles).toEqual(bundles)
  const cascaded = await manager.setBundleEnabled(official, false, { cascade: true })
  expect(cascaded, JSON.stringify(cascaded)).toMatchObject({ application: 'applied', cascaded: ['extra'] })
  expect(readProfileManifest('test', dir).dsh?.profile?.bundles).toEqual(['core'])
  // After the dependent is disabled, the requirement can be disabled normally.
  expect((await manager.setBundleEnabled('extra', true)).application).toBe('applied')
  expect((await manager.setBundleEnabled('extra', false)).application).toBe('applied')
  expect((await manager.setBundleEnabled(official, false)).application).toBe('applied')
  // Removing the requirement is refused with the dependent list; cascade removes dependents first.
  expect((await manager.setBundleEnabled('extra', true)).application).toBe('applied')
  const plan = manager.bundleUninstallPlan(official)
  expect(plan).toMatchObject({ dependents: ['extra'], dependencies: [] })
  expect(manager.bundleUninstallPlan('extra')).toMatchObject({ dependents: [], dependencies: [official] })
  expect(await manager.removeBundle(official)).toMatchObject({
    application: 'failed', error: { code: 'required-by-bundle', dependents: ['extra'] },
  })
  expect(readProfileManifest('test', dir).dependencies?.[official]).toBeDefined()
  const removed = await manager.removeBundle(official, { cascade: true })
  expect(removed, JSON.stringify(removed)).toMatchObject({ application: 'applied', cascaded: ['extra'] })
  const after = readProfileManifest('test', dir)
  expect(after.dependencies?.[official]).toBeUndefined()
  expect(after.dependencies?.extra).toBeUndefined()
  expect(after.dsh?.profile?.bundles).toEqual(['core'])
}, 30_000)

it('offers the self-developed bundled plugin locally, installs its tarball into the profile, removes it, and reinstalls it', async () => {
  const name = '@deepseek-ai/dsh-test-bundled-fixture'
  const staged = await fixture('startup', false, undefined, {}, undefined, (profileDir) => {
    const home = dirname(dirname(profileDir))
    const packageDir = join(home, 'runtime/node_modules/@deepseek-ai/dsh')
    const owned = join(packageDir, 'plugin-packages')
    mkdirSync(owned, { recursive: true })
    writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: '1.0.0' }))
    const source = join(home, 'bundle-source')
    mkdirSync(join(source, 'package'), { recursive: true })
    writeFileSync(join(source, 'package/package.json'), JSON.stringify({
      name, version: '1.0.0',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    }))
    writeFileSync(join(source, 'package/cordis.patch.yml'), '[]\n')
    const file = 'dsh-uitstalie-models-1.0.0.tgz'
    execFileSync('tar', ['-czf', join(owned, file), '-C', source, 'package'])
    const body = readFileSync(join(owned, file))
    writeFileSync(join(owned, 'bundled-plugins.json'), JSON.stringify({
      schemaVersion: 1,
      plugins: [{
        name, version: '1.0.0', file,
        bytes: body.byteLength, integrity: `sha512-${createHash('sha512').update(body).digest('base64')}`,
        meta: { title: { en: 'FWK models' }, description: { en: 'Catalog' }, icon: 'data:image/svg+xml;base64,PHN2Zy8+' },
      }],
    }))
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify({
      ...readProfileManifest('test', profileDir),
      dsh: { profile: { bundles: ['core'] } },
    }))
    localBundleDependencies(profileDir)
  })
  const packageDir = join(dirname(dirname(staged.dir)), 'runtime/node_modules/@deepseek-ai/dsh')
  const previous = staged.profile.installAnchor
  ;(staged.profile as { installAnchor: string }).installAnchor = join(packageDir, 'package.json')
  onTestFinished(() => { (staged.profile as { installAnchor: string }).installAnchor = previous })
  const listed = (await staged.manager.listBundles()).find(bundle => bundle.name === name)
  expect(listed).toMatchObject({
    bundled: true, availability: 'missing', installed: false, enabled: false,
    installTarget: { version: '1.0.0' },
    meta: { title: { en: 'FWK models' } },
  })
  expect(listed?.installTarget?.spec).toMatch(/^file:.*dsh-uitstalie-models-1\.0\.0\.tgz$/)
  const installed = await staged.manager.installBundle(listed!.installTarget!.spec)
  expect(installed).toMatchObject({ stage: 'enable', bundle: name, version: '1.0.0' })
  expect(installed.application).not.toBe('failed')
  const manifest = readProfileManifest('test', staged.dir)
  expect(manifest.dependencies?.[name]).toBe('file:./plugin-packages/dsh-uitstalie-models-1.0.0.tgz')
  expect(manifest.dsh?.profile?.bundles).toContain(name)
  expect(existsSync(join(staged.dir, 'node_modules', ...name.split('/'), 'package.json'))).toBe(true)
  expect(existsSync(join(staged.dir, 'plugin-packages/dsh-uitstalie-models-1.0.0.tgz'))).toBe(true)

  const plan = staged.manager.bundleUninstallPlan(name)
  expect(plan.cleanup.map(item => item.id)).toEqual(['profile-tarball'])
  expect(plan.preserved).toContain('workspace-dsh')
  expect(plan.preserved).toContain('user-files')
  expect(plan.cleanup.find(item => item.id === 'profile-tarball')).toMatchObject({ defaultDelete: false, exists: true })
  const removed = await staged.manager.removeBundle(name)
  expect(removed.application).not.toBe('failed')
  expect(readProfileManifest('test', staged.dir).dependencies?.[name]).toBeUndefined()
  expect(readProfileManifest('test', staged.dir).dsh?.profile?.bundles).not.toContain(name)
  expect(existsSync(join(staged.dir, 'plugin-packages/dsh-uitstalie-models-1.0.0.tgz'))).toBe(true)

  const catalog = (await staged.manager.listBundles({ names: [name] }))[0]
  expect(catalog).toMatchObject({ bundled: true, availability: 'missing', installed: false })
  const reinstalled = await staged.manager.installBundle(catalog!.installTarget!.spec)
  expect(reinstalled.application).not.toBe('failed')
  expect(readProfileManifest('test', staged.dir).dsh?.profile?.bundles).toContain(name)
  const cleaned = await staged.manager.removeBundle(name, { cleanup: ['profile-tarball'] })
  expect(cleaned.application).not.toBe('failed')
  expect(existsSync(join(staged.dir, 'plugin-packages/dsh-uitstalie-models-1.0.0.tgz'))).toBe(false)
}, 30_000)

it('installs writing-lint without core or personality, keeps its tarball and shared data by default, and removes or reinstalls it without affecting other bundles', async () => {
  const writing = '@deepseek-ai/dsh-uitstalie-writing-lint-test'
  const staged = await fixture('startup', false, undefined, {}, undefined, (profileDir) => {
    localBundleDependencies(profileDir)
    const manifest = readProfileManifest('test', profileDir)
    manifest.dsh = { profile: { bundles: ['core'] } }
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify(manifest))
  })
  const anchor = stageBundledPluginRuntime(dirname(dirname(staged.dir)), [
    { name: writing, version: '1.0.0' },
  ])
  const previous = staged.profile.installAnchor
  ;(staged.profile as { installAnchor: string }).installAnchor = anchor
  onTestFinished(() => { (staged.profile as { installAnchor: string }).installAnchor = previous })

  const beforeCore = readProfileManifest('test', staged.dir).dependencies?.core
  expect(beforeCore).toBeDefined()
  const listed = (await staged.manager.listBundles({ names: [writing] }))[0]
  expect(listed).toMatchObject({ bundled: true, availability: 'missing', installed: false, enabled: false })
  expect(listed?.installTarget?.spec).toMatch(/^file:.*writing-lint-test.*\.tgz$/)

  const installed = await staged.manager.installBundle(listed!.installTarget!.spec)
  expect(['applied', 'restart-required'], JSON.stringify(installed)).toContain(installed.application)
  expect(installed).toMatchObject({ bundle: writing, version: '1.0.0' })
  const manifest = readProfileManifest('test', staged.dir)
  expect(manifest.dependencies?.[writing]).toMatch(/^file:\.\/plugin-packages\/.*writing-lint-test.*\.tgz$/)
  expect(manifest.dependencies?.core).toBe(beforeCore)
  expect(manifest.dependencies?.['@deepseek-ai/dsh-uitstalie-fwk-core']).toBeUndefined()
  expect(manifest.dependencies?.['@deepseek-ai/dsh-uitstalie-personality']).toBeUndefined()
  expect((manifest.dsh?.profile?.bundles ?? []).filter(name => name === writing)).toHaveLength(1)
  expect(manifest.dsh?.profile?.bundles).toContain('core')
  const tarball = join(staged.dir, 'plugin-packages', (manifest.dependencies?.[writing] as string).slice('file:./plugin-packages/'.length))
  expect(existsSync(tarball)).toBe(true)

  const home = dirname(dirname(staged.dir))
  mkdirSync(join(home, 'personality'), { recursive: true })
  writeFileSync(join(home, 'personality', 'WRITING_RULES.yaml'), 'version: 1\nrules: []\n')
  writeFileSync(join(home, 'personality', 'PERSONALITY.md'), 'profile')
  mkdirSync(join(home, 'sessions'), { recursive: true })
  writeFileSync(join(home, 'sessions', 'session.jsonl'), 'session')
  mkdirSync(join(home, 'workspaces'), { recursive: true })
  writeFileSync(join(home, 'workspaces', 'index.json'), '{}')
  mkdirSync(join(home, 'storages'), { recursive: true })
  writeFileSync(join(home, 'storages', 'value.json'), '{}')
  mkdirSync(join(home, '.dsh', 'rules'), { recursive: true })
  writeFileSync(join(home, '.dsh', 'rules', 'api.md'), 'rule')
  mkdirSync(join(home, 'memory'), { recursive: true })
  writeFileSync(join(home, 'memory', 'GLOBAL.md'), 'memory')
  mkdirSync(join(home, 'projects'), { recursive: true })
  writeFileSync(join(home, 'projects', 'README.md'), 'doc')
  writeFileSync(join(home, 'user-file.txt'), 'user')

  const plan = staged.manager.bundleUninstallPlan(writing)
  expect(plan).toMatchObject({ dependents: [], dependencies: [] })
  expect(plan.cleanup.map(item => item.id)).toEqual(['profile-tarball'])
  expect(plan.cleanup[0]).toMatchObject({ kind: 'profile-tarball', targetKind: 'file', path: tarball, exists: true, defaultDelete: false })
  for (const shared of ['sessions', 'storages', 'workspace-records', 'workspace-dsh', 'user-files', 'llm-pi-ai-settings']) {
    expect(plan.preserved).toContain(shared)
  }
  for (const item of plan.cleanup) {
    expect(item.path).not.toContain(join(home, 'personality'))
    expect(item.path).not.toContain(join(home, 'sessions'))
    expect(item.path).not.toContain(join(home, 'workspaces'))
    expect(item.path).not.toContain(join(home, 'storages'))
    expect(item.path).not.toContain(join(home, '.dsh'))
    expect(item.path).not.toContain(join(home, 'memory'))
    expect(item.path).not.toContain(join(home, 'projects'))
  }

  const disabled = await staged.manager.setBundleEnabled(writing, false)
  expect(['applied', 'restart-required'], JSON.stringify(disabled)).toContain(disabled.application)
  expect(readProfileManifest('test', staged.dir).dsh?.profile?.bundles).not.toContain(writing)
  expect(readProfileManifest('test', staged.dir).dsh?.profile?.bundles).toContain('core')
  expect(readProfileManifest('test', staged.dir).dependencies?.core).toBe(beforeCore)
  const reenabled = await staged.manager.setBundleEnabled(writing, true)
  expect(['applied', 'restart-required'], JSON.stringify(reenabled)).toContain(reenabled.application)
  expect(readProfileManifest('test', staged.dir).dsh?.profile?.bundles).toContain(writing)

  const removed = await staged.manager.removeBundle(writing)
  expect(removed.application).not.toBe('failed')
  const afterKeep = readProfileManifest('test', staged.dir)
  expect(afterKeep.dependencies?.[writing]).toBeUndefined()
  expect(afterKeep.dependencies?.core).toBe(beforeCore)
  expect(afterKeep.dsh?.profile?.bundles).toContain('core')
  expect(afterKeep.dsh?.profile?.bundles).not.toContain(writing)
  expect(existsSync(tarball)).toBe(true)
  expect(readFileSync(join(home, 'personality', 'WRITING_RULES.yaml'), 'utf8')).toBe('version: 1\nrules: []\n')
  expect(readFileSync(join(home, 'sessions', 'session.jsonl'), 'utf8')).toBe('session')
  expect(readFileSync(join(home, 'memory', 'GLOBAL.md'), 'utf8')).toBe('memory')
  expect(readFileSync(join(home, 'user-file.txt'), 'utf8')).toBe('user')

  const again = (await staged.manager.listBundles({ names: [writing] }))[0]
  expect(await staged.manager.installBundle(again!.installTarget!.spec)).toMatchObject({ bundle: writing, version: '1.0.0' })
  expect(readProfileManifest('test', staged.dir).dsh?.profile?.bundles).toContain(writing)
  const cleaned = await staged.manager.removeBundle(writing, { cleanup: ['profile-tarball'] })
  expect(cleaned.application).not.toBe('failed')
  expect(existsSync(tarball)).toBe(false)
  expect(existsSync(join(home, 'personality', 'WRITING_RULES.yaml'))).toBe(true)
  expect(readFileSync(join(home, 'sessions', 'session.jsonl'), 'utf8')).toBe('session')
  expect(readProfileManifest('test', staged.dir).dependencies?.core).toBe(beforeCore)
  expect(readProfileManifest('test', staged.dir).dsh?.profile?.bundles).toContain('core')
}, 60_000)
