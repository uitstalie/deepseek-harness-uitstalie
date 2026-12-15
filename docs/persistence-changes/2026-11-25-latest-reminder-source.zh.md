---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-25-latest-reminder-source

[English](2026-11-25-latest-reminder-source.md) | 中文

## 概述

记录聊天模式在用户输入之后追加的日期、星期、平台和语言一行。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-25-latest-reminder-source
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-12-11-unload-turn-source"
    after: "0940c66e09ffbd44bcbe7a2fc0ae35c77621f8cccef0f1cc70370bef96473149"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-11-unload-turn-source"
    after: "822028644b50df3d5e0c3a780a0d71c71559e34b548b5177017602b5790e5e43"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-11-unload-turn-source"
    after: "baf98f851fcf79c2f55dd19bbb61decd41bbcb0d0d22f4003fdb0e83b6a2ffd4"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-11-unload-turn-source"
    after: "0505fbbe0071e8fca5b1001ef68ccadf48338af6bb793f3c3d2e42ea31b36c4e"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

latest-reminder 来源新增一个判别变体，不改变已有消息载荷。已发布的 V4 读取方保留未知生产方的来源元数据和消息内容；当前读取方继续接受已有来源。这一行是建议性的 user 角色上下文，使用 time-context 已在使用的快照形式，不是新的控制事件，因此 Session 格式版本保持不变。

<a id="verification"></a>
## 验证

latest-reminder 的单元测试和 headless Loader 测试覆盖所记录的来源与文本：14 个单元测试和 1 个组合测试通过。chat-preset Web 快照重放了一个含有该记录的 Session：3 个测试通过。

<a id="dev-note"></a>
## 开发备注

无。
