/** Pack the unsigned Desktop runtime in a private workspace, separate from npm releases. */

import { execFileSync } from 'node:child_process'
import { cpSync, globSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  readClientBuildRecord,
  repositoryClientBuildEnvironment,
  resolveClientBuildEnvironment,
} from '../../../scripts/client-build-environment.ts'
import { pnpmInvocation } from '../../../scripts/pnpm-invocation.ts'
import { desktopTargetPlatform, resolveDesktopBuildTarget } from './desktop-build-paths.mjs'
import { selectDesktopPackageClosure } from './prepare-package-set.ts'

interface LocalPackage {
  directory: string
  manifest: Record<string, unknown> & { name: string; version: string }
}

function stagePayload(source: LocalPackage, destination: string): void {
  const { directory, manifest } = source
  if (!Array.isArray(manifest.files) || !manifest.files.length) {
    throw new Error(`desktop local pack: ${manifest.name} needs an explicit files list`)
  }
  // Copy only declared payload roots. pnpm applies the package globs and ignore files inside them.
  const roots = new Set<string>()
  for (const pattern of manifest.files) {
    if (typeof pattern !== 'string') throw new Error(`desktop local pack: invalid files in ${manifest.name}`)
    if (pattern.startsWith('!')) continue
    const [first] = pattern.split('/')
    if (!first || !/^[a-zA-Z0-9_.-]+$/u.test(first) || first === '.' || first === '..' || first === 'node_modules') {
      throw new Error(`desktop local pack: unsupported payload root ${pattern} in ${manifest.name}`)
    }
    roots.add(first)
  }
  for (const file of readdirSync(directory)) {
    if (!roots.has(file) && !/^(?:(?:readme|licen[cs]e|copying)(?:\..*)?|\.(?:npm|git)ignore)$/iu.test(file)) continue
    cpSync(join(directory, file), join(destination, file), {
      recursive: true, filter: path => basename(path) !== 'node_modules' && basename(path) !== '.git',
    })
  }
}

/**
 * Stage only runtime inputs as private packages. Other manifests supply versions for workspace ranges.
 * @param root - Source checkout.
 * @param stage - Empty temporary directory owned by this build.
 * @param target - Installer platform and architecture.
 * @returns Names of packages the packer must produce.
 */
export function stageLocalPackages(root: string, stage: string, target: ReturnType<typeof desktopTargetPlatform>): Set<string> {
  const patterns = ['packages/*/*', 'apps/*', 'vendor/*', 'vendor/im/*', 'native/system/packages/*']
  const packages = new Map<string, LocalPackage>()
  for (const path of globSync(patterns.map(pattern => `${pattern}/package.json`), { cwd: root })) {
    const manifest = JSON.parse(readFileSync(join(root, path), 'utf8')) as LocalPackage['manifest']
    if (!manifest.name || !manifest.version || packages.has(manifest.name)) {
      throw new Error(`desktop local pack: missing or duplicate package identity at ${path}`)
    }
    packages.set(manifest.name, { directory: dirname(join(root, path)), manifest })
  }
  // Native platform binaries are installed by the runtime preparer, not from the host checkout.
  const available = new Map([...packages].filter(([, entry]) => dirname(entry.directory) !== join(root, 'native/system/packages')
    || basename(entry.directory) === 'entry'))
  const selected = new Set(selectDesktopPackageClosure(available, target).map(entry => entry.manifest.name))
  writeFileSync(join(stage, 'package.json'), JSON.stringify({ private: true }))
  writeFileSync(join(stage, 'pnpm-workspace.yaml'), 'packages: ["runtime/*", "versions/*"]\n')
  let index = 0
  for (const entry of packages.values()) {
    const { name, version } = entry.manifest
    const include = selected.has(name)
    const directory = join(stage, include ? 'runtime' : 'versions', String(index++))
    mkdirSync(directory, { recursive: true })
    if (include) stagePayload(entry, directory)
    const local = include ? { ...entry.manifest, private: true, publishConfig: undefined } : { name, version, private: true }
    writeFileSync(join(directory, 'package.json'), JSON.stringify(local))
  }
  return selected
}

function main(): void {
  const { values } = parseArgs({
    options: { out: { type: 'string' }, concurrency: { type: 'string', default: '1' } },
    allowPositionals: false,
  })
  if (!values.out) throw new Error('desktop local pack: missing --out')
  const workers = Number(values.concurrency)
  if (!Number.isSafeInteger(workers) || workers < 1 || String(workers) !== values.concurrency) {
    throw new Error('desktop local pack: --concurrency must be a positive integer')
  }
  const root = process.cwd()
  readClientBuildRecord(root, resolveClientBuildEnvironment(repositoryClientBuildEnvironment(root), 'local'))
  execFileSync(process.execPath, ['../../scripts/verify-entry-lib.mjs'], { cwd: join(root, 'native/system/packages/entry'), stdio: 'inherit' })
  const destination = resolve(root, values.out)
  const stage = mkdtempSync(join(tmpdir(), 'dsh-desktop-pack-'))
  try {
    const selected = stageLocalPackages(root, stage, desktopTargetPlatform(resolveDesktopBuildTarget()))
    const invocation = pnpmInvocation([
      'pack', '--recursive', '--filter=./runtime/*', '--ignore-scripts',
      `--workspace-concurrency=${workers}`, '--pack-destination', destination,
    ])
    execFileSync(invocation.command, invocation.args, { cwd: stage, stdio: 'inherit' })
    const files = readdirSync(destination).filter(file => file.endsWith('.tgz'))
    if (files.length !== selected.size) throw new Error(`desktop local pack: expected ${selected.size} archives, got ${files.length}`)
    console.log(`desktop local pack: ${files.length} private runtime packages in ${destination}`)
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

if (import.meta.main) main()
