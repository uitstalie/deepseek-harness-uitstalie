---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-11-unload-turn-source

[English](2026-12-11-unload-turn-source.md) | 中文

## 概述

记录本分支向 `MessageSourceMap` 新增的两个纯归属消息来源种类：压缩卸载段写入的 `unload-turn`，以及启动恢复写入的 `session-auto-resume`。两处声明现在都带有 `@persistenceAttribution`，因此生成的 schema 将其归类为同版本新增。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-11-unload-turn-source
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-12-03-branch-source-variants"
    after: "7cc4ba7d84384edcaed7da546efd26080bb0bf8745af68354ae5b1f2cf9f7303"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-03-branch-source-variants"
    after: "eb8a1d0d28e556becb18c917b6671a9464a3b99cc6bd1ba6e650771bb6aedfc5"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-03-branch-source-variants"
    after: "ca52069f5439906f36dc861d49c5b3dfa1419f2f064bd662a9617ece91d7ecc3"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-03-branch-source-variants"
    after: "45538cd9a4a8cbcf51d687b2efb6f13e1d6663af9aac823dab68c5e235c93acb"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

`MessageSourceMap` 可通过声明合并扩展，因此这两个种类是新的可选分支，而不是对既有字段、判别值或事件的改动。不认识某个种类的读取方会保留消息、其来源 JSON 元数据及派生内容，无需该提供方在场；提供方自身可以检查自己的种类以避免重复工作（卸载段跳过已卸载的回合，恢复续写被识别为自己的记录）。既有日志在本构建中不会失去含义，旧构建会把未知来源视为不透明数据而不是拒绝该消息，因此 Session 格式版本保持 V4。

<a id="verification"></a>
## 验证

`pnpm exec vitest run packages/compaction/compaction-basic/tests/unload-turns.spec.ts packages/experimental/session-auto-resume/tests/service.host.spec.ts` 通过 61 个测试。`pnpm run gen-persistence-catalog` 依据带注解的声明重新生成了目录与 schema 清单，`pnpm run verify-persistence-changes` 报告没有未确认的根。

<a id="dev-note"></a>
## 开发备注

无。
