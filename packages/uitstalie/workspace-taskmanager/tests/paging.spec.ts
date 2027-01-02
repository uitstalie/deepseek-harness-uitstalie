/**
 * Paged reads are the toolset's only bounded list surface: the page size is
 * clamped into the shared range and the cursor is an opaque offset, so a caller
 * repeating an unchanged query walks the same order.
 */
import { describe, expect, it } from 'vitest'
import {
  CURSOR_PARAM,
  DEFAULT_PAGE_SIZE,
  LIMIT_PARAM,
  MAX_PAGE_SIZE,
  pageOf,
  pageSize,
} from '../src/paging.ts'
import { WorkspaceRecordError } from '../src/errors.ts'

const items = Array.from({ length: 25 }, (_value, index) => `item-${index}`)

function refusal(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  throw new Error('expected the call to refuse')
}

describe('paging bounds', () => {
  it('advertises the shared page size and parameter shapes', () => {
    expect(DEFAULT_PAGE_SIZE).toBe(20)
    expect(MAX_PAGE_SIZE).toBe(100)
    expect(CURSOR_PARAM).toEqual({ type: 'string', description: 'Cursor a previous page returned; omit for the first page.' })
    expect(LIMIT_PARAM).toEqual({ type: 'integer', description: 'Page size, 1 to 100; defaults to 20.' })
  })

  it('clamps every requested size into the contract range', () => {
    expect(pageSize(undefined)).toBe(DEFAULT_PAGE_SIZE)
    expect(pageSize(0)).toBe(1)
    expect(pageSize(-5)).toBe(1)
    expect(pageSize(3.9)).toBe(3)
    expect(pageSize(100)).toBe(100)
    expect(pageSize(1000)).toBe(MAX_PAGE_SIZE)
  })
})

describe('cutting a page', () => {
  it('returns the first page and the cursor of the next one', () => {
    expect(pageOf(items, 10, undefined)).toEqual({ items: items.slice(0, 10), nextCursor: '10' })
  })

  it('resumes from a cursor a previous page returned', () => {
    expect(pageOf(items, 10, '10')).toEqual({ items: items.slice(10, 20), nextCursor: '20' })
  })

  it('omits the next cursor on the last page', () => {
    expect(pageOf(items, 10, '20')).toEqual({ items: items.slice(20, 25) })
  })

  it('applies the default page size when the caller omits one', () => {
    const page = pageOf(items, undefined, undefined)
    expect(page.items).toHaveLength(DEFAULT_PAGE_SIZE)
    expect(page.nextCursor).toBe('20')
  })

  it('pages an empty result without a cursor', () => {
    expect(pageOf([], undefined, undefined)).toEqual({ items: [] })
  })

  it('accepts a cursor that lands exactly on the end', () => {
    expect(pageOf(items, 10, '25')).toEqual({ items: [] })
  })

  it('refuses a cursor it did not issue', () => {
    for (const cursor of ['abc', '-1', '1.5', '', '25 ', '99999999999999999999', '26']) {
      const error = refusal(() => pageOf(items, 10, cursor))
      expect(error).toBeInstanceOf(WorkspaceRecordError)
      expect(error).toMatchObject({ code: 'WORKSPACE_CURSOR_INVALID' })
      expect((error as WorkspaceRecordError).message).toContain('pass the cursor a previous page returned')
    }
  })
})
