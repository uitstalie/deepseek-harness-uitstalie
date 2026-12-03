import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { classifyProgramCoverage, reportProgramCoverage, repositoryProgramCoverage } from './verify-tsconfig-programs.ts'

const root = fileURLToPath(new URL('..', import.meta.url))

describe('TypeScript program coverage', () => {
  it('keeps every apps/web/tests file in exactly one program', () => {
    expect(repositoryProgramCoverage(root)).toEqual({ missing: [], staleHostEntries: [] })
  })

  it('rejects a file that falls out of both programs', () => {
    const coverage = classifyProgramCoverage({
      candidates: ['apps/web/tests/orphan.e2e.ts', 'apps/web/tests/client.e2e.ts'],
      hostFiles: ['apps/web/tests/host.e2e.ts'],
      clientFiles: ['apps/web/tests/client.e2e.ts'],
      hostInclude: ['apps/web/tests/host.e2e.ts'],
      exists: () => true,
    })
    expect(coverage.missing).toEqual(['apps/web/tests/orphan.e2e.ts'])
    expect(reportProgramCoverage(coverage)).toBe(1)
  })

  it('rejects a Host include entry that names no file', () => {
    const coverage = classifyProgramCoverage({
      candidates: [],
      hostFiles: [],
      clientFiles: [],
      hostInclude: ['apps/web/tests/deleted.e2e.ts', 'apps/web/tests/*.ts'],
      exists: () => false,
    })
    expect(coverage.staleHostEntries).toEqual(['apps/web/tests/deleted.e2e.ts'])
    expect(reportProgramCoverage(coverage)).toBe(1)
  })

  it('passes when both programs account for every file', () => {
    expect(reportProgramCoverage({ missing: [], staleHostEntries: [] })).toBe(0)
  })
})
