---
kind: upgrade-guide
description: "每个工具定义现在必须显式声明 `lease` 类别，缺声明将无法通过类型检查。"
---

# 工具定义必须声明工作区租约类别

[English](guide.md) | 中文

## 变更

工作区写租约原来自带一张只读与豁免工具名表，表中没有的工具一律视为写。现在 `ToolDefinition` 带有 `lease: 'write' | 'read' | 'exempt'`，`defineTool()` 要求该字段，租约只读这份声明——不再有第二张会漂移的名称表。该类别不会到达模型：`projectToolSchema()` 仍然只投影 name、description 与 parameters。

每个构造 `ToolDefinition` 的插件都必须声明该字段，否则 TypeScript 构建会报 `Property 'lease' is missing in type ... but required in type 'ToolDefinition'`。运行时由数据构造的定义（JavaScript 插件、MCP 服务器适配器）仍可注册，但租约会把它当作写，并按工具名报告一次缺失声明。

受影响：调用 `defineTool()` 或直接构造工具定义的插件作者。

## 迁移

1. 为每个定义补上类别：工具会改动检出文件用 `write`，从不改动用 `read`，只写检出之外（控制面记录、聊天发布、私有输出目录）用 `exempt`：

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

2. 运行类型检查；每个缺少该字段的定义都会按名字报错。
3. 运行时构造的工具，在构造对象的位置补上字段。无法声明的 JavaScript 插件仍可运行；在日志里看到 `declares no lease class` 后，把它转换并声明。
4. 确认 `read`、`exempt` 调用不再等待其他 Session 的写者，`write` 调用仍然获取租约。
