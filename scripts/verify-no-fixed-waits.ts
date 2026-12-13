/**
 * Reject new fixed waits in tests.
 *
 * A fixed wait is a `waitForTimeout(n)` or a bare `setTimeout(resolve, n)` in test code: it asserts that
 * something has probably happened by then instead of waiting for the signal that says it happened. The
 * rewrite is always one of: wait for the condition (`vi.waitFor` / `expect.poll`, bounded), advance fake
 * timers, or keep the wait because the delay *is* the subject (a timeout, a grace period, a sampling
 * window, a negative window proving nothing happens).
 *
 * The recorded baseline holds one entry per file: how many waits remain and why they stay. It only
 * shrinks — a new wait, or a higher count than recorded, fails the gate; removing waits requires
 * lowering the recorded count with `--write`.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'

/** Repository root. */
const root = resolve(import.meta.dirname, '..')

/** Recorded counts and reasons, keyed by repository-relative path. */
export interface FixedWaitBaseline {
  /** Repository-relative path of the test file, with forward slashes. */
  [file: string]: {
    /** How many fixed waits the file still contains. */
    count: number
    /** Why they stay: the delay is the subject, or the file is not classified yet. */
    reason: string
  }
}

/** One fixed wait found in a test file. */
interface FixedWait {
  /** Repository-relative path with forward slashes. */
  file: string
  /** One-based source line. */
  line: number
  /** Matched call, for the diagnostic. */
  call: string
}

const WAIT_PATTERNS = [
  // Playwright spells it as a member call, so no lookbehind: `page.waitForTimeout(50)` is the worst kind.
  /\bwaitForTimeout\s*\(/gu,
  /(?<![\w.])setTimeout\s*\(/gu,
  // PowerShell fixtures keep processes alive and poll inside bounded loops; a bare sleep is the same defect.
  /\bStart-Sleep\b/gu,
]

/**
 * Whether a path is first-party test source.
 * @param file - repository-relative path with forward slashes.
 * @returns true for a test directory under apps/ or packages/, excluding vendored code.
 */
function isTestSource(file: string): boolean {
  if (!(file.startsWith('apps/') || file.startsWith('packages/'))) return false
  if (file.includes('/node_modules/') || file.includes('/lib/')) return false
  if (/\.ps1$/u.test(file)) return true
  return /\/tests?\//u.test(file) && /\.(?:[cm]?[jt]s|[jt]sx)$/u.test(file)
}

/**
 * List the tracked and untracked test sources the gate scans.
 * @returns sorted repository-relative paths.
 */
function listSources(): string[] {
  const listed = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  }).split('\0').map(file => file.replaceAll('\\', '/'))
  const sources = [...new Set(listed)].filter(isTestSource).sort()
  if (!sources.some(file => file.startsWith('apps/')) || !sources.some(file => file.startsWith('packages/'))) {
    throw new Error('no-fixed-waits: source discovery omitted apps/ or packages/')
  }
  return sources
}

/**
 * Find every fixed wait in the given files.
 * @param files - repository-relative test sources.
 * @returns the waits in file and line order.
 */
function scan(files: readonly string[]): FixedWait[] {
  return files.flatMap(file => scanText(file, readFileSync(resolve(root, file), 'utf8')))
}

/**
 * Find every fixed wait in one file's text.
 * @param file - repository-relative path used in the finding.
 * @param text - the file's source text.
 * @returns the waits in source order.
 */
export function scanText(file: string, text: string): FixedWait[] {
  const waits: FixedWait[] = []
  for (const pattern of WAIT_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const line = text.slice(0, match.index).split('\n').length
      waits.push({ file, line, call: match[0].replace(/\s+\($/u, '(') })
    }
  }
  return waits
}

/**
 * Group waits by file.
 * @param waits - scanned waits.
 * @returns count per file.
 */
function countByFile(waits: readonly FixedWait[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const wait of waits) counts.set(wait.file, (counts.get(wait.file) ?? 0) + 1)
  return counts
}

/**
 * Read the recorded baseline.
 * @returns the recorded counts and reasons.
 * @throws when the file is missing or malformed.
 */
function readBaseline(): FixedWaitBaseline {
  const value: unknown = JSON.parse(readFileSync(resolve(root, 'scripts/no-fixed-waits.baseline.json'), 'utf8'))
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('no-fixed-waits: baseline must be an object keyed by path')
  }
  const baseline: FixedWaitBaseline = {}
  for (const [file, entry] of Object.entries(value as Record<string, unknown>)) {
    const record = entry as { count?: unknown; reason?: unknown }
    if (!isTestSource(file) || typeof record.count !== 'number' || !Number.isSafeInteger(record.count)
      || record.count <= 0 || typeof record.reason !== 'string' || record.reason.trim() === '') {
      throw new Error(`no-fixed-waits: invalid baseline entry: ${file}`)
    }
    baseline[file] = { count: record.count, reason: record.reason }
  }
  return baseline
}

/**
 * Enforce the recorded baseline.
 * @param write - rewrite the baseline from the current scan, keeping recorded reasons.
 * @throws for a new wait, a higher count, or an entry that needs lowering.
 */
function main(write: boolean): void {
  const waits = scan(listSources())
  const counts = countByFile(waits)
  if (write) {
    const previous = readBaselineOrEmpty()
    const next: FixedWaitBaseline = {}
    for (const [file, count] of [...counts].sort(([a], [b]) => a.localeCompare(b))) {
      next[file] = { count, reason: previous[file]?.reason ?? 'not classified yet; the baseline only shrinks' }
    }
    writeFileSync(resolve(root, 'scripts/no-fixed-waits.baseline.json'), `${JSON.stringify(next, null, 2)}\n`)
    console.log(`no-fixed-waits: recorded ${String(waits.length)} waits in ${String(counts.size)} files`)
    return
  }
  const baseline = readBaseline()
  const findings: string[] = []
  for (const [file, count] of counts) {
    const recorded = baseline[file]
    if (recorded === undefined) findings.push(`${file}: ${String(count)} fixed wait(s), no baseline entry`)
    else if (count > recorded.count) findings.push(`${file}: ${String(count)} fixed waits, baseline allows ${String(recorded.count)}`)
    else if (count < recorded.count) findings.push(`${file}: ${String(count)} fixed waits, baseline records ${String(recorded.count)} — run pnpm run verify-no-fixed-waits --write`)
  }
  for (const file of Object.keys(baseline)) {
    if (!counts.has(file)) findings.push(`${file}: baseline entry has no fixed wait left — run pnpm run verify-no-fixed-waits --write`)
  }
  if (findings.length > 0) {
    const waitsByFile = new Map(waits.map(wait => [`${wait.file}:${String(wait.line)}`, wait.call]))
    throw new Error('no-fixed-waits: wait for the condition, advance fake timers, or record why the delay is the subject\n'
      + findings.map(line => `  ${line}`).join('\n')
      + (waitsByFile.size === 0 ? '' : `\n  (${String(waitsByFile.size)} waits scanned)`))
  }
  console.log(`no-fixed-waits: ${String(waits.length)} recorded fixed waits in ${String(counts.size)} files, none added`)
}

/**
 * Read the baseline, tolerating its absence when recording the first one.
 * @returns the recorded baseline, or an empty one.
 */
function readBaselineOrEmpty(): FixedWaitBaseline {
  try {
    return readBaseline()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw error
  }
}

if (import.meta.filename === resolve(process.argv[1] ?? '')) main(process.argv.includes('--write'))
