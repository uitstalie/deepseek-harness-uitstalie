---
kind: upgrade-guide
description: "models-dev extraParams and the deepseek-extra-params entry are removed; request headers and body are configured only on the llm-pi-ai provider route, and new routes are committed through the host route service with conditional credentials."
---

# models-dev extraParams removal and host route service

English | [中文](guide.zh.md)

## Change

`models-dev.extraParams`, its `resolveExtraParams`/`configuredBodyKeys` APIs, and the unmounted `@deepseek-ai/dsh-models-dev/deepseek-extra-params` entry are removed. A models-dev row that still sets `extraParams` fails to load with a diagnostic naming the route fields replacement. Request headers and body have one write location: `llm-pi-ai.providers.<routeId>.headers` and `llm-pi-ai.providers.<routeId>.body`, which the `llm-pi-ai` adapter sends on the wire.

Provider defaults, draft validation, model subset and route materialization, batch commit, and rollback moved from the browser store to the host `modelsDev` service. The service exposes `routeEditorMeta`, `defaultRouteDraft`, `previewRouteBatch`, and `commitRouteBatch`, and registers the `models_route` agent tool when a tool registry is mounted. New routes are created only when absent, settings writes carry the live namespace revision, one-time API keys go only through `ctx.credentials` with an atomic set-if-absent guard, an existing configured credential is never overwritten, and a later credential failure restores the prior settings conditionally and removes only unchanged credentials created by that call. The low-level `settings.mutate` and `credentials.set`/`unset` atoms remain callable.

## Migration

1. Remove `extraParams` from the `models-dev` row in every profile, home, or overlay patch.
2. Move each provider-level or model-level `headers` entry to the matching `llm-pi-ai.providers.<routeId>.headers` object. Move each `body` entry to `llm-pi-ai.providers.<routeId>.body`.
3. If the `@deepseek-ai/dsh-models-dev/deepseek-extra-params` entry is present in a custom composition, remove that row.
4. Start `dsh`; the models-dev row must load without the legacy diagnostic, and a request made through the route must carry the migrated headers and body.
