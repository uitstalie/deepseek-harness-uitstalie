# file-history 研究原型

[English](README.md) | 中文

B/C 研究原型：为单个工作区提供内容定义的文件历史，不使用 git、svn、原生二进制或外部进程。

分块采用 FastCDC：带种子的 32 位 gear 表与 16 位掩码切出 16 KiB–256 KiB 的块，平均 64 KiB，因此编辑只改变它触及的块（`src/chunking.ts` 中不依赖 `.agents` 的纯 TypeScript）。每个块经 `node:zlib` 做 zstd 压缩，并按 SHA-256 存放在 `objects/<sha[0:2]>/<sha>` 下。

每个工作区一个存储，位于 `~/.dsh/workspaces/<id>/history/`，包含 `objects/`、`snapshots/`、`index.sqlite` 和 `refs/current`（`FileHistoryStore.open`）。SQLite 索引（`node:sqlite`）记录块大小、存储大小与创建时间；快照 id 是其排序后各条目的 SHA-256，因此未变内容会复用清单。

快照清单记录每个文件的 `path`、`size`、`sha256`、`mtime` 与有序块列表。整棵树中任何位置的 `.git`、`.svn`、`node_modules`、`tmp`、`build`、`dist`、`out`、`.next`、`.cache`、`.turbo`、`.desktop-build`、`coverage`、`__pycache__` 与 `.venv` 都会跳过。

大二进制策略：超过 50 MiB 且开头 8 KiB 含 NUL 字节的文件只记元数据（`sha256`、`size`、`mtime`，无块），`restore` 会以明确错误拒绝它，而不是写出被截断的文件。

能力包括 `snapshot(dir)`、`diff(a, b)`、`restore(id, {path?, target})` 与 `verify(id?)`；`diff` 分类新增、修改、删除与移动，其中消失路径下出现相同 SHA 即视为移动。

在仓库根目录用 `pnpm exec vitest run --root spike/file-history` 运行测试；用 `pnpm exec tsx spike/file-history/src/bench.ts <directory>` 运行基准。

本原型范围之外：回合钩子、文件监听、跨会话读取、压缩/保留策略，以及任何 agent-loop 改动。
