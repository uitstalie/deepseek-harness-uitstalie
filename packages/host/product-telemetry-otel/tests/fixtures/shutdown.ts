/** Product telemetry disposal must report the drain outcome and leave the Host free to exit naturally. */
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type {} from '@deepseek-ai/dsh-host-product-telemetry-otel'
import { bootProductionProfile } from '../../../../test-support/loader-smoke/tests/fixtures/production-profile.ts'
import { createProcessShutdown } from '../../../../../apps/cli/src/process-shutdown.ts'

const configPath = process.argv[2]
if (configPath === undefined) throw new Error('product telemetry fixture requires an overlay')
const statePath = resolve(process.cwd(), process.env['DSH_TELEMETRY_SHUTDOWN_STATE'] ?? 'telemetry-shutdown.json')
const ctx = await bootProductionProfile({ binName: 'product-telemetry-shutdown-test', profile: 'headless', overlayPaths: [configPath] })
const telemetry = ctx.get('productTelemetry')
if (telemetry === undefined) throw new Error('product telemetry did not activate')
telemetry.emit({ eventName: 'telemetry.synthetic', timestamp: 1_800_000_000_000, body: 'Synthetic test' })
await createProcessShutdown(async () => {
  await ctx.fiber.dispose()
  // The default logger recorder keeps every message, so the drain's own warning
  // is the recorded event; nothing here waits on a wall clock to learn it.
  const warnings = ctx.logger.buffer
    .filter(message => message.type === 'warn' && String(message.args[0]).includes('telemetry'))
    .map(message => String(message.args[0]))
  await writeFile(statePath, JSON.stringify({ drained: true, warnings }))
}, () => { process.exit(2) }).shutdown(0)
