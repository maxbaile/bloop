/**
 * Historical offload state machine (type-47 store, ~14 days on the strap).
 *
 *   SEND_HISTORICAL_DATA → HISTORY_START → records… → HISTORY_END(trim) → records… → … → HISTORY_COMPLETE
 *
 * SAFE-TRIM INVARIANT: each HISTORY_END is acknowledged (which lets the strap delete that chunk)
 * only AFTER the chunk's decoded rows are durably written. Any failure before the ack leaves the
 * data on the strap, to be re-sent next time.
 */
import type { StreamBatch } from '@/lib/db/database';
import { EventNum, MetaType, type Parsed } from '@/lib/protocol/parse';

export type BackfillIO = {
  persist(batch: StreamBatch): Promise<void>;
  /** Write HISTORICAL_DATA_RESULT with the END's 8-byte payload; resolve on link-layer confirm. */
  ack(endData: number[]): Promise<void>;
};

export class Backfiller {
  active = false;
  records = 0;
  /** Oldest sample timestamp persisted in this session (to know which days to recompute). */
  oldestTs: number | null = null;
  private chunk: Parsed[] = [];
  private open = false;

  constructor(private io: BackfillIO) {}

  begin() {
    this.active = true;
    this.open = true;
    this.chunk = [];
    this.records = 0;
    this.oldestTs = null;
  }

  stop() {
    this.active = false;
    this.open = false;
    this.chunk = [];
  }

  /** Feed frames IN ARRIVAL ORDER; awaits persistence/acks inline. Returns true when complete. */
  async ingest(p: Parsed): Promise<boolean> {
    if (p.kind === 'metadata') {
      if (p.meta === MetaType.HISTORY_START) {
        this.active = true;
        this.open = true;
        this.chunk = [];
      } else if (p.meta === MetaType.HISTORY_END) {
        await this.finishChunk(p.endData);
      } else if (p.meta === MetaType.HISTORY_COMPLETE) {
        this.stop();
        return true;
      }
      return false;
    }
    if (this.open && (p.kind === 'historical' || p.kind === 'event')) this.chunk.push(p);
    return false;
  }

  private async finishChunk(endData?: number[]) {
    if (!endData || endData.length !== 8) return;
    // Snapshot-and-clear first: records arriving while we await form the next chunk.
    const frames = this.chunk;
    this.chunk = [];
    if (frames.length > 0) {
      const batch = toBatch(frames);
      await this.io.persist(batch); // throws → no ack → strap keeps the chunk
      this.records += frames.length;
      const first = batch.hr?.[0]?.ts;
      if (first !== undefined) this.oldestTs = Math.min(this.oldestTs ?? first, first);
    }
    // An END with no records is still acked: that's how the offload advances.
    await this.io.ack(endData);
  }
}

export function toBatch(frames: Parsed[]): StreamBatch {
  const b: Required<StreamBatch> = { hr: [], rr: [], gravity: [], battery: [], events: [] };
  for (const p of frames) {
    if (p.kind === 'historical') {
      const ts = p.unix;
      if (p.hr > 0) b.hr.push({ ts, bpm: p.hr });
      for (const ms of p.rr) b.rr.push({ ts, ms });
      if (p.gravity) b.gravity.push({ ts, x: p.gravity[0], y: p.gravity[1], z: p.gravity[2] });
    } else if (p.kind === 'event') {
      b.events.push({ ts: p.ts, kind: p.event });
      if (p.event === EventNum.BATTERY_LEVEL && p.battery) b.battery.push({ ts: p.ts, ...p.battery });
    }
  }
  b.hr.sort((a, c) => a.ts - c.ts);
  return b;
}
