---
kind: upgrade-guide
description: "personality_apply(candidates) 现在只接受服务端签发的候选 id 与用户执行的 /personality 批准，不再接受手填候选加 confirm:true；角色卡新增用户确认导入/删除命令、设置页界面与 persona_cards 工具。"
---

# personality 候选确认与角色卡导入

[English](guide.md) | 中文

## 变更

`personality_analyze` 现在返回由宿主签发并保存的不透明 `candidateId`，绑定本地用户、调用会话、分析范围、调用方 cwd 与完整候选快照。旧式 `personality_apply({ candidates: [...], confirm: true })`（模型重新填写 `kind`、`name`、`text`、`evidence`）会被拒绝。`candidates` 现在是对象：`{ action: 'prepare', candidateIds: [...] }` 创建待确认提案且不写文件；`{ action: 'status', proposalId }` 读取其状态、批准记录与回执。模型传入的布尔值或令牌永不足以批准提案，必须由用户在所属会话运行 `/personality show <proposalId>`、`/personality approve <proposalId>` 或 `/personality reject <proposalId>`。批准一次性绑定摘要；写入前逐条对照会话日志重验证据，再以一次全有或全无、带版本守卫的批量写入提交。`writingRules` 动作及其字面量 `confirm: true` 保持不变。

Character Card V2/V3 导入现在是用户可用功能。personality 页的角色卡标签对选择或粘贴的 JSON 预检，展示真实导入器警告、隔离字段名、将写入内容摘要、内容摘要值与提案摘要；只有确认按钮会记录 UI 批准，随后安装并重载。`/persona pending|show|approve|reject|cancel` 处理调用会话拥有的提案；`persona_cards` agent 工具提供 `list`、`preview_import`、`preview_delete`、`status`、`pending`、`install`、`delete` 与 `reload`，且没有批准布尔参数。新文件用 create-if-absent；替换与删除要求已观察版本/摘要；符号链接、越界路径、损坏文件、id 碰撞与过期预检均被拒绝。库入口 `@deepseek-ai/dsh-persona-card/src/api.ts` 导出 `serializePersonaFile`、`parsePersonaFile`、受守卫文件存储操作与 provider 重载入口。

## 迁移

1. 更新仍传入 `personality_apply({ candidates: [...], confirm: true })` 的工具调用方或提示词：调用 `personality_analyze`，取其 `candidateId`，再调用 `personality_apply({ candidates: { action: 'prepare', candidateIds: [...] } })`。
2. 向用户展示返回的提案，请其在所属会话运行 `/personality show <proposalId>` 与 `/personality approve <proposalId>`（或拒绝）。不要尝试用工具参数批准。
3. 导入角色卡使用 personality 页的角色卡标签或 `persona_cards action=preview_import`；用户批准后，`persona_cards action=install`（删除提案用 `delete`）安装该精确已批准提案。
4. 用 `/persona list` 与 `/persona use <id>` 确认结果；现有有效手写角色卡无需迁移，仍可列出与使用。
