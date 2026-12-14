/**
 * Pure intent-card rules: point identities, source validation, coverage against
 * a task brief, and post-execution alignment.
 *
 * Nothing here touches storage, so these specs call the rules directly and
 * assert the refusals a card or a receipt is checked against.
 */
import { expect, test } from 'vitest'
import { WorkspaceIntentError } from '../src/errors.ts'
import type { IntentItem, IntentItems, TaskAlignment } from '../src/records.ts'
import {
  INTENT_ITEMS_PER_KIND_MAX,
  INTENT_ITEM_TEXT_MAX_LENGTH,
  INTENT_RAW_TEXT_MAX_LENGTH,
  cardPoints,
  changedPointRefs,
  changedPointTexts,
  checkAlignment,
  checkCoverage,
  confirmationRequest,
  initialIntentStatus,
  isWorkspaceRelative,
  normalizeBriefItem,
  normalizeIntentItems,
  pointLabel,
} from '../src/intent-rules.ts'

/** One card part set with the given items and empty remaining parts. */
function card(part: Partial<IntentItems> = {}): IntentItems {
  return { goal: [], acceptance: [], boundaries: [], outputForm: [], ...part }
}

/** One item quoted from the user's words. */
function quoted(text: string): IntentItem {
  return { text, source: 'user-verbatim' }
}

/** One item inferred from the request, with an explicit reason. */
function inferred(text: string, reason = 'inferred from the request'): IntentItem {
  return { text, source: 'inference', reason }
}

const RAW = 'Do the thing, and check the report at notes/report.md.'

test('point labels are stable identities inside one part', () => {
  expect(pointLabel('acceptance', 0)).toBe('acceptance[0]')
  expect(pointLabel('outputForm', 3)).toBe('outputForm[3]')
})

test('card points flatten every part in report order', () => {
  const points = cardPoints(card({
    goal: [quoted('g')],
    acceptance: [quoted('a0'), quoted('a1')],
    boundaries: [quoted('b')],
    outputForm: [],
  }))

  expect(points.map(({ point }) => point)).toEqual([
    'goal[0]', 'acceptance[0]', 'acceptance[1]', 'boundaries[0]',
  ])
  expect(points[2]).toMatchObject({ kind: 'acceptance', index: 1, item: { text: 'a1' } })
})

test('a version is proposed only when something was inferred', () => {
  expect(initialIntentStatus(card({ goal: [quoted('g')] }))).toBe('active')
  expect(initialIntentStatus(card({ goal: [quoted('g'), inferred('i')] }))).toBe('proposed')
})

test('no inferred item carries no confirmation request', () => {
  expect(confirmationRequest('intent-1', 2, card({ goal: [quoted('g')] }))).toBeUndefined()
})

test('inferred items become one request with their reasons', () => {
  const request = confirmationRequest('intent-1', 2, card({
    goal: [inferred('i1')],
    acceptance: [{ text: 'i2', source: 'inference' }],
  }))

  expect(request).toEqual({
    requestId: 'confirm-intent-1-v2',
    items: [
      { point: 'goal[0]', text: 'i1', reason: 'inferred from the request' },
      {
        point: 'acceptance[0]',
        text: 'i2',
        reason: 'inferred from the request rather than quoted from the user',
      },
    ],
  })
})

test('a card needs the user\'s own words', () => {
  expect(() => normalizeIntentItems('', card({ goal: [quoted('g')] })))
    .toThrow(expect.objectContaining({ code: 'INTENT_INVALID', name: 'WorkspaceIntentError' }))
})

test('the raw request is bounded', () => {
  expect(() => normalizeIntentItems('x'.repeat(INTENT_RAW_TEXT_MAX_LENGTH + 1), card({ goal: [quoted('g')] })))
    .toThrow(new WorkspaceIntentError(
      `rawUserText is ${String(INTENT_RAW_TEXT_MAX_LENGTH + 1)} characters; the bound is ${String(INTENT_RAW_TEXT_MAX_LENGTH)}`,
      'INTENT_INVALID',
    ))
})

test('a card part accepts at most the item bound', () => {
  const items = Array.from({ length: INTENT_ITEMS_PER_KIND_MAX + 1 }, (_unused, index) => quoted(`g${String(index)}`))

  expect(() => normalizeIntentItems(RAW, card({ goal: items })))
    .toThrow(/goal holds 21 items; the bound is 20/u)
})

test('a card with no items at all is refused', () => {
  expect(() => normalizeIntentItems(RAW, card())).toThrow(/at least one goal/u)
})

test('an item needs text', () => {
  expect(() => normalizeIntentItems(RAW, card({ acceptance: [{ text: '   ', source: 'inference' }] })))
    .toThrow(/acceptance\[0\] has empty text/u)
})

test('an item text is bounded', () => {
  expect(() => normalizeIntentItems(RAW, card({ goal: [inferred('x'.repeat(INTENT_ITEM_TEXT_MAX_LENGTH + 1))] })))
    .toThrow(new RegExp(`goal\\[0\\] is ${String(INTENT_ITEM_TEXT_MAX_LENGTH + 1)} characters`, 'u'))
})

test('a verbatim item must be copied from the user\'s words', () => {
  expect(() => normalizeIntentItems(RAW, card({ goal: [quoted('words the user never wrote')] })))
    .toThrow(/marked user-verbatim but its text is not copied/u)

  const normalized = normalizeIntentItems(RAW, card({ goal: [quoted('Do the thing')] }))
  expect(normalized.goal).toEqual([quoted('Do the thing')])
})

test('an anchored item needs a workspace-relative document', () => {
  expect(() => normalizeIntentItems(RAW, card({ goal: [{ text: 't', source: 'user-anchor' }] })))
    .toThrow(/no workspace-relative anchor path/u)
  expect(() => normalizeIntentItems(RAW, card({
    goal: [{ text: 't', source: 'user-anchor', anchor: { path: '/etc/passwd' } }],
  }))).toThrow(/no workspace-relative anchor path/u)

  const normalized = normalizeIntentItems(RAW, card({
    goal: [
      { text: 't', source: 'user-anchor', anchor: { path: 'notes/report.md' } },
      { text: 'u', source: 'user-anchor', anchor: { path: 'notes/report.md', heading: 'Report' } },
    ],
  }))
  expect(normalized.goal[0]).toEqual({ text: 't', source: 'user-anchor', anchor: { path: 'notes/report.md' } })
  expect(normalized.goal[1]).toEqual({
    text: 'u',
    source: 'user-anchor',
    anchor: { path: 'notes/report.md', heading: 'Report' },
  })
})

test('an inferred item keeps an explicit reason or states the default one', () => {
  const normalized = normalizeIntentItems(RAW, card({
    goal: [inferred('a', '  because the brief says so  '), { text: 'b', source: 'inference', reason: '   ' }],
  }))

  expect(normalized.goal).toEqual([
    { text: 'a', source: 'inference', reason: 'because the brief says so' },
    { text: 'b', source: 'inference', reason: 'inferred from the request rather than quoted from the user' },
  ])
})

test('an anchor path stays below the workspace root', () => {
  expect(isWorkspaceRelative('notes/report.md')).toBe(true)
  expect(isWorkspaceRelative('docs\\report.md')).toBe(true)
  expect(isWorkspaceRelative('')).toBe(false)
  expect(isWorkspaceRelative('/abs/path')).toBe(false)
  expect(isWorkspaceRelative('..')).toBe(false)
  expect(isWorkspaceRelative('a/../b')).toBe(false)
  expect(isWorkspaceRelative('a\\..\\b')).toBe(false)
})

test('every point of a correction with no previous version counts as changed', () => {
  const next = card({ goal: [quoted('g')], acceptance: [quoted('a')] })

  expect(changedPointTexts(undefined, next)).toEqual(['g', 'a'])
  expect(changedPointRefs(undefined, next)).toEqual(['goal[0]', 'acceptance[0]'])
})

test('a correction reports only the points whose text changed', () => {
  const previous = card({ goal: [quoted('g')], acceptance: [quoted('old')] })
  const next = card({ goal: [quoted('g')], acceptance: [quoted('new')] })

  expect(changedPointTexts(previous, next)).toEqual(['new'])
  expect(changedPointRefs(previous, next)).toEqual(['acceptance[0]'])
})

test('brief items compare after collapsing whitespace', () => {
  expect(normalizeBriefItem('  one   two\nthree ')).toBe('one two three')
})

test('every card point must be covered or explicitly waived', () => {
  const items = card({ acceptance: [quoted('a')], boundaries: [quoted('b')] })
  const check = checkCoverage(
    items,
    ['a brief item', '   '],
    [
      { point: 'acceptance[0]', brief: ' a brief   item' },
      { point: 'acceptance[9]', brief: 'a brief item' },
    ],
    [{ point: 'boundaries[0]', reason: '   ' }, { point: 'boundaries[9]', reason: 'gone' }],
  )

  expect(check.missing).toEqual([{ point: 'boundaries[0]', reason: 'the non-coverage waiver has no reason' }])
  expect(check.unknown).toEqual(['acceptance[9]', 'boundaries[9]'])
})

test('a point that is both mapped and waived is reported', () => {
  const check = checkCoverage(
    card({ acceptance: [quoted('a')] }),
    ['a brief item'],
    [{ point: 'acceptance[0]', brief: 'a brief item' }],
    [{ point: 'acceptance[0]', reason: 'out of scope' }],
  )

  expect(check.missing).toEqual([{ point: 'acceptance[0]', reason: 'the point is both mapped and waived; choose one' }])
  expect(check.unknown).toEqual([])
})

test('a coverage entry must name a brief item', () => {
  const check = checkCoverage(
    card({ acceptance: [quoted('a')] }),
    ['a brief item'],
    [{ point: 'acceptance[0]', brief: 'no such brief item' }],
    undefined,
  )

  expect(check.missing).toEqual([{
    point: 'acceptance[0]',
    reason: 'coverage names no item of the task brief: "no such brief item"',
  }])
})

test('a point with neither coverage nor waiver stays missing', () => {
  const check = checkCoverage(card({ acceptance: [quoted('a')] }), ['a brief item'], undefined, undefined)

  expect(check.missing).toEqual([{ point: 'acceptance[0]', reason: 'no coverage entry and no non-coverage reason' }])
  expect(check.unknown).toEqual([])
})

test('a covered point with a matching brief item passes', () => {
  const check = checkCoverage(
    card({ acceptance: [quoted('a')] }),
    ['a brief item'],
    [{ point: 'acceptance[0]', brief: 'a brief item' }],
    [],
  )

  expect(check).toEqual({ missing: [], unknown: [] })
})

test('an explicit waiver with a reason passes', () => {
  const check = checkCoverage(
    card({ acceptance: [quoted('a')] }),
    [],
    undefined,
    [{ point: 'acceptance[0]', reason: 'handled by another task' }],
  )

  expect(check).toEqual({ missing: [], unknown: [] })
})

test('an alignment against another card version is refused', () => {
  const items = card({ acceptance: [quoted('a')] })

  expect(() => checkAlignment(items, {
    intentId: 'other-intent',
    intentVersion: 1,
    acceptance: [],
    boundaries: [],
    outputForm: [],
  }, 'intent-1', 1)).toThrow(/alignment checks other-intent v1/u)

  expect(() => checkAlignment(items, {
    intentId: 'intent-1',
    intentVersion: 2,
    acceptance: [],
    boundaries: [],
    outputForm: [],
  }, 'intent-1', 1)).toThrow(/alignment checks intent-1 v2/u)
})

test('an alignment reports unknown, duplicated, unevidenced, and missing points', () => {
  const items = card({
    goal: [quoted('g')],
    acceptance: [quoted('a0'), quoted('a1')],
    boundaries: [quoted('b')],
    outputForm: [quoted('o')],
  })
  const alignment: TaskAlignment = {
    intentId: 'intent-1',
    intentVersion: 1,
    acceptance: [
      { point: 'acceptance[0]', status: 'satisfied', evidence: 'test/a.spec.ts' },
      { point: 'goal[0]', status: 'satisfied', evidence: 'test/goal.spec.ts' },
    ],
    boundaries: [{ point: 'boundaries[0]', status: 'violated', evidence: 'test/b.spec.ts' }],
    outputForm: [{ point: 'outputForm[0]', status: 'not_matched', evidence: '  ' }],
  }

  const check = checkAlignment(items, alignment, 'intent-1', 1)

  expect(check.missing).toEqual(['acceptance[1]'])
  expect(check.unknown).toEqual(['goal[0]', 'outputForm[0] (no evidence)'])
  expect(check.unsatisfied).toEqual([])
  expect(check.violated).toEqual(['boundaries[0]'])
  expect(check.notMatched).toEqual(['outputForm[0]'])
})

test('a repeated card point is reported instead of counted twice', () => {
  const check = checkAlignment(card({ acceptance: [quoted('a')] }), {
    intentId: 'intent-1',
    intentVersion: 1,
    acceptance: [
      { point: 'acceptance[0]', status: 'satisfied', evidence: 'test/a.spec.ts' },
      { point: 'acceptance[0]', status: 'satisfied', evidence: 'test/a.spec.ts' },
    ],
    boundaries: [],
    outputForm: [],
  }, 'intent-1', 1)

  expect(check.missing).toEqual([])
  expect(check.unknown).toEqual(['acceptance[0]'])
})

test('a reported not-satisfied point is listed and the rest stay quiet', () => {
  const items = card({ acceptance: [quoted('a')], boundaries: [quoted('b')], outputForm: [quoted('o')] })
  const check = checkAlignment(items, {
    intentId: 'intent-1',
    intentVersion: 3,
    acceptance: [{ point: 'acceptance[0]', status: 'not_satisfied', evidence: 'test/a.spec.ts' }],
    boundaries: [{ point: 'boundaries[0]', status: 'respected', evidence: 'no change' }],
    outputForm: [{ point: 'outputForm[0]', status: 'matched', evidence: 'report.md' }],
  }, 'intent-1', 3)

  expect(check.missing).toEqual([])
  expect(check.unknown).toEqual([])
  expect(check.unsatisfied).toEqual(['acceptance[0]'])
  expect(check.violated).toEqual([])
  expect(check.notMatched).toEqual([])
})
