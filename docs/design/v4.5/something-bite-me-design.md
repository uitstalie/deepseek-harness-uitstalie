# something bite me plugin design (draft)

English | [中文](something-bite-me-design.zh.md)

Status: design draft, awaiting review; the plugin is not implemented and no product code changes apply. | 2026-12-31 | Source: the user asked for a record of conflicts, ambiguities, overthinking, accidental findings, and blockers encountered by the agent during execution.

## Purpose

Give the agent a dedicated recording tool to write down explicitly the conflicts, ambiguities, overthinking, accidental findings, and blockers it encounters during execution, together with how it decided at the time. The goal is to expose problems and assumptions, not to let a vague understanding pass as a settled conclusion, and not to let temporary decisions disappear into the process. The tool only records; it does not replace decisions, repair automatically, or block execution.

## Tool

- Plugin name: `something bite me` (package name and plugin id pending).
- Tool name: `bite_report`.
- One call records one problem; records are written to the global feedback database, with location and fields in "Storage and reminders".

## Five record formats

1. `conflict：<在进行xx的时候，发现A和B在什么地方存在什么冲突，当前先决定怎么做>`
2. `unknown：<在某个具体步骤的时候，发现这里存在模糊点，当前先决定怎么做>`
3. `overthninking：<因为什么原因，理解了很久，当前最终决定是什么>`
4. `accident finding：<在执行什么的时候，发现新情况跟之前的假设不一致，当前决定>`
5. `block：<在执行什么的时候，遇到了block，被阻塞在什么地方，当前先决定怎么搞>`

`存在` is confirmed; whether `overthninking` should be unified as `overthinking` is pending confirmation.

## Record content

- `conflict`: while doing what, which two documents, rules, or decisions conflict and where, and what is done for now.
- `unknown`: at which concrete step a rule or piece of information is ambiguous, and what is decided for now.
- `overthninking`: for what reason the agent thought repeatedly, and what it finally decided.
- `accident finding`: while doing what, a new situation was found inconsistent with the original assumption, and what is decided now.
- `block`: while doing what, it hit a blocker, where it is stuck, and what is done for now.

## Tentative calling convention

- Input expresses the category and explanation as structured fields: `kind` plus `detail`. Records display as `kind：detail`, with a fixed prefix so callers cannot drift in spelling.
- `detail` is required and must not be empty; the paragraph must at least state what was being done, what the problem is, and what the current decision is.
- The return value follows the previously confirmed tool style: only a definite status and hint text, for example record succeeded or missing argument; the exact literal values are pending confirmation.
- On record failure give an explicit failure status and do not wrap failure as success; recording failure does not interrupt the main task.

## Storage and reminders (tentative)

- Record location: `.dsh/temp/feedbackfromAgent/` under the global DSH home directory (on the current account `C:\Users\TS\.dsh\temp\feedbackfromAgent\`).
- Maintained in one database file; database engine, file name, and table schema to be determined at implementation.
- Each record registers at least: session, workspace, feedback kind (kind, one of the five), and feedback content (verbatim `detail`).
- Every `bite_report` call appends one record; write failure returns as a tool failure and does not block the main task.
- No query tool or interface for now; at the end, remind the user to export or dump the database for viewing; the reminder trigger timing is pending.

## Pending design items

- Database engine, file name, table schema, and retention period; trigger timing for reminding the user.
- Whether only the model records voluntarily, or recording is required when one of these five situations occurs; if required, what mechanism checks and prompts it.
- Whether evidence or file references need to be attached.
- Plugin package name, installation scope, and whether localized UI text is needed.

## Current decision

This design stays in the local repository as a v4.5 design draft awaiting review; records are provisionally written to the global feedback database, and development starts only after deciding whether recording is mandatory.
