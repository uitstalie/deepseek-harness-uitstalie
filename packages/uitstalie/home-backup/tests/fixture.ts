import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runBackup, snapshotName, type BackupRequest, type BackupSelection } from '../src/backup.ts'

export const AT = new Date('2026-10-26T08:16:37.123Z')

/** Root directories created by one test file, removed by its afterEach. */
export class TempRoots {
  private readonly roots: string[] = []

  async make(prefix: string): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), prefix))
    this.roots.push(root)
    return root
  }

  async cleanup(): Promise<void> {
    await Promise.all(this.roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
  }
}

export interface Fixture {
  readonly root: string
  readonly home: string
  readonly destination: string
}

/** A home with two selected entries, one profile with config plus node_modules, and credentials. */
export async function makeFixture(roots: TempRoots, prefix = 'dsh-home-backup-'): Promise<Fixture> {
  const root = await roots.make(prefix)
  const home = join(root, 'home')
  const destination = join(root, 'backups')
  await mkdir(join(home, 'sessions', '--ws--', 'session-a'), { recursive: true })
  await writeFile(join(home, 'sessions', '--ws--', 'session-a', 'session.v4.jsonl.zstd'), 'session-bytes')
  await writeFile(join(home, 'sessions', 'root.jsonl'), 'root-session')
  await mkdir(join(home, 'storages'), { recursive: true })
  await writeFile(join(home, 'storages', 'workspace.json'), '{"workspaces":[]}')
  await mkdir(join(home, 'profiles', 'web', 'node_modules', 'dep'), { recursive: true })
  await writeFile(join(home, 'profiles', 'web', 'package.json'), '{"name":"profile"}')
  await writeFile(join(home, 'profiles', 'web', 'cordis.patch.yml'), '- id: ui\n')
  await writeFile(join(home, 'profiles', 'web', 'node_modules', 'dep', 'index.js'), 'ignored')
  await writeFile(join(home, '.credentials.yaml'), 'token: TOP-SECRET-CREDENTIAL\n')
  await mkdir(join(home, 'memory'), { recursive: true })
  await writeFile(join(home, 'memory', 'GLOBAL.md'), 'uncovered memory')
  return { root, home, destination }
}

export function makeRequest(
  fx: Fixture,
  at: Date = AT,
  selection: Partial<BackupSelection> = {},
  retain = 24,
): BackupRequest {
  return {
    home: fx.home,
    destination: fx.destination,
    retain,
    selection: { paths: ['sessions', 'storages'], profileConfig: true, credentials: false, ...selection },
    now: () => at,
  }
}

export async function snapshotsIn(destination: string): Promise<string[]> {
  const entries = await readdir(destination, { withFileTypes: true })
  return entries.filter(entry => entry.isDirectory() && entry.name.startsWith('snapshot-')).map(entry => entry.name).sort()
}

export function sha256(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex')
}

/** Write a format-2 snapshot by hand around the supplied files, computing correct integrity metadata. */
export async function writeSnapshot(
  destination: string,
  home: string,
  name: string,
  files: Record<string, string>,
  options: { format?: 1 | 2; credentials?: boolean; extraManifest?: Record<string, unknown> } = {},
): Promise<string> {
  const directory = join(destination, name)
  await mkdir(directory, { recursive: true })
  const directories = new Set<string>()
  const records: { path: string; size: number; sha256: string; role: 'entry' | 'profile-config' | 'credentials' }[] = []
  const entryPaths = ['sessions', 'storages']
  for (const [path, content] of Object.entries(files)) {
    const parts = path.split('/')
    await mkdir(join(directory, ...parts.slice(0, -1)), { recursive: true })
    await writeFile(join(directory, ...parts), content)
    for (let index = 1; index < parts.length; index += 1) directories.add(parts.slice(0, index).join('/'))
    const role = path === '.credentials.yaml' ? 'credentials'
      : entryPaths.some(entry => path === entry || path.startsWith(`${entry}/`)) ? 'entry'
        : /^profiles\/[^/]+\/(package\.json|pnpm-workspace\.yaml|cordis\.yml|cordis\.patch\.yml)$/u.test(path) ? 'profile-config'
          : 'entry'
    records.push({ path, size: Buffer.byteLength(content), sha256: sha256(content), role })
  }
  records.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
  const entries = entryPaths.map((entry) => {
    const matching = records.filter(record => record.role === 'entry' && (record.path === entry || record.path.startsWith(`${entry}/`)))
    return { path: entry, files: matching.length, bytes: matching.reduce((sum, record) => sum + record.size, 0) }
  })
  const manifest: Record<string, unknown> = {
    format: 2,
    name,
    createdAt: '2026-11-20T08:00:00.000Z',
    home,
    credentials: options.credentials ?? false,
    entries,
    inventory: [],
    integrity: { algorithm: 'sha256', files: records, directories: [...directories].sort() },
    ...options.extraManifest,
  }
  if ((options.format ?? 2) === 1) {
    delete manifest.integrity
    manifest.format = 1
  }
  await writeFile(join(directory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return directory
}

export async function readManifest(directory: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8')) as Record<string, unknown>
}

export async function backupFixture(fx: Fixture, at: Date = AT, selection: Partial<BackupSelection> = {}): Promise<string> {
  const result = await runBackup(makeRequest(fx, at, selection))
  return result.snapshot.name
}

export { snapshotName }
