# Agent Note: Gate and assertion failures hide the defect behind them

Status: implemented
Archived: 2026-12-13

English | [中文](2026-12-13-gate-failures-hide-the-defect-behind-them.zh.md)

## Problem

The packed-Worker boot test stayed red for four layers, and three of its five causes were defects in a check rather than in the product. A package exported a source path as a module surface, so the packer reported a module-surface violation instead of the composition failure it was looking for. The `node:sqlite` refusal text named the session-query row, which the profile had already configured never to open its database, while the row that did open one went unmentioned. The optional-bundle assertion required every optional bundle to be switched off, a state the profile's defaulted bundle can never satisfy. Each reported failure was true to its own check and sent the next reader to the wrong code, so the actual defect stayed hidden behind it: a check that fails first, or names the wrong owner, is indistinguishable from the defect at the point a caller sees it.

## Decision

When a gate, stub, or assertion fails while another defect is suspected, read the check before its subject: state what the check measures, and whether the reported object is the one that produced the failure. A check that names the wrong owner, or forbids a state the composition legitimately produces, is repaired at the check — the hint names the row that opens the database, the layer reader takes only the rows a bundle adds, and the assertion states its condition in terms of the classification the Host reports rather than a hardcoded profile. Repairing a check never widens it to accept whatever the run produced: the state it rejected must still fail, for the reason it actually violates.

## Alternatives considered

- Treat a red check as proof that its subject is broken and keep changing the subject until the check passes. Rejected: this round changed the layer composition twice on a check that was already reporting the wrong row, and both changes were reverted.
- Relax a check that a legitimate state violates by excluding that state. Rejected: excluding the defaulted bundle from the optional-bundle assertion would have accepted a profile that switches on any optional bundle behind the person's back; naming the class keeps that case failing.

## Consequences

A red check that is itself the defect no longer costs a round of work in the wrong direction, and a check that names its owner sends the next reader to the code that failed. The cost is reading a failing check before its subject, which is slower in the common case where the check is right.
