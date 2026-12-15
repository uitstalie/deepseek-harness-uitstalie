/**
 * External model catalogs contributed by extension plugins.
 *
 * A profile names one with `catalog: "<source id>:<provider id>"`; the adapter
 * asks the registered source synchronously during profile resolution. A source
 * owns its own loading and caching and republishes a new source object when its
 * snapshot changes, which re-resolves the routes that reference it.
 *
 * @module dsh-llm-pi-ai/catalog-source
 */
import { FiberState, Service } from '@deepseek-ai/cordis'
import type { Context } from '@deepseek-ai/cordis'
import type { PiAiModelProfile } from './catalog.ts'

/** One provider entry an external catalog source describes. */
export interface PiAiCatalogProvider {
  /** Models of this provider, in display order, in profile model-entry terms. */
  models: readonly PiAiModelProfile[]
}

/** One catalog source registered by an extension plugin. */
export interface PiAiCatalogSource {
  /** Stable source id used as the prefix of a profile's `catalog` reference. */
  readonly id: string
  /**
   * Resolve one provider id in this source.
   * @param providerId - provider id scoped to this source.
   * @returns the provider's model entries, or undefined when the source has no loaded entry for it.
   */
  provider(providerId: string): PiAiCatalogProvider | undefined
}

/** One registered catalog source; calling the handle withdraws the registration. */
export interface PiAiCatalogRegistration {
  (): void
  /**
   * Replace the source served under the same id.
   * @param source - complete next source under the same id.
   */
  replace(source: PiAiCatalogSource): void
}

/** Service through which extension plugins contribute external model catalogs to the pi-ai adapter. */
export interface PiAiCatalogs {
  /**
   * Register one catalog source for the calling plugin; the registration is withdrawn with that plugin.
   * @param source - the source, identified by its `id`.
   * @returns the registration handle.
   */
  register(source: PiAiCatalogSource): PiAiCatalogRegistration
  /**
   * The currently registered sources, by source id.
   * @returns a snapshot map of the registered sources.
   */
  sources(): ReadonlyMap<string, PiAiCatalogSource>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** External model catalogs registered with the pi-ai adapter. */
    piAiCatalogs: PiAiCatalogs
  }
}

/** One registered source and the plugin that registered it. */
interface Registration {
  source: PiAiCatalogSource
  caller: Context
  sequence: number
}

/**
 * Keeps every registered catalog source and publishes the current snapshot map
 * to its owner adapter whenever a registration or replacement lands.
 */
export class PiAiCatalogRegistry extends Service implements PiAiCatalogs {
  private readonly registrations = new Map<string, Registration>()
  private sequence = 0
  private published: ReadonlyMap<string, PiAiCatalogSource> = new Map()

  /**
   * @param owner - the adapter plugin's context, which owns the service.
   * @param publish - applies the new source snapshot to the adapter; a throw rejects the change and must leave the
   * previously published sources applied.
   */
  constructor(private readonly owner: Context, private readonly publish: (sources: ReadonlyMap<string, PiAiCatalogSource>) => void) {
    super(owner, 'piAiCatalogs')
  }

  sources(): ReadonlyMap<string, PiAiCatalogSource> {
    return this.published
  }

  register(source: PiAiCatalogSource): PiAiCatalogRegistration {
    if (typeof source.id !== 'string' || source.id.length === 0) {
      throw /* plain-error: legacy */ new Error('llm-pi-ai: a catalog source needs a non-empty id')
    }
    if (this.registrations.has(source.id)) {
      throw /* plain-error: legacy */ new Error(`llm-pi-ai: catalog source "${source.id}" is already registered`)
    }
    const caller = this.ctx
    const registration: Registration = { source, caller, sequence: this.sequence++ }
    let active: Registration | undefined
    const dispose = caller.effect(() => {
      this.registrations.set(source.id, registration)
      try {
        this.commit()
      } catch (error) {
        this.registrations.delete(source.id)
        throw error
      }
      active = registration
      return () => {
        active = undefined
        this.registrations.delete(source.id)
        // A stopping adapter releases its routes and sources itself.
        if (this.owner.fiber.state === FiberState.ACTIVE) this.commit()
      }
    }, 'piAiCatalogs.register()')
    const handle = (() => void dispose()) as PiAiCatalogRegistration
    handle.replace = (next) => {
      if (active === undefined) throw /* plain-error: legacy */ new Error('llm-pi-ai: a withdrawn catalog registration cannot replace its source')
      if (next.id !== active.source.id) {
        throw /* plain-error: legacy */ new Error(`llm-pi-ai: catalog registration "${active.source.id}" cannot change its id to "${next.id}"`)
      }
      const previous = active.source
      active.source = next
      try {
        this.commit()
      } catch (error) {
        active.source = previous
        throw error
      }
    }
    return handle
  }

  private commit(): void {
    const next = new Map<string, PiAiCatalogSource>()
    for (const [id, registration] of this.registrations) next.set(id, registration.source)
    const previous = this.published
    this.published = next
    try {
      this.publish(next)
    } catch (error) {
      this.published = previous
      throw error
    }
  }
}
