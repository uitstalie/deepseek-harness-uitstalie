/**
 * The packaging preflight must report every tool the run shells out to, so a
 * missing .NET SDK stops the run before its first build stage instead of
 * failing at the Computer Use helper publish minutes in.
 */

import { describe, expect, it } from 'vitest'
import { probeDesktopToolchain, requireDesktopToolchain } from '../scripts/desktop-toolchain-preflight.ts'
import type { DesktopProbeRunner } from '../scripts/desktop-toolchain-preflight.ts'

/** The environment a Windows host reports, with Visual Studio installed. */
const WINDOWS_ENV: NodeJS.ProcessEnv = {
  'ProgramFiles(x86)': 'C:\\Program Files (x86)',
}

/**
 * Answer every probe command the way a host without the .NET SDK does.
 * @param dotnetSdks - stdout `dotnet --list-sdks` prints; `undefined` throws ENOENT.
 * @returns the stand-in runner.
 */
function hostWithout(dotnetSdks: string | undefined): DesktopProbeRunner {
  return async (file, args) => {
    if (file === 'tar') return { stdout: 'probe.txt\n' }
    if (file === 'pwsh') return { stdout: '' }
    if (file === 'dotnet') {
      if (dotnetSdks === undefined) {
        throw Object.assign(new Error('spawn dotnet ENOENT'), { code: 'ENOENT' })
      }
      return { stdout: dotnetSdks }
    }
    if (file.endsWith('vswhere.exe')) return { stdout: 'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\n' }
    throw new Error(`unexpected probe command ${file} ${args.join(' ')}`)
  }
}

describe('packaging toolchain preflight', () => {
  it('reports the .NET SDK when the executable is absent', async () => {
    const failures = await probeDesktopToolchain('win32', WINDOWS_ENV, hostWithout(undefined))
    expect(failures.map(failure => failure.tool)).toEqual(['dotnet'])
    expect(failures[0]?.detail).toContain('.NET SDK must be on PATH')
  })

  it('reports the .NET SDK when a runtime is present but no SDK is installed', async () => {
    const failures = await probeDesktopToolchain('win32', WINDOWS_ENV, hostWithout('\n'))
    expect(failures.map(failure => failure.tool)).toEqual(['dotnet'])
    expect(failures[0]?.detail).toContain('is not installed')
  })

  it('passes once an SDK is installed', async () => {
    const failures = await probeDesktopToolchain(
      'win32',
      WINDOWS_ENV,
      hostWithout('8.0.204 [C:\\Program Files\\dotnet\\sdk]\n'),
    )
    expect(failures).toEqual([])
  })

  it('fails the check, naming the SDK, instead of reporting a valid toolchain', async () => {
    await expect(requireDesktopToolchain('win32', WINDOWS_ENV, hostWithout(undefined)))
      .rejects.toThrow(/dotnet: the \.NET SDK must be on PATH/)
  })

  it('does not probe the SDK for a non-Windows target', async () => {
    const failures = await probeDesktopToolchain('darwin', {}, hostWithout(undefined))
    expect(failures.map(failure => failure.tool)).not.toContain('dotnet')
  })
})
