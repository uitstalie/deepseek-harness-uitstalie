---
description: "Types of the Workspace navigation service that Client UI domains consume"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-navigation

English | [中文](README.zh.md)

## Summary

The service definition of `ctx.uiWorkspace`: the Client UI capability that opens Workspaces and Sessions, starts and forks them, archives and pins them, and drives Host directory picking. [ui-workspace](../ui-workspace/README.md) implements the service and the Web client mounts it; [ui-sidebar](../ui-sidebar/README.md) and other consumers read it through `ctx.get('uiWorkspace')`. This package holds the types only: both faces' `apply` register nothing.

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

A plugin package lists this package in `devDependencies` and imports from `@deepseek-ai/dsh-client-navigation/client` with `import type` only. Importing any of its types also declares the `uiWorkspace` member of the Cordis `Context`, so `ctx.get('uiWorkspace')` and `ctx.uiWorkspace` carry the service type without a cast:

| Type | Use |
|---|---|
| `UiWorkspace` | The complete service: `openSession`, `openWorkspace`, `connectWorkspace`, `startSession`, `forkSession`, archive and pin operations, `pickDirectory`, `listDirectory`, `createDirectory`, and `whenAccess`. A provider implements it structurally; a consumer calls it through the Context member |
| `StartSessionOptions` | The content preparation and Agent preset a `startSession`, `openWorkspace`, or `connectWorkspace` call applies to the Session it opens |

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The package ships declarations only. `src/client/types.ts` declares the two types and augments the Cordis `Context`; the Client face re-exports it and both faces' `apply` functions register nothing, so the package declares the `dsh.client` row every `packages/client/` package needs without carrying behavior. The provider declares `inject: ['uiWorkspace', ...]`, so Cordis keeps the sidebar and every other consumer pending until `ui-workspace` provides the service.

This package exists so the provider and its consumers share one service type without a TypeScript project reference between them: `ui-workspace` references the packages of `ui-sidebar`'s slot declarations, so a `ui-sidebar` reference back to `ui-workspace` is a circular project graph (`TS6202`). Both sides reference this package instead.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ui-workspace](../ui-workspace/README.md) — the service implementation, its Session and Workspace surfaces, and the directory flow.
- [ui-sidebar](../ui-sidebar/README.md) — the shell whose New Session action calls `startSession`.
- [Web client architecture](../../../docs/subsystems/web-client.md) — where UI adapters sit in the Client layer.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package declares Client service types and registers nothing model-facing.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- A consumer that reads one member still compiles the provider's complete service type, including its Workspace, Session, and directory types.
- `StartSessionOptions` extends `DraftInitializationOptions` from [ui-conversation](../ui-conversation/README.md), so this package cannot be referenced from `ui-conversation` itself; that package reads `ctx.uiWorkspace` through its own local type alias.
- The type module stays under `src/client/`: Typert registers a package that declares `dsh.client` and exports `./client` on both faces, so a Client-typed module reachable from the Host entry would join the Host program.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
