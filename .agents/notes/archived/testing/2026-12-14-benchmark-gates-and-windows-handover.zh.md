# Agent Note: benchmark 门禁、micromark 二次退化，以及 Windows 交接

Status: implemented
Archived: 2026-12-14

[English](2026-12-14-benchmark-gates-and-windows-handover.md) | 中文

## 问题

本仓守性能有三处缺陷，其中一处还挡住了工作本身。

绝对预算无法把「机器慢」和「改动慢」分开：`ciTimeBudget` 用一张缩放系数表乘一次记录的期望值，所以在多笔提交里逐渐变差的退化，每一步都还在预算之内。测量 Markdown 数学解析器的套件继承了这条缝隙，而它最宽的一档（`6,400 → 12,800` 次重复）根本没有判，那正是逐段落重扫会藏身的地方。

这次重扫是真的。`\(\frac{` 这一段重复之后，文档一大解析就超线性：参考机上 6,400 段 120.6 ms、12,800 段 2,142.2 ms、25,600 段 4,902.0 ms —— 第一次翻倍 17.8 倍、之后 2.3 倍，所以曲线是两段式而不是干净的二次。一次 CI 运行在 `1600 → 3200` 上以 3.31 判红 `benchmarks 1/2`，而同一台机器其它 benchmark 都在 1.92 到 2.69 之间，这就把「代码」和「机器」分开了，无需争论。

性能门禁的工作也在中途暂停，操作者换到了 Windows 机器。此前所有本地记录——失败文件史、固定等待审计、runner 评估——都在 `.artifacts/` 下，而 git 忽略那个目录，所以没有一条能到第二台机器。

## 决策

门禁、补丁与交接材料都提交在 `cli-desktop` 分支上；下面说明每一部分现在是什么。

### 绝对门禁保留期望值，严格性由跨 head 门禁承担

端点的预算仍由记录的参考期望乘以 `CI_TIME_SCALE`（2.66）与 `PERFORMANCE_BUDGET_HEADROOM`（1.25）得出（[calibration.ts](../../../../benchmarks/support/calibration.ts)），未改。抓退化的是 [regression-baseline.ts](../../../../benchmarks/support/regression-baseline.ts) 与 [verify-bench-regressions.ts](../../../../scripts/verify-bench-regressions.ts)：每个端点与同机器（按 `platform|cpuModel|cores` 分组）最近五次的取值中位数比较，超过中位数百分之十即判红最后一个 bench 相位；`--write` 由人手动记录一次运行；没有历史的端点只打印并记录、不判红；报告缺失时打印无物可比；环境文档存在但不含机器键时抛错。

`math-parse-scaling` 判两档翻倍 —— `1,600 → 3,200` 与 `6,400 → 12,800` —— 因为逐段落的成本在最宽那档才显形。

### 二次退化出在 micromark 的合并循环，不在数学路径

micromark `lib/initialize/text.js` 的 `resolveAllText` 用逐 run splice 的方式把相邻 `data` 事件中间的片段删掉，每删一次都要搬动其后全部事件。GFM literal autolink 的 text 构造把一次文本按 atext 字符拆成多个 `data` 事件，这正是该循环随后逐个合并的输入。

数学路径完全没有参与，这些排除项也被记录下来，以免重跑：去掉 autolink 构造后同一输入是线性的（每翻倍 2.1 倍）；KaTeX 从不执行；`\(` 闭合校验是线性的，其候选数等于输入规模、序列化字节恰为每段 6；插桩计数显示 `tokenizeEmailAutolink` 的 starts 为 0、`previousUnbalanced` 的 walks 为 0。

[patches/micromark@4.0.2.patch](../../../../patches/micromark@4.0.2.patch) 把该扫描换成单遍，保留第一对 enter/exit 并把它的 `end` 拉到最后一对的 `end`，并保留 `extraResolver`。补丁点明了它替换的上游实现，并带自包含的 `TODO(perf)`：复现方式、两组测量、以及摘除条件 —— 上游改写 `resolveAllText` 且不再逐 run splice 时重测三档，只有仍超「每翻倍两倍」才保留补丁。打补丁后同样三档为 75.2 / 149.7 / 276.9 ms（1.99 倍与 1.85 倍）。

### 没有逐次运行的机器校准

同一次运行内的参考钟曾实现过，之后删除了。固定窗口内的轮数是稳定的（参考机 45.62M，极差 0.13%），但它的 pin 指向 `reference-m4-pro`，而本仓没有任何 job 跑在那个 profile 上：benchmarks job 按设计留在 hosted Linux，macOS runner 只有 `macos-latest` 与一台自托管打包试用机。一个只有某人在某台笔记本上跑一条命令才会闭合的开关，看起来像校准却永不生效，所以缩放表保持静态。

### 尚未验证的部分

工作暂停时有三项未结，都从 CI 运行 `49135416022`（Linux）与 `49135416052`（Windows）读取：串行版 `local-head.host.spec.ts` 的整文件墙钟（预期约 150s；108.2s 是并发版，不是当前值）、打补丁后 `benchmarks` job 里 `6400 → 12800` 的比值（本地 1.99）、以及失败集是否回到记录的基线 —— 16 个 coverage 文件、2 个 artifacts 文件、19 个 web 文件。

Windows 机器上的第一个动作是读这两次运行，而不是改代码：`benchmarks` 会打印 `repeated \(\frac{\)` 那行的五档尺寸与 `ratios`，coverage 分片会打印 `✓ … local-head.host.spec.ts (14 tests) …ms`。

### 固定等待与本地审计只在这里留摘要

[verify-no-fixed-waits.ts](../../../../scripts/verify-no-fixed-waits.ts) 扫描 `apps/` 与 `packages/` 里的 `waitForTimeout`、裸 `setTimeout`，以及 PowerShell 脚本里的 `Start-Sleep`，并且只减不增：基线 [no-fixed-waits.baseline.json](../../../../scripts/no-fixed-waits.baseline.json) 按文件记录数量与理由，新增或上涨即红，要压低需要 `--write`。其后的审计在 367 个文件里找到 747 处固定等待，逐处判定了前 190 处，33 处 PowerShell 睡眠保持不动，因为它们是有界轮询步长、夹具正文或退避。等待必须是有上限、带 deadline 的谓词，而 `agent.status=running` 不能当触发信号，因为它在用户消息落入日志之前就翻转。

其余本地报告 —— ACP 刷新记录与丢失分支改动清单 —— 是会话记录，其结果已在代码与提交里；不重复搬运，因为抄一份 changelog 的 note 第二天就过期。

### 既有红是一份带理由的基线

记录的基线是 16 个 coverage 文件、2 个 artifacts 文件、19 个 web 文件。判断任何运行都先对照它：基线之外的失败文件是新发现，基线之内、连续三次 head 仍红的文件是夹具问题而不是抖动。那份清单每轮都变，所以它是对照对象而不是跟踪文件。

### 常驻 runner 评估过，但没有实现

常驻 runner 能把一个读 Git 的套件从 834 次 spawn 降到每 runner 一次，但它把 containment 从「每命令一个单元」挪到「每 runner 一个单元」：现在 `ctx.sandbox.confine` 在父进程里按命令执行，平台的 scope 或 Job object 包裹那个进程。一次子进程在参考机上是 0.11s、在 CI coverage runner 上是 0.20s（均实测），所以「每命令一个进程」的设计在 CI 上要付两倍。这是操作者的决定，未实现。

## 曾考虑的替代方案

**逐次运行的参考钟，给每个预算定价。** 已移除：唯一录过轮数的机器不是 CI 机器，而不生效的 pin 看起来像校准，实际从不应用。

**把二次退化成报给上游并等版本。** 以带复现和摘除条件的 `TODO(perf)` 保留在补丁里，但不作为发布路径：成本是每次运行都在付的，而补丁足够小可以背着。

**给病态输入设上界而不是修。** 那会限制 opener 长度、走降级并打日志。根因其实是一个依赖里的循环，设上界等于把可修的成本藏起来。

**让最宽那档翻倍不判。** 否掉：退化恰好出现在 `6,400 → 12,800`，而参考档在小尺寸下仍在预算内，这正是跨 head 门禁与第二档现在要抓的失败。

## 后果

benchmark 套件多了一档翻倍门禁与逐机器回归基线，代价是一个只有人能移动的 checked-in 基线文件，以及最后一个 bench 相位末尾的一次完整比较。慢机器不再读成回归，慢改动会。

Markdown 解析器在没有行为代价的前提下失去了超线性：240 例 Markdown 与 benchmark 都通过，合并语义保持不变。仓库现在背着一个针对 micromark 4.0.2 的补丁；等上游改写该循环，重测三档后就摘掉。

spawn 成本成为后续任何读 Git 测试工作的常设约束：本地 0.11s、CI 0.20s，意味着「每命令一个进程」的实现在 CI 上要付两倍，这条记在 `local-head` spec 的 `TODO(perf)` 里。

交接可跨机器：这份 note 是受跟踪的，补丁也是，所以一次 clone 加 `pnpm install` 就能复原状态；未受跟踪的本地审计表是推导物，其结论与方法记录在此。

### Windows 交接命令

```sh
git clone https://github.com/uitstalie/deepseek-harness-uitstalie.git
cd deepseek-harness-uitstalie && git switch cli-desktop
pnpm install
# The micromark patch must be applied: the installed copy must contain the single-pass merge.
grep -n "Merge adjacent .data. events in one pass" node_modules/.pnpm/micromark@4.0.2_*/node_modules/micromark/lib/initialize/text.js
pnpm run build:native-system
pnpm vitest run packages/client/ui-primitives/tests/markdown-math.client.spec.ts
pnpm run test:bench
```

若 `grep` 没有输出，说明补丁没应用：重跑 `pnpm install`，并确认 `pnpm-workspace.yaml` 仍列出 `micromark@4.0.2` —— 忽略了 `patchedDependencies` 的包管理器会静默恢复那条二次循环。
