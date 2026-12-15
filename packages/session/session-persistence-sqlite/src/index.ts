/** SQLite Session persistence and event storage. @module */
import { Context, type Fiber } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { JsonlSessionPersistence } from '@deepseek-ai/dsh-session-persistence-jsonl'
import type { Config as JsonlConfigOptions } from '@deepseek-ai/dsh-session-persistence-jsonl'
import { SqliteSessionPersistence } from './persistence.ts'
import type { Recovery } from './sqlite.ts'

/** Loader label for the SQLite Session persistence provider. */
export const name = 'session-persistence-sqlite'

/** Storage root, the JSONL settings used when importing legacy Sessions, and the database recovery mode. */
export type Config = JsonlConfigOptions & {
  /** What an open does when the database cannot be used; see {@link Recovery}. */
  recovery?: Recovery
  /** Days without an open or append before archiving an idle Session, or `0` to disable archiving. Defaults to `30`. */
  coldAfterDays?: number
}

// The JSONL backend owns the durable compression values; this mirrors its schema for the same legacy-reader
// option, because importing that plugin entry here would evaluate it without its Loader row.
const LegacyJsonlCompressionSchema: z<NonNullable<JsonlConfigOptions['compression']>> = z.union([
  z.const('zstd'),
  z.const('none'),
]).default('zstd')

/** Validate the storage root, legacy JSONL reader settings, and recovery mode. */
export const Config: z<Config> = z.object({
  root: z.string().required(),
  compression: LegacyJsonlCompressionSchema,
  listConcurrency: z.natural().min(1).default(3),
  recovery: z.union([z.const('replace'), z.const('report')]).default('replace'),
  coldAfterDays: z.natural().max(36500).default(30),
})

/**
 * Provide SQLite persistence and retain storage resources through consumer unload.
 * @param ctx - plugin context owning the provider and its resources.
 * @param config - storage root and legacy JSONL reader settings.
 * @returns resolves after the persistence service is registered.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  let service!: Fiber
  let legacy: JsonlSessionPersistence | undefined
  ctx.effect(function* () {
    const resources = ctx.plugin({ name: 'session-segment-resources', apply() {} })
    yield resources.dispose
    service = ctx.plugin({
      name: 'session-persistence-sqlite-service',
      apply(serviceCtx: Context) {
        legacy = new JsonlSessionPersistence(serviceCtx.isolate('sessionPersistence'), config)
        new SqliteSessionPersistence(serviceCtx, resources.ctx, config, legacy)
      },
    })
    yield service.dispose
  }, 'session-persistence-sqlite resources')
  await service.await()
  /* v8 ignore next 3 -- the inner plugin constructs the legacy reader before its fiber settles. */
  if (legacy === undefined) {
    throw /* plain-error: legacy */ new Error('session-persistence-sqlite: the service plugin did not construct the legacy reader')
  }
  // The legacy reader imports v4 logs on first open, so it runs the same stored
  // event-type pass the JSONL provider runs; a refused root must stop boot here
  // instead of failing later during an import.
  try {
    await legacy.checkStoredVocabulary()
  } catch (error: unknown) {
    ctx.logger.error(error instanceof Error ? error.message : String(error))
    throw error
  }
}
