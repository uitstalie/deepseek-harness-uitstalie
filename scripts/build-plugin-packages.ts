/**
 * Stage the self-developed built-in plugin tarballs carried by the `@deepseek-ai/dsh` package.
 *
 * Each bundle package declares its internal workspace packages as bundled dependencies, so one
 * tarball carries the complete offline install. This step packs every bundle with pnpm and writes
 * `plugin-packages/bundled-plugins.json` with `name`, `version`, `file`, `bytes`, `integrity`, and
 * embedded display metadata records. The tarballs live beside `@deepseek-ai/dsh` package files,
 * outside `dependencies`, so the plugin manager treats them as removable profile installs.
 *
 * @module scripts/build-plugin-packages
 */

import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pnpmInvocation } from './pnpm-invocation.ts'
import { runConcurrent } from './release/process.ts'
import { tarballFiles } from './release/tarball.ts'
import { SHIPPED_LOCALE_IDS } from './shipped-locales.ts'

const ROOT = resolve(import.meta.dirname, '..')
const OUTPUT_DIR = 'apps/cli/plugin-packages'

interface BundleSpec {
  readonly dir: string
  readonly name: string
  readonly dependencies: readonly string[]
}

/** Every self-developed built-in bundle carried by the DSH source build. */
export const PLUGIN_BUNDLES: readonly BundleSpec[] = [
  {
    dir: 'packages/uitstalie/models',
    name: '@deepseek-ai/dsh-uitstalie-models',
    dependencies: [
      '@deepseek-ai/dsh-models-dev',
      '@deepseek-ai/dsh-llm-plus',
      '@deepseek-ai/dsh-client-ui-models-dev',
    ],
  },
  {
    dir: 'packages/uitstalie/fwk-core',
    name: '@deepseek-ai/dsh-uitstalie-fwk-core',
    dependencies: [
      '@deepseek-ai/dsh-dafeiyu',
      '@deepseek-ai/dsh-doctor',
      '@deepseek-ai/dsh-refresh',
      '@deepseek-ai/dsh-refresh-core',
      '@deepseek-ai/dsh-client-ui-dafeiyu',
      '@deepseek-ai/dsh-system-environment',
      '@deepseek-ai/dsh-store-atom',
      '@deepseek-ai/dsh-tool-dsh-store',
      '@deepseek-ai/dsh-workspace-file',
      '@deepseek-ai/dsh-client-ui-tool-dsh-store',
      '@deepseek-ai/dsh-agent-instructions-plus',
    ],
  },
  {
    dir: 'packages/uitstalie/token-calculator-bundle',
    name: '@deepseek-ai/dsh-uitstalie-token-calculator',
    dependencies: [
      '@deepseek-ai/dsh-token-calculator',
    ],
  },
  {
    dir: 'packages/uitstalie/home-backup-bundle',
    name: '@deepseek-ai/dsh-uitstalie-home-backup',
    dependencies: [
      '@deepseek-ai/dsh-home-backup',
    ],
  },
  {
    dir: 'packages/uitstalie/memory-bundle',
    name: '@deepseek-ai/dsh-uitstalie-memory',
    dependencies: [
      '@deepseek-ai/dsh-memory',
      '@deepseek-ai/dsh-client-ui-memory',
    ],
  },
  {
    dir: 'packages/uitstalie/personality-bundle',
    name: '@deepseek-ai/dsh-uitstalie-personality',
    dependencies: [
      '@deepseek-ai/dsh-personality',
      '@deepseek-ai/dsh-client-ui-personality',
      '@deepseek-ai/dsh-persona-card',
    ],
  },
  {
    dir: 'packages/uitstalie/writing-lint-bundle',
    name: '@deepseek-ai/dsh-uitstalie-writing-lint',
    dependencies: [
      '@deepseek-ai/dsh-tool-writing-lint',
    ],
  },
  {
    dir: 'packages/uitstalie/workspace-bundle',
    name: '@deepseek-ai/dsh-uitstalie-workspace',
    dependencies: [
      '@deepseek-ai/dsh-workspace-tools',
    ],
  },
]

interface BundleManifest {
  readonly name: string
  readonly version: string
  readonly bundledDependencies?: string[]
}

interface BundleRecord {
  readonly name: string
  readonly version: string
  readonly file: string
  readonly bytes: number
  readonly integrity: string
  readonly meta: {
    readonly title: Record<string, string>
    readonly description: Record<string, string>
    readonly icon: string
  }
}

async function packBundle(root: string, bundle: BundleSpec, output: string, stagingRoot: string): Promise<BundleRecord> {
  const manifest = JSON.parse(readFileSync(join(root, bundle.dir, 'package.json'), 'utf8')) as BundleManifest
  if (manifest.name !== bundle.name) {
    throw new Error(`build-plugin-packages: unexpected bundle name ${manifest.name} in ${bundle.dir}`)
  }
  for (const dependency of bundle.dependencies) {
    if (!(manifest.bundledDependencies ?? []).includes(dependency)) {
      throw new Error(`build-plugin-packages: ${manifest.name} must bundle ${dependency}`)
    }
  }
  const staging = join(stagingRoot, bundle.name.replace(/^@[^/]+\//u, ''))
  mkdirSync(staging, { recursive: true })
  const invocation = pnpmInvocation(['--dir', bundle.dir, 'pack', '--pack-destination', staging])
  await runConcurrent(invocation.command, invocation.args)
  const tarballs = readdirSync(staging).filter(file => file.endsWith('.tgz'))
  if (tarballs.length !== 1 || tarballs[0] === undefined) {
    throw new Error(`build-plugin-packages: expected one tarball for ${manifest.name}, got ${String(tarballs.length)}`)
  }
  const produced = join(staging, tarballs[0])
  const files = tarballFiles(produced)
  for (const dependency of bundle.dependencies) {
    if (!files.includes(`package/node_modules/${dependency}/package.json`)) {
      throw new Error(`build-plugin-packages: ${manifest.name} tarball omits bundled dependency ${dependency}`)
    }
  }
  const file = `${bundle.name.replace(/^@[^/]+\//u, '')}-${manifest.version}.tgz`
  const destination = join(output, file)
  writeFileSync(destination, readFileSync(produced))
  const body = readFileSync(destination)
  const title: Record<string, string> = {}
  const description: Record<string, string> = {}
  for (const language of SHIPPED_LOCALE_IDS) {
    const locale = JSON.parse(readFileSync(join(root, bundle.dir, 'locale', `${language}.json`), 'utf8')) as {
      meta?: { title?: string; description?: string }
    }
    if (typeof locale.meta?.title !== 'string' || typeof locale.meta.description !== 'string') {
      throw new Error(`build-plugin-packages: ${bundle.dir}/locale/${language}.json needs meta.title and meta.description`)
    }
    title[language] = locale.meta.title
    description[language] = locale.meta.description
  }
  const iconPath = join(root, bundle.dir, 'icon.svg')
  const icon = `data:image/svg+xml;base64,${readFileSync(iconPath).toString('base64')}`
  return {
    name: manifest.name,
    version: manifest.version,
    file,
    bytes: body.byteLength,
    integrity: `sha512-${createHash('sha512').update(body).digest('base64')}`,
    meta: { title, description, icon },
  }
}

/** Build the descriptor and tarball set, returning the staged descriptor path. */
export async function buildPluginPackages(root: string = ROOT): Promise<string> {
  const output = join(root, OUTPUT_DIR)
  rmSync(output, { recursive: true, force: true })
  mkdirSync(output, { recursive: true })
  const staging = join(root, 'node_modules', '.cache', `plugin-packages-${process.pid}-${Date.now()}`)
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging, { recursive: true })
  try {
    const records: BundleRecord[] = []
    for (const bundle of PLUGIN_BUNDLES) {
      records.push(await packBundle(root, bundle, output, staging))
    }
    const descriptor = {
      schemaVersion: 1,
      plugins: records.sort((left, right) => left.name.localeCompare(right.name)),
    }
    const descriptorPath = join(output, 'bundled-plugins.json')
    writeFileSync(descriptorPath, `${JSON.stringify(descriptor, undefined, 2)}\n`)
    return descriptorPath
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const started = performance.now()
  const descriptor = await buildPluginPackages()
  console.log(`build-plugin-packages: staged ${descriptor} in ${((performance.now() - started) / 1000).toFixed(1)}s`)
}
