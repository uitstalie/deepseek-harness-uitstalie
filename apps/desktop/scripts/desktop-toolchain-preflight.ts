/**
 * Probe the external tools a packaging run will shell out to, before it starts.
 *
 * The packaging sequence reaches its first archive step minutes in, and its
 * first installer step later still, so a tool that is absent or behaves
 * differently than the scripts assume wastes a whole run. Each probe here
 * exercises the specific behaviour the run depends on rather than merely
 * checking that the executable resolves.
 */

import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'

import { nativeBuildEnvironment } from './native-package-builds.mjs'
import { scrubWindowsSigningEnvironment } from './windows-sign.mjs'

const run = promisify(execFile)

/** One tool the packaging run requires, and what went wrong with it. */
export interface DesktopToolchainProbeFailure {
  readonly tool: string
  readonly detail: string
}

// BEGIN uitstalie-deepseek-flash, 2026/12/07, P30, probe runner so a missing .NET SDK is testable
/** Runs one external command; a probe supplies a stand-in so its failure path is testable. */
export type DesktopProbeRunner = (
  file: string,
  args: readonly string[],
  options: { readonly cwd?: string; readonly env?: NodeJS.ProcessEnv; readonly windowsHide: boolean; readonly timeout: number },
) => Promise<{ readonly stdout: string }>

/** The real runner: `execFile`, reduced to the stdout a probe reads. */
const execProbe: DesktopProbeRunner = async (file, args, options) => {
  const result = await run(file, [...args], options)
  return { stdout: result.stdout }
}
// END uitstalie-deepseek-flash

async function probeTar( // uitstalie-deepseek-flash, 2026/12/07, P30, probe runner
  runProbe: DesktopProbeRunner,
): Promise<string | undefined> {
  // GNU tar reads the colon in an absolute Windows path as a remote-host separator, which the
  // release scripts avoid by running beside the archive; this probe confirms the archive reader works there.
  const directory = await mkdtemp(join(tmpdir(), 'dsh-tar-probe-'))
  try {
    const member = join(directory, 'probe.txt')
    await writeFile(member, 'probe\n')
    const archive = join(directory, 'probe.tar.gz')
    await runProbe('tar', ['-czf', basename(archive), basename(member)], { cwd: directory, windowsHide: true, timeout: 20_000 }) // uitstalie-deepseek-flash, 2026/12/07, P30, probe runner
    const listed = await runProbe('tar', ['-tzf', basename(archive)], { cwd: dirname(archive), windowsHide: true, timeout: 20_000 }) // uitstalie-deepseek-flash, 2026/12/07, P30, probe runner
    if (!listed.stdout.includes('probe.txt')) return `tar listed ${JSON.stringify(listed.stdout)} instead of the archived member`
    return undefined
  }
  catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  finally {
    await rm(directory, { recursive: true, force: true })
  }
}

// BEGIN uitstalie-deepseek-flash, 2026/12/07, P30, the CUA helper needs the .NET SDK, not just a runtime
/**
 * Probe the .NET SDK that publishes the Windows Computer Use helper.
 *
 * `dotnet publish` needs an SDK, so an empty `--list-sdks` fails the same way
 * a missing executable does.
 * @param runProbe - runner for the probe command.
 * @returns the failure detail, or `undefined` when the SDK is present.
 */
export async function probeDotnetSdk(runProbe: DesktopProbeRunner): Promise<string | undefined> {
  try {
    const listed = await runProbe('dotnet', ['--list-sdks'], { windowsHide: true, timeout: 30_000 })
    if (listed.stdout.trim() === '') {
      return 'the .NET SDK is not installed, so the Windows Computer Use helper cannot be published'
    }
    return undefined
  }
  catch (error) {
    return `the .NET SDK must be on PATH to publish the Windows Computer Use helper: ${error instanceof Error ? error.message : String(error)}`
  }
}
// END uitstalie-deepseek-flash

async function probeWindowsInstallerToolchain(
  environment: NodeJS.ProcessEnv,
  runProbe: DesktopProbeRunner, // uitstalie-deepseek-flash, 2026/12/07, P30, probe runner
): Promise<DesktopToolchainProbeFailure[]> {
  const failures: DesktopToolchainProbeFailure[] = []
  try {
    await runProbe('pwsh', ['-NoProfile', '-NonInteractive', '-Command', // uitstalie-deepseek-flash, 2026/12/07, P30, probe runner
      '$ErrorActionPreference="Stop"; if ($PSVersionTable.PSVersion.Major -lt 7) { throw "PowerShell 7 or newer is required" }; Import-Module "$PSHOME/Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1" -ErrorAction Stop; Get-Command Get-AuthenticodeSignature -ErrorAction Stop | Out-Null'],
    { env: scrubWindowsSigningEnvironment(environment), windowsHide: true, timeout: 20_000 })
  }
  catch (error) {
    failures.push({ tool: 'pwsh', detail: `PowerShell 7 with Authenticode support must be available on PATH: ${error instanceof Error ? error.message : String(error)}` })
  }
  const programFiles = environment['ProgramFiles(x86)']
  const vswhere = programFiles === undefined
    ? undefined
    : join(programFiles, 'Microsoft Visual Studio/Installer/vswhere.exe')
  if (vswhere === undefined) {
    failures.push({ tool: 'vswhere', detail: 'ProgramFiles(x86) is not set, so Visual Studio cannot be located' })
  }
  else {
    try {
      const located = await runProbe(vswhere, ['-latest', '-products', '*', // uitstalie-deepseek-flash, 2026/12/07, P30, probe runner
        '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'],
      { windowsHide: true, timeout: 30_000 })
      if (located.stdout.trim() === '') {
        failures.push({ tool: 'vswhere', detail: 'Visual Studio C++ build tools are not installed, so the installer helper cannot compile' })
      }
    }
    catch (error) {
      failures.push({ tool: 'vswhere', detail: error instanceof Error ? error.message : String(error) })
    }
  }
  // BEGIN uitstalie-deepseek-flash, 2026/12/07, P30, report a missing .NET SDK like any other absent tool
  const dotnet = await probeDotnetSdk(runProbe)
  if (dotnet !== undefined) failures.push({ tool: 'dotnet', detail: dotnet })
  // END uitstalie-deepseek-flash
  // NSIS needs the x86 helper even when the application is built with the ARM64 toolchain.
  if (process.platform === 'win32' && environment.DSH_DESKTOP_TARGET_ARCH !== undefined) {
    try {
      nativeBuildEnvironment(environment.DSH_DESKTOP_TARGET_ARCH, scrubWindowsSigningEnvironment(environment))
    } catch (error) {
      failures.push({ tool: 'MSVC', detail: error instanceof Error ? error.message : String(error) })
    }
  }
  return failures
}

/**
 * Probe every external tool one packaging run needs.
 * @param platform - Target platform; a Windows target already requires a Windows build host.
 * @param environment - Packaging environment used to locate Windows tooling.
 * @param runProbe - runner for probe commands; tests supply a stand-in. // uitstalie-deepseek-flash, 2026/12/07, P30
 * @returns Every probe that failed, empty when the host can run the packaging sequence.
 */
export async function probeDesktopToolchain(
  platform: 'darwin' | 'win32' | 'linux',
  environment: NodeJS.ProcessEnv = process.env,
  runProbe: DesktopProbeRunner = execProbe, // uitstalie-deepseek-flash, 2026/12/07, P30, probe runner
): Promise<readonly DesktopToolchainProbeFailure[]> {
  const failures: DesktopToolchainProbeFailure[] = []
  const tar = await probeTar(runProbe) // uitstalie-deepseek-flash, 2026/12/07, P30, probe runner
  if (tar !== undefined) failures.push({ tool: 'tar', detail: tar })
  if (platform === 'win32') failures.push(...await probeWindowsInstallerToolchain(environment, runProbe)) // uitstalie-deepseek-flash, 2026/12/07, P30, probe runner
  return failures
}

/**
 * Probe the toolchain and fail with every problem the host has.
 * @param platform - Target platform; a Windows target already requires a Windows build host.
 * @param environment - Packaging environment used to locate Windows tooling.
 * @param runProbe - runner for probe commands; tests supply a stand-in. // uitstalie-deepseek-flash, 2026/12/07, P30
 * @returns Resolves when every probe passes.
 */
export async function requireDesktopToolchain(
  platform: 'darwin' | 'win32' | 'linux',
  environment: NodeJS.ProcessEnv = process.env,
  runProbe: DesktopProbeRunner = execProbe, // uitstalie-deepseek-flash, 2026/12/07, P30, probe runner
): Promise<void> {
  const failures = await probeDesktopToolchain(platform, environment, runProbe) // uitstalie-deepseek-flash, 2026/12/07, P30, probe runner
  if (failures.length === 0) return
  throw new Error(`desktop package: the build host cannot run this packaging sequence:\n${
    failures.map(failure => `  ${failure.tool}: ${failure.detail}`).join('\n')}`)
}
