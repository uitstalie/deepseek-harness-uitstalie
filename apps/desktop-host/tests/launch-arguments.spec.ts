import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseDesktopHostLaunch } from '../src/launch-arguments.ts'

let root: string
let runtimeDir: string
let projectDir: string
let primaryRuntime: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dsh-desktop-host-launch-'))
  runtimeDir = join(root, 'runtime')
  projectDir = join(root, 'profile')
  primaryRuntime = join(root, 'primary-runtime')
  for (const directory of [runtimeDir, projectDir, primaryRuntime]) mkdirSync(directory)
})
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

describe('parseDesktopHostLaunch', () => {
  it('reads the three directories, the package-manager pair, and the named receiver path', () => {
    const pnpm = join(root, 'pnpm.mjs')
    writeFileSync(pnpm, '')
    const nodeBin = join(root, 'bin')
    mkdirSync(nodeBin)

    expect(parseDesktopHostLaunch([
      runtimeDir, projectDir, primaryRuntime, pnpm, nodeBin, '--frame-receiver-path', join(root, 'receiver.node'),
    ])).toEqual({
      runtimeDir, projectDir, primaryRuntime,
      packageManager: { pnpm, nodeBin },
      frameReceiverPath: join(root, 'receiver.node'),
    })
  })

  it('accepts the receiver option without a package manager', () => {
    expect(parseDesktopHostLaunch([runtimeDir, projectDir, primaryRuntime, '--frame-receiver-path', join(root, 'receiver.node')]))
      .toMatchObject({ frameReceiverPath: join(root, 'receiver.node') })
  })

  it.each([['runtimeDir', 0], ['projectDir', 1], ['primaryRuntime', 2]] as const)(
    'refuses a missing %s instead of guessing the layout',
    (name, position) => {
      const argv = [runtimeDir, projectDir, primaryRuntime]
      argv[position] = join(root, 'absent')
      expect(() => parseDesktopHostLaunch(argv)).toThrow(`desktop host: ${name} does not exist`)
    },
  )

  it('refuses a relative required directory', () => {
    expect(() => parseDesktopHostLaunch(['runtime', projectDir, primaryRuntime]))
      .toThrow('desktop host: runtimeDir must be an absolute path')
  })

  it('refuses a package-manager path without its pair', () => {
    expect(() => parseDesktopHostLaunch([runtimeDir, projectDir, primaryRuntime, join(root, 'pnpm.mjs')]))
      .toThrow('desktop host: pass pnpm and nodeBin together, or neither')
  })

  it('refuses a relative receiver path', () => {
    expect(() => parseDesktopHostLaunch([runtimeDir, projectDir, primaryRuntime, '--frame-receiver-path', 'receiver.node']))
      .toThrow('desktop host: --frame-receiver-path must be an absolute path')
  })

  it('refuses a package-manager entry that is not a file', () => {
    const nodeBin = join(root, 'bin')
    mkdirSync(nodeBin)
    expect(() => parseDesktopHostLaunch([runtimeDir, projectDir, primaryRuntime, projectDir, nodeBin]))
      .toThrow('desktop host: pnpm entry is not a file')
  })
})
