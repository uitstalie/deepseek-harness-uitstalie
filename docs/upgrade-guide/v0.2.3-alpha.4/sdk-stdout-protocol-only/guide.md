---
kind: upgrade-guide
description: "SDK transports now fail a request when the runtime writes a non-protocol line to stdout, instead of ignoring it until the request times out."
---

# SDK stdout must carry only JSON-RPC frames

English | [中文](guide.zh.md)

## Change

The TypeScript SDK transport ignored any stdout line that was not a JSON-RPC frame, so a runtime that wrote one log line to stdout appeared to hang until the request timed out. The Python SDK failed on non-JSON text but ignored parsed JSON that was not a frame.

Both SDKs now treat stdout as protocol-only. A line that is not JSON, or a JSON value that is not a request, response, or notification, fails the stream immediately: pending and later requests reject with `JsonRpcProtocolError` (TypeScript) or `SdkProtocolError` (Python), and the message carries a bounded, JSON-escaped preview of the offending line. A response for an unknown or already-abandoned request id is still ignored, because it is a well-formed frame.

Affected: SDK clients of a runtime whose composed profile writes anything but protocol frames to stdout, and custom wire ends built on `JsonRpcLineTransport`. The runtime's own stdout writer is unchanged; the client now reports the violation instead of hiding it.

## Migration

1. Remove every stdout logger from the SDK profile composition. Route diagnostics through `console.error` or a logger sink that writes to stderr.
2. In a custom runtime or wrapper process, check that no startup banner, deprecation warning, or `console.log` reaches `process.stdout`; move it to `process.stderr`.
3. Confirm with an SDK client: `initialize` (and later requests) succeed, and a deliberately printed stray stdout line fails the next request with the protocol error naming that line.

The [protocol reference](../../../packages/sdk/protocol/README.md) owns the frame and error semantics; the [serving plugin](../../../packages/sdk/server/README.md#stdout-is-the-protocol) owns the deployment rule.
