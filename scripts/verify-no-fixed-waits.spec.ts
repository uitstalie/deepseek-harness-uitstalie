/** Every admitted and excluded form the fixed-wait gate's detection boundary depends on. */

import { describe, expect, it } from 'vitest'
import { scanText } from './verify-no-fixed-waits.ts'

const count = (text: string): number => scanText('apps/web/tests/example.e2e.ts', text).length

describe('verify-no-fixed-waits', () => {
  it('admits both fixed-wait spellings, including Playwright member calls', () => {
    expect(count('await page.waitForTimeout(50)\n')).toBe(1)
    expect(count('await new Promise(resolve => setTimeout(resolve, 50))\n')).toBe(1)
    expect(count('setTimeout(() => { done() }, 10)\n')).toBe(1)
  })

  it('counts each occurrence on its own line', () => {
    const findings = scanText('packages/x/tests/a.spec.ts', 'a\nawait page.waitForTimeout(1)\nb\nsetTimeout(f, 2)\n')
    expect(findings.map(finding => finding.line)).toEqual([2, 4])
    expect(findings.map(finding => finding.call)).toEqual(['waitForTimeout(', 'setTimeout('])
  })

  it('excludes forms that are not fixed waits', () => {
    expect(count('vi.useFakeTimers()\nvi.advanceTimersByTime(50)\n')).toBe(0)
    expect(count('AbortSignal.timeout(50)\nclearTimeout(handle)\n')).toBe(0)
    expect(count('const timer = delayed.setTimeout(50)\n')).toBe(0)
    expect(count('class Sleep { sleep(): void {} }\n')).toBe(0)
  })
})
