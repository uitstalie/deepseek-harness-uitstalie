/** Prompt variable provider used by compositions without the full personality capability. */
import { expect, test, vi } from 'vitest'
import { apply, inject, name } from '../src/name.ts'
import { DEFAULT_AGENT_NAME } from '../src/name-default.ts'

test('registers the deployment identity subject as the name prompt variable', () => {
  const variable = vi.fn()
  apply({ systemPrompt: { variable } } as never)
  expect(name).toBe('personality-name')
  expect(inject).toEqual(['systemPrompt'])
  expect(variable).toHaveBeenCalledOnce()
  const [key, provider] = variable.mock.calls[0] as [string, () => string]
  expect(key).toBe('name')
  expect(provider()).toBe(DEFAULT_AGENT_NAME)
})
