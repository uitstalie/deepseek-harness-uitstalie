---
description: "使用无锁任务、消息、产物、总览与会话派发工具管理持久工作区记录。"
kind: "package-reference"
---

# @deepseek-ai/dsh-workspace-taskmanager

[English](README.md) | 中文

## 概述

创建和更新派发任务、记录回执、共享产物并协调工作区 Session。持久消息支持最终、进度和紧急控制通道；文件系统写入保持无锁，因此可能竞态。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

将本插件挂载在提供组织者、工具、Session store、工作区注册表、文件系统与持久存储的 FWK core 服务之后。

### 何时选择

当 agent 需要任务生命周期、状态卡、产物引用、会话间消息、完成通知、总览或 `workspace_sessions` 派发时选择本包。只读项目文件与 `read_inputs` 由 `workspace-file` 提供；既有 `workspace_records` 调用方继续使用 `workspace-tools`。

### 最小配置

本插件通过 Cordis 行挂载；workspace bundle 已包含它。配置项均可选，见生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-workspace-taskmanager)。

```yaml
- id: workspace-taskmanager
  name: '@deepseek-ai/dsh-workspace-taskmanager'
```

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

任务记录、状态卡、消息记录、决策链接与产物引用都保存在持久工作区记录根目录。发送会先写入 queued 收件箱记录，再调用 SessionController。稳定 message id 让 SessionController 在接受重试前检查实时收件箱和 Session 日志。

`workspace-taskmanager` 行通过 `dafeiyu` 注册工具和 `workspace-directory`、`workspace-routing` 提示词段。旧 `workspace-tools` 行检测到 task 服务后，仅保留 `workspace_records` 与 `ask_user_question_plus`。

</details>

-----

<a id="further-exploration"></a>
## 进一步阅读

- [workspace-file 只读视图](../workspace-file/README.zh.md)
- [旧工作区项目记录工具](../workspace-tools/README.zh.md)
- [workspace bundle 组合](../workspace-bundle/README.zh.md)
- [生成的工作区工具 schema](../../../docs/tool-catalog.zh.md#deepseek-aidsh-workspace-taskmanager)

-----

<a id="model-experience"></a>
## 模型体验

间接经由 taskmanager 贡献生效；该贡献拥有任务、消息、产物、总览、状态卡和派发工具 schema。

#### KV Cache 影响

插件行启用时，本包贡献工具定义和两个提示词段；工具结果追加在已有可复用请求前缀之后。workspace-directory 指针只随注册工作区数量变化。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 宿主 SessionController 未提供删除 API 时，`workspace_sessions.delete` 会拒绝。
- 文件系统并发变更可能竞态；本插件不串行化 checkout 写入。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

默认 bundle 先挂载 taskmanager，再挂载 `workspace_records` 门面。本包不依赖 `workspace-file` 或旧 workspace bundle。

</details>
