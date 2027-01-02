import { globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { stageLocalPackages } from '../scripts/pack-local-packages.ts'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'desktop-pack-input-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const stage = join(root, 'staging')
  mkdirSync(stage)
  function add(directory: string, name: string, extra: Record<string, unknown> = {}) {
    const source = join(root, directory)
    mkdirSync(source, { recursive: true })
    const file = join(source, 'package.json')
    writeFileSync(file, JSON.stringify({ name, version: '1.2.3', files: ['index.js'], ...extra }))
    writeFileSync(join(source, 'index.js'), 'export {}')
    writeFileSync(join(source, 'not-in-payload.txt'), 'not in files')
    return file
  }
  add('apps/desktop-host', '@deepseek-ai/dsh-desktop-host', { private: true })
  return { add, stage, pack: () => stageLocalPackages(root, stage, { platform: 'linux', arch: 'x64' }) }
}

it('stages only runtime packages and leaves checkout publication flags untouched', () => {
  const { add, stage, pack } = fixture()
  const cli = add('apps/cli', '@deepseek-ai/dsh', {
    publishConfig: { access: 'public' },
    dependencies: { '@deepseek-ai/dsh-feature': 'workspace:*' },
    devDependencies: { '@deepseek-ai/dsh-dev': 'workspace:*' },
  })
  add('packages/core/feature', '@deepseek-ai/dsh-feature', { private: true })
  add('packages/util/dev', '@deepseek-ai/dsh-dev')
  const original = readFileSync(cli, 'utf8')
  expect([...pack()]).toEqual(['@deepseek-ai/dsh', '@deepseek-ai/dsh-desktop-host', '@deepseek-ai/dsh-feature'])
  expect(readFileSync(cli, 'utf8')).toBe(original)
  const runtime = globSync('runtime/*/package.json', { cwd: stage })
  expect(runtime).toHaveLength(3)
  for (const path of runtime) {
    const manifest = JSON.parse(readFileSync(join(stage, path), 'utf8')) as Record<string, unknown>
    expect(manifest.private).toBe(true)
    expect(manifest).not.toHaveProperty('publishConfig')
  }
  expect(globSync('runtime/*/index.js', { cwd: stage })).toHaveLength(3)
  expect(globSync('versions/*/package.json', { cwd: stage })).toHaveLength(1)
  expect(globSync('**/not-in-payload.txt', { cwd: stage })).toEqual([])
})

it('rejects a missing local runtime dependency instead of resolving it from npm', () => {
  const { add, pack } = fixture()
  add('apps/cli', '@deepseek-ai/dsh', { dependencies: { '@deepseek-ai/dsh-feature': 'workspace:*' } })
  expect(pack).toThrow(/requires unpacked package @deepseek-ai\/dsh-feature/u)
})

it('refuses to pack an unrestricted directory', () => {
  const { add, pack } = fixture()
  add('apps/cli', '@deepseek-ai/dsh', { files: [] })
  expect(pack).toThrow(/explicit files list/u)
})
