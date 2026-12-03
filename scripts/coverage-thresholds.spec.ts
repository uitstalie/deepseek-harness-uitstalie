import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const config = readFileSync(fileURLToPath(new URL('../vitest.config.ts', import.meta.url)), 'utf8')

describe('pwsh coverage gate', () => {
  it('does not drop the per-file threshold from a PowerShell probe', () => {
    // A probe-based exclusion cancels the threshold wherever the probe fails,
    // so the skip would be invisible and the gate would stay green with no
    // pwsh coverage at all. The suites skip instead, and the threshold holds.
    expect(config).not.toContain('resolvePwshPath')
    expect(config).not.toMatch(/packages\/shell\/pwsh-(?:local|sandbox)\/src/)
  })
})
