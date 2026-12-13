/**
 * Seed the hook configs a composed test profile names.
 *
 * The bridges fail their mount when a configured file cannot be read
 * (`hooks-claude-code/src/index.ts`), so a scenario that does not exercise hooks
 * still needs the files its composition declares.
 *
 * @module @deepseek-ai/dsh-session-snapshot/hook-configs
 */

import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Hook config files the ACP test composition passes as `configPath`
 * (`apps/cli/tests/profiles/acp/cordis.yml` and the scenario patches that
 * override it). They resolve against the session's cwd.
 */
export const HOOK_CONFIG_FILES = ['hooks.json', 'codex-hooks.json'] as const

/**
 * Write an empty hook config for each file the composition names.
 * @param cwd - generated scenario workspace the Agent boots in.
 * @returns after every hook config exists.
 */
export async function seedEmptyHookConfigs(cwd: string): Promise<void> {
  await Promise.all(HOOK_CONFIG_FILES.map(async file => writeFile(join(cwd, file), '{}\n')))
}
