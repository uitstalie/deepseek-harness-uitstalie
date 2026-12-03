---
kind: upgrade-guide
description: "携带当前域版本、却通不过 schema 的 storage-domain 记录现在会让域打开失败，而不是被备份并跳过。"
---

# 损坏的当前版本域记录会使打开失败

[English](guide.md) | 中文

## 变更

声明 `invalidRecords: 'backup-and-skip'` 的域过去会把每条 schema 无效的记录移到一边并继续打开。这也会掩盖由当前域版本写入的记录：无效值意味着写入方产生了自己 schema 都拒绝的数据——这是损坏，不是旧格式。

现在只有介质以更旧且被接受的版本（`compatibleVersions`）戳写入的记录才会被备份并跳过。以当前版本戳写入的记录仍以 `invalid-record` 失败，并点名其表与键。成功的打开通过域句柄的 `health` 报告跳过情况：`{ status: 'healthy', skippedRecords: 0 }` 或 `{ status: 'degraded', skippedRecords: n }`。

受影响：`session_projcache` 域（Session 投影缓存）以及任何其他声明 `invalidRecords: 'backup-and-skip'` 的域，例如 `client-ui-forge` 的状态。除此之外域句柄不变。

## 迁移

1. 启动应用。如果域打开以 `invalid-record` 失败，读取报告的表与键。
2. 把被点名的记录当作损坏的派生数据：删除或移走其文档——投影缓存为 `<存储根>/session_projcache/sessions/<键>.json`——然后重启。该 Session 会通过冷读与新的检查点重建。
3. 确认应用能够启动。对于仍抢救了前代记录的域，检查 `domain.health`（例如 `{ status: 'degraded', skippedRecords: 1 }`）了解备份了多少条记录。
4. 如果失败反复出现，说明产生该记录的写入方有缺陷；应报告它，而不是每次启动都删除记录。

打开顺序见[域契约](../../../../packages/storage/storage-domain/README.zh.md)。
