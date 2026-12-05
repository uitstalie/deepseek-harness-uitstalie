# 兜底审计 · 合并报告（2026-12-02）

判定口径：**一段代码如果删掉，真实问题会暴露出来而不是消失，那它就是兜底**；每一条都要指出它掩盖的、尚未被发现的问题。

来源：三条线并行只读审计，原报告不合并、不修改：
- `work/fallback-audit-core.md`（会话与提示词核心，84 条：高 27 / 中 45 / 低 12）
- `work/fallback-audit-tools.md`（工具与平台层，62 条：高 15 / 中 39 / 低 8）
- `work/fallback-audit-product.md`（产品、应用与脚本，61 条：高 22 / 中 35 / 低 4）

合计 **207 条**（高 64 / 中 119 / 低 24）。本文件只做三件事：**去重成问题族**、**按掩盖的后果分档**、**给修复顺序**。

---

## 1. 横向模式（同一个病在多处复现）

1. **`catch` 把"存在但损坏"折叠成"不存在"**（约 20 处）：lease（tools H13 邻近）、桌面 `settings.json`（product 14）、models-dev 缓存（product 4）、session-query 日志（product 32）、skill frontmatter（product 27）、bundle manifest（core M06）、canonicalPath（core M05）。共同结构：ENOENT（合法）与 EACCES/损坏 JSON/版本不符（缺陷）进同一个 `catch`，返回默认值。
2. **同一份事实维护两处，一处是影子**（约 12 处）：preset 名册（YAML）vs `display.ts` 翻译表（core H02）、`ALWAYS_VISIBLE` vs 各档 allow（core H03）、role 三份（core H06/H07/H08 + tools H8）、`RUN_CODE_OBSERVED_MODES` vs `HOME_WRITE_ENABLED`（core H26）、图像工具名单四处（core H27）、`tsconfig.host.json` vs `apps/web` exclude（product 22）、oxlint override 白名单 vs 目录树（product 21）、bench 的"实测→取整影子→×1.25"（product 19/20）、memory TTL 常量 vs 字面量（product 23）。
3. **模型可见内容的静默降级**：断流补 `stop`（product 1）、tool 参数 `{}`（product 2 + core H15/H16）、usage 补 0（product 30）、personality 三文件各自降级（product 3）、占位工具塞进请求（core H17）、token-meter 丢弃真值（core H18）、tool-pairing 丢弃不落日志（core H01）。
4. **失败被改写成"成功"**：jobs 截断输出记 completed（tools H5）、bash `exitCode ?? 0`（tools H7）、settings 导入失败仍打印"已导入"（tools H6）、lease 坏记录当无租约（product 5）、fs-ssh 连接错误压成 FS_IO_ERROR（tools H14）、web_fetch 伪造 200（tools H9）。
5. **安全语义的"失败开放"**：hooks `updatedInput` 忽略（tools H3）、hooks-codex 配置坏→钩子全关（tools H4）、skill-catalog 回落全局（core H11）、tool 参数坏当空参执行（product 2）。
6. **打包/环境的"再补一步"**：擦坏 PE（product 16）、补 hoist（product 38）、deploy 后重装（product 39）、Wine 手补软链（product 40）、改 config 拷 asar 源（product 48）、fuse 重试 12 次（product 49）、缺 prebuild 静默（product 10）。
7. **门禁/测试的自我豁免**：bench 阈值反推 + 整段重试（product 9/19/20）、oxlint correctness 关 + `benchmarks/` 零规则（product 21）、3 个 e2e 不在任何 tsconfig program（product 22）、覆盖率整包豁免与 self-skip 套件（product 33/34/43/53）、pre-merge check 默认 `report`、`BASE_SHA` 缺失整步跳过（product 36/37）。
8. **必需项缺失不失败**：bundle patch 解析失败跳过（core H04）、required 插件不在树也不启动失败（core H05）→ 空应用照常启动。

---

## 2. 高置信 64 条 · 按后果分档

> 编号 `C/Hxx`=core，`T/Hxx`=tools，`P/n`=product。

### A 档 · 安全、权限、数据完整性与模型可见失真（24 条）

| # | 位置 | 掩盖的问题（一句话） |
|---|---|---|
| C-H01 | `agent-loop/src/agent.ts:733` | 工具配对每轮修补上游产因；丢弃真实 tool result 只 warn 不落事件 |
| C-H03 | `agent-preset/src/tool-face.ts:35` | `ALWAYS_VISIBLE` 与 allow 两张可见集表；描述/注释/allow 已互相矛盾 |
| C-H05 | `boot/app-boot/src/index.ts:1230` | 必需插件不在树里也不失败，boot 返回空应用 |
| C-H06 | `agent-preset-registry/src/index.ts:600` | 角色三值遗留词表 + 按世系猜 subagent，权限门静默 false |
| C-H07 | `core/agent/src/role.ts:24` | 写错的 role 静默降为 agent，与 `agent.role` 双真相 |
| C-H08 | `session-controller/src/agent.ts:466` | workspace 解析失败即普通权限，权限降级不可观测 |
| C-H09 | `session-persistence-jsonl/src/format.ts:501` | 坏行之后合法记录被吞，首次 append 时物理截断文件 |
| C-H10 | `…/generation.ts:362` | 迁移吞行无字节校验，损坏代际被发布成唯一权威 |
| C-H11 | `session-controller/src/skill-catalog.ts:99` | preset scope 失败回落全局 skills，权限面被放大 |
| C-H15 | `llm/llm/src/assembler.ts:113` | 伪造 tool-call id、空工具名、空 arguments，污染会话与执行器 |
| C-H16 | `llm-pi-ai/src/replay.ts:47` | 重放历史把非法参数伪造成 `{}`，与真实结果不再互相解释 |
| C-H17 | `llm-pi-ai/src/adapter.ts:425` | 往请求塞占位工具（模型可见但无会话事件），破坏重放与 KV 前缀 |
| C-H18 | `token-meter/src/index.ts:181` | 已有精确用量时改用"更大"的估算值，上下文占用不是测量结果 |
| C-H20 | `session-controller/src/client/index.ts:137` | 控制流终态失败只 console.error，界面停在陈旧投影上 |
| C-H26 | `tool-registry-ptc/src/ptc.ts:104` | 手抄可观测沙箱模式，`home-write` 恢复后每次成功运行变 INVALID_TOOL_OUTPUT |
| T-H2 | `guard/timeout-policy/src/index.ts:73` | 到期即替换结果：已落盘的写被报超时并诱发重试 |
| T-H3 | `experimental/hooks-claude-code/src/index.ts:184` | `updatedInput` 忽略：守卫钩子被静默绕过（失败开放） |
| T-H4 | `experimental/hooks-codex/src/index.ts:103` | 配置坏→整套策略钩子离线，插件仍 mount |
| T-H5 | `jobs/jobs-local/src/index.ts:582` | 输出源失败当流结束，截断输出按 completed 交付，`lossy:false` |
| T-H8 | `workspace/workspace/src/spec.ts:40` | role 收任意字符串，super 静默降 agent |
| T-H9 | `web/web-deepseek-api/src/fetch.ts:53` | 从未观测的 HTTP 状态被当事实写成 200 并持久化 |
| T-H13 | `sandbox/sandbox/src/home-write.ts:174` | 配置的根不存在即静默丢弃（潜伏，重新启用即生效） |
| T-H14 | `ssh/fs-ssh/src/index.ts:127` | 连接/协议错误压成 `FS_IO_ERROR`，无法触发连接级处置 |
| P-1 | `uitstalie/llm-plus/src/protocol.ts:328` | 断流补 `stop`，半截回答记成正常完成（与 llm-deepseek 的实现相反） |
| P-2 | `uitstalie/llm-plus/src/protocols/shared.ts:72` | tool 参数解析失败→`{}`，全可选参数的写类工具以空参执行 |

### B 档 · 数据丢失、静默降级、诊断消失（26 条）

| # | 位置 | 掩盖的问题 |
|---|---|---|
| C-H02 | `agent-preset-registry/src/display.ts:17` | 内置档名册 4 项 vs 实际 9 档，4 个官方档被当"自定义"、不本地化 |
| C-H04 | `boot/app-boot/src/profile.ts:849` | bundle patch 解析失败→跳过整组配置；相邻函数 JSDoc 却要求 fail loud |
| C-H12 | `session-projection/src/index.ts:675` | 缓存行 schema 不过即丢弃；同一行在 restore 里是 fatal |
| C-H13 | `context/agent-instructions/src/files.ts:412` | 读失败折叠成不存在：仓库 `AGENTS.md` 可静默缺席整个会话 |
| C-H14 | `…/files.ts:312` | `unavailable` 与 `absent` 合并，provider 故障=没写指令 |
| C-H19 | `session-controller/src/list.ts:291` | 投影列崩了就当"没有投影"，列表内容悄悄变空 |
| C-H21 | `session-controller/src/history/controller.ts:83` | 缓存服务缺失时 `{}` 冒充 values，界面显示默认值 |
| C-H22 | `settings-controller/src/index.ts:102` | `hasDocument` 恒 true，不可写部署上按钮照常出现 |
| C-H23 | `job-controller/src/index.ts:115` | 任何 job 失败都报"任务不存在"，真实缺陷不可见 |
| C-H24 | `workspace-files/src/client/change-feed.ts:177` | 变更流终止失败被吞，预览永久停在最后一次内容 |
| C-H25 | `tool-registry-ptc/src/ts-types.ts:241` | 渲染器内部缺陷降级成 `unknown`，工具参数约束从提示里消失 |
| C-H27 | `tool-registry-ptc/src/ptc.ts:482` | 图像工具名单四处手抄，新增工具即类型分叉 |
| T-H1 | `fs/fs-patch/src/apply.ts:42` | 归一化"匹配上"后把未点名的行改写成模型写的标点版本 |
| T-H6 | `settings/settings/src/index.ts:250` | 段落导入失败仍打印"已导入"，原文件已改名 |
| T-H7 | `shell/tool-bash/src/background.ts:62` | 无退出码补 0，spawn 故障记成 `completed; exit 0` |
| T-H10 | `client/ui-settings/src/client/config-form.ts:200` | 解码失败保留旧值却推进 revision，并允许在其上写入 |
| T-H11 | `experimental/im/src/tools.ts:424` | user id 被清洗成另一个合法 id，mention 发给错的人 |
| T-H12 | `mcp/mcp-client/src/oauth-credentials.ts:55` | OAuth 各阶段失败压成一句无 cause 的错误 |
| T-H15 | `subprocess/subprocess-local/src/spawn-runner.ts:105` | 未映射 Win32 码→`UNKNOWN`，原始码与文本丢失 |
| P-3 | `personality/src/api.ts:231` | 三个配置文件各自降级：人格/风格/规则整段从提示消失 |
| P-4 | `models-dev/src/api.ts:407` | 新鲜坏缓存解析在 try 外→`ready` reject，设置页连带失效 |
| P-5 | `workspace-tools/src/lease.ts:464` | 存在但损坏的租约当"无租约"，并发互斥失效 |
| P-6 | `workspace-tools/src/store.ts:376` | 决策账本 schema 失败静默丢行（连日志都没有） |
| P-7 | `workspace-tools/src/delivery.ts:101` | registry 缺席→"未归档"：完成通知投给已归档会话 |
| P-10 | `scripts/build-exe-for-python-sdk.ts:499` | 缺 prebuild 静默出包，产物零 addon |
| P-16 | `apps/desktop/scripts/windows-sign.mjs:196` | 打包链产出坏 PE，签名器就地擦除 |
| P-17 | `python/sdk/src/deepseek_harness/client.py:447` | stdout 非 JSON 行静默丢弃，响应帧丢失只报 Timeout |

### C 档 · 门禁、测试与配置的自我豁免（14 条）

| # | 位置 | 掩盖的问题 |
|---|---|---|
| C-H04（叠加） | `profile.ts:849` | bundle 失败只入 `skippedBundles` |
| C-H05（叠加） | `boot/index.ts:1230` | required 只从"失败项"里挑 |
| T-H3（叠加） | hooks | 安全钩子的失败开放 |
| P-8 | `scripts/verify-preset-faces.ts:26` | `MAX_ANOMALIES = 5`：允许 5 处 allow 与注册表对不上 |
| P-9 | `scripts/run-bench-suite.ts:59` | phase 失败整段重测，perf 红被"再量一遍"洗掉 |
| P-19/20 | `benchmarks/*.bench.ts` | 期望值 = 实测取整 ×1.25，reopen 4× 超支被固化成"期望" |
| P-21 | `.oxlintrc.json:4` | correctness 关闭 + override 白名单不含 `benchmarks/**`、`native/**` |
| P-22 | `tsconfig.host.json:11` + `apps/web/tsconfig.json:160` | 3 个 e2e 不在任何 TS program，typecheck 永不检查 |
| P-33/34 | `vitest.config.ts:296/133` | 约 90 条整包豁免；探测不到 pwsh 就撤掉阈值 |
| P-36/37 | `scripts/pre-merge-check.ts:57/130` | 环境变量拼错降级 `report`；`BASE_SHA` 缺失整步消失 |
| P-43 | `scripts/coverage-exempt.ts:55` | 会 self-skip 的套件也被算作"已覆盖" |
| P-53 | `vitest.snapshot.config.ts:57` | CI lane 用环境变量丢掉整个 Web 快照清单 |
| C-H21（测试面） | `vitest.config.ts:207` | 缺构建产物时把 `/remote` 指到测试桩 |
| P-13/15/38/39/40/48/49 | 打包与 CLI | "再补一步"链：补 hoist、重装、手补软链、改配置拷 asar、fuse 重试 |

---

## 3. 中置信 119 条的分布（不逐条列，按主题给抽样）

- **会话与提示词**：HMR 里 `contained()` 把不可回滚的 dispose 失败当可回退（core M02/M03/M04）；`composeEntries` 的 `warn` 默认空函数（M08）；`PresetTree` 保存-还原父 entry 槽位（M13）；`system-prompt` 用"瀑布前副本"覆盖 middleware 输出（M15）。
- **工具与平台**：shell 渲染与客户端模型两处同构（tools M1）、LSP 启动失败降级、sandbox `resolvedExcludePaths` 与 home-write 不一致。
- **产品层**：memory 清理失败只 warn、persona-card 的 replace→append 降级、store-atom YAML 解析失败当无 frontmatter、writing-lint 临时目录绕 argv 缺陷、models-dev 双默认值、llm-plus usage 补 0、anthropic `default: break`、bench/profile 环境修补。

低置信 24 条集中在：SSE 残帧补发、python 畸形 error 帧、bench 机器 profile 默认、vitest flag 探测等。

---

## 4. 去重后的"问题族"（跨报告同一根因）

| 族 | 成员 | 根因 |
|---|---|---|
| 角色权限 | C-H06、C-H07、C-H08、T-H8 | 角色有 4 份表示（preset 词表、遗留词表、`agent.role`、durable `role: z.string()`），没有单一权威 |
| 工具参数可信度 | P-2、C-H15、C-H16 | 序列化边界用 `{}` 掩盖非法参数，执行器把 `{}` 当合法入参 |
| 断流 | P-1、P-31（default:break）、P-58 | 协议层默认收尾，上层把"意外结束"当"正常结束" |
| 会话日志真实性 | C-H01、C-H09、C-H10 | "model-visible ⟺ logged" 在三处被打破（丢弃、截断、迁移） |
| 可见工具集 | C-H03、C-H02 | 声明（YAML/allow）与展示（表）分离，无一致性门禁 |

---

## 5. 修复顺序建议

**第一批（安全/权限/模型可见，约 1–2 天）**
1. T-H3 hooks `updatedInput` 失败关闭；T-H4 配置坏即 mount 失败。
2. C-H06/C-H07/C-H08/T-H8 角色单一权威 + 闭集校验，非法值启动期报错。
3. C-H11 skill-catalog 不再回落全局。
4. P-2/C-H15/C-H16 参数非法即工具错误回给模型，不造 `{}`。
5. P-1 断流产 `error` finish（对齐 `llm-deepseek`）。
6. T-H5 jobs 源失败→`failed`/lossy；T-H2 timeout 只在确认 abort 后替换。
7. C-H01 `dropped` 落事件，修产因（surface replace / 压缩边界 / notice 插入）。

**第二批（数据与诊断，约 1 天）**
8. C-H09/C-H10 会话日志：坏行报错，不折算 torn tail；迁移复用字节校验。
9. P-5/P-6/P-7 lease/决策账本/归档判定。
10. P-3 personality 配置错误可见（视为 misconfiguration），不要再静默降级。
11. P-4 models-dev 缓存解析纳入 catch；P-14 桌面 settings 区分 ENOENT。

**第三批（门禁可信度，约半天）**
12. P-22 tsconfig 单一来源；P-21 恢复 correctness；P-19/20 bench 只留参考机标度。
13. P-9 性能失败不再整段重试；P-8 `MAX_ANOMALIES=0`（或逐条具名豁免）。
14. C-H05/C-H04 必需插件缺失与 patch 解析失败在启动期失败。

**第四批（横向清理）**
15. 把"两份真相"统一到单一导出：`display.ts` 名册、`RUN_CODE_OBSERVED_MODES`、图像工具名单、memory TTL、platforms tag。
16. 打包链的"再补一步"逐条追到产因（PE、hoist、asar 源、fuse 重试）。

---

## 6. 复现与验证

- 每条的原报告里有 file:line、代码摘录、置信度与"根因该修在哪"。
- 修复时按本表的族一起改，避免只堵一个入口（例如角色权限：改 `role.ts` 不改 registry，仍会从遗留词表回落）。

## 7. 追加发现（不在原 207 条内）

| # | 位置 | 兜底掩盖了什么 |
|---|---|---|
| N-1 | 会话取消路径（`workspace_sessions.stop` / turn cancel → agent-loop abort） | **拉闸不级联**：停一个会话只中断主 agent，它 spawn 的 subagent（含嵌套）与后台 job 继续跑，用户手动停手才停下来。兜底的是"取消点只有一个"的假设，真实问题是子 agent / 子会话 / job 的生命周期没有挂在父取消范围上。要求：取消即递归关闭该会话拥有的全部子 agent、子会话与 job，补测试断言"父 turn cancel 后所有 children 进入 aborted/failed 终态，无孤儿进程、无残留 job"；`workspace_sessions.stop` 与 `abort` 都走同一条级联路径。 |
