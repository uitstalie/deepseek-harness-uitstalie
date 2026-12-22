/**
 * Stage the self-developed built-in plugin tarballs carried by the `@deepseek-ai/dsh` package.
 *
 * The bundle package (`@deepseek-ai/dsh-uitstalie-models`) declares the three models packages as
 * bundled dependencies, so one tarball carries the complete offline install. This step packs it
 * with pnpm and writes `plugin-packages/bundled-plugins.json` with `name`, `version`, `file`,
 * `bytes`, and `integrity` records. The tarballs live beside `@deepseek-ai/dsh` package files,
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
const BUNDLE_DIR = 'packages/uitstalie/models'
const OUTPUT_DIR = 'apps/cli/plugin-packages'
const BUNDLED_DEPENDENCIES = [
  '@deepseek-ai/dsh-models-dev',
  '@deepseek-ai/dsh-llm-plus',
  '@deepseek-ai/dsh-client-ui-models-dev',
] as const

interface BundleManifest {
  readonly name: string
  readonly version: string
  readonly bundledDependencies?: string[]
}

/** Build the descriptor and tarball set, returning the staged descriptor path. */
export async function buildPluginPackages(root: string = ROOT): Promise<string> {
  const manifest = JSON.parse(readFileSync(join(root, BUNDLE_DIR, 'package.json'), 'utf8')) as BundleManifest
  if (manifest.name !== '@deepseek-ai/dsh-uitstalie-models') {
    throw new Error(`build-plugin-packages: unexpected bundle name ${manifest.name}`)
  }
  for (const dependency of BUNDLED_DEPENDENCIES) {
    if (!(manifest.bundledDependencies ?? []).includes(dependency)) {
      throw new Error(`build-plugin-packages: ${manifest.name} must bundle ${dependency}`)
    }
  }
  const output = join(root, OUTPUT_DIR)
  rmSync(output, { recursive: true, force: true })
  mkdirSync(output, { recursive: true })
  const staging = join(root, 'node_modules', '.cache', `plugin-packages-${process.pid}-${Date.now()}`)
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging, { recursive: true })
  try {
    const invocation = pnpmInvocation(['--dir', BUNDLE_DIR, 'pack', '--pack-destination', staging])
    await runConcurrent(invocation.command, invocation.args)
    const tarballs = readdirSync(staging).filter(file => file.endsWith('.tgz'))
    if (tarballs.length !== 1 || tarballs[0] === undefined) {
      throw new Error(`build-plugin-packages: expected one tarball for ${manifest.name}, got ${String(tarballs.length)}`)
    }
    const produced = join(staging, tarballs[0])
    const files = tarballFiles(produced)
    for (const dependency of BUNDLED_DEPENDENCIES) {
      if (!files.includes(`package/node_modules/${dependency}/package.json`)) {
        throw new Error(`build-plugin-packages: ${manifest.name} tarball omits bundled dependency ${dependency}`)
      }
    }
    const file = `dsh-uitstalie-models-${manifest.version}.tgz`
    const destination = join(output, file)
    writeFileSync(destination, readFileSync(produced))
    const body = readFileSync(destination)
    const title: Record<string, string> = {}
    const description: Record<string, string> = {}
    for (const language of SHIPPED_LOCALE_IDS) {
      const locale = JSON.parse(readFileSync(join(root, BUNDLE_DIR, 'locale', `${language}.json`), 'utf8')) as {
        meta?: { title?: string; description?: string }
      }
      if (typeof locale.meta?.title !== 'string' || typeof locale.meta.description !== 'string') {
        throw new Error(`build-plugin-packages: locale/${language}.json needs meta.title and meta.description`)
      }
      title[language] = locale.meta.title
      description[language] = locale.meta.description
    }
    const iconPath = join(root, BUNDLE_DIR, 'icon.svg')
    const icon = `data:image/svg+xml;base64,${readFileSync(iconPath).toString('base64')}`
    const descriptor = {
      schemaVersion: 1,
      plugins: [{
        name: manifest.name,
        version: manifest.version,
        file,
        bytes: body.byteLength,
        integrity: `sha512-${createHash('sha512').update(body).digest('base64')}`,
        meta: { title, description, icon },
      }],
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
