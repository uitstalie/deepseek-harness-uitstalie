/** Seat-profile tests: rendering switches, the brief text, and the fallback. */
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import {
  GENERAL_PURPOSE_SEAT,
  SEAT_BRIEF_SECTION_NAME,
  SEAT_BRIEF_TEXT,
  SEAT_PROFILES,
  seatProfileFor,
} from '../src/seat.ts'

test('dialogue seats render the full persona and the output style', () => {
  for (const preset of ['commander', 'cordis', 'allround', 'chat', GENERAL_PURPOSE_SEAT]) {
    expect(seatProfileFor(preset)).toEqual({ mode: 'dialogue', persona: 'full', style: 'full' })
  }
})

test('task seats render the brief identity and no output style', () => {
  for (const preset of ['actor', 'reviewer', 'subagent-slim', 'minimal', 'standard', 'ptc']) {
    expect(seatProfileFor(preset)).toEqual({ mode: 'task', persona: 'brief', style: 'off' })
  }
  expect(Object.keys(SEAT_PROFILES)).toEqual(expect.arrayContaining(['actor', 'reviewer', 'subagent-slim']))
})

test('every shipped web-app preset has a seat profile', () => {
  const directory = fileURLToPath(new URL('../../../bundle/web-app/presets', import.meta.url))
  const shipped = readdirSync(directory)
    .filter(file => file.endsWith('.patch.yml'))
    .map(file => file.replace(/\.patch\.yml$/, ''))
  expect(shipped.length).toBeGreaterThan(0)
  for (const preset of shipped) expect(SEAT_PROFILES[preset]).toBeDefined()
})

test('an absent or unregistered preset falls back to the general-purpose dialogue seat', () => {
  expect(seatProfileFor(undefined)).toEqual({ mode: 'dialogue', persona: 'full', style: 'full' })
  expect(seatProfileFor('unknown-preset')).toEqual(seatProfileFor(GENERAL_PURPOSE_SEAT))
})

test('the brief section defers the seat name and duties to the prompt variables', () => {
  expect(SEAT_BRIEF_SECTION_NAME).toBe('harness:seat-brief')
  expect(SEAT_BRIEF_TEXT).toContain('{{seat}}')
  expect(SEAT_BRIEF_TEXT).toContain('{{seat_duties}}')
  expect(SEAT_BRIEF_TEXT).toContain('do not adopt a voice')
})
