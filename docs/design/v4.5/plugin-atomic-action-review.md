# Plugin atomic-action review

English | [中文](plugin-atomic-action-review.zh.md)

Status: pending review | 2026-12-23 | Source: an item the user newly added to v4.5.

## Rule statements (verbatim)

The two rules the user stated, quoted verbatim in Chinese:

1. Rule 1: “对于完全确定的动作或者原子动作，是否通过代码调用完成，而不是agent自己组合完成”
2. Rule 2: “对于复杂动作，是否可以拆分成多个壳复用的原子动作的叠加，原子动作又代码完成，上层可以提供一个组合api快捷实现，单保留agent可以自己组合的能力”

The quotations keep the user's original wording, including「单保留」in rule 2, which means "while retaining". Rule 1 asks whether fully deterministic actions or atomic actions are completed through code calls rather than composed by the agent itself. Rule 2 asks whether a complex action can be split into a stack of atomic actions that multiple shells (壳) can reuse, with the atomic actions also implemented in code, and whether the upper layer can provide a composite API as a shortcut implementation while retaining the agent's ability to compose them itself.

## Review scope

The review subject is all self-developed plugin packages split out and newly added in v4.5. Currently models, fwk-core, and token-calculator have landed, home-backup is being implemented, and workspace, memory, personality, writing-lint, and others follow; the packages actually landed in the repository are authoritative. The review does not cover all internal packages or official plugins.

## Review method

For each new plugin package, inventory its tools, commands, and settings/interface actions, then judge against the rules:

1. For fully deterministic or atomic actions, judge whether code already completes them directly rather than the agent composing them itself.
2. For complex actions, identify the atomic actions that can be split out and reused by multiple shells together with their code implementation, and check whether the upper layer provides a composite API shortcut while retaining the agent's ability to compose the atomic actions itself.

## Expected output

List results by plugin package and action: current state, satisfied / not satisfied / pending, evidence, gaps, and fix proposals.

## Current state

Only registered as a pending-review work item: the review has not started, no code is changed, no frozen externalization decision is changed, and no schedule is set.
