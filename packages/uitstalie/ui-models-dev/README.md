---
description: "The models.dev settings section for users picking catalog providers and turning them into llm-pi-ai provider routes."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-models-dev

English | [中文](README.zh.md)

## Summary

`dsh-client-ui-models-dev` contributes the configuration page of the `@deepseek-ai/dsh-uitstalie-models` bundle through `plugins.bundle.config`: it lists the providers in the models.dev catalog, lets you pick the ones you want and edit their provider details, and submits new routes through the host `modelsDev` route service, which writes the `llm-pi-ai` namespace's `providers` dictionary and one-time credentials with conditional operations. The catalog, defaults, validation, materialization, preview, commit, and rollback are owned by `dsh-models-dev`; this package keeps only the controlled input/display state and calls `routeEditorMeta`, `defaultRouteDraft`, `previewRouteBatch`, and `commitRouteBatch` through the generated Remote. The llm-plus extension connects selected providers to the catalog. The page carries no OAuth panel and does not register a `settings.section`; Settings leaves self-developed entries to plugin pages.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

### Where it appears

The page registers into the Plugins page's `plugins.bundle.config` slot keyed by `@deepseek-ai/dsh-uitstalie-models`, so it appears on the FWK models bundle's page while the bundle is enabled. It shows the catalog as provider cards: each card names the provider, its npm dialect, endpoint, credential variable names, and model count. A search field narrows the list, and a provider with no catalog entry can still be added by hand.

### What you can do

Selecting a provider asks the host service for its default draft and opens the form: choose the models to expose, set the `api` protocol, `baseURL`, and `apiKeyEnv` reference, and optionally add `headers` and `body` JSON fields. The protocol choices come from `routeEditorMeta`, and no default, validation, or materialization rule lives in the browser. Saving sends the draft through `commitRouteBatch`: the host validates every field before writing, creates only new routes with the live `llm-pi-ai` revision, sends a one-time key only to credentials with an atomic set-if-absent, refuses an existing route or configured credential, and rolls back settings and newly created credentials if a later credential step fails. A one-time `apiKey` is never stored in settings or returned in previews/receipts. The section then lists the created route under your own routes; the existing edit/delete surface remains its separate browser path. Request headers and body live only in the `llm-pi-ai` provider route fields; the removed models-dev `extraParams` config fails load with a migration diagnostic naming those fields.

### Field names

The materialized route uses the native pi-ai schema: `api` (`openai-completions`, `openai-responses`, `anthropic-messages`, `google-generative-ai`), `apiKeyEnv`, `catalog`, and `models[].input`. Bulk edits preserve fields outside the edit surface, such as `catalog`, `models`, `modelOverrides`, `compat`, and image or retry settings.

-----

<a id="model-experience"></a>
## Model Experience

None, as the browser settings section only edits `llm-pi-ai` provider profiles; the host services that register and serve them own every model-visible effect.

#### KV Cache effect

None: the section contributes no request content.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits describe the section's current scope.

- **Settings surface only** — it lists and edits providers; it does not test a route or send a probe request.
- **Catalog-driven list** — without a mounted catalog service the list is empty, and only manual entry remains.
- **Route shape follows the adapter** — the form edits the fields `dsh-llm-pi-ai` accepts, so a new adapter field needs a matching form field here.
- **Deferred route-management work** — the host route service only creates new routes and missing credentials; editing/deleting routes and credential replacement stay on the existing `My routes` surface, and catalog list refresh/polling and empty `modelIds` subset semantics keep their current behavior.
- **No OAuth sign-in** — the section exposes no OAuth panel; authenicate routes with `apiKeyEnv`.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is non-authoritative working context: open questions and directions that are not decided. Shipped behavior and accepted rationale live in the sections above and in the package code.

- **A route can be edited but not probed; a test-connection action needs a host-side call that does not exist yet.**

</details>
