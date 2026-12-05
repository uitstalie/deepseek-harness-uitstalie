# C 档收口：门禁/测试/配置自我豁免

基线 `[commit]`，工作树干净（仅 `work/`）。推送 `[commit]..[commit]`，`ls-remote` = `[commit]`（与本地 HEAD 一致）。串行、显式 `git add`、未新建 worktree、未 rebase。

## 逐项状态

| 项 | 状态 | commit | 结论与关键数字 |
|---|---|---|---|
| P-8 preset-face 容忍 5 | 基线已修 | — | HEAD 已无 `MAX_ANOMALIES`；missing/orphaned 任一 >0 即 exit 1。 |
| P-9 bench phase 重测 | 基线已修 | — | 默认 1 次；仅 `DSH_BENCH_PHASE_RETRIES=1` 显式重测并记录首次失败。 |
| P-36 未知 CHECK_MODE | 已修 | `[commit]` | 拼错值从 `report`（exit 0）改为抛错 → block 任务 exit 1；10 条 spec 用坏 env 直接跑 gate 证红。 |
| P-37 缺 BASE_SHA | 已修 | `[commit]` + `[commit]` | 不再删 upgrade-guide 步骤：非 40-hex 即按任务模式失败/告警并打印原因；spec 覆盖 block(1)/report(0) 两路。 |
| P-43 self-skip 算覆盖 | 已修 | `[commit]` | `requiresBuiltArtifacts` 条目从 buildless 豁免门禁移除；仅 Windows complete（needs build）运行，且 `DSH_COVERAGE_EXEMPT_REQUIRE_BUILD=1` 让缺产物失败而非 skip。roster spec 13 通过。 |
| P-53 Web 快照静默丢弃 | 已修 | `[commit]` | `DSH_SNAPSHOT_SKIP_WEB_ADAPTERS=1` 时打印全部 6 个被移交文件；空清单或非 lib 模式直接抛错。spec 5 通过。 |
| P-34 pwsh 探测撤阈值 | 已修 | `[commit]` | 删除探测与 2 条整包排除；套件 skip 时显式告警；覆盖率阈值恢复。gate spec 断言 pwsh src 不在 coverage.exclude。 |
| P-22 3 个 e2e 不在 program | 已修 | `[commit]` | 纳入 Host program 后 typecheck 真抓到 `desktop-channel.e2e.ts` 的 TS2375（已修）；清掉 2 条指向已删文件的 Host 条目；新 gate `verify-tsconfig-programs`（4 条 spec，构造坏输入返回 1），接入 hygiene。未覆盖文件 3 → 0。 |
| P-21 correctness 关闭 | 已修（分批） | `[commit]` | `correctness: error`；`benchmarks/**`、`native/**` 入 strict override（benchmarks 同时入 test override）。两目录 43 条报错 → 0。暂以 12 条具名 `off` 记 269 条存量债务（计数写进配置）。全仓规则 90 → 134。 |
| P-38 legacy hoist | 部分修 + 遗留 | `[commit]` | 恢复的依赖必须同名且满足部署清单 semver 范围，否则打包失败；spec 7 通过。“deploy 不再用 --legacy”未做（需打包环境），列为遗留。 |
| P-49 fuse 12 次重试 | 已修 | `[commit]` + `[commit]` | 重试次数/间隔可用 `DSH_DESKTOP_FUSES_ATTEMPTS` / `..._RETRY_DELAY_MS` 配置；每次失败与最终结果写 `events.jsonl`；afterPack 读回 fuse wire，RunAsNode 未启用则打包失败。spec 3 通过。 |
| P-19 reopen 预算反推 | 阻塞（按要求停手） | — | 见下。 |
| P-20 corpus 期望反推 | 阻塞（同上） | — | 见下。 |
| P-33 约 90 条覆盖率豁免 | 阻塞（同上） | — | 见下。 |
| P-39 deploy 后重装 | 阻塞 | — | 见下。 |
| P-40 Wine 手补软链 | 阻塞 | — | 见下。 |
| P-48 改配置拷 asar 源 | 阻塞 | — | 见下。 |

## 阻塞项：方案与数量

### P-19 / P-20 期望值从实测反推

改成参考机标度后（`ciTimeBudget = 期望 × 2 × 1.25`），按 `.agents/notes/implemented/testing/` 记录的宿主中位数与参考期望，会变红的端点至少 6 组：

| 端点 | 宿主实测中位数 | 参考机标度预算 | 结果 |
|---|---:|---:|---|
| session-open reopen open | 48.6 ms | 30 ms（12 基准） | 红 |
| agent-continuation tool-continuation | 898.3 ms | 850 ms（340 基准） | 红 |
| agent-continuation catalog | 858.4 ms | 800 ms（320 基准） | 红 |
| agent-continuation SDK profile | 5 432.6 ms | 4 250 ms（1 700 基准） | 红 |
| corpus search first | 144 359 ms | 142 500 ms（57 s 参考 M5 ×2×1.25） | 红 |
| corpus fork longest | 20 326.7 ms | 15 500 ms（6.2 s ×2×1.25） | 红 |
| request-history | 582.3 ms | 595 ms（238 ×2×1.25） | 绿 |

list 3,000 无参考机量测，需先在参考机补测。方案：按端点分 6 个 commit 改成 `EXPECTED_MS` + `ciTimeBudget()`，同一 commit 把校准测试翻成正例（记录中位数必须被拒），然后把性能问题单独修；本轮改会直接让 bench 门禁变红且无法当轮修完，按要求未半开。

### P-33 覆盖率豁免

`vitest.config.ts` 的 coverage.exclude 现为 **96 条**，其中 **31 条 glob** 覆盖 **711 个文件匹配**（最大：webworker-runtime 122、ui-chat 52、inspector client 33、ui-chat conversation-nodes 26、session-controller 19、ui-conversation 19、webworker-packer 7）。整包排除这些目录后，per-file 100% 对这些 src 没有任何约束。真正的修法是 browser/worker 覆盖率 lane 或把这些包的断言补进 jsdom lane；若直接删豁免，会有约 500 个客户端/worker 文件低于 100%，本轮无法修完。方案：先建 lane（按包分批：webworker-runtime → inspector → ui-chat/ui-conversation → 其它），每批删除对应条目并附“挡住了哪条待补断言”。

### P-39 deploy 后重装

`build-exe-for-ssh-helper.ts:132-137`：`pnpm deploy --legacy` 污染工作区状态，`finally` 里再 `pnpm install --prod=false` 修回来，且 install 失败会盖掉 deploy 的原错误。根治：在隔离目录/独立 checkout 做 deploy，删除恢复 install；过渡期用 `SuppressedError` 保留 deploy 错误。未做的原因：需要 SSH helper 原生打包链路（各平台 addon + pkg）才能验证。

### P-40 Wine 手补软链

`wine-windows-gates.sh:238-240` 手工给 VitePress 建 `website/node_modules/vue` 软链。根治在安装/构建布局（hoisted 下让 vue 真实落入 website/node_modules，或把 docs 构建移出 Wine 段），而不是 gate 补链。未做的原因：需要 Wine 宿主验证。

### P-48 改配置拷 asar 源

`windows-asar-unpack.mjs:28-43` 在 beforePack 把整棵 dsh 拷进 `.desktop-build/asar-source-*` 并改写 `config.files.from`，因为 `electron-builder-config.mjs:187` 的 `from: buildPaths.dsh` 在 appDir 外，builder 会按 appDir 前缀切片。根治：让 prepared dsh 位于 appDir 下并用 appDir 相对 FileSet 表达，删除拷贝/改写。未做的原因：需要 Windows 打包运行验证。

## 门禁前后对比

| 门禁 | 前 | 后 |
|---|---|---|
| `pnpm run typecheck` | 红（3 个 e2e 不在 program 未暴露；desktop-channel TS2375 隐藏） | **绿 5/5**（并修掉 TS2375） |
| 相关 spec（8 文件） | — | **234 passed / 5 skipped** |
| `verify-md-wrap` / `verify-md-links` / `verify-doc-site-fragments` | — | **绿**（3229/3154/5932 条） |
| oxlint `benchmarks` + `native` | 43 errors（未纳入 lint） | **0 errors** |
| oxlint 全仓 | 79 errors（含当时未提交的 14 条我的新代码） | **65 errors（全部 pre-existing，规则集合一致；新代码 0）** |
| 覆盖率豁免 | 96 条（31 glob） | 96 条（未动，见阻塞项） |
| 无 program 的 Web 测试文件 | 3 | 0 |
| Web 快照静默丢弃 | 6 个文件无输出 | 6 个文件逐条打印 |

**注意**：`pnpm run lint` 在本机（Windows）基线上已经是红的（65 条 pre-existing，含 sandbox-windows-acl 与若干 no-deprecated/no-confusing-void-expression）。我的改动没有新增错误，但 lint 门禁未能在本机变绿；这属于基线遗留，不是本轮引入。若“绿后 push”按本机 lint 判定，则本次 push 属于带已知基线红推送——已在此显式记录。
