/**
 * Reject a built bundle Node cannot parse.
 *
 * The workspace build emits `lib/*.js` through two paths: the root `tsdown` config, which mounts the
 * decorator lowering that turns a standard `@Remote` method decorator into helper calls, and
 * package-local configs that bundle workspace sources with `noExternal`. A package-local config
 * does not inherit the root one, so a missing lowering leaves the decorator syntax in the bundle —
 * a `SyntaxError` for Node and for any plain-JS parser that reads the artifact, which is how the
 * environment daemon reached a Web worker transform before this gate existed.
 *
 * Every built `lib/**\/*.js` is parsed, with no package allowlist: the file that breaks next is the
 * one whose config was added since.
 */

import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
/** Directories that hold built packages. */
const ROOTS = ['packages', 'apps']
/** Parallel `node --check` processes; each one is a short parse of a single file. */
const CONCURRENCY = 24
/** A parse failure's first line names the file, so one line per failure is enough. */
const MAX_REPORTED = 40

/**
 * Every built JavaScript file under `lib/`, which is where both build paths write.
 * @param directory - Directory to search.
 * @param found - Accumulator for recursion.
 * @returns Absolute paths of the built files.
 */
function listBuiltFiles(directory: string, found: string[] = []): string[] {
  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return found
    throw error
  }
  for (const entry of entries) {
    if (entry.name === 'node_modules') continue
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'lib') {
        collectJavaScript(path, found)
        continue
      }
      listBuiltFiles(path, found)
      continue
    }
  }
  return found
}

/**
 * Append every `.js` file below one `lib/` directory.
 * @param directory - The `lib/` directory.
 * @param found - Accumulator for the results.
 */
function collectJavaScript(directory: string, found: string[]): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) collectJavaScript(path, found)
    else if (entry.name.endsWith('.js')) found.push(path)
  }
}

/**
 * Parse one file the way Node would load it.
 * @param file - Absolute path of a built module.
 * @returns the first line of the syntax error, or undefined when the file parses.
 */
const parseError = (file: string): Promise<string | undefined> => new Promise((resolve) => {
  const child = spawn(process.execPath, ['--check', file], { stdio: ['ignore', 'ignore', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8')
  })
  child.on('error', (error: Error) => {
    resolve(`node --check did not start: ${error.message}`)
  })
  child.on('close', (code) => {
    if (code === 0) {
      resolve(undefined)
      return
    }
    const line = stderr.split('\n').find(candidate => candidate.includes('SyntaxError'))
    resolve((line ?? stderr.split('\n')[0] ?? 'unknown parse failure').trim())
  })
})

const files = ROOTS.flatMap(directory => listBuiltFiles(join(root, directory)))
if (files.length === 0) {
  console.error('verify-built-lib-parse: no built lib/**\/*.js found; run the build before this gate.')
  process.exit(1)
}

const failures: string[] = []
let next = 0
const parseNext = async (): Promise<void> => {
  while (next < files.length) {
    const file = files[next++] as string
    const error = await parseError(file)
    if (error !== undefined) failures.push(`${file.slice(root.length + 1)}: ${error}`)
  }
}
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, files.length) }, parseNext))

if (failures.length > 0) {
  console.error(`verify-built-lib-parse: ${String(failures.length)} built file(s) do not parse:`)
  for (const failure of failures.slice(0, MAX_REPORTED)) console.error(`  ${failure}`)
  if (failures.length > MAX_REPORTED) console.error(`  … ${String(failures.length - MAX_REPORTED)} more`)
  process.exit(1)
}
console.log(`verify-built-lib-parse: ${String(files.length)} built file(s) parse.`)
