---
kind: upgrade-guide
description: "没有记录工作目录的 live Session 现在会以 SANDBOX_SESSION_CWD_MISSING 失败，而不是借用部署工作区根目录。"
---

# 没有工作目录的 Session 不再借用部署根目录

[English](guide.md) | 中文

## 变更

当 Session 没有记录 `cwd` 时，`ctx.sandboxPolicy.resolve({ session })` 过去把配置的 `workspaceRoot` 当作 workspace-write 边界。这会把调用限制在 Session 从未选择的目录里，并掩盖其工作目录未知的事实。

现在解析会以 `SandboxSessionCwdError`（`SANDBOX_SESSION_CWD_MISSING`）失败并点名该 Session；调用工具报告该错误且不执行任何操作。无 agent 调用（没有 Session）仍使用 `workspaceRoot`，有记录 `cwd` 的 Session 行为不变。

受影响：header 中没有 `cwd` 的持久化、种子或 fork Session，以及用这类 Session 调用 `resolve` 的组合。不传 Session 的工具不受影响。

## 迁移

1. 找出没有工作目录的 Session：其 header 没有 `cwd`，受限调用现在报告 `SANDBOX_SESSION_CWD_MISSING`。
2. 在运行受限工具前，通过工作目录服务（SDK：`session/working-directory/set`）或宿主 UI 为该 Session 设置工作目录，或者在新目录中新建 Session。
3. 确认受限调用成功，且 `sandbox:policy` 上下文点名所选目录。无 agent 调用仍报告配置的 `workspaceRoot`。

解析顺序见 [sandbox-policy 契约](../../../../packages/sandbox/sandbox-policy/README.zh.md)。
