/**
 * Second process sharing one spill root: it establishes its own owner marker
 * beside the caller's, reports every marker it found, and then deletes the whole
 * root. Used by the dual-process spec to prove that a root removed by another
 * process fails this process's next save instead of being recreated.
 *
 * Usage: node remove-spill-root.mjs <spill-root>
 */
import { readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.argv[2]
if (root === undefined) {
  process.stderr.write('usage: remove-spill-root.mjs <spill-root>\n')
  process.exit(2)
}

const marker = join(root, `.owner-${String(process.pid)}.json`)
writeFileSync(marker, `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`, {
  flag: 'wx',
  mode: 0o600,
})
const markers = readdirSync(root).filter(name => name.startsWith('.owner-'))
process.stdout.write(`${markers.join('\n')}\n`)
rmSync(root, { recursive: true, force: true })
