---
kind: upgrade-guide
description: "The feature.sessionIndexStatus and feature.sessionSearchDefaultBundle settings keys are removed; profile templates and the SQLite engine rows own those decisions."
---

# Removed the two session-search feature switches

English | [中文](guide.zh.md)

## Change

`feature.sessionIndexStatus` and `feature.sessionSearchDefaultBundle` are removed from the `feature` entry. The index switch never controlled the shipped `session-search-sqlite` warmup and only hid the state of the opt-in `session-query-sqlite` index. The template switch only changed the plugin manager's `selectedByDefault` display field; it never changed which bundles a new profile selected.

The literal lists in `PROFILE_TEMPLATES` are the only owner of which bundles a shipped profile selects by default. `session-search-sqlite.warmup` owns background warmup, and `session-query-sqlite.openAt` and `indexAt` own opening and background building of that engine. `FeatureService` now rejects unknown switch names at load, so a profile or settings file that still sets either removed key fails to load with the unknown switch named.

## Migration

1. Remove `sessionIndexStatus` and `sessionSearchDefaultBundle` from the `feature` entry in profile patches and saved settings.
2. To change background indexing, edit the engine row (`warmup` on `session-search-sqlite`, or `openAt` and `indexAt` on `session-query-sqlite`) or the profile's bundle list; to change a new shipped profile's default selection, use a template that contains or omits the bundle.
3. Start the profile and confirm that loading no longer reports `feature: unknown switch`; confirm the intended bundle selection and warmup behavior in the profile's plugin list or engine status.
