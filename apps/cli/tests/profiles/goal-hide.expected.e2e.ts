/** Effective shipped-profile rows for the hidden Goal command and model tools. */
import { expect, it } from 'vitest'
import { configDumper } from './sdk/fixtures/config-rows.ts'

/** All rows named `id`, descending through preset declarations and groups. */
function rowsById(value: unknown, id: string): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap(item => rowsById(item, id))
  if (value === null || typeof value !== 'object') return []
  const record = value as Record<string, unknown>
  return [
    ...record.id === id ? [record] : [],
    ...Object.values(record).flatMap(child => rowsById(child, id)),
  ]
}

/** Shipped profiles that do not layer the Goal service or Goal command/tool rows. */
const GOAL_FREE_PROFILES = ['sdk-minimal', 'cua-mcp'] as const

it('hides Goal command and tool rows in every shipped profile that composes them', async (test) => {
  const dump = await configDumper(test)
  // Desktop initializes its profile from the Web template; its composition is the same dump.
  for (const profile of ['web', 'headless', 'acp', 'sdk', 'sdk-preset']) {
    const rows = await dump(profile)
    const goal = rowsById(rows, 'goal')
    const driver = rowsById(rows, 'goal-round-driver')
    expect(goal.length, `${profile}: Goal service row`).toBeGreaterThan(0)
    expect(driver.length, `${profile}: Goal driver row`).toBeGreaterThan(0)
    for (const row of [...goal, ...driver]) expect(row.disabled ?? false, `${profile}: active Goal row`).toBe(false)
    for (const id of ['command-goal', 'tool-goal']) {
      const hidden = rowsById(rows, id)
      expect(hidden.length, `${profile}: ${id} row`).toBeGreaterThan(0)
      for (const row of hidden) expect(row.disabled, `${profile}: ${id} disabled`).toBe(true)
    }
  }
})

it('leaves the Goal-free shipped profiles without Goal rows', async (test) => {
  const dump = await configDumper(test)
  for (const profile of GOAL_FREE_PROFILES) {
    const rows = await dump(profile)
    for (const id of ['goal', 'goal-round-driver', 'command-goal', 'tool-goal']) {
      expect(rowsById(rows, id), `${profile}: ${id}`).toEqual([])
    }
  }
})
