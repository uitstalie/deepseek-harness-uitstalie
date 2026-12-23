---
description: "FWK core self-developed built-in plugin bundle: the capability organizer and capabilities page combined with the .dsh store, rules tools, rules sidebar entry, and store configuration."
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-fwk-core

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-uitstalie-fwk-core` is the merged FWK core self-developed built-in plugin bundle. Its patch inserts the seven internal packages `dafeiyu`, `ui-dafeiyu`, `system-environment`, `store-atom`, `tool-dsh-store`, `ui-tool-dsh-store`, and `agent-instructions-plus` as one removable bundle; the packages keep their own names and identities. The bundle has no self-developed `dsh.bundle.requires` edge and carries the seven packages bundled inside its source-build tarball. Web and Desktop profiles install and select it by default; Headless, ACP, and SDK profiles do not. One FWK core plugin page hosts the capabilities list and the `.dsh` store settings and rules browser, while the Session-menu Rules entry stays in the sidebar.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The bundle declares `dsh.bundle.patch` and no `dsh.bundle.cleanup` entries. The `.dsh` rules, skills, projects, workspace records, sessions, and user project files are shared user data, not bundle-owned cleanup paths; removal never offers them for deletion, and the only optional cleanup item is the profile-owned tarball copy. The former capabilities page registers `plugins.bundle.config` under `@deepseek-ai/dsh-uitstalie-fwk-core` and renders a `fwkCore.dsh` child slot; `ui-tool-dsh-store` contributes the `.dsh` store settings (`store-atom.ensureRoot`, `tool-dsh-store.indexRoot`) and a read-only workspace rules browser through that slot without a runtime import between feature plugins. Provider links on the capability list open the provider's self-developed plugin page through `pluginNavigation.openBundle`, mapping legacy section ids such as `memory` to their eventual bundle names. No `uitstalie-dsh` bundle, page, or dependency edge remains.

The source build stages the bundle tarball and its entry in `plugin-packages/bundled-plugins.json`; a source checkout resolves the same bundle as a `link:` workspace directory, and a packaged installation installs it from a profile-owned tarball copy. Existing Web/Desktop profiles gain only the core bundle during migration when they already record the models bundle.

<a id="model-experience"></a>
## Model Experience

Indirectly, through the internal capability organizer and `.dsh` store tools that contribute workspace rule, skill, and index tools and prompt sections owned by their packages.

#### KV Cache effect

None from the bundle itself: it composes existing internal packages and changes no request content.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Dependent bundles are later stages** — token-calculator now declares its `dsh.bundle.requires` edge to this bundle; memory, workspace, and personality still live in the Web composition and will declare their edge when they are split out.
- **Workspace storage split is not part of this bundle** — the built-in workspace storage route and mirror remain inside the installation.
- **Provider pages for later bundles** — a capability provider whose target bundle has not landed yet opens the corresponding bundle page once that bundle exists.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
