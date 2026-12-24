/**
 * Agent-facing `home_backup` tool. One tool exposes the atomic operations
 * (immediate snapshot, list, verify, restore plan, restore execute) over the
 * plugin's configured home, destination, selection, and retention; every
 * operation is also callable directly from the package root.
 * @module @deepseek-ai/dsh-home-backup/tools
 */

import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { backupNow } from './backup.ts'
import { planRestore, executeRestoreWithDigest } from './restore.ts'
import { verifySnapshot, listSnapshots } from './verify.ts'
import type { BackupSelection } from './types.ts'

/** Model-facing tool name. */
export const HOME_BACKUP_TOOL_NAME = 'home_backup'

/** Resolved plugin settings shared by the tool operations. */
export interface HomeBackupToolSettings {
  /** Current Harness home. */
  readonly home: string
  /** Configured snapshot destination outside the home. */
  readonly destination: string
  /** Snapshots kept after a backup. */
  readonly retain: number
  /** Configured backup selection. */
  readonly selection: BackupSelection
  /** Clock for immediate snapshots. */
  readonly now: () => Date
}

/**
 * Build the home-backup tool definition for one resolved plugin configuration.
 * @param settings - current home, destination, retention, selection, and clock.
 * @returns the `home_backup` tool definition to register on the host tool registry.
 */
export function homeBackupTool(settings: HomeBackupToolSettings): ToolDefinition {
  return defineTool({
    lease: 'exempt',
    name: HOME_BACKUP_TOOL_NAME,
    description:
      'Inspect and operate the Harness home backup destination configured for this host. Actions: '
      + '`snapshot` writes an immediate snapshot outside the Harness home and applies retention; '
      + '`list` reports each snapshot entry as valid, legacy-unverified, foreign-home, or corrupt; '
      + '`verify` hashes every file of one format-2 snapshot and reports missing, truncated, tampered, extra, or path-escaping entries; '
      + '`restore_plan` is read-only and returns exact overwrite/add operations, directories to create, conflicts, and a planDigest; '
      + '`restore_execute` requires the reviewed planDigest and the same selection, re-verifies the snapshot and target, '
      + 'and refuses while the target home has a live harness process, including this harness\'s own home. '
      + 'For a stopped harness home, stop every dsh process and use the package\'s offline entry executeOfflineRestore in a separate Node process. '
      + 'Credentials are restored only when the snapshot contains them and `credentials` is true; tool results never include file contents.',
    parameters: {
      action: {
        type: 'string', required: true,
        enum: ['snapshot', 'list', 'verify', 'restore_plan', 'restore_execute'],
        description: 'Backup operation to run against the configured home and destination.',
      },
      snapshot: {
        type: 'string',
        description: 'Snapshot directory name such as snapshot-2026-01-02T03-04-05-000Z; required for verify, restore_plan, and restore_execute.',
      },
      paths: {
        type: 'array', items: { type: 'string' },
        description: 'For restore_plan/restore_execute: copied entry paths to restore; omit to select every entry copied into the snapshot.',
      },
      profileConfig: {
        type: 'boolean',
        description: 'For restore_plan/restore_execute: restore snapshotted profile configuration files; default true.',
      },
      credentials: {
        type: 'boolean',
        description: 'For restore_plan/restore_execute: restore the credentials file only when the snapshot contains it; default false.',
      },
      planDigest: {
        type: 'string',
        description: 'For restore_execute: planDigest returned by the reviewed restore_plan call with the same snapshot and selection.',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const request = {
        home: settings.home,
        destination: settings.destination,
        snapshot: args.snapshot ?? '',
        ...(args.paths === undefined ? {} : { paths: args.paths }),
        ...(args.profileConfig === undefined ? {} : { profileConfig: args.profileConfig }),
        ...(args.credentials === undefined ? {} : { credentials: args.credentials }),
      }
      switch (args.action) {
        case 'snapshot':
          return JSON.stringify(await backupNow({
            home: settings.home, destination: settings.destination, retain: settings.retain,
            selection: settings.selection, now: settings.now,
          }))
        case 'list':
          return JSON.stringify(await listSnapshots({ home: settings.home, destination: settings.destination }))
        case 'verify':
          if (args.snapshot === undefined) throw new ToolArgsError(['snapshot is required for verify'])
          return JSON.stringify(await verifySnapshot({
            home: settings.home, destination: settings.destination, snapshot: args.snapshot,
          }))
        case 'restore_plan':
          if (args.snapshot === undefined) throw new ToolArgsError(['snapshot is required for restore_plan'])
          return JSON.stringify(await planRestore(request))
        case 'restore_execute': {
          if (args.snapshot === undefined) throw new ToolArgsError(['snapshot is required for restore_execute'])
          if (args.planDigest === undefined) throw new ToolArgsError(['planDigest is required for restore_execute; call restore_plan first'])
          return JSON.stringify(await executeRestoreWithDigest(request, args.planDigest))
        }
      }
    },
    presentCall: args => ({ card: 'generic', title: `Home backup: ${args.action}`, kind: args.action === 'snapshot' || args.action === 'restore_execute' ? 'other' : 'read', rawInput: args }),
  })
}
