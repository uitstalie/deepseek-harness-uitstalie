---
kind: upgrade-guide
description: "`session_search` is owned by the optional session-search bundle; the web, headless, and Desktop profiles select it by default."
---

# Session search is owned by its bundle

English | [中文](guide.zh.md)

## Change

`dsh-base` used to mount `tool-session-query` and open its session-query store at the first search, so every base-backed composition offered `session_search` whether or not the optional session-search bundle was selected. Selecting that bundle then mounted a second copy, and enabling it failed on the duplicate tool.

The base layer no longer declares the tool or the store configuration. The optional session-search bundle owns both rows. Its isolated session-query service keeps the derived index at `storages/session-search.sqlite` under the DSH home; the first build runs in the background, so both search tools report progress and the index path until it finishes; later starts reuse the index. The shipped `acp`, `web`, and `headless` profile templates now select the bundle by default, so new profiles of those names still start with `session_search`. `sdk` and custom profiles do not: the embedded SDK's host owns the storage directory, so an embedder enables the bundle explicitly. A profile without the bundle has no `session_search` tool, and switching the bundle off removes the tool. <!-- uitstalie-deepseek-flash, 2026/12/05, P26, 索引落盘与后台建库 -->

An installation that still carries the previous exact default list for `web`, `headless`, or the Desktop application's `desktop` profile is migrated to the current default on the next start; any list a person edited is left untouched. The migration is recorded in the profile, so switching the bundle off again afterwards keeps the profile without it instead of resurrecting it on the following start. A preset whose `allow` list names a tool this bundle owns now refuses to mount while the bundle is off, naming the tool and the bundle to enable, rather than dropping the name from the face silently.

## Migration

1. Start `dsh` after upgrading; `web` and `headless` profiles that kept the installation-owned default list gain the session-search bundle automatically.
2. Start the Desktop application after upgrading; its `desktop` profile is migrated on the same terms, because the installation owns that profile's default bundle list even though the application creates the directory.
3. For `sdk` or a custom profile that needs session history search, enable `@deepseek-ai/dsh-experimental-session-search` in the plugin manager or profile bundle list and restart; an SDK embedder that manages its own profile does the same.
4. If a profile must not offer search, leave the bundle unselected; the tool is absent instead of being silently mounted by the base layer. A preset that allows a tool only that bundle provides then refuses to mount and names the missing tool, so switching the bundle off does not leave a partial face.
5. Confirm the Agent tool list contains `session_search` exactly once when the bundle is enabled, and does not contain it when the bundle is off.
6. The first start builds the index in the background; searches report progress until it finishes. <!-- uitstalie-deepseek-flash, 2026/12/05, P26, 首次建库的迁移步骤 -->
