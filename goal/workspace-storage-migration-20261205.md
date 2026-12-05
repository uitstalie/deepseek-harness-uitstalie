# G5 搬家：本轮落地与剩余（2026-12-05）

决定（已定）：归档集合走 L0 独立文件 `workspace/archived.json`；`storages/workspace.json` v2 与 `workspace/registry.json` v1 是两个单元、双写一个周期，回滚是停写新单元并按 `archived.json` 重建 v2；工作区档位词表仍是 `super|agent`，缺 role 按 agent 读、原值不写回；`pinnedSessionIds` 本轮不动（记进 08 待决）。

## 已落地

| 入口 | 文件:行 | 作用 |
|---|---|---|
| 迁移 | `packages/uitstalie/workspace-tools/src/workspace-storage.ts:369`（`workspace-storage-migrate.ts migrate`） | 读 v2 单元，写 `workspace/registry.json` v1 与 `workspace/archived.json` v1，把 `workspaces/<id>/` 复制到 `workspace/<id>/`，写 `workspace/migration.json` |
| 回滚 | `packages/uitstalie/workspace-tools/src/workspace-storage.ts:412`（`… rollback`） | 按 `archived.json` 重写 v2 单元的归档集合，删除三个新文件；旧单元与旧记录目录不动 |
| 校验 | `packages/uitstalie/workspace-tools/src/workspace-storage.ts:270`（`… verify`） | 逐条比对 id/标题/路径/role/会话计数、顺序、默认工作区与归档集合，有差异时 exit 1 |
| CLI | `packages/uitstalie/workspace-tools/scripts/workspace-storage-migrate.ts` | `migrate\|rollback\|verify [--home <dir>]`，`--home` 缺省 `$DSH_HOME` |
| 索引构造 | `packages/uitstalie/workspace-tools/src/workspace-storage.ts:172`（`makeRegistryIndex`） | 迁移与（后续）运行期写端共用同一个构造，避免两份索引漂移 |
| 测试 | `packages/uitstalie/workspace-tools/tests/workspace-storage.spec.ts` | 7 例：等价、幂等、半迁移、旧 role、回滚、未迁移回滚、差异报告 |

## 验收实测

用真实注册表的副本 `tmp/g5-home`（`storages/workspace.json` + `workspaces/` 全量拷入，未动真实 home）：

- **等价**：`verify` 输出 `workspaces: 10`、`archivedSessionIds: 199`、`differences: []`。
- **幂等**：第二次 `migrate` 返回 `already-migrated`，`migration.json` 与 `registry.json` 字节未变。
- **半迁移**：预置 `workspace/ws-a` 后跑 `migrate` 得 `copied: 1, present: 1`，预置目录未被覆盖，另一个工作区的记录照常复制。
- **回滚**：返回 `rolled-back`；v2 单元回到 `{ name: workspace, version: 2 }`，归档集合按 `archived.json` 重写（测试里追加的 `s-9` 生效），`registry.json` / `archived.json` / `migration.json` 均已删除，旧记录目录仍在。
- **记录复制**：真实 home 的 `workspaces/` 下 4 个目录复制到 `workspace/`，旧目录保留（只复制不移动）。

## 未做（下一批，前置依赖）

- **运行期写索引（双写的写端）**：钩子已定位在 `domain/changed`（`packages/api/workspace-controller/src/feed.ts:67` 就是这么订阅的）。接上它才能让索引随运行期变更更新；当前索引只在迁移时写一次。
- **store 读路径双兼容**：`packages/uitstalie/workspace-tools/src/store.ts:33` 仍写 `workspaces`，读端也没有「新布局优先、旧布局可读、冲突标出」。
- **文档**：08 §8.4/§7.4、`2026-12-01-实现对齐.md` 的两条缺口、04 的对应行号。

## 门禁

真实 home 未迁移：本轮只对副本跑过。上面两项（写端、读路径）落地前，不要对 `$DSH_HOME` 执行 `migrate`——迁移后运行期仍读旧根，索引也不会随变更更新。

迁移前快照：`C:\Users\TS\dsh-backups\snapshot-2026-12-05T07-55-53-243Z`（550 文件 / 1,105,452,147 B）。

## 双写与读路径的落点（2026-12-05 第二次决定后核实）

- 规格：`DSH_WORKSPACE_STORAGE=legacy|dual|unified`，默认 legacy；读端 `registry.json` 优先、缺了读 v2、两者不一致抛 `WORKSPACE_STORAGE_DIVERGED` 并拒写；双写后立即用 workingIds 与 archived 集合比对；计数器落 `workspace/.dual-write.json`；窗口条件四条（开关满 7 天、每天 verify 为空、旧路径读命中连续 7 天为 0、副本回滚演练成功一次）。
- 方案 (b)（消费侧包一层 `set()`）不成立：唯一的写者是核心注册表，它直接持有域对象——`packages/workspace/workspace/src/index.ts:225-229` 打开域后保存 `domain.table(…)` 与 `domain.global`，没有可供分支包裹的消费者。按「出现任何调用方持有原域对象就停手改走 (a)」的停止条件，应走 (a)。
- (a) 的范围：在 `packages/storage/storage-domain/src/domain.ts` 的单元写入处（`set()` 与表的 `put`/`delete`，`domain.ts:235` 起）加按域注册的 mirror 钩子，标 `uitstalie-…` 注释并同步 `api-catalog`；分支侧实现 mirror（写 `workspace/registry.json` 与 `workspace/archived.json`、读端 registry 优先与 `WORKSPACE_STORAGE_DIVERGED`）、`.dual-write.json` 计数、模式开关；补测试：不一致抛错、dual 自检、mode 三态、旧路径命中计数。
