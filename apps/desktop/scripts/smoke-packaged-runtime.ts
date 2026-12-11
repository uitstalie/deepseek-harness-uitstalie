/** Validate the assembled application, including native Office conversion outside ASAR. */
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { desktopArtifactOutput, resolveDesktopBuildTarget, resolveDesktopTargetBuildPaths } from './desktop-build-paths.mjs'
import { readDesktopRuntime, verifyDesktopRuntime } from '../src/runtime-tree.ts'
import { verifyWindowsCode } from './windows-runtime-signature.mjs'
import { smokePreparedRuntime } from './smoke-prepared-runtime.ts'
import { resolveDesktopPackageTarget } from './package-target.ts'

const paths = resolveDesktopTargetBuildPaths()
const { values } = parseArgs({ options: { unsigned: { type: 'boolean', default: false }, 'skip-notarization': { type: 'boolean', default: false } }, allowPositionals: false })
const target = resolveDesktopBuildTarget()
const windows = target === 'win-x64'
const linux = target === 'linux-x64'
const artifacts = desktopArtifactOutput(paths, { unsigned: values.unsigned, skipNotarization: values['skip-notarization'] }).directory
let application: string
if (windows) application = join(artifacts, 'win-unpacked')
else if (linux) application = join(artifacts, 'linux-unpacked')
else application = join(artifacts, target === 'mac-arm64' ? 'mac-arm64' : 'mac', 'DeepSeek Harness.app', 'Contents')
const resourcesDirectory = windows ? 'resources' : 'Resources'
const resources = linux ? join(application, 'resources') : join(application, resourcesDirectory)
// Linux runs the Host on the bundled standalone Node; the application executable is not the smoke node.
let executable: string
if (windows) executable = join(application, 'DeepSeek Harness.exe')
else if (linux) executable = join(resources, 'runtime', 'primary-runtime', 'dependencies', 'node', 'bin', 'node')
else executable = join(application, 'MacOS', 'DeepSeek Harness')
const descriptor = await verifyDesktopRuntime(paths.dsh, readDesktopRuntime(paths.dsh).release.version,
  resolveDesktopPackageTarget(target))
if (windows && !values.unsigned) await verifyWindowsCode(application)
const dshRoot = linux ? join(resources, 'dsh') : join(resources, 'app.asar', 'dsh')
await smokePreparedRuntime(dshRoot, executable, join(resources, 'runtime'), descriptor)
