---
kind: upgrade-guide
description: "llm-plus routes move to llm-pi-ai providers, and llm-plus OAuth sign-in and the models page OAuth panel are removed."
---

# llm-plus routes move to llm-pi-ai providers

English | [中文](guide.zh.md)

## Change

`@deepseek-ai/dsh-llm-pi-ai` is the default pi-ai adapter again. `@deepseek-ai/dsh-llm-plus` is now only its models.dev catalog extension: it registers a `models-dev` catalog source with `ctx.piAiCatalogs` and no longer registers provider routes or owns an adapter.

A `llm-plus` row that still carries `routes` now fails to mount with a diagnostic naming this guide. Provider routes belong to `llm-pi-ai.providers.<route id>`; the Models.dev settings page and `ui-models-dev` now read and write that namespace (`llm-pi-ai.providers`). Route-level `body` is a native `llm-pi-ai` profile field applied to the request body pi-ai serializes, and the `llm-pi-ai` profile also accepts `catalog: models-dev:<provider id>` for models.dev catalog metadata.

Product OAuth login is removed: the `llmPlusAuth` Remote, the `llm-plus` authorization flows and grants, and the Models.dev page OAuth panel are gone. Native `llm-pi-ai` authorization flows stay through the authorization seam; saved `llm-plus/<route id>` credential records are not read or migrated.

## Migration

1. Move each route from `llm-plus.routes.<route id>` to `llm-pi-ai.providers.<route id>` in the profile patch (`cordis.patch.yml`) or home patch.
2. Rename and convert the route fields: `protocol` → `api` (`gemini` becomes `google-generative-ai`); `apiKeyRef` → `apiKeyEnv` (the reference name and its stored credential keep working); `modelsDevProvider: X` → `catalog: models-dev:X`; `models[].inputModalities` → `models[].input`; `models[].reasoningEfforts: ['off', 'high', 'max']` → `{ off: null, high: 'high', max: 'max' }`. `body`, `headers`, `displayName`, `baseURL`, `defaultMaxTokens`, and `retryPolicy` keep their names.
3. Remove `oauth` from every route; use `apiKeyEnv` for authentication. A stored `llm-plus/<route>` grant is not migrated, so sign in again or supply a key.
4. Map `requestImagePolicy` onto the native image fields (`requestImageMaxBytes`, `requestImageMaxDimension`, `requestImagePixelBudget`) as needed.
5. Start `dsh` and open the Models settings page: each route appears under its provider id, its key reference resolves, and the Models.dev page lists the same providers under `llm-pi-ai.providers`.
