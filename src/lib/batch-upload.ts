import { PROTOCOL_VERSION, type BatchEvent } from './protocol';

type Samples = Pick<BatchEvent, 'accelerometer' | 'gyroscope' | 'keys'>;

function emptySamples(): Samples {
  return { accelerometer: [], gyroscope: [], keys: [] };
}

function hasSamples({ accelerometer, gyroscope, keys }: Samples): boolean {
  return accelerometer.length + gyroscope.length + keys.length > 0;
}

/** One recording's upload queue. Samples arriving during a request belong to the next batch. */
export class BatchUpload {
  pending = emptySamples();
  private nextSequence = 0;
  private unacknowledged?: BatchEvent;
  private inFlight?: Promise<boolean>;

  constructor(
    private readonly sessionId: string,
    private readonly send: (event: BatchEvent) => Promise<boolean>,
  ) {}

  flush(): Promise<boolean> {
    if (this.inFlight) return this.inFlight;
    if (!this.unacknowledged) {
      if (!hasSamples(this.pending)) return Promise.resolve(true);
      this.unacknowledged = {
        kind: 'batch',
        protocolVersion: PROTOCOL_VERSION,
        sessionId: this.sessionId,
        seq: this.nextSequence++,
        sentAt: Date.now(),
        ...this.pending,
      };
      this.pending = emptySamples();
    }

    this.inFlight = this.send(this.unacknowledged)
      .then((accepted) => {
        if (accepted) this.unacknowledged = undefined;
        return accepted;
      })
      .finally(() => {
        this.inFlight = undefined;
      });
    return this.inFlight;
  }

  /** After the sensors stop, await the active request and send any remaining samples. */
  async drain(): Promise<boolean> {
    while (this.unacknowledged || hasSamples(this.pending)) {
      if (!(await this.flush())) return false;
    }
    return true;
  }
}
