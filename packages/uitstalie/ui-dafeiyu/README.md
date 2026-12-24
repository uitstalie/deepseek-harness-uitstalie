---
description: "The FWK core bundle page shell hosting the .dsh rules and store configuration section; it renders no capability list, status list, or organizer switch."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-dafeiyu

English | [中文](README.zh.md)

## Summary

`dsh-client-ui-dafeiyu` contributes the FWK core bundle page to `plugins.bundle.config` and declares its `fwkCore.dsh` child slot. The page renders only that child slot, where `ui-tool-dsh-store` contributes the `.dsh` rules browser and store configuration. It renders no capability list, status list, enable switch, organizer form, or provider settings link: each plugin is enabled and disabled from the Plugins page, and each plugin's own options are on its own plugin page.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

The browser plugin requires `slots` and contributes `CoreBundlePage` under the key `@deepseek-ai/dsh-uitstalie-fwk-core` with the `fwkCore.dsh` child slot. `ui-tool-dsh-store` registers into that slot independently; the page has no runtime import from it and no provider navigation. Disabling or removing the plugin's row withdraws the page registration with the fiber.

## Understand the implementation

`src/client/index.ts` registers the `plugins.bundle.config` page through the slot registry and declares the `fwkCore.dsh` child slot. `src/client/CoreBundlePage.tsx` renders the page container and `renderSlot('fwkCore.dsh', {})`. `src/section.ts` holds the shared bundle and slot names. The package has no Remote namespace, no config form, no locale dictionary, and no capability status store.

## Model Experience

### No model surface

#### What the model sees

Nothing. The `CoreBundlePage` settings shell registers no tool, prompt section, context source, or session message, and it never writes the session.

#### Token effect

No token effect.

#### KV Cache effect

No KV-cache prefix effect.

## Known Limitations and Deferred Work

- **Only the `.dsh` section is hosted** — the page exists for the `.dsh` rules and store configuration; other feature settings live on their own bundle pages, and plugin enablement lives on the Plugins page.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The page owns only the slot-based shell. The `.dsh` section and each feature's settings stay in their own packages.

</details>
