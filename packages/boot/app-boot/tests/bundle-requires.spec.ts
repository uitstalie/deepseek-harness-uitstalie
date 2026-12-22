/** Bundle requirement declaration validation, cycle detection, and dependency-first ordering. */
import { describe, expect, it } from 'vitest'
import {
  BundleRequiresError, findBundleRequiresCycle, orderBundleRequires, orderBundlesWithRequires, parseBundleRequires,
} from '../src/bundle-requires.ts'

describe('parseBundleRequires', () => {
  it('accepts absent and empty declarations and preserves valid order', () => {
    expect(parseBundleRequires(undefined, '@scope/bundle')).toEqual([])
    expect(parseBundleRequires([], '@scope/bundle')).toEqual([])
    expect(parseBundleRequires(['@scope/base', 'helper'], '@scope/bundle')).toEqual(['@scope/base', 'helper'])
  })

  it.each([
    ['not an array', 'helper', 'not-array', /not an array of package names/],
    ['an invalid name', ['../outside'], 'invalid', /invalid dsh\.bundle\.requires entry/],
    ['a self dependency', ['@scope/bundle'], 'self', /requires itself/],
    ['a duplicate dependency', ['helper', 'helper'], 'duplicate', /repeats helper/],
  ] as const)('rejects %s', (_name, requires, code, message) => {
    let thrown: unknown
    try { parseBundleRequires(requires, '@scope/bundle') }
    catch (error) { thrown = error }
    expect(thrown).toBeInstanceOf(BundleRequiresError)
    expect(thrown).toMatchObject({ code, packageName: '@scope/bundle' })
    expect((thrown as Error).message).toMatch(message)
  })
})

describe('bundle requirement graphs', () => {
  it('finds a cycle and orders an acyclic closure dependencies first', () => {
    expect(findBundleRequiresCycle(new Map([
      ['app', ['base', 'ui']],
      ['base', []],
      ['ui', ['base']],
    ]))).toBeUndefined()
    expect(orderBundleRequires(['app'], new Map([
      ['app', ['base', 'ui']],
      ['base', []],
      ['ui', ['base']],
    ]))).toEqual(['base', 'ui', 'app'])
    const cycle = findBundleRequiresCycle(new Map([
      ['a', ['b']],
      ['b', ['c']],
      ['c', ['a']],
    ]))
    expect(cycle).toEqual(['a', 'b', 'c', 'a'])
    expect(() => orderBundleRequires(['a'], new Map([
      ['a', ['b']],
      ['b', ['c']],
      ['c', ['a']],
    ]))).toThrow(/requirements form a cycle: a -> b -> c -> a/)
  })

  it('moves a required bundle before its selected dependent without disturbing other order', () => {
    const graph = new Map([
      ['core', []],
      ['extra', ['core']],
      ['other', []],
      ['child', ['extra']],
    ])
    expect(orderBundlesWithRequires(['core', 'other', 'child', 'extra'], graph))
      .toEqual(['core', 'other', 'extra', 'child'])
    expect(orderBundlesWithRequires(['core', 'extra'], graph)).toEqual(['core', 'extra'])
  })
})
