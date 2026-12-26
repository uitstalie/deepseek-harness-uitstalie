/** Validate the assembled application, including native Office conversion outside ASAR. */
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { desktopArtifactOutput, resolveDesktopBuildTarget, resolveDesktopTargetBuildPaths, unpackedDesktopPaths } from './desktop-build-paths.mjs'
import { readDesktopRuntime, verifyDesktopRuntime } from '../src/runtime-tree.ts'
import { verifyWindowsCode } from './windows-runtime-signature.mjs'
import { smokePreparedRuntime } from './smoke-prepared-runtime.ts'
import { resolveDesktopPackageTarget } from './package-target.ts'

const paths = resolveDesktopTargetBuildPaths()
const { values } = parseArgs({ options: { unsigned: { type: 'boolean', default: false }, 'skip-notarization': { type: 'boolean', default: false } }, allowPositionals: false })
const target = resolveDesktopBuildTarget()
const windows = target.startsWith('win-')
const linux = target === 'linux-x64'
const artifacts = desktopArtifactOutput(paths, { unsigned: values.unsigned, skipNotarization: values['skip-notarization'] }).directory
const { executable: applicationExecutable, resources } = unpackedDesktopPaths(artifacts, target)
// Linux runs the Host on the bundled standalone Node; the application executable is not the smoke node.
const executable = linux ? join(resources, 'runtime', 'primary-runtime', 'dependencies', 'node', 'bin', 'node') : applicationExecutable
const descriptor = await verifyDesktopRuntime(paths.dsh, readDesktopRuntime(paths.dsh).release.version,
  resolveDesktopPackageTarget(target))
if (windows && !values.unsigned) await verifyWindowsCode(dirname(applicationExecutable))
const dshRoot = linux ? join(resources, 'dsh') : join(resources, 'app.asar', 'dsh')
await smokePreparedRuntime(dshRoot, executable, join(resources, 'runtime'), descriptor)
