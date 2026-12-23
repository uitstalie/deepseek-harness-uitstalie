---
description: "FWK token calculator self-developed built-in plugin bundle: the offline DeepSeek V4 BPE tokenizer, the gated count_tokens tool, and the /tokens command, requiring the FWK core bundle."
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-token-calculator

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-uitstalie-token-calculator` is the FWK token calculator self-developed built-in plugin bundle. Its patch inserts the retained internal `token-calculator` package as one removable bundle, and its `dsh.bundle.requires` declaration names `@deepseek-ai/dsh-uitstalie-fwk-core` as the required framework bundle. Web and Desktop profiles install and select it by default after FWK core; Headless, ACP, and SDK profiles do not. The internal package provides the offline DeepSeek V4 BPE tokenizer, the gated `count_tokens` tool, and the `/tokens` command.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The bundle declares `dsh.bundle.patch` and `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`; it declares no `dsh.bundle.cleanup` entries. Installing or enabling it resolves the FWK core bundle first, installs a missing core from the running installation's local artifact, reuses an already installed core without duplicating the dependency or selection, and keeps FWK core ahead of it in the profile selection. A failed requirement installation restores the profile `package.json` and `pnpm-lock.yaml` before any selection is saved.

The `token-calculator` row registers on `ctx.dafeiyu` with capability id `tokens` and settings section id `token-calculator`, so the capability list opens this bundle's Plugins detail page through `pluginNavigation.openBundle`. The page is the standard bundle page with its switch and Remove; the internal package owns the tool and command and has no configuration form, so there is no `plugins.bundle.config` page and no `settings.section` entry. Disabling or removing FWK core while this bundle is enabled is refused with this bundle listed as a dependent unless the caller asks to cascade dependents first. Disabling or removing this bundle keeps FWK core installed and selected for other default bundles.

The only optional cleanup item is the profile-owned tarball copy under `plugin-packages/`; sessions, storages, workspace records, `.dsh` data, model settings, and user files are shared and are never offered for deletion. The tokenizer asset travels inside the bundle tarball inside the internal package.

The source build stages the bundle tarball and its entry in `plugin-packages/bundled-plugins.json`; a source checkout resolves the same bundle as a `link:` workspace directory, and a packaged installation installs it from a profile-owned tarball copy. Existing Web/Desktop profiles gain token-calculator during migration after the models and FWK core bundles, without duplicating an existing models or core dependency.

<a id="model-experience"></a>
## Model Experience

Indirectly, through the internal `token-calculator` package, which exposes the `count_tokens` tool and the `/tokens` command; that package owns the tool schema, rendered results, and tokenizer.

#### KV Cache effect

None from the bundle itself: the internal tool contributes its fixed schema while the `tokens` capability is enabled, exactly as the internal package documents.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No settings form or dedicated configuration page** — the bundle's Plugins page is the standard detail page; the capability switch remains on the FWK core capabilities page and the tool gate is `capabilities.tokens.enabled`.
- **Requires the FWK core bundle** — the capability organizer comes from `@deepseek-ai/dsh-uitstalie-fwk-core`; without that selected bundle the token-calculator row cannot load.
- **DeepSeek V4 tokenizer only** — the bundled asset is that model's tokenizer; counts are not estimates for other models.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
