# 以工具为中心的 FWK 重设计

[English](fwk-tool-first.md) | 中文

状态：覆盖整个 FWK 的完整重设计草案；待评审；未实施｜2026-12-30｜来源：用户否决了此前的 FWK 设计与实现，丢弃了那些改动，并要求整个 FWK 围绕工具重新设计：Agent 通过操作工具承载规则，工具提示词保存简短规则及原因，详细规则放在被引用的文档里，摘要、租约和版本只在具体工具需要时存在。本文取代较早的窄范围工具先行草案，以及旧 FWK 设计记录中的目标设计。它不改变任何代码、配置、包 README 或工作区数据。

## 结论

FWK 是一组 Agent 调用的小工具，用来查找、遵循、编写、整理并退场工作区指引。设计从这些操作开始，在每项操作需要的机制处停止。它不是先搭好注册表、存储引擎或规则框架再把工具挂上去。

重设计后的完整工具面有五个工具。`fwk_guide` 维护 `AGENTS.md` 中的简短指南；`fwk_index` 维护 `.dsh/workspace/index.md` 这份地图；`fwk_doc` 维护 `.dsh/workspace/docs/` 下的专用文档；`fwk_dir` 把这些文档整理进主题目录；`fwk_retire` 归档并退场已被取代的专用文档。`doctor` 仍然是报告工具可用性和接线的只读诊断；它不承载规则，也不改变任何内容。

规则现在是工作区内容，不再是独立的规则库或注入层。它们作为普通工作区文档存在，由 `.dsh/workspace/index.md` 编目管理。引用链是单向的：原生加载的 `AGENTS.md` 引用 `index.md`，`index.md` 列出并组织包括规则在内的工作区文档。只有 `AGENTS.md` 被自动加载；`index.md` 由 `AGENTS.md` 引用，不自动注入，Agent 通过 `fwk_index` 和 `fwk_doc` 按需打开被引用的文档。

## FWK 现在有哪些内容，重设计取代什么

当前源码仍包含较早的 FWK 实现。重设计覆盖它的全部内容，包括已经发布的工具，而不是在旁边再添四个工具。

| 领域 | 当前实现 | 重设计用什么取代 |
|---|---|---|
| 每次加载的指引 | `agent-instructions-plus` 把 `.dsh/rules` 追加到原生指令基线；`workspace_index` 修改 `AGENTS.md` 中的指针块 | 原生对 `AGENTS.md` 的加载保持不变。FWK 不再把 `.dsh/rules` 或其他规则块追加到基线。`fwk_guide` 是编辑 `AGENTS.md` 中 FWK 简短指南区的唯一工具；`workspace_index` 不再写这个文件。 |
| 工作区地图与规则 | `workspace_index` 从注册表重新生成项目地图和结构快照；规则放在独立的 `.dsh/rules` 存储里 | `fwk_index` 维护 `.dsh/workspace/index.md`，它是工作区文档和规则的统一管理入口。`AGENTS.md` 引用这份索引；索引不自动注入。没有注册表生成它，也不再有独立规则存储。 |
| 工作区里的规则 | `manage_rules` 和 `manage_skills` 写入 `.dsh/rules` 与 `.dsh/skills` 下的文件；`store-atom` 校验其格式；`agent-instructions-plus` 把 `.dsh/rules` 加载进每次请求 | 规则成为 `.dsh/workspace/docs/` 下的普通工作区文档，通过 `fwk_doc` 编写，通过 `fwk_index` 作为 `.dsh/workspace/index.md` 的条目管理。它们留在磁盘上，直到 Agent 打开被引用的文档，绝不加入指令基线。属于某个工具的约定写在该工具的提示词里。技能留给原生技能运行时，不重设计为 FWK 规则存储。 |
| 组织内容 | 没有供模型整理目录的工具；较早的重设计提出固定分区注册表和生成的描述表 | `fwk_dir` 创建、列出、重命名和删除 `.dsh/workspace/docs/` 下的主题目录；组织关系由 `fwk_index` 的标题和链接承载，不需要分区表或描述表注册表。 |
| 淘汰过时知识 | `refresh` 处理工作区规则、技能和术语；`refresh_global` 处理全局记忆；两者共用 `refresh-core`、内存候选、TTL、版本、摘要、归档和审计 | `fwk_retire` 只处理 FWK 管理的专用文档，它自己的证据、归档和恢复契约见下文。全局记忆由自己的工具负责退场并报告范围；FWK 不提供共享 refresh 内核。 |
| 诊断 | `doctor` 工具和 `/doctor` 命令通过 `dafeiyu` 与 `pluginManager` 读取贡献和插件状态 | `doctor` 保持只读诊断，报告实际注册的 FWK 工具及其实际需要的服务。它不拥有规则，也不执行修复。 |
| 宿主接线 | `dafeiyu` 通用贡献、`store-atom`、`system-environment`、`agent-instructions-plus`、UI 包、`refresh-core` | 五个工具需要的、模型看不见的接线保留为这些工具及其所属插件的实现细节。不再需要 `agent-instructions-plus` 的规则来源及其 `agentContextSources` 注入切面；规则阅读使用 `fwk_index` 和 `fwk_doc`。通用能力注册表、文档状态镜像、跨领域 refresh 内核都不是前置条件。 |

旧包 README、生成的目录和较早的设计记录在替换代码落地前如实描述当前实现。本文是整个 FWK 的目标设计；那些记录不构成第二份目标设计。

## 从可调用操作开始设计

在写实现代码前，先按下面的顺序写清每项能力：

1. 写出 Agent 的任务，以及它用哪次工具调用完成任务。
2. 定义可观察的结果，以及 Agent 能据此处理的诊断。
3. 写模型可见的工具提示词：什么时候用、做什么，以及决定选择的简短原因。
4. 只补这次操作用到的持久化和保障。

基础设施按已出现的需要增加，不先于使用它的工具建设。

| 机制 | 只有以下情况才引入 | 不预先引入 |
|---|---|---|
| 修订令牌 | 替换或删除已有文档，而其他写者在读取后可能改过它 | 每个文件都带版本头、摘要或旁路状态 |
| 短暂互斥 | 一次工具调用必须把同一文档的比较和写入做成不可穿插的一步 | 为普通编辑建立全工作区租约服务 |
| 原子替换 | 写入失败可能留下被截断的文档 | 为互不相关的文件建立事务机制 |
| 带过期的一次性候选 | 先提议再执行的工具必须把一次预览绑定到授权它的确切目标和证据 | 为直接编辑和读取加 TTL 或候选表 |
| 移除前归档 | 具体工具移除可能被人恢复的活跃内容 | 在 Git 历史之外再建通用归档层 |
| 格式版本 | 工具持久化机器可读格式，而后来的版本必须重新解释它 | 在普通 Markdown 上加版本标记 |

## 规则随行动一起走

### 工具提示词说明简短规则和原因

每个 FWK 工具描述都是给模型的工作指示。用祈使动词，并在原因影响判断时给出原因。指向相关索引条目或文档查阅细节，不把完整规则粘进提示词。

`writing_lint` 的例子展示了这个形式：“发布前用 `writing_lint` 检查文稿，因为正式发布的文档必须遵循固定风格。该检查的规则通过工作区索引查阅被引用的风格文档。”Agent 在行动的地方遇到义务。FWK 用自己的工具提示词按同样形式陈述规则。

### `AGENTS.md` 保存每次加载的简短指南

原生整份注入和最近文件语义保持不变。FWK 不增加规则注入层：不把 `.dsh/rules`、专用文档或常驻规则来源追加到原生基线；`agent-instructions-plus` 停止这项追加。FWK 对 `AGENTS.md` 的贡献是一份每次会话都需要的短指南：把约定、布局和流程按标题和子标题分组。它只通过 `.dsh/workspace/index.md` 指向工作区规则和其他细节；索引不自动注入，也只被 `AGENTS.md` 引用。每条指令用祈使句，在能帮助 Agent 正确判断的地方补上原因。不要在这里抄详细规则或流程。指向 `.dsh/workspace/index.md`，让 Agent 去读适用的细节。

```markdown
# AGENTS

## Conventions
Run `writing_lint` before publishing a document, because published documents must follow the fixed style. Read the referenced style rule before changing it.

## Layout
Keep detailed rules in their dedicated documents. Find them through `.dsh/workspace/index.md`; this file keeps only what every task needs.

## Workflow
Read `.dsh/workspace/index.md` before changing conventions or running checks, because it identifies the detailed rule and the tool that applies.
```

措辞属于各个工作区。示例只展示形式，不是一套通用文案。

### `index.md` 保存地图

`.dsh/workspace/index.md` 是工作区规则和其他文档的管理入口，只有 `AGENTS.md` 引用它。它告诉 Agent 有哪些内容、放在哪里、什么时候该打开。它是按标题和子标题组织的普通 Markdown，不注入每次请求。每条引用简短说明主题，链接一份工作区内的文档，并说明什么时候读它。规则正文留在被链接的工作区文档里，修改时只需改一个文件。

```markdown
# Workspace index

## Documentation
### Writing standards
- [Documentation style](docs/writing-style.md): read before editing a published document; lists the required checks and the `writing_lint` rule.
```

### 专用文档保存细节

工作区规则就是普通工作区文档，没有独立的规则存储或规则格式。完整规则、流程、示例和检查要求放在这些专用 Markdown 文档里，由索引编目，但在被打开前不进入指令基线。每份文档用标题和子标题组织，把义务写成祈使句，并在读者需要它才能正确应用规则时给出原因。一条点名工具（例如 `writing_lint`）的规则放在解释该工具检查什么的说明旁边，让 Agent 同时找到原因和动作。

## 完整的 FWK 工具面

| 工具 | Agent 操作 | 动作 | 它拥有的对象 |
|---|---|---|---|
| `fwk_guide` | 读取或改写 `AGENTS.md` 中每次加载的指南 | `read`、`update` | `AGENTS.md` 内一个 FWK 指南区；区外字节原样保留 |
| `fwk_index` | 读取、校验或改写 `.dsh/workspace/index.md` 这份地图 | `read`、`update`、`check` | 工作区索引及其引用诊断 |
| `fwk_doc` | 新建、读取、更新或删除 `.dsh/workspace/docs/` 下的详细文档 | `list`、`read`、`write`、`delete` | 仅限工作区专用文档 |
| `fwk_dir` | 查看或整理 `.dsh/workspace/docs/` 下的目录 | `tree`、`create`、`rename`、`remove` | 文档目录树；不另存一份结构 |
| `fwk_retire` | 归档并退场被取代的专用文档 | `scan`、`propose`、`apply` | 已退场文档、其归档与审计，以及移除其活跃索引引用 |

### `fwk_guide`

提示词先写明它承载的规则：“读取或更新 `AGENTS.md` 中的工作区指南。用简短祈使句说明约定、布局和流程，在原因能帮助 Agent 判断时补上原因；用标题和子标题组织指南。指向 `.dsh/workspace/index.md`，不要把详细规则抄到这里，因为每次会话都会加载本文件，而细节属于被引用的文档。”

`read` 返回指南文本和一个不透明的修订令牌。`update` 必须带上 Agent 上次读取或写入得到的令牌，只替换 FWK 指南区；该区前后的文本逐字节保留。给已有 `AGENTS.md` 添加指南区时，原有正文保持完整。令牌过期时返回冲突和当前修订，不写盘；Agent 重新读取后再提交修改。工具把更新串行化，使比较并替换成为一步。它不引入自定义块协议、逐块版本头或镜像状态文件。

### `fwk_index`

提示词承载写地图的规则：“读取、校验或更新 `.dsh/workspace/index.md`，让 Agent 能找到它需要的工作区规则和细节。用标题和子标题分组引用；每条给出简短说明和何时阅读，并链接保存细节的工作区文档。不要把规则正文写进索引，把它们留在被链接的文档里，因为地图要保持简短，规则只在一处修改。”

`read` 返回 Markdown 和它的修订令牌。`update` 必须带上令牌，接收完整的索引 Markdown。相对于工作区的链接如果目标不存在、不是普通文件或越出工作区，工具拒绝写入，并报告出错行和目标；Agent 修正引用或先创建文档。`check` 报告同样的失效引用，以及没有被任何条目引用的受管文档，不写盘。外部 URL 只作为文本，不当作工作区引用去验证。索引通过该工具编写；没有注册表重新生成它。

### `fwk_doc`

提示词承载专用文档的规则：“创建、读取、更新或删除 `.dsh/workspace/docs/` 下的工作区文档，包括规则。把完整规则或流程写在这里，用祈使句陈述义务，在原因会影响判断时给出原因；用标题和子标题组织正文。用 `fwk_index` 把文档登记到 `.dsh/workspace/index.md`，让其他 Agent 能找到，因为规则是由索引管理的工作区内容，指南只负责指向这份索引。”

`write` 新建文档，或只在带上修订令牌时替换已有文档。`delete` 必须带令牌，并在 `index.md` 仍链接该文档时拒绝，同时列出引用它的条目；Agent 先移除或更新那些条目。`list` 和 `read` 返回文档及其修订。路径限于 `.dsh/workspace/docs/` 下的 Markdown 文件。项目自己拥有的仓库文档不在该工具范围内。

### `fwk_dir`

提示词承载组织规则：“查看或整理 `.dsh/workspace/docs/` 下的目录。按目录承载的主题命名，让相关规则放在一起便于查找。重命名或删除被索引引用的目录前，先移除或更新索引条目，因为该工具拒绝会破坏引用的改动。”

`tree` 显示目录和文档数量。`create` 新建目录，`rename` 修改名称，`remove` 只接受空目录。`rename` 和 `remove` 在目录含有被 `index.md` 链接的目标时拒绝，并列出受影响的条目。工具编辑真实目录，不保存重复的目录树、用途登记表或清单。

### `fwk_retire`

提示词承载退场规则：“只有后来的已记录用户决定或更新的权威文档取代了某个专用工作区文档时，才退场该文档。先扫描，再给出一个目标、对应证据和确切的归档预览，然后执行 Agent 选定候选；不要只凭模型偏好推断退场，因为人必须能审查并恢复曾经生效的内容。”

`scan` 列出 `.dsh/workspace/docs/` 下的活跃文档及其链接、修订和归档可用性，只读。`propose` 接收一个目标、当前修订、原因和证据引用，返回一个不透明的一次性候选，绑定调用者用户、会话、工作区、目标修订和证据。预览显示哪个确切文档将离开活跃使用，以及归档到哪里。`apply` 再次检查绑定的上下文和修订，把原始字节连同元数据保存在归档中，移除指向该文档的索引条目，并逐候选记录结果。修订过期、候选来自其他上下文、候选已使用、归档失败或引用移除失败时，不改变任何活跃内容。

只有该工具需要候选过期、修订、归档和审计，因为只有它把稍后的执行绑定到较早的预览，并移除可能被人恢复的内容。候选记录只存在于工具进程中，在 TTL 到期、重启或卸载时过期；FWK 不保留持久候选表。其他领域（包括全局记忆）通过各自的工具、按各自范围与规则退场。

### `doctor`：只读诊断，不承载规则

`doctor` 报告 FWK 工具是否注册，以及它们需要的服务是否可用；它读取实时工具列表和所属服务，不读取另建的一份能力声明表。它不给出编辑动作，也不执行编辑。提示词说明当 FWK 工具意外缺失或不可用时调用它，因为报告能指出失败的接线或服务。`/doctor` 命令可以渲染同一份报告；它不增加第二个事实源。

## 典型流程

- 做事前阅读：原生注入给出 `AGENTS.md`；它的流程引导到 `fwk_index read`；相关条目链接文档，`fwk_doc read` 打开文档，工具提示词在行动时给出简短义务和原因。
- 新增规则：`fwk_doc write` 创建详细文档，`fwk_index update` 添加带说明的引用；只有每次会话都需要新的常驻指令时，才用 `fwk_guide update` 修改 `AGENTS.md`。绑定工具的规则同时写在该工具的提示词里。
- 整理结构：先移除或更新受影响的索引条目，再用 `fwk_dir rename` 改成新的主题名。`fwk_doc delete` 和 `fwk_dir remove` 拒绝悬空引用，不等后来的 Agent 发现死链。
- 替换指引：写好更新的权威文档并把索引引用改到新文档，然后以已记录的决定为证据，对旧文档执行 `fwk_retire` 的 `scan`、`propose` 和 `apply`。归档保持可读以便恢复。

## 工具背后保持轻量的部分

每份文档就是自己的事实源。修订令牌来自刚读到的内容，对模型保持不透明；测试可以用任何确定性指纹。普通 Markdown 不带版本字段、摘要头或伴随的状态文档。索引和指南都是可读文本，由同一个校验它们的工具编辑。目录就是文件系统本身。

共享实现要等工具表现出同一项具体需要后再抽取。Markdown 链接提取、带修订检查的文件替换助手、目录扫描都是可能的助手。能力注册表、通用分区表、文档状态镜像、跨进程租约管理器、知识格式引擎、共享 refresh 内核和通用归档框架都不是前置条件。退场工具的候选记录、归档和审计属于该工具，直到另一个具体工具独立需要同一契约。

## 替换、文档与顺序

五个工具是一份完整的目标工具面，不是“先做这几个、其余以后再说”。实现可以分几次评审落地，但替换一旦完成，同一对象不再同时保留新旧写者。

1. 评审本设计和提示词措辞。记录本文不授权实施。
2. 实现并验证 `fwk_guide` 和 `fwk_index`，再实现 `fwk_doc` 和 `fwk_dir`。`fwk_guide` 接管后，旧 `workspace_index` 停止写 `AGENTS.md`；工具路径能承载这些规则后，`agent-instructions-plus` 停止把 `.dsh/rules` 追加到原生基线；只有专用文档覆盖了 `manage_rules` 和 `manage_skills` 当前服务的全部规则后，这两个工具才退场。原生技能不在这次替换范围内。
3. 实现 `fwk_retire`，在隔离工作区验证归档、引用移除、证据绑定和恢复；随后让 `refresh` 与共享 refresh 内核退场。全局记忆保留由它的所有者负责的退场能力。
4. 把 `doctor` 缩减到上述实时只读报告，把宿主接线移到工具背后。删除没有剩余工具使用的 FWK 存储和格式。
5. 另行批准后，在一个工作区试用完整工具路径：把详细指引移到专用文档，建立索引，围绕指南缩短 `AGENTS.md`，退场一份被替换的文档，并确认 Agent 只靠这些工具就能找到并应用规则。随实现更新包 README 和生成目录。在获得批准前，其他工作区和已安装应用保持不动。

## 本次重写后的文档集

本文是 FWK 的唯一目标设计。较早的 [知识 refresh 与全局记忆 refresh_global](knowledge-refresh-and-refresh-global.zh.md)、[通用贡献组织者与只读 doctor 诊断](contribution-organizer-and-doctor.zh.md)，以及[自研插件外置为可安装 bundle](uitstalie-plugin-externalization.zh.md) 中的 FWK 架构说明，现在只作为当前实现和历史记录；凡描述 FWK 的目标工具、归属、规则承载或机制之处，均由本文取代。插件原子动作审计与审查仍是关于较早代码基线的历史报告。实现记录随代码一起更新，不提前写入。
