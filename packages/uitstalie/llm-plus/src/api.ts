/**
 * models.dev catalog extension for the pi-ai adapter.
 *
 * The plugin registers a `models-dev` catalog source with `ctx.piAiCatalogs`.
 * A `llm-pi-ai` profile references it with `catalog: models-dev:<provider id>`;
 * the adapter asks the source during profile resolution and re-resolves the
 * referencing routes whenever the source snapshot is replaced. The plugin owns
 * no adapter and no protocol: request assembly, replay, reasoning, images, and
 * hot route updates stay in `dsh-llm-pi-ai`.
 *
 * The catalog service loads asynchronously. The source is registered at once
 * with an empty snapshot and replaced after `whenReady()` and on every
 * `models-dev/updated`, so a route referencing the source stays editable while
 * the catalog is unavailable and gains its models when the catalog arrives.
 *
 * @module @deepseek-ai/dsh-llm-plus
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-llm-pi-ai'
import type {
  PiAiCatalogProvider,
  PiAiCatalogSource,
  PiAiModality,
  PiAiModelProfile,
  PiAiReasoningEfforts,
} from '@deepseek-ai/dsh-llm-pi-ai'
import type ModelsDevCatalog from '@deepseek-ai/dsh-models-dev'
import type { ModelDefaults, ModelsDevModel } from '@deepseek-ai/dsh-models-dev'

/** Cordis plugin name. */
export const name = 'llm-plus'

/** The catalog seam this extension contributes to. */
export const inject = ['piAiCatalogs']

/** Row configuration: the extension has none; the removed `routes` key is checked at mount. */
export type Config = Record<string, never>

/** Catalog source id referenced as `catalog: models-dev:<provider id>`. */
const SOURCE_ID = 'models-dev'

/** Wire spellings of the pi-ai effort levels models.dev may list. */
const EFFORT_LEVELS = new Set(['minimal', 'low', 'medium', 'high', 'xhigh', 'max'])

/**
 * Map a models.dev reasoning description to a pi-ai model-entry declaration.
 * `off`/`none` and a toggle declare the model's off switch without a wire
 * spelling (pi-ai dispatches the protocol's own off instruction); a named
 * effort keeps its spelling. Unknown values are ignored; when no effort level
 * beyond `off` survives, a model models.dev marks non-reasoning declares `false`
 * and every other case leaves the capability to the route's base catalog.
 * @param model - models.dev model entry.
 * @param defaults - mapped model defaults carrying reasoning options.
 * @returns the pi-ai reasoning declaration, or undefined to inherit.
 */
export function reasoningEffortsOf(
  model: ModelsDevModel,
  defaults: ModelDefaults,
): PiAiReasoningEfforts | false | undefined {
  if (model.reasoning === false) return false
  const values = defaults.reasoningEfforts ?? []
  const efforts: PiAiReasoningEfforts = {}
  let offered = false
  if (defaults.reasoningToggle === true || values.some(value => value === 'off' || value === 'none')) {
    efforts.off = null
  }
  for (const raw of values) {
    const level = raw.toLowerCase()
    if (!EFFORT_LEVELS.has(level)) continue
    if (efforts[level as keyof PiAiReasoningEfforts] !== undefined) continue
    efforts[level as keyof PiAiReasoningEfforts] = level
    offered = true
  }
  return offered ? efforts : undefined
}

/**
 * Convert one models.dev provider's models to pi-ai catalog entries.
 * @param catalog - the models.dev service.
 * @param providerId - models.dev provider id.
 * @returns the provider entry, or undefined when the catalog has none.
 */
function providerOf(catalog: ModelsDevCatalog, providerId: string): PiAiCatalogProvider | undefined {
  const provider = catalog.getProvider(providerId)
  if (provider === undefined) return undefined
  const models: PiAiModelProfile[] = []
  for (const model of Object.values(provider.models)) {
    const resolved = catalog.resolveModelDefaults(providerId, model.id)
    /* v8 ignore next -- provider.models came from the same catalog snapshot, so its model resolves defaults. */
    const defaults = resolved ?? {}
    const efforts = reasoningEffortsOf(model, defaults)
    const input = defaults.inputModalities
      ?.map(value => value.toLowerCase())
      .filter((value): value is PiAiModality => value === 'text' || value === 'image')
    models.push({
      id: model.id,
      ...model.name === undefined ? {} : { name: model.name },
      ...defaults.contextWindow === undefined ? {} : { contextWindow: defaults.contextWindow },
      ...defaults.maxTokens === undefined ? {} : { maxTokens: defaults.maxTokens },
      ...input === undefined || input.length === 0 ? {} : { input },
      ...efforts === undefined ? {} : { reasoningEfforts: efforts },
    })
  }
  return { models }
}

/**
 * Build the source snapshot over one catalog service instance.
 * @param catalog - the current models.dev service, or undefined when absent.
 * @returns the catalog source object.
 */
function catalogSource(catalog: ModelsDevCatalog | undefined): PiAiCatalogSource {
  return {
    id: SOURCE_ID,
    provider: providerId => catalog === undefined ? undefined : providerOf(catalog, providerId),
  }
}

/**
 * Register the models.dev catalog source and keep it synchronized with the
 * catalog service when one is mounted.
 * @param ctx - plugin context carrying `piAiCatalogs` and the optional `modelsDev` service.
 * @param config - raw row config; the removed `routes` key is refused here.
 * @throws {Error} when a legacy `routes` config is still present.
 */
export function apply(ctx: Context, config: Config = {}): void {
  if (Object.hasOwn(config, 'routes')) {
    throw /* plain-error: legacy */ new Error(
      'llm-plus: the routes setting moved to llm-pi-ai.providers;'
      + ' see docs/upgrade-guide/v0.2.3-alpha.4/llm-plus-routes-to-pi-ai/guide.md',
    )
  }
  const registration = ctx.piAiCatalogs.register(catalogSource(undefined))
  ctx.inject(['modelsDev'], (scoped) => {
    const catalog = scoped.modelsDev
    let disposed = false
    const publish = (): void => {
      try {
        registration.replace(catalogSource(catalog))
      } catch (error) {
        scoped.logger.error('llm-plus: the models.dev catalog snapshot could not be applied')
        scoped.logger.error(error)
      }
    }
    scoped.effect(() => {
      const off = scoped.on('models-dev/updated', publish)
      void catalog.whenReady().then(() => {
        if (!disposed) publish()
      })
      return () => {
        disposed = true
        off()
      }
    }, 'llm-plus.modelsDev.catalog')
  })
}
