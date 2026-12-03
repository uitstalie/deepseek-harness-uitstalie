/** Baseline-and-delta protocol layered over a reconnecting Remote stream. */

import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { RemoteStream } from './remote-stream.ts'

/** Host-side stream protocol violation, marked so consumers surface it as an error state. */
function protocolViolation(message: string): RemoteError<'gateway/internal'> {
  return new RemoteError('gateway/internal', message, {})
}

/** Domain operations for one snapshot stream. */
export interface RemoteSnapshotStreamOptions<Snapshot, Delta> {
  /** Diagnostic stream name used in protocol failures. */
  readonly name: string
  /** Distinguish the opening snapshot from later deltas. */
  readonly isSnapshot: (value: Snapshot | Delta) => value is Snapshot
  /** Atomically replace the domain model from a complete snapshot. */
  readonly replace: (snapshot: Snapshot) => void
  /** Apply one incremental update after the generation snapshot. */
  readonly update: (delta: Delta) => void
  /** Publish a terminal business or protocol failure. */
  readonly failed: (error: unknown) => void
}

/**
 * Consumes generations that each contain exactly one opening snapshot followed by deltas.
 *
 * The previous domain snapshot remains published while the underlying stream retries. A
 * replacement becomes accepted only after the domain owner applies it successfully.
 */
export class RemoteSnapshotStream<Snapshot, Delta> {
  private stream: RemoteStream<Snapshot | Delta> | undefined
  private active: Promise<void> | undefined
  private disposed = false

  /**
   * @param openStream - creates one fresh reconnecting physical-generation stream;
   *   a terminal failure retires the current one, so reopening needs a new stream.
   * @param options - frame discriminator and domain state destinations.
   */
  constructor(
    private readonly openStream: () => RemoteStream<Snapshot | Delta>,
    private readonly options: RemoteSnapshotStreamOptions<Snapshot, Delta>,
  ) {}

  /**
   * Start the single consumer. A call while a consumer is running is inert; a
   * call after a terminal failure opens a fresh stream, which is how a consumer
   * recovers a stream the Host ended rather than retried.
   */
  start(): void {
    if (this.disposed || this.active !== undefined) return
    const stream = this.openStream()
    this.stream = stream
    const active = this.consume(stream).finally(() => {
      if (this.active === active) this.active = undefined
    })
    this.active = active
  }

  /** Replace the active physical generation without discarding the published snapshot. */
  restart(): void {
    this.stream?.restart()
  }

  /**
   * Permanently stop the stream and wait for its consumer to become quiescent.
   * @returns when no generation or callback can still run.
   */
  async dispose(): Promise<void> {
    this.disposed = true
    await this.stream?.dispose()
    await this.active
  }

  private async consume(stream: RemoteStream<Snapshot | Delta>): Promise<void> {
    let generation = 0
    let snapshotSeen = false
    try {
      for await (const item of stream) {
        if (item.generation !== generation) {
          generation = item.generation
          snapshotSeen = false
        }
        if (this.options.isSnapshot(item.value)) {
          if (snapshotSeen) {
            throw protocolViolation(`${this.options.name} emitted more than one opening snapshot`)
          }
          this.options.replace(item.value)
          snapshotSeen = true
          item.accept()
          continue
        }
        if (!snapshotSeen) {
          throw protocolViolation(`${this.options.name} emitted an update before its opening snapshot`)
        }
        this.options.update(item.value)
      }
    } catch (error) {
      // Release the consumer slot before publishing: a failure handler that
      // reopens the stream synchronously must not be read as a repeated start.
      this.active = undefined
      if (!this.disposed) this.options.failed(error)
    }
  }
}
