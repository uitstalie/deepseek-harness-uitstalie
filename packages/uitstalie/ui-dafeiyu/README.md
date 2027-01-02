---
description: "FWK and Dafeiyu plugin catalogs."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-dafeiyu

English | [中文](README.zh.md)

## Summary

`ui-dafeiyu` lists built-in bundles in the FWK and Dafeiyu sections of the Plugins page.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

Select an installed bundle to open its standard detail page. For a missing bundle, select Install to open the installation dialog.

## Understand the implementation

`src/client/index.ts` registers both catalogs with `pluginSections` and their install views with `plugins.section.detail`. Cordis withdraws the registrations when the plugin stops.

## Model Experience

### No model surface

#### What the model sees

The catalogs registered through `pluginSections` add no tools, prompt sections or session messages.

#### Token effect

No token effect.

#### KV Cache effect

No KV-cache prefix effect.

## Known Limitations and Deferred Work

- Installation uses the local package supplied by the running Host.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`src/client/bundled-plugin-catalog.tsx` defines the membership and order of each catalog.

</details>
