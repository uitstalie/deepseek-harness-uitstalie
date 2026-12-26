---
description: "FWK models self-developed built-in plugin bundle: the models.dev catalog service, the llm-plus pi-ai catalog extension, and the models.dev plugin page, requiring FWK core."
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-models

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-uitstalie-models` is the FWK models self-developed built-in plugin bundle. Its patch inserts the `models-dev` catalog and host route service, the `llm-plus` pi-ai catalog extension, and the `ui-models-dev` browser page as one removable bundle. `models-dev` owns provider defaults, draft validation, materialization, the conditional route/credential batch commit and rollback, the `models_route` agent tool, and the `modelsDev` Remote methods that the page calls; the page no longer owns a second set of those rules or writes `settings.mutate`/`credentials.set` directly for new routes. The bundle depends on the existing `llm-pi-ai` adapter and carries the three packages bundled inside its source-build tarball. The Web and Desktop profiles install it as a profile dependency by default; Headless, ACP, and SDK profiles do not. Its configuration page is the bundle's page on the Plugins page, not a Settings section.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The bundle declares `dsh.bundle.patch`, `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`, and `dsh.bundle.cleanup`. The cleanup entry names the models.dev catalog cache at `cache/models-dev.json` below the Harness home; removal keeps it unless the person selects it in the uninstall cleanup plan. Provider routes written by the page remain in the `llm-pi-ai` settings namespace and are shared adapter configuration, not bundle-owned cleanup data.

The source build stages its tarball and `plugin-packages/bundled-plugins.json` descriptor into `@deepseek-ai/dsh`; the plugin manager installs it as a profile dependency from a profile-owned tarball copy. Removing it deselects the bundle and removes that dependency; the Plugins catalog can install it again.

<a id="model-experience"></a>
## Model Experience

Indirectly, through the `llm-plus` extension supplying models.dev provider models to `llm-pi-ai` routes that reference `catalog: models-dev:<provider id>`, and through the `models_route` agent tool the host service registers when a tool registry is present, while `llm-pi-ai` owns request assembly and the model-visible wire format. Request headers and body have one location: the `llm-pi-ai` provider route fields; the old models-dev `extraParams` config and `deepseek-extra-params` entry are removed and a remaining `extraParams` section fails load with a migration diagnostic.

#### KV Cache effect

None directly: the bundle only contributes model metadata and browser configuration, and never alters a request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Only Web/Desktop defaults** — Headless, ACP, and SDK profiles do not install the bundle by default; a person can still install it from its local tarball or a source link.
- **No independent versioning** — the bundle version follows the DSH source release and has no update control of its own.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
