/**
 * Probe the external tools a packaging run needs, without the configuration
 * checks that run before them.
 *
 * `--check` validates the packaging configuration first, so a host missing
 * signing configuration never reaches the toolchain probes and cannot tell the
 * two gaps apart. This runs the probes alone and prints every failure.
 *
 * Usage: `pnpm exec tsx apps/desktop/scripts/desktop-toolchain-probe.ts [--platform win32|darwin|linux]`
 */

import { probeDesktopToolchain } from './desktop-toolchain-preflight.ts'

const [flag, value] = process.argv.slice(2)
const requested = flag === '--platform' ? value : process.platform
if (requested !== 'darwin' && requested !== 'win32' && requested !== 'linux') {
  console.error(`usage: desktop-toolchain-probe.ts [--platform darwin|win32|linux]; got ${JSON.stringify(requested)}`)
  process.exit(2)
}

const failures = await probeDesktopToolchain(requested, process.env)
process.stdout.write(`${JSON.stringify(failures, null, 2)}\n`)
if (failures.length > 0) process.exit(1)
