---
description: "The ask-user tool's parameter and answer schema, shared by dsh-tool-ask-user and the workspace-aware ask_user_question_plus variant so the two tools keep one wire contract."
kind: "package-library"
---

# @deepseek-ai/dsh-ask-user-schema

English | [中文](README.zh.md)

## Summary

`askUserQuestionParameters` and `askUserQuestionOutputSchema` are the wire schema of the ask-user tool. [`dsh-tool-ask-user`](../../interaction/tool-ask-user/README.md) registers `ask_user_question` with them, and [`dsh-workspace-tools`](../../uitstalie/workspace-tools/README.md) registers `ask_user_question_plus` with the same parameters and the same answer shape plus its own `forwardedTo` field. Both tools send one request to the host's user-questions service, so the schema lives here rather than on either plugin entry. The package registers no service and exports no plugin.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

### Build the tool definition

Pass the parameters to `defineTool()` and the answer schema to its output schema. A variant that adds an output field spreads the shared properties and appends its own, so the shared answer fields keep one definition.

```ts
import { askUserQuestionOutputSchema, askUserQuestionParameters } from '@deepseek-ai/dsh-ask-user-schema'
import { defineTool } from '@deepseek-ai/dsh-tools'

const tool = defineTool({
  name: 'ask_user_question',
  description: 'Ask the user one or more questions before continuing.',
  parameters: askUserQuestionParameters,
  output: {
    schema: askUserQuestionOutputSchema,
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
  },
  lease: 'exempt',
  execute: async () => ({ answers: [] }),
})
```

The parameters accept only the fields the host service understands: an `id` and `question` per entry, plus an optional `header`, `options`, and `multi_select`. Answers carry the `id`, the selected labels, and an optional `custom` text.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Both constants are plain objects checked against the tool schema specification with `satisfies`, so a field the tool registry cannot express fails compilation here instead of at registration. The module imports only the schema types; it has no runtime dependency and no state.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | The shared question parameters and answer schema |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Utility package map](../README.md) — adjacent stateless helpers.
- [`dsh-tool-ask-user`](../../interaction/tool-ask-user/README.md) — the Host tool that registers the shared schema.
- [`dsh-workspace-tools`](../../uitstalie/workspace-tools/README.md) — the workspace-aware variant that extends the answers.

-----

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **The schema pins the wire contract, not the host service signature** — a provider that adds a field of its own must extend the tool definition rather than this module, because both tools read the same request.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The parameters and answer schema were one copy inside each tool package. Neither plugin entry may export them — a plugin entry exports what the Loader loads — so the shared definition lives in this leaf package.

</details>
