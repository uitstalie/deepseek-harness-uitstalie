/**
 * Seed the empty hook configs the ACP test composition names.
 *
 * The bridges fail their mount when a configured file cannot be read
 * (packages/experimental/hooks-claude-code/src/index.ts:120-126), so a scenario
 * that does not exercise hooks still needs the files the composition declares.
 * @param cwd - the generated scenario workspace the Agent boots in.
 * @returns after both hook configs exist.
 */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function seedEmptyHooks(cwd: string): Promise<void> {
  await writeFile(join(cwd, 'hooks.json'), '{}\n')
  await writeFile(join(cwd, 'codex-hooks.json'), '{}\n')
}
