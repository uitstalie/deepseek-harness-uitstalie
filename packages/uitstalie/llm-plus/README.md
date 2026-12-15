---
description: "The models.dev catalog extension for the pi-ai adapter: contributes models.dev provider models through the piAiCatalogs seam."
kind: "package-reference"
---

# @deepseek-ai/dsh-llm-plus

English | [中文](README.zh.md)

## Summary

`dsh-llm-plus` is the models.dev catalog extension for `@deepseek-ai/dsh-llm-pi-ai`. It registers one catalog source with `ctx.piAiCatalogs`, maps models.dev provider entries into pi-ai catalog model entries, and keeps the source in step with the models.dev service. A pi-ai profile references the source with `catalog: models-dev:<provider id>`. The package owns no adapter, protocol, OAuth flow, or remote service.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount this plugin in a composition that also mounts `@deepseek-ai/dsh-llm-pi-ai` and `@deepseek-ai/dsh-models-dev`. The pi-ai adapter provides `ctx.piAiCatalogs`; the models.dev service provides `ctx.modelsDev`. Without the models.dev service the plugin still registers an empty source, so a route that references it stays visible with a repair diagnostic instead of disappearing.

### Reference the catalog

Give a pi-ai provider route the catalog reference `<source>:<provider>`, where the source id is `models-dev` and the provider is the models.dev provider id. The external catalog's model list becomes the route's catalog and overrides the installed pi-ai catalog's fields; an explicit `models` list, `modelOverrides`, and route fields still win.

```yaml
- id: llm-pi-ai
  config:
    providers:
      deepseek-alt:
        api: openai-completions
        baseURL: https://api.deepseek.com
        apiKeyEnv: DEEPSEEK_API_KEY
        catalog: models-dev:deepseek
```

### Live catalog updates

The plugin registers its source immediately with an empty snapshot, then publishes a snapshot after `ctx.modelsDev.whenReady()` and on each `models-dev/updated` event. Replacing the snapshot makes the pi-ai adapter re-resolve every route that references the source. The registration is released with the plugin fiber.

### Removed routes configuration

A legacy row config carrying `routes` is refused at mount with a diagnostic pointing to the upgrade guide. Move those entries to `llm-pi-ai.providers`; the field mapping is in `docs/upgrade-guide/v0.2.3-alpha.4/llm-plus-routes-to-pi-ai/guide.md`.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the model metadata entries that `dsh-llm-pi-ai` resolves for a route whose profile names `catalog: models-dev:<provider id>`, while the pi-ai adapter owns request assembly and the model-visible wire format.

#### KV Cache effect

None directly: the extension only contributes model metadata and never alters a request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define the extension's current reach.

- **Model metadata only** — the extension maps ids, names, context windows, output caps, input modalities, and reasoning levels; models.dev extra parameters (`extraParams`, experimental modes) are not injected into pi-ai requests, which use the route's own `headers` and `body` fields instead.
- **No product OAuth surface** — the extension registers no OAuth flow, Remote service, or settings panel; native `llm-pi-ai` authorization flows stay available through the authorization seam, and existing `llm-plus/<route>` grants are not migrated.
- **Catalog availability is advisory** — while the models.dev catalog is unavailable or missing a provider, the route keeps its diagnostic and serves static or explicitly configured models when those exist.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is non-authoritative working context: open questions and directions that are not decided. Shipped behavior and accepted rationale live in the sections above and in the package code.

- The mapping from models.dev reasoning options to pi-ai `reasoningEfforts` lives in `src/api.ts`; extend it only with a models.dev value that maps to a pi-ai thinking level.

</details>
