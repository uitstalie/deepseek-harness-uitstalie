/** Exact historical conversion refusals; current-generation fixtures never qualify. */
export const expectedUnsupported: Readonly<Partial<Record<string, { sourceVersion: number; reason: string }>>> = {
  'packages/experimental/webworker-runtime/tests/fixtures/vfs-example/home/sessions/--dsh-workspace--/preview-architecture-review/session.v2.jsonl': {
    sourceVersion: 2,
    reason: 'session snapshot line 3: format v2 surface before first step cannot acquire a system head without changing chronology',
  },
  'packages/experimental/webworker-runtime/tests/fixtures/vfs-example/home/sessions/--dsh-workspace--/preview-follow-up-builder/session.v2.jsonl': {
    sourceVersion: 2,
    reason: 'session snapshot line 3: format v2 surface before first step cannot acquire a system head without changing chronology',
  },
  'packages/experimental/webworker-runtime/tests/fixtures/vfs-example/home/sessions/--dsh-workspace--/preview-showcase/session.v2.jsonl': {
    sourceVersion: 2,
    reason: 'session snapshot line 3: format v2 surface before first step cannot acquire a system head without changing chronology',
  },
  'packages/test-support/session-snapshot/tests/fixtures/suite/pin-turn/session.v2.jsonl': {
    sourceVersion: 2,
    reason: 'session snapshot line 3: format v2 changed request prompt outside an open step cannot retain source chronology',
  },
  'packages/test-support/session-snapshot/tests/fixtures/suite/plain-turn/session.1.v2.jsonl': {
    sourceVersion: 2,
    reason: 'session snapshot line 3: format v2 changed request prompt outside an open step cannot retain source chronology',
  },
  'packages/test-support/session-snapshot/tests/fixtures/suite/plain-turn/session.v2.jsonl': {
    sourceVersion: 2,
    reason: 'session snapshot line 3: format v2 changed request prompt outside an open step cannot retain source chronology',
  },
  'packages/test-support/session-snapshot/tests/fixtures/suite/shared-pin/session.v2.jsonl': {
    sourceVersion: 2,
    reason: 'session snapshot line 3: format v2 changed request prompt outside an open step cannot retain source chronology',
  },
  'snapshots/web/message-feedback-protocol/session.v2.jsonl': {
    sourceVersion: 2,
    reason: 'session snapshot line 3: format v2 surface before first step cannot acquire a system head without changing chronology',
  },
  'snapshots/web/navigation-panes/session.v2.jsonl': {
    sourceVersion: 2,
    reason: 'session snapshot line 3: format v2 surface before first step cannot acquire a system head without changing chronology',
  },
  // This recording contains an event absent from the released V2 event inventory.
  'snapshots/web/present/session.v2.jsonl': {
    sourceVersion: 2,
    reason: 'session snapshot line 21: format v2 to v3 cannot safely transform unclassified event deliverables/presented',
  },
  'snapshots/web/pwsh-terminal/session.v2.jsonl': {
    sourceVersion: 2,
    reason: 'session snapshot line 3: format v2 surface before first step cannot acquire a system head without changing chronology',
  },
  'snapshots/web/schedule-catalog/session.v2.jsonl': {
    sourceVersion: 2,
    reason: 'session snapshot line 3: format v2 surface before first step cannot acquire a system head without changing chronology',
  },
  'snapshots/web/seeded-history/session.v2.jsonl': {
    sourceVersion: 2,
    reason: 'session snapshot line 3: format v2 surface before first step cannot acquire a system head without changing chronology',
  },
  // The fixture plugins attribute their messages directly; the released recordings still
  // name them through the plugin wrapper, which no frozen producer table maps.
  'scripts/snapshots/python-sdk-single-exe/advanced/session.1.v3.jsonl': {
    sourceVersion: 3,
    reason: 'session snapshot line 5: plugin source at seq 3 names "serial-created-fixture", which has no current producer kind',
  },
  'scripts/snapshots/python-sdk-single-exe/advanced/session.2.v3.jsonl': {
    sourceVersion: 3,
    reason: 'session snapshot line 5: plugin source at seq 3 names "serial-created-fixture", which has no current producer kind',
  },
  'scripts/snapshots/python-sdk-single-exe/advanced/session.v3.jsonl': {
    sourceVersion: 3,
    reason: 'session snapshot line 5: plugin source at seq 3 names "serial-created-fixture", which has no current producer kind',
  },
  'snapshots/sdk/serial-created/session.v3.jsonl': {
    sourceVersion: 3,
    reason: 'session snapshot line 5: plugin source at seq 3 names "serial-created-fixture", which has no current producer kind',
  },
  'snapshots/session/deepseek-messages-input-history/session.v3.jsonl': {
    sourceVersion: 3,
    reason: 'session snapshot line 12: plugin source at seq 10 names "messages-input-history-snapshot", which has no current producer kind',
  },
  // The recording ends on a length stop whose declared tool call has no settled result.
  'snapshots/sdk/max-tokens-continue/session.v2.jsonl': {
    sourceVersion: 2,
    reason: 'session snapshot line 14: format v2 assistant/message at seq 12 cannot repair an unclosed tool call "call-cut" without exactly one settled tool-call content block; found 0',
  },
}

/** Headerless snapshot-harness protocol examples, not released Session artifacts. */
export const unversionedProtocolFixtures = new Set([
  'packages/test-support/session-snapshot/tests/fixtures/record-suite/rec-child/session.1.jsonl',
  'packages/test-support/session-snapshot/tests/fixtures/record-suite/rec-child/session.jsonl',
  'packages/test-support/session-snapshot/tests/fixtures/record-suite/rec-pin/session.1.jsonl',
  'packages/test-support/session-snapshot/tests/fixtures/record-suite/rec-pin/session.jsonl',
  'packages/test-support/session-snapshot/tests/fixtures/record-suite/rec-skip/session.jsonl',
  'packages/test-support/session-snapshot/tests/fixtures/suite/authored-error/session.jsonl',
  'packages/test-support/session-snapshot/tests/fixtures/suite/blocked-log/session.jsonl',
  'packages/test-support/session-snapshot/tests/fixtures/suite/no-model/session.jsonl',
  'packages/test-support/session-snapshot/tests/fixtures/suite/pin-turn/session.jsonl',
  'packages/test-support/session-snapshot/tests/fixtures/suite/plain-turn/session.1.jsonl',
  'packages/test-support/session-snapshot/tests/fixtures/suite/plain-turn/session.jsonl',
  'packages/test-support/session-snapshot/tests/fixtures/suite/shared-pin/session.jsonl',
])
