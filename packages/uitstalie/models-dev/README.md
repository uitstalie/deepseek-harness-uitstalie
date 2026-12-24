---
description: "The models.dev catalog service for users and maintainers choosing routes, refreshing provider metadata, or debugging the on-disk cache."
kind: "package-reference"
---

# @deepseek-ai/dsh-models-dev

English | [中文](README.zh.md)

## Summary

`dsh-models-dev` fetches the models.dev catalog once per process, caches it on disk, and serves provider and model metadata to the packages that build LLM routes. It answers synchronous lookups — `getProvider`, `getModel`, and `resolveModelDefaults` — and owns the host route service: provider defaults, draft validation, model subset and route materialization, conditional batch writes, credential creation guards, rollback, the `models_route` agent tool, and the `modelsDev` Remote methods (`listCatalogProviders`, `listCatalogModels`, `routeEditorMeta`, `defaultRouteDraft`, `previewRouteBatch`, `commitRouteBatch`). It emits `models-dev/updated` whenever it adopts a new catalog. A failed fetch falls back to the cached copy and then to an empty catalog, so a consumer always gets an answer instead of an error.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

### What the service provides

Registry values come from the dataset and are advisory: a route resolves to a provider id, then to model metadata and harness-shaped defaults (`contextWindow`, `maxTokens`, modalities, reasoning). The service owns every new-route default and materialization rule; callers send draft fields, and the service reads the provider and its models from the host catalog instead of trusting caller-submitted route or model tables.

### Route service and agent tool

`routeEditorMeta()` returns the accepted wire protocols, `defaultRouteDraft(providerId)` builds the host-owned initial draft (`routeId` sanitization, protocol mapping from `npm`, and `displayName`/`baseURL`/`apiKeyEnv` defaults), `previewRouteBatch(drafts)` validates and materializes without any write, and `commitRouteBatch(drafts)` performs the guarded combination. The Web page, other RPC callers, and the `models_route` tool (`list_providers`, `list_models`, `default_draft`, `validate`, `preview`, `save`) all call this one service; the tool is registered through `ctx.inject(['tools'])` and is absent from compositions without a tool registry.

Preflight collects field-level issues before the first write: blank or invalid `routeId`, unknown catalog provider or model id, invalid protocol, non-object or non-JSON `headers`/`body`, invalid HTTP header names or values, duplicate batch targets, an existing route id, an invalid `apiKeyEnv` reference, and an existing credential reference all fail with a `RouteIssue` naming the provider and field. A preview returns the materialized routes and credential plan with the settings revision it read, and never includes an `apiKey` value.

`commitRouteBatch` reads the live `llm-pi-ai` namespace revision and passes it as the `expectedRevision` of the host `settings.mutate` call. It only creates routes that did not exist: an existing route, a concurrent writer for the same route id, or any concurrent namespace change fails explicitly instead of overwriting or retrying. After the settings write succeeds, each one-time `apiKey` is sent only to `ctx.credentials` through the atomic `setIfAbsent` operation; an already-configured reference is refused before any write and is never overwritten. If a later credential step fails, the service restores the exact prior user settings with a conditional `settings.replace` at the post-write revision and removes only credentials created by this call whose stored value is still unchanged (`unsetIfValue`). A concurrent settings change is never overwritten, a changed credential is preserved, and an incomplete rollback is reported as `modelsDev/rollback-failed` with the actual `settingsRestored`/revision and credential outcomes instead of success. Secrets never enter settings, the catalog cache, previews, receipts, tool results, or logs; diagnostics redact any echoed secret value. The low-level `settings.mutate` and `credentials.set`/`unset` atoms remain independently callable.

### Request parameter location and legacy migration

Request headers and body have one write location: the `llm-pi-ai` provider route fields `providers.<routeId>.headers` and `providers.<routeId>.body`, which the real `llm-pi-ai` adapter sends on the wire. The old `models-dev.extraParams` config, its `resolveExtraParams`/`configuredBodyKeys` APIs, and the unmounted `deepseek-extra-params` subpath have been removed. A models-dev row that still sets `extraParams` fails at load with a diagnostic naming this replacement; move each provider/model header and body entry into the corresponding `llm-pi-ai.providers.<routeId>.headers` or `.body` route field and remove the `models-dev.extraParams` section.

### Configuration

Only the source and cache knobs are configurable; the defaults suit a normal developer machine.

| Field | Default | Meaning |
|---|---|---|
| `sourceUrl` | the models.dev API endpoint | Catalog source for the network fetch |
| `cachePath` | `$DSH_HOME/cache/models-dev.json` | On-disk copy that survives restarts |
| `cacheTtlMs` | `3600000` | Age after which a fetch is attempted again |
| `timeoutMs` | `10000` | Network timeout for one fetch |
| `routeAliases` | `{ 'deepseek-official': 'deepseek' }` | Route names mapped onto dataset provider ids |

### Refresh and cache

The first request or the settings section triggers loading; concurrent callers share one in-flight refresh. A successful fetch writes the cache, a failed fetch keeps serving the cached copy, and a failure with no cache serves an empty catalog whose lookups return nothing rather than throwing.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the model routes, defaults, and validation the host route service resolves for the LLM consumers. Request headers and body are contributed only by the `llm-pi-ai` route fields.

#### KV Cache effect

None directly: the service contributes no request content, and the values it resolves become part of requests the LLM consumers own.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define what the catalog can be trusted for.

- **Advisory metadata, never policy** — a route or model missing from the dataset still works when configured explicitly; the catalog only fills in what the caller did not state.
- **One source shape** — only the models.dev payload layout is parsed; another registry would need its own parser.
- **Route store required** — preview and commit require the `llm-pi-ai` settings namespace; a composition without `@deepseek-ai/dsh-settings` can still use catalog lookups and defaults but fails route writes with `modelsDev/service-unavailable`.
- **New routes only** — `commitRouteBatch` only creates routes and missing one-time credentials; editing or deleting existing routes, credential replacement, and the deferred Models page refresh/empty-subset behaviors stay in their existing surfaces.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is non-authoritative working context: open questions and directions that are not decided. Shipped behavior and accepted rationale live in the sections above and in the package code.

- **The disk cache is keyed by path only; a second catalog source would need its own cache identity.**

</details>
