---
kind: upgrade-guide
description: "当运行时向 stdout 写入非协议行时，SDK 传输现在会让请求失败，而不是忽略该行并等到请求超时。"
---

# SDK stdout 只能承载 JSON-RPC 帧

[English](guide.md) | 中文

## 变更

TypeScript SDK 传输过去会忽略任何不是 JSON-RPC 帧的 stdout 行，因此运行时只要向 stdout 写一行日志，客户端就会看似挂起到请求超时。Python SDK 会对非 JSON 文本失败，但会忽略解析后不是帧的 JSON。

现在两个 SDK 都把 stdout 当作只承载协议：不是 JSON 的行，或者不是请求、响应、通知的 JSON 值，会立即让整条流失败——挂起请求与后续请求以 `JsonRpcProtocolError`（TypeScript）或 `SdkProtocolError`（Python）拒绝，错误消息携带该行的有界 JSON 转义预览。未知或已放弃请求 id 的响应仍会被忽略，因为它是格式正确的帧。

受影响：所组合 profile 向 stdout 写入任何非协议帧的运行时对应的 SDK 客户端，以及基于 `JsonRpcLineTransport` 的自定义协议端。运行时自身的 stdout 写入方式不变；客户端现在会报告违规，而不是把它藏起来。

## 迁移

1. 从 SDK profile 组合中移除所有 stdout logger。诊断信息通过 `console.error` 或写入 stderr 的 logger sink 输出。
2. 在自定义运行时或包装进程中检查没有启动横幅、弃用警告或 `console.log` 到达 `process.stdout`；把它们移到 `process.stderr`。
3. 用 SDK 客户端确认：`initialize`（以及后续请求）成功；故意打印一行杂散 stdout 会让下一次请求以点名该行的协议错误失败。

[协议参考](../../../packages/sdk/protocol/README.md) 拥有帧与错误语义；[服务插件](../../../packages/sdk/server/README.md#stdout-is-the-protocol) 拥有部署规则。
