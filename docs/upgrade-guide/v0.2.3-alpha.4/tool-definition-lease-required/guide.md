---
kind: upgrade-guide
description: "Every tool definition now requires an explicit `lease` class, so a tool that omits it no longer typechecks."
---

# Tool definitions must declare a workspace lease class

English | [中文](guide.zh.md)

## Change

The workspace write lease kept its own table of read and exempt tool names, and every tool that table did not list was a write. `ToolDefinition` now carries `lease: 'write' | 'read' | 'exempt'`, `defineTool()` requires it, and the lease reads only that declaration — there is no second name table to drift from it. The class is not model-visible: `projectToolSchema()` still projects only name, description, and parameters.

Every plugin that builds a `ToolDefinition` must declare the field, or its TypeScript build fails with `Property 'lease' is missing in type ... but required in type 'ToolDefinition'`. A definition built at runtime from data — a JavaScript plugin, an MCP server adapter — still registers, but the lease treats it as a write and reports the missing declaration once by tool name.

Affected: plugin authors that call `defineTool()` or construct tool definitions directly.

## Migration

1. Add the class to every definition. Use `write` when the tool can change checkout files, `read` when it never does, and `exempt` when it writes only outside the checkout (control-plane records, chat publications, a private output store):

   ```ts
   import type { Context } from '@deepseek-ai/cordis'
   import { defineTool } from '@deepseek-ai/dsh-tools'

   export function apply(ctx: Context): void {
     ctx.tools.register(defineTool({
       name: 'read_file',
       description: 'Read a file from disk.',
       lease: 'read',
       parameters: { path: { type: 'string', required: true } },
       output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
       execute: () => Promise.resolve('contents'),
     }))
   }
   ```

2. Run the typecheck; each definition without the field fails by name.
3. If a tool is built at runtime, add the field where the object is constructed. A JavaScript plugin that cannot declare it keeps running; watch the log for `declares no lease class` and declare it once the tool is converted.
4. Confirm a `read` or `exempt` call does not wait for another Session's writer, and that a `write` call still takes the lease.
