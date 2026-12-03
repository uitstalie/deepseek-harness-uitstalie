---
kind: upgrade-guide
description: "Windows ACL 沙箱 runner 现在要求构建产物 lib/runner.js；没有构建产物的检出会以 SANDBOX_PREPARATION_FAILED 失败，而不是通过 tsx 运行源码。"
---

# Windows ACL 沙箱 runner 必须构建

[English](guide.md) | 中文

## 变更

当 Windows ACL 链选中其 runner 时，`sandbox-local` 若存在构建产物 `lib/runner.js` 就使用它，否则通过 tsx 运行 `src/runner.ts`。因此从没有构建产物的检出启动时，实际通过开发加载器执行约束，却看起来使用了生产路径。

现在必须提供构建入口：文件缺失会抛出 `SandboxPreparationError`（`SANDBOX_PREPARATION_FAILED`），点名该入口并提示运维运行 `pnpm run build:artifacts`（或 `pnpm run build`），命令不会执行。源码路径仅通过 internals 注入保留给测试。shipped 的 Windows 链为空，因此源码启动与默认组合不受影响；受影响的是自行提供 Windows ACL 链的组合。

受影响：从没有 `lib/runner.js` 的工作树注入 `windows-acl` 链的部署或开发者组合。

## 迁移

1. 在启动会选中 Windows ACL runner 的组合之前，于检出中运行 `pnpm run build:artifacts`（或 `pnpm run build`）。
2. 确认受限命令能够运行，且不出现点名 runner 入口的 `SANDBOX_PREPARATION_FAILED`。
3. 需要运行 TypeScript 源码的测试应通过提供方的 internals `windowsAclRunnerSource` 注入；不要依赖生产回退。

Windows 链的现状见 [sandbox-local 契约](../../../../packages/sandbox/sandbox-local/README.zh.md)。
