/** Patch rows that target no composed entry must be reportable, not silently skipped. */
import { expect, it } from 'vitest'
import type { PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import { missingPatchTargets } from '../src/profile.ts'

const base: PatchOptions[] = [
  { insert: [
    { id: 'ui-settings-general', name: 'ui-settings-general' },
    { id: 'group', name: 'cordis:group', group: true, config: [{ id: 'nested', name: 'nested-plugin' }] },
  ] },
]

it('reports a patch row whose target entry does not exist, with its declared name', () => {
  const layers = [
    { label: 'base', patches: base },
    { label: 'bundle-a', patches: [
      { id: 'ui-settings-general', config: { welcomeNoticeVersion: '1' } },
      { id: 'jira-agent', name: '@deepseek-ai/dsh-jira-agent', config: {} },
    ] as PatchOptions[] },
  ]
  expect(missingPatchTargets(layers)).toEqual([
    { id: 'jira-agent', name: '@deepseek-ai/dsh-jira-agent', layer: 2, label: 'bundle-a' },
  ])
})

it('counts a target inside a nested group and ignores insert rows', () => {
  const layers = [{ label: 'bundle-a', patches: [
    { id: 'nested', config: { enabled: false } },
    { insert: [{ id: 'added', name: 'added-plugin' }] },
  ] as PatchOptions[] }]
  expect(missingPatchTargets([{ label: 'base', patches: base }, ...layers])).toEqual([])
})

it('reports every missing row in layer order and tolerates a row without a name', () => {
  const layers = [
    { label: 'base', patches: base },
    { label: 'bundle-a', patches: [{ id: 'retired-a', name: 'a' }] as PatchOptions[] },
    { label: 'profile patch', patches: [{ id: 'retired-b' }] as PatchOptions[] },
  ]
  expect(missingPatchTargets(layers)).toEqual([
    { id: 'retired-a', name: 'a', layer: 2, label: 'bundle-a' },
    { id: 'retired-b', layer: 3, label: 'profile patch' },
  ])
})

it('reports a disable a later layer inserts the target for, naming the disable layer', () => {
  const layers = [
    { label: '@deepseek-ai/dsh-base', patches: [
      { id: 'optional-tool-session-query', disabled: true },
    ] as PatchOptions[] },
    { label: '@deepseek-ai/dsh-experimental-session-search', patches: [
      { insert: [{ id: 'optional-tool-session-query', name: 'tool-session-query' }] },
    ] as PatchOptions[] },
  ]
  expect(missingPatchTargets(layers)).toEqual([
    { id: 'optional-tool-session-query', layer: 1, label: '@deepseek-ai/dsh-base' },
  ])
})
