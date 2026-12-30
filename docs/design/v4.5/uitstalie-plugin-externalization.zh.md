# 自研插件外置为可安装 bundle

[English](uitstalie-plugin-externalization.md) | 中文

状态：已实施，决策冻结｜2026-12-23；状态同步于 2026-12-26｜已记录首轮 9 项决策、最终 5 项确认、最后 2 项归属决策、2026-12-23 的分组合并增补（原 `uitstalie-dsh` 并入 `uitstalie-fwk-core`）与 2026-12-26 的 FWK core prompt 接口架构决定。分组、DSH 源码打包、清理、依赖、profile 范围、移除、归属与 prompt 接口决策全部冻结，没有开放的设计问题。八个自研 bundle 均已实现，工作区存储路由与镜像已拆为内置组件，common-view 已移除。实现已进入源码与 `origin/cli-desktop`；八个 bundle 已安装到当前 Windows profile，并包含在当前安装的 Windows 构建中。

> 已实现历史（2026-12-30）：下文的打包、分组与依赖记录继续作为较早外置工作的历史。工具优先的 FWK 实现已退场 `tool-dsh-store`、`ui-tool-dsh-store`、`agent-instructions-plus`、`refresh-core` 与 doctor 模型工具；当前 FWK 设计见 [以工具为中心的 FWK 重设计](fwk-tool-first.zh.md)。

## 1. 已记录的决策

**首轮（2026-12-21）。**

1. **安装渠道：** 参照 Plugins 页连接器卡（`@deepseek-ai/dsh-client-ui-connectors`）的方式：在 Plugins 页用目录分组安装并打开自研插件；自定义内容仍走现有插件安装入口。
2. **默认与依赖：** 插件默认开启，允许插件依赖其他插件（B 依赖 A 才能工作）。
3. **两部分拆分：** 自研包拆成 FWK 与大肥鱼两部分。
4. **保留内置：** 分支功能开关以及必须修改源码的部分保留内置。
5. **设置归属：** 所有插件设置放在插件页面；Settings 页面不保留自研设置入口。
6. **卸载清理：** 卸载时显示清理方案，列出可清理项与保留项。
7. **workspace-tools 保护：** 移除保护根据移除时的实际情况决定。
8. **版本：** 版本跟随 DSH 源码发布，不单独发布。
9. **写作 lint：** `tool-writing-lint` 单独成为独立插件。

**最终确认（2026-12-22）。**

1. **重组与审查：** 接受 FWK/大肥鱼映射，但重新审查不必要或可拆出的项：`llm-plus` 与 `models-dev` 放一个插件；`common-view` 可能不再需要，因为已有 view 机制；`.dsh` 相关放一起；memory 放一起；personality 放一起；workspace 与 super agent 相关放一起；其余按此思路重组并评估可删除项。
2. **分发：** 跟 DSH 源码一起打包。
3. **清理：** 显示删除项；默认保留，提供可见的可选删除。
4. **依赖：** 同意新增 `dsh.bundle.requires` 以及依赖感知的安装、启用、停用与移除。
5. **默认范围：** 默认启用只适用于 Web 与 Desktop profile。

**最后的归属决策（2026-12-22）。**

1. **移除 common-view：** 移除 `common-view`。
2. **合并 persona-card：** `persona-card` 先并入 personality 插件。

**分组增补（2026-12-23）。** `uitstalie-fwk-core` 与原 `uitstalie-dsh` 合并为一个 FWK bundle，工作名沿用 `uitstalie-fwk-core`：原 `uitstalie-fwk-core` 的 dafeiyu、ui-dafeiyu、system-environment 与原 `uitstalie-dsh` 的 store-atom、tool-dsh-store、ui-tool-dsh-store、agent-instructions-plus 同属该 bundle，内部包仍各自保留；合并后的 bundle 没有自研依赖，不再有独立的 `uitstalie-dsh` bundle、插件页或依赖边。合并只在 bundle 与插件页层进行。

## 2. 最终包分组

家族仍拆为 FWK 与大肥鱼。每个家族现在包含按主题划分的插件 bundle，各自有插件页面。下表是最终分组映射；工作名不是最终包名。

| 插件（工作名） | 家族 | 包 | 依赖 | 插件页 |
|---|---|---|---|---|
| `uitstalie-fwk-core` | FWK | dafeiyu、ui-dafeiyu、system-environment、store-atom、tool-dsh-store、ui-tool-dsh-store、agent-instructions-plus | 无 | 能力列表（今天的 `capabilities` 页面）；`.dsh` rules 与存储配置；rules 侧栏入口 |
| `uitstalie-models` | FWK | models-dev、llm-plus、ui-models-dev | 仅现有 `llm-pi-ai` 适配器 | models.dev 目录页面 |
| `uitstalie-workspace` | FWK | workspace-tools 工具（任务、派发、消息、意图卡、产物、记录、super agent 的 `read_inputs`） | `uitstalie-fwk-core` | 工作区与 super agent 配置 |
| `uitstalie-token-calculator` | FWK | token-calculator | `uitstalie-fwk-core` | token 计算器页面 |
| `uitstalie-home-backup` | FWK | home-backup | 无（存在时使用 system-environment） | home-backup 配置 |
| `uitstalie-writing-lint` | FWK 独立插件 | tool-writing-lint 及其规则读取器 | 无 | 写作 lint 页面 |
| `uitstalie-memory` | 大肥鱼 | memory、ui-memory | `uitstalie-fwk-core` | memory 表单 |
| `uitstalie-personality` | 大肥鱼 | personality、ui-personality、persona-card | `uitstalie-fwk-core` | 输出风格、写作规范与角色卡表单 |

- **FWK core 合并（2026-12-23）。** 合并后的 `uitstalie-fwk-core` 只有一个插件页，同时承载原 `capabilities` 能力列表与原 `.dsh` rules、存储配置及 rules 侧栏入口；dafeiyu、ui-dafeiyu、system-environment、store-atom、tool-dsh-store、ui-tool-dsh-store 与 agent-instructions-plus 这七个内部包仍各自保留，该 bundle 没有自研依赖，不再有独立的 `uitstalie-dsh` bundle、插件页或依赖边。
- **不属于插件：** `feature` 按决策 4 保留内置。`common-view` 列入移除计划。工作区存储路由与镜像保留为内置组件。官方内置插件保持现有行与设置页面。
- **common-view 移除（已决定）。** 没有任何包或应用导入 `common-view`；在其自身目录之外，它只出现在分支 web-app 行、web-app 与 test-support 依赖、一个 parity 例外和生成的目录中。它的所有贡献默认关闭（`sessionRowAction: false`、`takeoverArchive: false`、`scaffold: false`），因此未配置的安装不添加任何界面；任务记录说明 2026-10-12 放弃了待办切片，停放的代码保持默认关闭并留在产品路径之外（`goal/mission/task24.md:54`；`goal/mission/task35.md:39`）。官方客户端已有自己的 slot 与对话 view 机制（`ui-conversation.views`、`ui-conversation/README.md`）。移除计划包括从包中删除 `common-view`，并移除其 web-app 行与依赖、test-support 引用、parity 例外与生成的目录引用；本轮设计中不删除或合并任何包，实施不改变产品行为。
- **system-environment。** 它是 store-atom 与 home-backup 使用的共享路径/平台辅助项（也列在生成的目录中）；`packages/uitstalie/` 之外没有包依赖它。不删除，也不作为单独插件暴露：它保持为 FWK core 插件的内部包。
- **models 插件。** `llm-plus` 是基于 `ctx.piAiCatalogs` 的两文件目录映射器，没有适配器、OAuth 流程，也不重复 `llm-pi-ai`；`models-dev` 提供目录服务，`ui-models-dev` 提供页面。它们放在一个插件中；内部仍可作为独立包保留，把 `llm-plus` 并入 `models-dev` 是可选内部清理。
- **token-calculator。** 官方 `dsh-token-meter` 是用于会话压力的重放式启发式估算；token-calculator 提供精确的离线 DeepSeek V4 BPE 分词器与 `count_tokens` 工具。两者不重复，因此 token-calculator 保留为独立插件，不是删除候选。
- **home-backup 与 persona-card。** 其他包不提供定时 home 备份；它保留为独立工具插件。`persona-card` 是默认关闭的角色扮演能力，与官方部署 persona preset 不同；它先并入 personality 插件。合并保持其能力默认关闭，把它的包与行加入 personality 插件，并把配置放在 personality 插件页面；它没有独立插件页或卸载入口，其文件继续作为 personality 插件的自有数据参与清理。

## 3. 连接器式目录与 DSH 源码分发

**采用连接器卡的部分。** 随安装包携带的目录 UI bundle 像 `@deepseek-ai/dsh-client-ui-connectors` 一样，通过 `ctx.pluginSections` 在 Plugins 页注册分区，通过 `plugins.section.detail` 注册详情。静态包名、标题、描述、图标与预览内嵌在目录中，所以缺失插件离线可见；已安装条目被认领并打开标准包详情页，带开关与 Remove；缺失条目显示 Install；关闭目录 bundle 时已安装条目继续运行（`packages/experimental/client-ui-connectors/README.md:30,32`；`packages/experimental/client-ui-connectors/src/client/connectors.ts:15-22`）。自研目录提供 FWK 与大肥鱼分区，第 2 节每个插件一个条目；默认 profile 显示已安装，移除后的 profile 显示 Install，现有 Add plugin 路径继续处理自定义包。不复用自定义 MCP 编辑器。

**DSH 源码打包与安装目标。**

- 所有插件包留在 DSH monorepo 中，保持 DSH 发布版本，并由 DSH 源码构建打成 tarball。构建已经把私有分支包打成 tarball（`apps/desktop/scripts/pack-local-packages.ts:55-65`），Desktop 也已经用包含 name、version、file、bytes 与 integrity 的描述符验证本地 tarball 集合（`apps/desktop/src/core-package-set.ts:7-44,109-123`）。设计增加带相同描述符字段的独立插件产物集；它不属于 dsh 或 Desktop Host 的依赖闭包。
- 插件 tarball 随 DSH 安装包放在产物目录中，但不是 `dsh`、Desktop Host、`dsh-base` 或 `dsh-web-app` 的依赖，也不进入运行时 `node_modules`。否则插件管理器会把它们当作没有 `source` 的安装包提供 bundle，普通 Remove 不再适用（`packages/boot/plugin-manager/README.md:48`；`packages/client/ui-plugin-manager/README.md:139`）。
- 源码 Web 与开发态 Desktop 通过现有源码安装目标把插件目标解析为 `link:<absolute workspace package directory>`（`packages/boot/plugin-manager/README.md:54`）。已打包的 DSH 安装把相同插件名与运行中的 DSH 版本解析为随附 tarball；安装器在校验版本与完整性后，把 tarball 复制到 profile 自有目录（例如 `plugin-packages/`），记录 `file:` profile 依赖并选中 bundle。复制让依赖路径在 DSH 升级间保持稳定，也让包保持为可移除的 profile 依赖。
- 插件管理器已接受绝对 tarball 与本地路径 spec，并用 pnpm 安装（`packages/boot/plugin-manager/src/install-spec.ts:74-85`）。新的解析器为自研插件替换连接器的注册表目标：不联网、不用注册表，目录的 Install 动作以本地 tarball spec 打开相同安装对话框。Web 与 Desktop 的默认安装会在 profile 初始化或迁移时运行同一解析。
- 卸载取消选择 bundle 并运行 `pnpm remove`；插件 tarball 留在安装产物集中，目录可以重新安装。profile 自有的 tarball 可由可见清理步骤删除。两条路径都不删除用户数据。版本与更新跟随 DSH：没有独立插件发布、版本列表或更新控件；DSH 升级替换产物集，并把 profile 依赖与选择迁移到新版本。回退到旧 DSH 安装前必须先取消选择并移除外部 profile 依赖，否则内置行与 bundle 行可能被组合两次。
- 离线安装可以工作，因为 tarball 随安装包携带。DSH 升级无法安装新 tarball 时报告失败，而不是留下已启用但缺少代码的 bundle。Headless、ACP 与 SDK profile 不默认启用，也没有 Web 目录；在那些 profile 中手动安装使用现有源码链接或本地 tarball 路径。

## 4. 默认启用、profile 范围与插件依赖

- **范围。** 只有 Web 与 Desktop profile 默认安装并选中自研插件。Headless、ACP 与 SDK profile 不选中它们，其纯宿主能力也不默认安装。现有 Web 与 Desktop profile 通过迁移获得默认插件；新 profile 在初始化时获得。用户仍可关闭或移除任意默认插件。
- **profile 依赖。** 默认插件作为 profile 依赖安装，而不是安装包提供的 bundle。当前安装器迁移只替换精确匹配的安装包自有 bundle 元组（`packages/util/official-bundles/src/bundles.ts`），因此需要新的 Web/Desktop 初始化与迁移路径来复制 tarball、安装依赖并追加 bundle 选择。目录仍是移除后的重装入口。
- **依赖声明。** 为 bundle manifest 增加 `requires`，提议字段名 `dsh.bundle.requires`（bundle 包名数组）。`DshBundleManifest` 目前只声明 `platforms`、`patch` 与 `listedByDefault`（`packages/util/package-manifest/src/types.ts:71-78`）。包管理会把声明 bundle 的 profile 直接依赖协调进 `dsh.profile.bundles`（`packages/boot/app-boot/src/profile-plugins.ts:98-130`），但传递 npm 依赖不会成为 profile 依赖，其 bundle 层也不会被选中。
- **安装与启用。** 插件管理器在安装与启用前解析 `requires` 闭包。每个被依赖 bundle 成为已安装的直接 profile 依赖并在依赖它的 bundle 之前被选中；缺失依赖从相同的本地产物或源码链接目标安装；选择顺序把依赖放在前面；闭包安装失败时恢复 profile manifest 与锁文件。缺失依赖在插件诊断中报告，而不是留下只部分工作的 bundle。
- **停用与移除。** A 被已启用的 B 依赖时，停用或移除 A 会被拒绝并列出依赖方，同时提供先停用或移除依赖方的可选级联操作。级联先移除依赖方再移除依赖。卸载方案把移除后没有已启用依赖方的依赖列为可选移除，不自动移除。清理不删除仍有其他已启用 bundle 需要的依赖。
- **必需依赖边。** 所有非 core 的自研 bundle 都依赖合并后的 FWK core（`uitstalie-fwk-core`）：`uitstalie-models`、`uitstalie-token-calculator`、`uitstalie-home-backup`、`uitstalie-memory`、`uitstalie-personality`、`uitstalie-writing-lint` 与 `uitstalie-workspace` 都声明 `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`；`uitstalie-personality` 使用全局存储也由同一个 core 提供，不再单独依赖 `.dsh`；persona-card 属于 personality 插件，没有独立依赖边；`uitstalie-fwk-core` 本身没有自研依赖，并位于 Web/Desktop 默认 bundle 列表首位。

## 5. 设置迁移到插件页面

所有自研 UI 包停止注册 `settings.section`。Settings 页面随后不再包含 FWK 或大肥鱼设置；它保留官方分区与 Plugins 导航入口。

| 当前 `settings.section` | 所属 UI | 新的插件页位置 |
|---|---|---|
| `capabilities` | ui-dafeiyu | FWK core 插件页面（承载能力列表与 `.dsh` rules/存储配置及 rules 侧栏入口） |
| `models-dev` | ui-models-dev | models 插件页面 |
| `output-style` | ui-personality | personality 插件页面 |
| `writing-rules` | ui-personality | personality 插件页面 |
| `memory` | ui-memory | memory 插件页面 |

- **FWK core 插件页。** 同一个 core 插件页同时承载原 `capabilities` 能力列表与原 `.dsh` rules、存储配置及 rules 侧栏入口；`.dsh` 不再列独立插件页。
- **注册形式。** 使用以 bundle 包名为键的 `plugins.bundle.config`；只有某一行需要独立 Configure 页面时才使用以 `<package name>#<row id>` 为键的 `plugins.row.config`。`plugins.item` 继续保留给官方插件页面。注册只在该 bundle 开启时存在，因此关闭的插件不显示设置页（`packages/client/ui-plugin-manager/README.md:98,108,110`；`packages/client/ui-plugin-manager/src/client/slot-contract.ts:297-321`）。
- **数据与持久化不变。** 表单继续用 `configForms` 处理 volatile profile 配置，用 `remote.personality` 处理 harness-home 文件，用 `remote.dafeiyu` 处理能力状态。目前仅 YAML 的字段保持仅 YAML；若增加表单，就放在对应插件页面，绝不放入 Settings。目前没有 UI 表单的插件（workspace、token calculator、home backup、writing lint）在存在表单时把配置放在自己的插件页；原 `.dsh` rules 与存储配置放在合并后的 FWK core 插件页；persona-card 的配置放在 personality 插件页面。
- **提供方链接。** `ui-dafeiyu` 当前通过 `settings.sectionId` 与 Settings 的 `openSection` 回调打开提供方页面（`packages/uitstalie/dafeiyu/src/api.ts:864,884-885`；`packages/uitstalie/ui-dafeiyu/src/client/CapabilitiesSection.tsx:63,89-97`；`packages/uitstalie/memory/src/api.ts:271`）。提供方链接必须改为插件页导航，指向提供方的插件页与分区（例如 `pluginNavigation.openBundle` 加分区锚点）。这是实施与验证项。
- **每页多个表单。** core（含原 `.dsh` rules 与存储配置）、models、workspace、memory 与 personality 页面必须渲染各自的分组或标签页，含独立草稿与保存控件。每个表单保持现有表单行为，并在离开页面时丢弃暂存编辑。

## 6. 卸载显示与清理方案

- **可见清理方案。** 卸载确认显示将被移除的 bundle 与包版本；依赖它的 bundle；它依赖的 bundle 以及其他已启用 bundle 是否仍使用这些依赖；指向其行的 profile `cordis.patch.yml` 覆盖；插件自有数据路径与大小；使用时的 profile 自有 tarball 副本；以及不会删除的共享路径（会话、存储、工作区记录与项目文档、工作区 `.dsh` rules 与 skills、用户项目文件）。
- **默认行为。** 卸载默认保留设置与数据。对话框提供可见的可选复选框或操作，用于删除列出的插件自有设置与数据；只移除用户选中的项。共享数据从不提供删除。
- **声明的清理路径。** 每个 bundle 在清理元数据中声明自有路径（例如 personality 文件、memory 目录、models 缓存、角色卡文件与复制出的 tarball）。宿主在已知根目录下验证这些路径，显示大小，并拒绝根目录之外的路径。home-backup 目标位于 `$DSH_HOME` 之外，因此单独显示并单独确认。
- **补丁清理。** 移除 profile 覆盖只在选择清理时触及该 bundle 自身行 id 的条目；无关的用户覆盖保留。移除前用预览列出准确条目。保留数据后重新安装会复用之前设置与文件；删除后从默认值开始。
- **依赖。** 移除 bundle 后若某依赖没有已启用的依赖方，方案把该不再使用的依赖列为可选移除；默认不移除。当前插件管理器只在失败时恢复 `package.json` 与 `pnpm-lock.yaml`，并保留用户补丁配置与应用数据（`packages/boot/plugin-manager/README.md:211,213`）；清理 manifest、显示与可选删除都是新工作。

## 7. 内置边界与 workspace-tools 保护

- **内置边界。** `feature`、官方包内分支源码改动、内置工作区存储组件与官方插件留在已安装的 DSH 代码中。2026-12-21 检查到 `packages/uitstalie/` 之外有 163 个文件带有 `BEGIN uitstalie-deepseek-flash` 标记；这些改动保持源码级，无法移入可安装插件。停用或移除插件无法移除它们；各功能开关通过现有 `feature` 服务回到上游行为。
- **工作区存储拆分。** 把 `workspace-storage-route` 注册与镜像工作区存储行为从可移除的 `workspace-tools` bundle 中抽到 `dsh-base` 引用的内置组件，使基础 bundle 的路由行不再导入外部包。外部 workspace 插件消费该服务。
- **workspace-tools 移除保护（看情况）。** 有了内置存储组件，移除 workspace 插件会保留现有工作区数据与存储访问。移除时，若仍有工作区会话或派发任务在 workspace 插件下运行，方案阻止移除；否则显示清理方案，把工作区记录与项目文档列为保留，并允许移除。若分阶段实现仍把存储路由留在 `workspace-tools` 内，只要存在 unified 工作区存储或工作区数据就阻止移除。两条路径都不删除工作区记录、会话、存储或项目文档。
- **验证。** 拆分必须在 legacy 与 unified 两种存储模式下，以及对仍包含内置 workspace-tools 行的 DSH 安装回退时验证；本次只读评估未运行该验证。

## 8. 风险

**风险。**

1. 插件产物集必须留在运行时依赖闭包与 profile 覆盖之外；否则插件管理器把插件当作安装包提供，失去 `source`，普通 Remove 不再适用。打包与产品使用检查必须强制这一点。
2. 本地 tarball 解析器、复制到 profile 的产物与新的默认安装迁移都是新代码。升级失败或产物缺失必须显式报错，不能留下已选中但缺少代码的默认 bundle。
3. bundle 依赖支持尚不存在。闭包安装、依赖顺序、停用/移除拒绝与级联行为需要实施与测试，出错可能让 bundle 在缺少服务提供方时仍处于启用状态。
4. 把所有设置移出 Settings 会失去通过 Settings 发现的入口。ui-dafeiyu 的提供方链接、一个 bundle 页面上的多个表单，以及 bundle 关闭时表单的可用性都需要验证。
5. 卸载清理在归属声明出错时可能删除用户数据。共享工作区数据、位于 `$DSH_HOME` 之外的 home-backup 目标与 profile 覆盖需要严格的范围检查以及默认保留数据的设置。
6. 从 workspace-tools 拆出工作区存储路由会改变现有 unified 工作区数据的关键路径；必须先在两种存储模式下验证拆分与回退，再让工具 bundle 可移除。
7. 目录分区必须与标准 Installed 分组、FWK 与大肥鱼的归属认领以及默认安装条目共存，不能出现重复卡片或隐藏已安装插件详情。Headless、ACP 与 SDK profile 不能默认选择 Web 客户端行。
8. 重组改变打包、profile 模板、安装对话框与产品隔离检查；移除 common-view 需要移除其 web-app 行与依赖、test-support 依赖、parity 例外与生成的目录引用。
9. 把 persona-card 并入 personality 会同时移动它的包、行、页面与清理归属；部分合并可能让它的能力或数据路径失去归属。

## 9. 阶段计划与工作量粗估

以下范围是基于当前代码路径推断的规划估算，不是实测工作量；假设由一名熟悉仓库的开发者完成，且不包含上游评审。

| 阶段 | 工作 | 粗略估算 |
|---|---|---|
| 0. 冻结 | 固定 common-view 移除清单与最终插件包名、清理元数据 | 0.5-1 天 |
| 1. 依赖机制 | 增加 `dsh.bundle.requires`、闭包安装与选择顺序、依赖感知的停用/移除、诊断与测试 | 4-7 天 |
| 2. 打包与目录 | 构建带描述符与完整性的 DSH 源码插件产物集，增加本地 tarball 解析器，并增加连接器式 FWK/大肥鱼目录分区 | 5-8 天 |
| 3. 重组与拆分 | 拆成 `fwk-core`（含原 `.dsh`）、models、workspace、token-calculator、home-backup、writing-lint、memory 与 personality（含 persona-card）；迁移设置页；移除旧 uitstalie 行与依赖；从包、web-app 行与依赖、test-support 引用、parity 例外与生成的目录引用中删除 common-view | 6-10 天 |
| 4. 默认安装与迁移 | 增加 Web/Desktop 默认安装与迁移、profile 自有 tarball 副本、DSH 升级刷新与回退行为 | 4-7 天 |
| 5. 清理、存储拆分与独立 lint | 增加清理 manifest 与可见可选删除界面，把工作区存储组件拆到内置代码，让 writing-lint 独立，并加入工作区移除保护 | 4-7 天 |
| 6. 验证与文档 | 验证安装、启用、停用、移除、依赖拒绝、清理、离线安装、迁移、回退与存储模式；编写升级指南并更新包文档 | 3-5 天 |

粗略总计：各阶段约 27-45 人日；估算已包含已决定的 common-view 移除与 persona-card 合并。2026-12-23 的 FWK core/`.dsh` 分组合并属于同一 bundle 层重组，不单列额外估算，各阶段与总计粗估保持不变。

## 10. 证据索引

- 首轮连接器参照：`packages/experimental/client-ui-connectors/README.md:30,32`、`packages/experimental/client-ui-connectors/src/client/connectors.ts:15-22`、`packages/experimental/client-ui-connectors/src/client/ConnectorDetail.tsx:95-99`。
- DSH 源码打包先例：`apps/desktop/scripts/pack-local-packages.ts:55-65`、`apps/desktop/src/core-package-set.ts:7-44,109-123`、`apps/desktop/scripts/prepare-dsh.ts:135-181`、`packages/boot/plugin-manager/src/install-spec.ts:74-85`、`packages/boot/plugin-manager/README.md:48,54`。
- bundle manifest 与 profile 激活：`packages/util/package-manifest/src/types.ts:71-78`、`packages/boot/app-boot/src/profile-plugins.ts:98-130`、`packages/util/official-bundles/src/bundles.ts`（`INSTALLATION_OWNED_PROFILE_TUPLES`、`APPLICATION_PROFILE_DEFAULTS`）。
- common-view 证据：`packages/uitstalie/common-view/src/config.ts:36-50`、`packages/uitstalie/common-view/src/client/index.ts:73-106`、`packages/bundle/web-app/cordis.patch.uitstalie.yml:40-41`、`packages/bundle/web-app/package.json:116`、`packages/test-support/client-runtime/package.json:71`、`apps/cli/tests/profiles/sdk/parity-exceptions.ts:232`、`goal/mission/task24.md:54`、`goal/mission/task35.md:39`、`packages/client/ui-conversation/README.md`（对话 view 注册表）。
- 包消费方：`packages/uitstalie/store-atom/package.json:49`、`packages/uitstalie/home-backup/src/api.ts:107`、`packages/uitstalie/llm-plus/README.md:12`、`packages/llm/token-meter/README.md:12`、`packages/uitstalie/persona-card/README.md:12`、`packages/uitstalie/persona-card/src/provider.ts:283`。
- 设置分区与插件页 slot：`packages/uitstalie/ui-memory/src/client/index.ts:56-57`、`packages/uitstalie/ui-dafeiyu/src/client/index.ts:68-69`、`packages/uitstalie/ui-personality/src/client/index.ts:115-116,134-135`、`packages/uitstalie/ui-models-dev/src/client/index.ts:122-124`、`packages/client/ui-plugin-manager/README.md:98,108,110`、`packages/client/ui-plugin-manager/src/client/slot-contract.ts:297-321`、`packages/settings/settings/README.md:12,33`。
- 提供方链接：`packages/uitstalie/dafeiyu/src/api.ts:864,884-885`、`packages/uitstalie/ui-dafeiyu/src/client/CapabilitiesSection.tsx:63,89-97`、`packages/uitstalie/memory/src/api.ts:271`。
- 内置边界：`packages/bundle/base/cordis.patch.uitstalie.yml:13-16,25-37,45-53`、`packages/bundle/base/cordis.patch.yml:476-477`、`packages/core/feature/src/feature.ts`；2026-12-21 检查的分支标记数量：`packages/uitstalie/` 之外 163 个文件。
- 工作区数据与存储：`packages/uitstalie/workspace-tools/README.md:12,100,102,108,120`。
- 移除与清理行为：`packages/boot/plugin-manager/README.md:48,70,211,213`、`packages/client/ui-plugin-manager/README.md:14,139`。

## 11. 实施记录

以下实施阶段记录设计如何落地。较早阶段段落描述当时状态，包括当时尚未落地的 bundle 或 common-view 移除；完成的最终状态见文件头部与末尾几段。

FWK models 阶段已在不改变上述决策的前提下实现。bundle 包为 `packages/uitstalie/models/` 中的 `@deepseek-ai/dsh-uitstalie-models`；它的补丁插入保留的三包 `models-dev`、`llm-plus` 与 `ui-models-dev`，并只把 models.dev 缓存声明为 bundle 自有清理数据。该 bundle 没有自研依赖，因此本阶段不引入 `dsh.bundle.requires`。`scripts/build-plugin-packages.ts` 把三包内置后打包 bundle，并写出带 `name`、`version`、`file`、`bytes`、`integrity` 与内嵌显示元数据的 `apps/cli/plugin-packages/bundled-plugins.json`；`@deepseek-ai/dsh` 包以构建产物携带该目录，Desktop 把它物化到运行时旁边、`node_modules` 之外。`@deepseek-ai/dsh-bundled-plugins` 校验描述符与完整性，解析打包 tarball 或源码工作区链接，并带上升级标记安装 Web 与 Desktop 的默认 profile 依赖；Headless、ACP 与 SDK profile 不默认获得它。Plugins 页在内置 FWK 分区列出该 bundle，已安装条目认领到标准 bundle 页面，缺失条目打开带 Install 的共享详情壳；`ui-models-dev` 把页面注册到以 bundle 名为键的 `plugins.bundle.config`，不再注册 `settings.section`。`bundleUninstallPlan` 与 `removeBundle` 提供可见且默认保留的清理方案，只删除选中的插件自有路径或 profile 自有 tarball 副本。其余 bundle、`dsh.bundle.requires`、工作区存储拆分与 common-view 移除当时留待后续实现。

阶段 1 的 bundle 依赖机制已在 models 阶段之上实现。`DshBundleManifest.requires` 接受组合包名称列表，app-boot 拒绝非数组、非法、自依赖、重复和循环声明，并跳过需求缺失、未选择、不兼容或自身被跳过的已选组合包。插件管理器从打包插件产物、源码链接、官方目录和安装提供的组合包解析可达依赖闭包；按现有 registry 与精确版本检查安装缺失依赖，闭包失败时在保存任何选择前恢复 `package.json` 与 `pnpm-lock.yaml`，把依赖写在依赖方之前，并在 `listBundles` 与管理失败中报告 `bundle-requires` 诊断。停用或移除仍被需要的组合包时，除非调用方显式请求级联，否则以 `required-by-bundle` 和依赖方列表拒绝；Web 确认页列出依赖方并要求用户选择级联，`bundleUninstallPlan` 列出已启用的依赖方与依赖。测试覆盖 manifest 校验、从 tarball 与链接安装闭包、依赖优先顺序、回滚、拒绝与级联、诊断、启用/停用/移除以及界面确认。其余 bundle、工作区存储拆分与 common-view 移除当时尚未实现。

2026-12-23 的分组合并增补只改设计文档，不实现 bundle：总 bundle 数从 9 个变为 8 个；models 已完成，因此剩余待拆 bundle 从 8 个变为 7 个（`uitstalie-fwk-core`（含原 `.dsh`）、workspace、token-calculator、home-backup、writing-lint、memory 与 personality）。阶段 1 的依赖机制已实现的事实不变，上述分组只约束后续拆包。

合并后的 FWK core 阶段已实现，未改变冻结决策。bundle 包为 `packages/uitstalie/fwk-core/` 中的 `@deepseek-ai/dsh-uitstalie-fwk-core`；它的补丁插入保留的七个内部包 `dafeiyu`、`ui-dafeiyu`、`system-environment`、`store-atom`、`tool-dsh-store`、`ui-tool-dsh-store` 与 `agent-instructions-plus`。它们原先的 Web 组合行与 `web-app` 直接依赖迁入 bundle 补丁与内置 tarball；源码级 feature 服务仍保持内置，不创建独立的 `uitstalie-dsh` bundle、插件页或依赖边。该 bundle 没有自研 `requires` 边；既有 `dsh.bundle.requires` 机制留给后续 bundle。`scripts/build-plugin-packages.ts` 现在打包两个自研 bundle，校验 core tarball 内的每个内置内部包，并把两条记录写入 `apps/cli/plugin-packages/bundled-plugins.json`；`@deepseek-ai/dsh-bundled-plugins` 从打包 tarball 或源码 `link:` 目标解析 core bundle，为 Web 与 Desktop profile 默认安装，并在已记录 models 的既有 profile 上迁移且不重复该依赖。Plugins 页的 FWK 分区列出两个 bundle，并把已安装条目认领到标准详情页。同一个 core 插件页以 core bundle 名为键注册 `plugins.bundle.config`，渲染能力列表与 `fwkCore.dsh` 子 slot；`ui-tool-dsh-store` 在这里贡献 `.dsh` 存储设置（`store-atom.ensureRoot`、`tool-dsh-store.indexRoot`）与只读工作区规则浏览器，同时它位于 Session 菜单的 Rules 入口仍留在侧栏；`ui-dafeiyu` 的提供方链接改经 `pluginNavigation.openBundle`，不经过 Settings 分区。core bundle 不声明 bundle 自有清理路径：共享的 `.dsh` 规则、skills、projects、工作区记录与用户文件均保留，只把 profile 自有的 tarball 副本列为可选清理。该阶段尚未落地的是 workspace、token-calculator、home-backup、writing-lint、memory 与 personality bundle、工作区存储拆分以及 common-view 移除。

token-calculator 阶段已实现，未改变冻结决策，并成为第一条真实使用 `dsh.bundle.requires` 的自研依赖边。bundle 包为 `packages/uitstalie/token-calculator-bundle/` 中的 `@deepseek-ai/dsh-uitstalie-token-calculator`；它的补丁插入保留的内部 `token-calculator` 包，保留原有的精确离线 DeepSeek V4 BPE 分词器、`count_tokens` 工具与 `/tokens` 命令，bundle manifest 声明 `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`。原 `web-app` 组合行与直接依赖已迁入 bundle 补丁和内置 tarball，能力只激活一次且没有重复设置入口。`scripts/build-plugin-packages.ts` 现在打包三个自研 bundle，把 token-calculator tarball 与含 `name`、`version`、`file`、`bytes`、`integrity` 及内嵌显示元数据的记录写入 `apps/cli/plugin-packages/bundled-plugins.json`；内部包与其 1.9 MiB 分词器资产随 tarball 携带，bundle 与内部包都不进入 `dsh`、Desktop Host、`dsh-base` 或 `dsh-web-app` 的运行时依赖闭包。源码 Web 与开发态 Desktop 把该 bundle 解析为 `link:` 工作区目录，打包安装从 profile 自有 tarball 副本安装。Plugins 页的 FWK 分区列出 models、FWK core 与 token-calculator，已安装条目由带开关与 Remove 的标准详情页认领，缺失条目离线显示 Install。插件管理器与默认安装器按 `dsh.bundle.requires` 解析这条边：安装或启用 token-calculator 时从随附 tarball 安装缺失的 FWK core 或复用已安装的 core，选择顺序把 core 放在 token-calculator 前面且不重复依赖或选中行，任一闭包安装失败时恢复 `package.json` 与 `pnpm-lock.yaml` 且不保存选择。仍被启用的 token-calculator 依赖时停用或移除 FWK core 会以 `required-by-bundle` 和依赖方列表被拒绝；级联先处理依赖方；移除方案只把 profile 自有 tarball 副本列为可选清理项，保留会话、存储、工作区记录与用户文件，且从不自动移除 core。Web 与 Desktop 新 profile 以及 models、core 阶段已有的 profile 都按 models、core、token-calculator 顺序默认安装并选中这三个 bundle；Headless、ACP 与 SDK profile 不默认安装。内部包把能力 `settings.sectionId` 声明为 `token-calculator`，能力列表经 `pluginNavigation.openBundle` 打开该 bundle 的标准 Plugins 详情页；该包没有设置表单、草稿、工具栏入口或侧栏入口，也从未注册 `settings.section` 或 `plugins.bundle.config` 页面，因此没有表单页面需要迁移，关闭 bundle 时其能力提供方卸载、重新开启恢复。该阶段尚未落地的是 workspace、home-backup、writing-lint、memory 与 personality bundle、工作区存储拆分以及 common-view 移除。

home-backup 阶段已实现，未改变冻结决策。bundle 包为 `packages/uitstalie/home-backup-bundle/` 中的 `@deepseek-ai/dsh-uitstalie-home-backup`；它的补丁插入保留的内部 `home-backup` 包，保留原有的定时 sessions、storages 与 profile 配置快照、保留份数与 `$DSH_HOME` 之外的用户目标目录。原 `web-app` 组合行与直接依赖已迁入 bundle 补丁和内置 tarball，能力只激活一次。bundle manifest 不声明 `dsh.bundle.requires`：内部包在 FWK core 提供 `systemEnvironment` 时通过 `ctx.get('systemEnvironment')` 复用它，服务缺失时保持宿主原生的 `resolveDshHome()` / `os.homedir()` 兜底，因此不把 FWK core 或 `system-environment` 变成运行时硬依赖。`scripts/build-plugin-packages.ts` 现在打包四个自研 bundle，把 home-backup tarball 与含 `name`、`version`、`file`、`bytes`、`integrity` 及内嵌显示元数据的记录写入 `apps/cli/plugin-packages/bundled-plugins.json`；内部包随 tarball 携带，bundle 与内部包都不进入 `dsh`、Desktop Host、`dsh-base` 或 `dsh-web-app` 的运行时依赖闭包。源码 Web 与开发态 Desktop 把该 bundle 解析为 `link:` 工作区目录，打包安装从 profile 自有 tarball 副本安装。Plugins 页的 FWK 分区列出 models、FWK core、token-calculator 与 home-backup，已安装条目由带开关与 Remove 的标准详情页认领，缺失条目离线显示 Install。Web 与 Desktop 新 profile 以及 models、core、token-calculator 阶段已有的 profile 都在既有三个默认 bundle 之后默认安装并选中 home-backup，不重复既有依赖或选中行；Headless、ACP 与 SDK profile 不默认安装。内部包目前只有 YAML 字段，没有设置表单，因此配置保持仅 YAML 并记录在 profile `cordis.patch.yml` 的 `home-backup` 行，不注册 `plugins.bundle.config` 或 `settings.section` 页面；其插件页是标准详情页，关闭 bundle 时该行与定时器卸载、重新开启时恢复。bundle manifest 不声明 `$DSH_HOME` 下的插件自有清理路径，而用 `dsh.bundle.externalCleanup` 如实声明外部目标：`home-backup` 行的 `destination` 字段、用户主目录下的 `dsh-backups` 默认目录、`snapshot-` 自有条目前缀与 `manifest.json` 校验文件。Host 从 profile 有效配置解析该目标，拒绝位于 `$DSH_HOME` 内或高于用户主目录的路径，在卸载确认中把它作为独立的外部清理分区单独显示并默认不勾选；只有显式选择才删除经校验的 `snapshot-*` 目录，且 manifest 必须记录 `format: 1`、相同目录名与本 Harness 主目录，目标目录本身、其他主目录快照、暂存目录、无关文件、用户主目录、会话、存储、工作区记录、`.dsh` 数据与 profile 配置都保留，没有 UI 或调用方确认时不会删除备份。profile 自有 tarball 副本仍由 Host 单独列为可选清理项；移除 home-backup 不影响其他 bundle，也不需要或强制依赖 FWK core，卸载后可从目录重新安装并恢复。该阶段尚未落地的是 workspace、writing-lint、memory 与 personality bundle、工作区存储拆分以及 common-view 移除。

memory 阶段已实现，未改变冻结决策。bundle 包为 `packages/uitstalie/memory-bundle/` 中的 `@deepseek-ai/dsh-uitstalie-memory`；它的补丁插入保留的内部 `memory` 与 `ui-memory` 包，保留全局 `$DSH_HOME/memory/GLOBAL.md` 记忆、归档、`memory_write`/`memory_forget`/`memory_search` 工具、固定提示词段、`/memory` 命令与原 `memory` 行表单，bundle manifest 声明 `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`。原 `web-app` 组合行与直接依赖已迁入 bundle 补丁和内置 tarball，能力只激活一次且没有重复设置入口。`scripts/build-plugin-packages.ts` 现在打包五个自研 bundle，把 memory tarball 与含 `name`、`version`、`file`、`bytes`、`integrity` 及内嵌显示元数据的记录写入 `apps/cli/plugin-packages/bundled-plugins.json`；两个内部包随 tarball 携带，bundle 与内部包都不进入 `dsh`、Desktop Host、`dsh-base` 或 `dsh-web-app` 的运行时依赖闭包。源码 Web 与开发态 Desktop 把该 bundle 解析为 `link:` 工作区目录，打包安装从 profile 自有 tarball 副本安装。Plugins 页的 FWK 分区继续列出 models、FWK core、token-calculator 与 home-backup，大肥鱼分区列出 memory；每个 bundle 只归属一个分区，已安装条目由带开关与 Remove 的标准详情页认领，缺失条目离线显示 Install。Web 与 Desktop 新 profile 以及已有 profile 迁移都在 models、FWK core、token-calculator、home-backup 之后默认安装并选中 memory，不重复既有依赖或选中行且 FWK core 排在 memory 之前；Headless、ACP 与 SDK profile 不默认安装。插件管理器与默认安装器按 `dsh.bundle.requires` 解析这条边：安装或启用 memory 时从随附 tarball 安装缺失的 FWK core 或复用已安装的 core，选择顺序把 core 放在 memory 前面且不重复依赖或选中行，任一闭包安装失败时恢复 `package.json` 与 `pnpm-lock.yaml` 且不保存选择。仍被启用的 memory 依赖时停用或移除 FWK core 会以 `required-by-bundle` 和依赖方列表被拒绝；级联先处理依赖方；移除 memory 后清理方案不自动移除仍被其他 bundle 需要的 core。`ui-memory` 从 `settings.section` 迁到以 bundle 包名为键的 `plugins.bundle.config` 页面，Settings 不再保留自研 memory 入口；表单继续经 `configForms` 读取并写入 `memory` 行的 7 个 volatile 字段（detail、brief、forget、sessions、maxBytes、summarizationProvider、summarizationModel），保留原有校验、保存与草稿，并在离开页面时丢弃未保存暂存；其余 5 个字段保持仅 YAML，不虚构表单。FWK core 能力列表的提供方链接经 `pluginNavigation.openBundle` 把旧 `memory` 分区 id 映射到 memory bundle 页面；关闭 bundle 时 provider 与页面一并撤下，重新开启恢复。bundle 的清理 manifest 只声明 `$DSH_HOME` 下 bundle 自有的 `memory` 目录（含 `GLOBAL.md`、`GLOBAL.archive.md` 与迁移记录），不列出共享会话、storages、工作区记录、项目文档、工作区 `.dsh` 数据、用户文件或其他 bundle 数据；卸载默认保留，只有可见地勾选 `memory-data` 才删除该目录，profile 自有 tarball 副本单独列为可选清理项且默认保留；删除后重装从干净初始状态开始，保留后重装复用原数据，越界清理路径被拒绝。测试覆盖 manifest 与 requires、打包与描述符、运行时依赖闭包隔离、大肥鱼分区目录与认领、core 缺失闭包安装与回滚及已存在复用、Web/Desktop 默认安装迁移不重复与 Headless/ACP/SDK 隔离、memory 表单迁移与提供方导航、关闭开启、清理默认保留/可选删除/越界拒绝及卸载重装、required-by 拒绝与级联。该阶段尚未落地的是 workspace、writing-lint 与 personality bundle、工作区存储拆分以及 common-view 移除。

personality 阶段已实现，未改变冻结决策。bundle 包为 `packages/uitstalie/personality-bundle/` 中的 `@deepseek-ai/dsh-uitstalie-personality`；它的补丁插入保留的内部 `personality` 提供者、`ui-personality` 页面与 `persona-card` 提供者，bundle manifest 声明 `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`。原 `web-app` 组合行与直接依赖已迁入 bundle 补丁和内置 tarball，三个能力只激活一次，不再出现独立的 `persona-card` 插件页或卸载入口；`persona` 能力保持 `enabledByDefault: false`。全局存储与组织者/存储服务由 FWK core 提供。`scripts/build-plugin-packages.ts` 现在打包六个自研 bundle，把 personality tarball 与含 `name`、`version`、`file`、`bytes`、`integrity` 及内嵌显示元数据的记录写入 `apps/cli/plugin-packages/bundled-plugins.json`；三个内部包随 tarball 携带，bundle 与内部包都不进入 `dsh`、Desktop Host、`dsh-base` 或 `dsh-web-app` 的运行时依赖闭包。源码 Web 与开发态 Desktop 把该 bundle 解析为 `link:` 工作区目录，打包安装从 profile 自有 tarball 副本安装。Plugins 页的大肥鱼分区列出 memory 与 personality，不再出现 `persona-card` 条目；已安装条目由带开关与 Remove 的标准详情页认领，缺失条目离线显示 Install。Web 与 Desktop 新 profile 以及已有 profile 迁移都在 models、FWK core、token-calculator、home-backup 与 memory 之后默认安装并选中 personality，不重复既有依赖或选中行，且 FWK core 排在 personality 之前；Headless、ACP 与 SDK profile 不默认安装。安装或启用 personality 时解析这条依赖边，从随附 tarball 安装缺失的 FWK core 或复用已安装的 core，选择顺序把 core 放在前面，任一闭包安装失败时恢复 `package.json` 与 `pnpm-lock.yaml` 且不保存选择。仍被启用的 personality 依赖时停用或移除 FWK core 会以 `required-by-bundle` 和依赖方列表被拒绝；级联先处理依赖方；移除 personality 不自动移除仍被其他 bundle 需要的 core。`ui-personality` 以 bundle 包名为键注册一个 `plugins.bundle.config` 页面，不再注册 `settings.section`，Settings 不保留自研输出风格或写作规则分区。页面含输出风格、写作规则与角色卡三个标签页；前两者保留原有 `remote.personality` 通道、校验、保存、草稿与离开页面丢弃行为，角色卡页经 `configForms` 编辑 `persona-card` 行的 volatile 字段 `active` 与 `maxBytes`，保留校验、带修订号的保存与离开页面丢弃草稿，personality 行的 `name` 与 `outputStyleLinks` 保持仅 YAML（不虚构表单）。每个标签页持有独立草稿与保存控件，切换标签保留暂存编辑，离开页面丢弃暂存编辑。FWK core 能力列表的提供方链接经 `pluginNavigation.openBundle` 把旧的 `personality`、`output-style`、`writing-rules` 与 `persona-card` 分区 id 映射到本 bundle 页；关闭 bundle 撤下提供者与页面，重新开启恢复。清理 manifest 只声明 bundle 自有的 `$DSH_HOME/personality` 与 `$DSH_HOME/persona` 目录，覆盖人格档案、输出风格槽位、写作规则、旧版备份与角色卡文件；卸载默认保留两者，只有可见地勾选 `personality-data` 或 `persona-cards` 才删除对应目录，越界路径被拒绝。Host 卸载方案还把指向本 bundle 自有行的 profile `cordis.patch.yml` 覆盖列为单独的默认保留 `profile-overrides` 项，勾选后只移除这些覆盖，并把 profile 自有 tarball 副本列为另一可选清理项；共享会话、storages、工作区记录、项目文档、工作区 `.dsh` 数据、用户文件、官方部署 persona 预设、FWK core 与其他 bundle 数据保留。删除后重装从干净初始状态开始，保留后重装复用原数据。测试覆盖 manifest 与 requires、persona-card 并入与默认关闭、打包与描述符、运行时依赖闭包隔离、大肥鱼分区目录与认领且无 persona-card 独立条目、core 缺失闭包安装与回滚及已存在复用、Web/Desktop 默认安装迁移不重复与 Headless/ACP/SDK 隔离、人格插件页表单迁移与提供方导航、关闭开启、清理默认保留/可选删除/越界拒绝及卸载重装、profile 覆盖清理、required-by 拒绝与级联。该阶段尚未落地的是 workspace 与 writing-lint bundle、工作区存储拆分以及 common-view 移除。

writing-lint 阶段已实现，未改变冻结决策。bundle 包为 `packages/uitstalie/writing-lint-bundle/` 中的 `@deepseek-ai/dsh-uitstalie-writing-lint`；它的补丁插入保留的内部 `tool-writing-lint` 包，保留原有 `writing_lint` 工具、`extract`/`lint`/`tool` 模块与包内 `assets/rules.yaml`、`assets/lint-text.mjs` 检查器资产。规则读取器迁入内部包 `src/writing-rules.ts`，直接读取 `$DSH_HOME/personality/WRITING_RULES.yaml` 并保持文件位置、YAML 校验、排序、20 条常驻上限与按需余量，因此 `tool-writing-lint` 不再依赖 `@deepseek-ai/dsh-personality`，关闭或未安装 personality 插件时 `writing_lint` 仍可独立工作。原 `base` 组合行与直接依赖已移除，`web-app`、profile 与其他自研 bundle 不再持有该行；bundle manifest 不声明 `dsh.bundle.requires`，不需要 FWK core 或 personality，也没有重复激活。`scripts/build-plugin-packages.ts` 现在打包七个自研 bundle，把 writing-lint tarball 与含 `name`、`version`、`file`、`bytes`、`integrity` 及内嵌显示元数据的记录写入 `apps/cli/plugin-packages/bundled-plugins.json`；内部包与其检查器、规则资产随 tarball 携带，bundle 与内部包都不进入 `dsh`、Desktop Host、`dsh-base` 或 `dsh-web-app` 的运行时依赖闭包。源码 Web 与开发态 Desktop 把该 bundle 解析为 `link:` 工作区目录，打包安装从 profile 自有 tarball 副本安装。Plugins 页的 FWK 分区列出 models、FWK core、token-calculator、home-backup 与 writing lint，已安装条目由带开关与 Remove 的标准详情页认领，缺失条目离线显示 Install；内部工具没有表单或 UI 数据通道，因此没有虚构 `plugins.bundle.config` 配置页，Settings 不保留指向 writing-lint 的自研入口，关闭 bundle 撤下 `tool-writing-lint` 行与 `writing_lint` 工具，重新开启恢复。Web 与 Desktop 新 profile 以及已有 profile 迁移都在 models、FWK core、token-calculator、home-backup、memory 与 personality 之后默认安装并选中 writing-lint，不重复既有依赖或选中行；Headless、ACP 与 SDK profile 不默认安装，也不再由 base 内置该工具。bundle manifest 不声明 `$DSH_HOME` 下的自有清理路径：规则资产是只读包内资产，用户的写作材料、`WRITING_RULES.yaml`、人格数据、memory、会话、工作区记录、项目文档与其他 bundle 数据不列为可删项；Host 卸载方案只列出该 bundle 自有行的 profile 覆盖（如在 profile `cordis.patch.yml` 中存在）与 profile 自有 tarball 副本，全部默认保留，只有可见勾选才删除所选副本，卸载后可从目录重装且工具恢复；移除 writing-lint 不影响其他 bundle。后续每次 lint 成功结果交付 `prompt_only` 规则的实现已记录在 v4.5 README；该 README 仍将写作规范与检索优化项整体记为未关闭，本 bundle 阶段并未完成整个优化项。测试覆盖 manifest 与无 requires、规则读取器解耦且无 personality 时 lint、打包与描述符、运行时依赖闭包隔离、FWK 分区目录与认领、Web/Desktop 默认安装迁移不重复与 Headless/ACP/SDK 隔离、插件开关与工具撤下恢复、清理默认保留与可选 tarball 删除、卸载重装及不影响其他 bundle。该阶段尚未落地的是 workspace bundle、工作区存储拆分以及 common-view 移除。

workspace 阶段已实现，未改变冻结决策。bundle 包为 `packages/uitstalie/workspace-bundle/` 中的 `@deepseek-ai/dsh-uitstalie-workspace`；它的补丁插入保留的内部 `workspace-tools` 包，保留任务、派发、消息、意图卡、产物、记录与 super agent 的 `read_inputs` 及其权限边界，bundle manifest 声明 `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`。原 `web-app` 组合行与直接依赖已迁入 bundle 补丁与内置 tarball；`workspace` 只有 YAML 配置，未虚构 `plugins.bundle.config` 表单，旧的 `workspace`/`workspace-tools` 能力提供方 id 已在能力列表中映射到 workspace bundle 页面。工作区存储拆分为内置 `packages/workspace/workspace-storage/` 中的 `@deepseek-ai/dsh-workspace-storage`：`dsh-base` 的 `workspace-storage-route` 行引用它，不再导入 `workspace-tools`；该组件只注入 `storage`，注册 `workspace-route` 后端、在 `dual`/`unified` 下挂载双写镜像并提供迁移辅助；`workspace-tools` 消费它的导出，旧的 `@deepseek-ai/dsh-workspace-tools/startup` 入口保留为兼容重导出。`legacy`/`dual`/`unified` 路径、会话与记录归属、工作区记录、项目文档与 `.dsh` 数据均未迁移或改写。移除保护由内置组件向插件管理器注册：当已注册工作区有运行中的会话，或当前记录根下存在 `pending`/`in_progress`/`waiting_review`/`blocked` 派发任务时，`bundleUninstallPlan` 与确认页列出阻止项并拒绝移除；不可读任务记录按阻止项失败关闭。无活动工作时移除保留全部工作区记录、会话、存储、项目文档、工作区 `.dsh` 规则与 skills、用户文件和其他 bundle 数据，只把 profile 自有 tarball 副本和指向该 bundle 自有行的 profile 覆盖列为可选清理，默认保留；卸载重装复用数据。`scripts/build-plugin-packages.ts` 现在打包八个自研 bundle，把 workspace tarball 与含 `name`、`version`、`file`、`bytes`、`integrity` 及内嵌显示元数据的记录写入 `apps/cli/plugin-packages/bundled-plugins.json`；内部 `workspace-tools` 及其传递依赖随 tarball 携带，workspace bundle 与内部工具不进入 `dsh`、Desktop Host、`dsh-base`、`dsh-web-app` 的运行时依赖闭包或 `node_modules`，而内置 workspace storage 随 `dsh-base` 的代码与依赖安装。源码 Web 与开发态 Desktop 把 bundle 解析为 `link:`，打包安装从 profile 自有 tarball 副本安装。Plugins 页 FWK 分区列出 workspace，已安装条目认领到标准详情页；关闭 bundle 撤下工具、提示词与提供方服务，开启恢复，存储路由、镜像与禁用后的核心命令读取不依赖该 bundle。Web 与 Desktop 新 profile 以及已有 profile 迁移都在原有七个默认 bundle 之后安装并选中 workspace，不重复既有依赖或选中行，且 FWK core 在其之前；Headless、ACP 与 SDK 不默认安装。测试覆盖 bundle 清单与 requires、旧内置行回退、打包隔离、目录与认领、默认安装迁移隔离、工具面与 read_inputs、存储拆分后的 legacy/unified 读写路由、活动会话/任务阻止移除与无活动允许、清理默认保留、卸载重装数据复用、required-by 拒绝与级联。后续 common-view 移除已实现，原子动作审查已完成；P1 已全部修复或撤回，保留的 P2/P3 是待用户审阅与选择的改进方向，尚未批准、尚未实施。

common-view 阶段已实现，未改变冻结决策。删除整个 `packages/uitstalie/common-view` 包（`@deepseek-ai/dsh-client-common-view`）：包括其宿主与浏览器入口、默认关闭的 `session-row-action`、`takeoverArchive` 与 `scaffold` 贡献、units 与 CSS Modules、多语言文案、图标、全部自身测试、`tsconfig.json`、`tsdown.config.ts`、双语 README 与配对记录。从 `packages/bundle/web-app/cordis.patch.uitstalie.yml` 删除 `ui-common-view` 行，从 `packages/bundle/web-app/package.json` 与 `packages/test-support/client-runtime/package.json` 删除依赖；从 `apps/cli/tests/profiles/sdk/parity-exceptions.ts` 删除该包的 Desktop-only 例外，并从 `scripts/client-bundle-purity.spec.ts` 的分支包清单、`scripts/verify-package-readme-model-experience.ts` 的旧包豁免、`tsconfig.base.json` 的手写别名、`tsconfig.client.json` 的聚合引用以及 `packages/uitstalie/README.md` 与 `README.zh.md` 的摘要和包清单中删除对应条目。历史设计记录（`goal/`、v4.5 冻结证据与审计记录）只记录过去事实，保持原样。pnpm 只更新 `pnpm-lock.yaml`；重新生成 `docs/config-catalog.md`、`docs/config-catalog.zh.md`（同时补齐此前缺失的 `workspace-storage` 与 `uitstalie-workspace` 两行）和 `packages/preset/agent-preset/skills/dsh-doc/references/packages.md`；`pnpm run gen-tsconfig-paths` 报告别名已是最新。全仓活跃源码、清单、锁文件、配置与生成目录中不再有 common-view 引用，也没有包或应用导入它。common-view 全部贡献原本默认关闭且无其他包依赖，因此未配置安装的默认界面与行为保持不变，官方与其他自研视图能力不受影响。验证覆盖 web-app 组合与启动、分支插件依赖、test-support 客户端运行时装配、插件目录、SDK/Desktop parity、Web runtime roster 隔离、ui-conversation 对话与 view 注册以及 client bundle purity 的受影响 Vitest 测试，并运行配置目录、插件包 README 引用、tsconfig 别名、翻译配对、文档门禁、类型检查、lint 与 build。自研插件外置计划已实施完成：八个自研 bundle 已实现，工作区存储路由与镜像已拆为内置组件。剩余仅原子动作审查待审查，旧会话首开卸载策略、意图检查工具必要性与写作规范检索三项优化项保持待评估/待设计；本轮未改动 v5 文档。

2026-12-26 用户的架构决定把 `@deepseek-ai/dsh-uitstalie-fwk-core` 作为提供 prompt 接口点的底层插件，其他所有自研插件都依赖它。其余七个 bundle（`models`、`token-calculator`、`home-backup`、`memory`、`personality`、`writing-lint` 与 `workspace`）都声明 `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`，`DEFAULT_BUNDLED_PLUGINS` 在 Web 与 Desktop 中把 FWK core 排在首位。`dafeiyu` 通过可选的 `systemPrompt` 注入注册宿主层中立的 `name` 兜底（`an AI agent`）并绑定 disposer，同时保留没有 `systemPrompt` 的组合；其贡献契约新增 `promptVariables(agent)`，在 `wire()` 中经 `agent.ctx.systemPrompt.variable` 在 agent 作用域接线，失败时随其他 agent 接线一起回滚，遵守 root/all 作用域，激活时接线已有存活 agent，忙碌 agent 经 `wireWhenIdle` 在空闲后切换。Personality 不再直接注册全局 `ctx.systemPrompt.variable`，而是通过 `promptVariables` 贡献配置名或缺省名；SDK preset bundle 从共享原生默认值自行注册 `name` 变量；原独立的 `personality/src/name.ts` 提供者已删除。停用、卸载或重载 personality 时，含 `{{name}}` 的 preset 模板由 FWK 兜底维持可组装，重新启用会在存活 agent 上恢复名字。测试覆盖 `dafeiyu`、`personality`、三个新增依赖的 bundle、`bundled-plugins` 默认列表与依赖、`doctor` 与 parity；相关包 README 与 v4.5 设计文档已同步更新并完成双语配对。
