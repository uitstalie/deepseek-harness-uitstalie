import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as HomeBackup from '../src/api.ts'
import { executeOfflineRestore } from '../src/restore.ts'
import { HOME_BACKUP_TOOL_NAME } from '../src/tools.ts'
import { TempRoots, makeFixture } from './fixture.ts'

const roots = new TempRoots()
const originalDshHome = process.env.DSH_HOME
afterEach(async () => {
  if (originalDshHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = originalDshHome
  await roots.cleanup()
})

async function callTool(tool: ToolDefinition, args: unknown): Promise<string> {
  return await tool.execute(args, {} as never) as string
}

describe('home_backup agent tool', () => {
  it('registers a callable tool that snapshots, lists, verifies, plans restore, and refuses live-home execution with an offline pointer', async () => {
    const fx = await makeFixture(roots, 'dsh-hb-tools-')
    process.env.DSH_HOME = fx.home
    const registered: ToolDefinition[] = []
    const ctx = new Context()
    ctx.provide('tools', {
      register: (tool: ToolDefinition) => {
        registered.push(tool)
        return () => {
          const index = registered.indexOf(tool)
          if (index >= 0) registered.splice(index, 1)
        }
      },
    } as never)
    const fiber = await ctx.plugin(HomeBackup, {
      destination: fx.destination, initialDelayMs: 60_000_000, intervalMs: 60_000_000, paths: ['sessions', 'storages'], retain: 10,
    })
    expect(registered.map(tool => tool.name)).toEqual([HOME_BACKUP_TOOL_NAME])
    const tool = registered[0]!

    const snapshotResult = JSON.parse(await callTool(tool, { action: 'snapshot' })) as { snapshot: { name: string }; pruned: string[] }
    expect(snapshotResult.snapshot.name).toMatch(/^snapshot-/u)
    const listed = JSON.parse(await callTool(tool, { action: 'list' })) as { valid: string[]; entries: { name: string; status: string }[] }
    expect(listed.valid).toEqual([snapshotResult.snapshot.name])
    expect(listed.entries).toContainEqual(expect.objectContaining({ name: snapshotResult.snapshot.name, status: 'valid' }))
    const verified = JSON.parse(await callTool(tool, { action: 'verify', snapshot: snapshotResult.snapshot.name })) as { status: string; problems: unknown[] }
    expect(verified.status).toBe('valid')
    expect(verified.problems).toEqual([])

    await rm(join(fx.home, 'sessions', 'root.jsonl'))
    await writeFile(join(fx.home, 'sessions', '--ws--', 'session-a', 'session.v4.jsonl.zstd'), 'changed-via-tool-test')
    const plan = JSON.parse(await callTool(tool, { action: 'restore_plan', snapshot: snapshotResult.snapshot.name })) as {
      planDigest: string
      operations: { path: string; action: string }[]
      conflicts: unknown[]
    }
    expect(plan.conflicts).toEqual([])
    expect(plan.operations).toContainEqual(expect.objectContaining({ path: 'sessions/root.jsonl', action: 'add' }))
    expect(plan.operations).toContainEqual(expect.objectContaining({ path: 'sessions/--ws--/session-a/session.v4.jsonl.zstd', action: 'overwrite' }))

    const liveError = await callTool(tool, {
      action: 'restore_execute', snapshot: snapshotResult.snapshot.name, planDigest: plan.planDigest,
    }).then(() => undefined, (reason: unknown) => reason as Error & { code?: string })
    expect(liveError?.code).toBe('HOME_BACKUP_HOME_ACTIVE')
    expect(liveError?.message).toContain('executeOfflineRestore')
    expect(await readFile(join(fx.home, 'sessions', '--ws--', 'session-a', 'session.v4.jsonl.zstd'), 'utf8')).toBe('changed-via-tool-test')

    await expect(callTool(tool, { action: 'verify' })).rejects.toMatchObject({ code: 'INVALID_ARGS' })
    await expect(callTool(tool, { action: 'restore_execute', snapshot: snapshotResult.snapshot.name })).rejects.toMatchObject({ code: 'INVALID_ARGS' })
    await expect(callTool(tool, { action: 'restore_execute', snapshot: snapshotResult.snapshot.name, planDigest: 'wrong-digest' }))
      .rejects.toMatchObject({ code: 'HOME_BACKUP_PLAN_STALE' })

    await fiber.dispose()
    expect(registered).toEqual([])
    const restored = await executeOfflineRestore({
      home: fx.home, destination: fx.destination, snapshot: snapshotResult.snapshot.name,
    }, plan.planDigest)
    expect(restored.added).toEqual(['sessions/root.jsonl'])
    expect(restored.overwritten).toContain('sessions/--ws--/session-a/session.v4.jsonl.zstd')
    expect(await readFile(join(fx.home, 'sessions', 'root.jsonl'), 'utf8')).toBe('root-session')
    expect(await readFile(join(fx.home, 'sessions', '--ws--', 'session-a', 'session.v4.jsonl.zstd'), 'utf8')).toBe('session-bytes')
  })
})
