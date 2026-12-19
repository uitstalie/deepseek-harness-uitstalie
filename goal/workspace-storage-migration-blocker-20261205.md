# G5 搬家：阻塞点与需要的决定（2026-12-05）

结论：按任务边界「找不到干净实现就停下来说清楚卡在哪」处理——G5 不能在本轮以干净实现落地，真实 home 未做任何改动。下面是已做的只读核实、三个阻塞点，以及需要的一条决定。

## 已做（只读，未改真实 home）

- 迁移前快照：`C:\Users\TS\dsh-backups\snapshot-2026-12-05T07-55-53-243Z`，550 个文件 / 1,105,452,147 B；retain 24 顺带清掉了 `snapshot-2026-12-04T18-31-50-987Z`。
- 真实注册表现状：`unit {name: workspace, version: 2}`；10 个工作区（1 个 `role: super`，9 个无 role）；`workspaceIds` 10 项；`archivedSessionIds` 199 条；`pinnedSessionIds` 0。
- 文件命名规则：`packages/storage/storage-json/src/single-unit.ts:34` 用 `join(root, \`${descriptor.name}.json\`)`，文件名由单元名决定。

## 阻塞 1：归档集合没有落点

`archivedSessionIds` 是活的产品状态，不是可丢弃的历史：定义在 `packages/workspace/workspace/src/spec.ts:72`，读写方法在 `packages/workspace/workspace/src/index.ts:372,397-441`，对外投影成 follow baseline 与 `archived` 帧（`packages/api/workspace-controller/src/feed.ts:65,81,122`）。

任务要求 `workspace/registry.json` 只放索引、不再塞归档 id；[细节设计 08 §1](../design/v4/2026-11-29-细节设计-08-存储分层.md) 把「归档会话集合放在 L0 还是 L1」列为待用户决定，没有指定去向。这一条不定，两件事同时做不到：归档集合搬走就必须改 `WorkspaceRegistry` 的公开面（`archivedSessionIds` getter 与 follow 帧的来源）；留在旧单元则旧单元不可能只读。

## 阻塞 2：单元身份与版本语义二选一

要得到 `$DSH_HOME/workspace/registry.json`，只能是**新单元**：JSON 后端按单元名生成文件名（`single-unit.ts:34`），当前单元是 `name: workspace, version: 2`（`packages/workspace/workspace/src/spec.ts:86-94`）。新单元 `name: registry` 配一条指向 `<home>/workspace` 的后端 route 就能落位，旧 `storages/workspace.json` 天然保留为 v2 历史，回滚就是「停写新单元，旧单元继续权威」。

但任务同时要求回滚时「registry 版本退回 2」：新单元若从 v1 起，没有「退回 2」可做；若新单元声明 v3（把 v2 当迁移输入），回滚是「删掉 v3 文件、继续读 v2」。两种读法互斥，必须先选一个，否则回滚脚本的验收标准（版本升降）无法定义。

## 阻塞 3：工作区档位的可写词表未定义

现在工作区 role 只有 `agent | super`（`spec.ts:31-40`、`index.ts:265`）；9 个无 role 的记录解析为 agent，role 决定 super 授权（[agent 角色模型](../design/agent-role-model-20261114.md:21)）。

原 06（现迁入 02 第五节与工具目录）只给了**会话**的三值回落（`super`→super、`agent`→actor、`subagent`→subagent-slim，[02-设计判断](../design/v4/02-设计判断.md)），没有定义工作区注册表能写哪些档位名（是否允许 reviewer / subagent-slim），也没有定义 9 个无 role 的工作区迁成 `actor` 还是保留空 role。这不是格式迁移：写错会改授权面。

## 没有开始的部分

`WORKSPACE_STATE_ROOT`（`packages/uitstalie/workspace-tools/src/store.ts:33`）从 `workspaces` 改 `workspace` 本身是独立的一步，但单独搬会留下「记录在新根、注册表在旧路径」的半迁移 home；在阻塞 1/2 定下来之前不动它，避免制造第二次半迁移。

## 需要的一条决定

归档集合搬到哪：L0 的独立索引文件（设计 §1 允许），还是 L1 的会话 roster。这一条决定 `WorkspaceRegistry` 的改动范围和 registry 单元能不能退化；另外两条可以顺带定：新 registry 单元从 v1 起还是声明 v3；9 个无 role 的工作区迁成哪个档位名。
