/**
 * A timed delivery that fails becomes a stored task state with an explicit retry point; the timer arms that point,
 * a retry repeats the same occurrence, and a successful delivery clears the state.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { createAfterScheduleRecord, createRRuleScheduleRecord } from '../src/domain.ts'
import { MAX_DELIVERY_FAILURE_REASON_LENGTH, type ScheduleTask } from '../src/storage.ts'
import { ScheduleRuntime, type ScheduleRuntimeLimits } from '../src/runtime.ts'
import type { ScheduleId } from '../src/types.ts'
import { agentFor, harness, seededTask, seedTasks, type HarnessAgent } from './harness.ts'

/** Configured retry delay of this fixture; it differs from the default so a hardcoded delay fails the suite. */
const RETRY_MS = 120_000
const LIMITS: ScheduleRuntimeLimits = {
  retention: { days: 30, records: 200 }, newSessionIntervalMs: 3_600_000, deliveryRetryMs: RETRY_MS,
}
const active: Awaited<ReturnType<typeof harness>>[] = []
const runtimes: ScheduleRuntime[] = []
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime('2026-09-16T00:00:00Z') })
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map(runtime => runtime.dispose()))
  await Promise.all(active.splice(0).map(test => test.ctx.fiber.dispose()))
  vi.restoreAllMocks()
  vi.useRealTimers()
})

/** Store one task, then run a runtime over its live value without the service. */
async function setup(tasks: ScheduleTask[], options: Parameters<typeof harness>[0] = {}) {
  const test = await harness(options)
  active.push(test)
  const agents = new Map<string, HarnessAgent>()
  test.resolve.mockImplementation(async (id) => {
    const agent = agents.get(id)
    return agent === undefined
      ? { error: new RemoteError('session/not-found', `missing ${id}`, { sessionId: id }) }
      : { agent }
  })
  const commit = vi.fn(async (next: ScheduleTask) => {
    tasks[tasks.findIndex(item => item.record.id === next.record.id)] = next
  })
  const runtime = new ScheduleRuntime(test.ctx, () => tasks, work => work(), commit, () => {}, LIMITS,
    test.resolveAgent, () => test.ctx.get('sessionController'), async () => undefined)
  runtimes.push(runtime)
  return { ...test, agents, commit, runtime }
}

/** One task delivering to one existing Session. */
function task(record: ScheduleTask['record'], sessionId: SessionId): ScheduleTask {
  return seededTask(record, { kind: 'session', sessionId })
}

it('stores the failure with its retry point, waits for that point, and clears it after the retry succeeds', async () => {
  const target = brandString<SessionId>('target')
  const record = createAfterScheduleRecord(brandString<ScheduleId>('retry-once'), 'Retry once', 1, Date.now(), 'Retry once')
  const tasks = [task(record, target)]
  const test = await setup(tasks)
  test.runtime.requestDrive()
  await vi.advanceTimersByTimeAsync(1000)
  expect(test.commit).toHaveBeenCalledOnce()
  expect(tasks[0]).toMatchObject({
    status: 'active',
    lastDeliveryFailure: {
      failedAt: '2026-09-16T00:00:01.000Z', reason: 'missing target', nextAttemptAt: '2026-09-16T00:02:01.000Z',
    },
  })
  expect(tasks[0]?.lastDelivery).toBeUndefined()

  // A drive request before the stored retry point scans the task without attempting it.
  test.runtime.requestDrive()
  await vi.advanceTimersByTimeAsync(0)
  expect(test.resolve).toHaveBeenCalledOnce()
  const agent = await agentFor(test.ctx, target)
  test.agents.set(target, agent)
  await vi.advanceTimersByTimeAsync(RETRY_MS - 1)
  expect(test.resolve).toHaveBeenCalledOnce()

  // The timer, armed at the stored point, repeats the one-shot's stored occurrence.
  await vi.advanceTimersByTimeAsync(1)
  expect(agent.followup).toHaveBeenCalledOnce()
  expect(tasks[0]).toMatchObject({
    status: 'ended', lastDelivery: { scheduledAt: record.scheduledAt, targetSessionId: target },
  })
  expect(tasks[0]?.lastDeliveryFailure).toBeUndefined()
})

it('retries the stored occurrence of a recurring rule before advancing it', async () => {
  const target = brandString<SessionId>('target')
  const record = createRRuleScheduleRecord(brandString<ScheduleId>('retry-rrule'), 'Retry daily', 'Retry daily',
    'DTSTART:20260916T000001Z\nRRULE:FREQ=DAILY', Date.now())
  const tasks = [task(record, target)]
  const test = await setup(tasks)
  test.runtime.requestDrive()
  await vi.advanceTimersByTimeAsync(1000)
  expect(tasks[0]?.lastDeliveryFailure).toBeDefined()

  const agent = await agentFor(test.ctx, target)
  test.agents.set(target, agent)
  await vi.advanceTimersByTimeAsync(RETRY_MS)
  // The retried occurrence is the one that failed, not the latest due one after the delay.
  expect(tasks[0]).toMatchObject({
    status: 'active',
    record: { scheduledAt: '2026-09-17T00:00:01.000Z' },
    lastDelivery: { scheduledAt: '2026-09-16T00:00:01.000Z', targetSessionId: target },
  })
  expect(tasks[0]?.lastDeliveryFailure).toBeUndefined()
})

it('stores a bounded failure message instead of a stack', async () => {
  const target = brandString<SessionId>('target')
  const record = createAfterScheduleRecord(brandString<ScheduleId>('retry-bounded'), 'Bounded', 1, Date.now(), 'Bounded')
  const tasks = [task(record, target)]
  const test = await setup(tasks)
  const agent = await agentFor(test.ctx, target)
  test.agents.set(target, agent)
  agent.followup.mockImplementation(() => { throw new Error(`Session unavailable: ${'x'.repeat(2_000)}`) })
  test.runtime.requestDrive()
  await vi.advanceTimersByTimeAsync(1000)
  const reason = tasks[0]?.lastDeliveryFailure?.reason ?? ''
  expect(reason).toHaveLength(MAX_DELIVERY_FAILURE_REASON_LENGTH)
  expect(reason.startsWith('Session unavailable: xxx')).toBe(true)
  expect(reason).not.toContain('\n')
  expect(reason).not.toContain(' at ')
})

it('reads the configured retry delay and the stored failure through the service read model', async () => {
  const target = brandString<SessionId>('target')
  const record = createAfterScheduleRecord(brandString<ScheduleId>('retry-config'), 'Retry config', 1, Date.now(), 'Retry config')
  const id = record.id
  const test = await harness({
    config: { deliveryRetrySeconds: 7 },
    beforeService: (_ctx, facility) => seedTasks(facility, [task(record, target)]),
  })
  active.push(test)
  test.resolve.mockRejectedValue(new RemoteError('session/not-found', 'missing target', { sessionId: target }))
  await vi.advanceTimersByTimeAsync(1000)
  const failure = {
    failedAt: '2026-09-16T00:00:01.000Z', reason: 'missing target', nextAttemptAt: '2026-09-16T00:00:08.000Z',
  }
  expect(await test.service.view({ id })).toMatchObject({ status: 'active', lastDeliveryFailure: failure })
  expect(await test.service.catalog()).toMatchObject([{ id, lastDeliveryFailure: failure }])

  const agent = await agentFor(test.ctx, target)
  test.resolve.mockResolvedValue({ agent })
  await vi.advanceTimersByTimeAsync(7_000)
  expect(agent.followup).toHaveBeenCalledOnce()
  const delivered = await test.service.view({ id })
  expect(delivered).toMatchObject({ status: 'ended', lastDelivery: { targetSessionId: target } })
  expect(delivered).not.toHaveProperty('lastDeliveryFailure')
})
