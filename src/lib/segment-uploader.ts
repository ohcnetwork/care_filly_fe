import {
  type MedispeakSessionHandle,
  isRetryableUploadError,
  uploadMedispeakSegment,
} from "@/lib/medispeak-api";
import { deleteSession, saveSegment } from "@/lib/segment-store";
import { toPcm16Wav } from "@/lib/wav";

const DEBUG = import.meta.env.DEV;

const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 15000];
const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
// The user is waiting at stop, so the last pass gives up quickly.
const FINAL_FLUSH_ATTEMPTS = 3;
const ONLINE_WAIT_MS = 60_000;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function waitForOnline(timeoutMs: number): Promise<void> {
  if (navigator.onLine) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("online", done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    window.addEventListener("online", done);
  });
}

/**
 * Uploads speech segments for one Medispeak session, retrying transient
 * failures with backoff. Unless `persist` is off, segments are also stored on
 * this device (see segment-store) for history playback.
 * Re-POSTing a `seq` is idempotent on the Medispeak side, so retries are safe.
 */
export class SegmentUploader {
  private readonly inFlight = new Map<number, Promise<void>>();
  private readonly saves: Promise<void>[] = [];
  private readonly failed = new Map<number, Blob>();
  private rejected = 0;
  private closed = false;

  constructor(
    private readonly handle: MedispeakSessionHandle,
    private readonly persist = true,
  ) {
    window.addEventListener("online", this.resendFailed);
  }

  enqueue(seq: number, wav: Blob): void {
    if (this.persist) {
      this.saves.push(
        toPcm16Wav(wav).then((stored) =>
          saveSegment(this.handle.medispeakSessionId, seq, stored),
        ),
      );
    }
    this.start(seq, wav, MAX_ATTEMPTS, true);
  }

  /** Waits until fewer than `limit` uploads are in flight. */
  async waitForCapacity(limit: number): Promise<void> {
    while (this.inFlight.size >= limit) {
      await Promise.race([...this.inFlight.values()]);
    }
  }

  /** Waits for all uploads and returns how many segments never reached Medispeak. */
  async flush(): Promise<number> {
    await Promise.allSettled(this.saves);
    await Promise.allSettled([...this.inFlight.values()]);
    for (const [seq, wav] of [...this.failed]) {
      this.failed.delete(seq);
      this.start(seq, wav, FINAL_FLUSH_ATTEMPTS, false);
    }
    await Promise.allSettled([...this.inFlight.values()]);
    return this.failed.size + this.rejected;
  }

  /** Stop retrying; keep stored audio. */
  close(): void {
    this.closed = true;
    window.removeEventListener("online", this.resendFailed);
  }

  /** Stop retrying and delete this session from local history. */
  discard(): void {
    this.close();
    void Promise.allSettled(this.saves).then(() =>
      deleteSession(this.handle.medispeakSessionId),
    );
  }

  private readonly resendFailed = () => {
    for (const [seq, wav] of [...this.failed]) {
      if (this.inFlight.has(seq)) continue;
      this.failed.delete(seq);
      this.start(seq, wav, MAX_ATTEMPTS, true);
    }
  };

  private start(
    seq: number,
    wav: Blob,
    maxAttempts: number,
    waitOnline: boolean,
  ): void {
    const task = this.send(seq, wav, maxAttempts, waitOnline).finally(() =>
      this.inFlight.delete(seq),
    );
    this.inFlight.set(seq, task);
  }

  private async send(
    seq: number,
    wav: Blob,
    maxAttempts: number,
    waitOnline: boolean,
  ): Promise<void> {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (this.closed) return;
      try {
        await uploadMedispeakSegment(this.handle, seq, wav);
        return;
      } catch (err) {
        if (DEBUG) console.warn("[Filly] segment upload failed:", seq, err);
        if (!isRetryableUploadError(err)) {
          // The server rejected this audio outright; retrying cannot help.
          this.rejected++;
          return;
        }
        if (attempt === maxAttempts - 1) break;
        if (waitOnline) await waitForOnline(ONLINE_WAIT_MS);
        await sleep(RETRY_DELAYS_MS[attempt] ?? RETRY_DELAYS_MS.at(-1)!);
      }
    }
    if (!this.closed) this.failed.set(seq, wav);
  }
}
