---
description: "Give agents tools to search and read earlier sessions from the current workspace."
kind: "package-bundle"
---

# @deepseek-ai/dsh-experimental-session-search

English | [中文](README.zh.md)

## Summary

Give every Agent five experimental read-only global tools to search earlier sessions. The durable content index is built once on first search, reused across restarts, and shared by all Agents. The bundle ships switched off in Web and Desktop and is hidden from the default plugin lists. <!-- uitstalie-deepseek-flash, 2026/12/05, P26, 落盘索引与后台建库 -->

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

In **Plugins → Add plugin**, enter `@deepseek-ai/dsh-experimental-session-search`, choose **Install**, then **Enable now**. DSH uses the shipped copy without downloading another one. Alternatively, add the name to `dsh.profile.bundles` in the target [profile](../../boot/app-boot/README.md#profiles)'s `package.json`. HMR applies the selection live when enabled; otherwise restart the application. The enabled bundle appears in Plugins; switching it off removes its profile layer and hides its card again. A separately installed profile dependency remains listed while disabled.

With HMR enabled, switching the bundle on or off registers or removes the five session search tools in the running Host. The built-in `chat` preset excludes these tools. In the other built-in presets, including `minimal`, the change takes effect on the next model request.

This bundle enables Agent search tools. Sidebar search keeps its existing behavior.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation details — click to expand</summary>

[`cordis.patch.yml`](cordis.patch.yml) inserts the Host group `optional-session-search`, which registers the tools in the global tool layer. Later profile patches can override its rows by id. The [profile composer](../../boot/app-boot/README.md) owns patch ordering and errors.

The group owns an isolated `sessionQuery` provider whose derived index lives at `cache/session-search.sqlite` under the DSH home, released when the bundle is switched off. The store opens on the first search and its first reconciliation runs in that call under its cancellation signal; until that pass commits, both search tools return the current progress and the index path instead of blocking or reporting no matches. Later passes read only new or changed sessions, and each changed session commits on its own, so a restart during the first build resumes where it stopped. The host's metadata service keeps `openAt: never`. <!-- uitstalie-deepseek-flash, 2026/12/05, P26, 索引路径、后台建库与逐会话续建 -->

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

[Capability implementation](../../session/tool-session-query/README.md)

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the [capability implementation](../../session/tool-session-query/README.md), which owns model context and results.

#### KV Cache effect

The layer adds no request content directly; the capability implementation owns cache effects from tools, prompts, and results. If toggling the bundle changes a live Session’s tool list, it invalidates that Session’s cached request prefix once.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The index is durable, so switching the bundle off leaves `cache/session-search.sqlite` in place; it is reused when the bundle is enabled again and can be deleted at any time to force a rebuild. It lives under `cache/` because it is rebuildable: the default home-backup selection copies `sessions` and `storages`, so snapshots do not carry it. Search remains restricted to authorized workspaces. <!-- uitstalie-deepseek-flash, 2026/12/05, P26, 落盘索引的保留与重建 -->
- The first search after enabling the bundle builds the whole index. On a local 441-session / 602 MiB corpus that took about 6.5 minutes and produced a 522 MiB index (326,351 documents); until it finishes, searches return progress instead of results. The size is the cost of keeping an uncompressed FTS5 copy of the searchable text, and it is bounded by the corpus; the [backend README](../../session-query/session-query-sqlite/README.md#known-limitations-and-deferred-work) records why it is accepted and which measured options would shrink it. <!-- uitstalie-deepseek-flash, 2026/12/05, P26, 首次建库耗时与索引体积 -->

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Maintainer context — click to expand</summary>

None.

</details>
