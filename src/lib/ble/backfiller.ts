/**
 * Historical offload state machine (type-47 store, ~14 days on the strap).
 *
 *   SEND_HISTORICAL_DATA → HISTORY_START → records… → HISTORY_END(trim) → records… → … → HISTORY_COMPLETE
 *
 * SAFE-TRIM INVARIANT: each HISTORY_END is acknowledged (which lets the strap delete that chunk)
 * only AFTER the chunk's decoded rows are durably written. Any failure before the ack leaves the
 * data on the strap, to be re-sent next time.
 */
import { SKIN_WORN_MAX, SKIN_WORN_MIN } from '@/lib/analytics/vitals';
import type { StreamBatch } from '@/lib/db/database';
import { EventNum, MetaType, type Parsed } from '@/lib/protocol/parse';

export type BackfillIO = {
  persist(batch: StreamBatch): Promise<void>;
  /** Write HISTORICAL_DATA_RESULT with the END's 8-byte payload; resolve on link-layer confirm. */
  ack(endData: number[]): Promise<void>;
};

/** 2020-01-01: anything older was stamped by a strap whose RTC reset (e.g. after a dead battery). */
export const MIN_PLAUSIBLE_TS = 1_577_836_800;

export class Backfiller {
  active = false;
  /**
   * Seconds to add to timestamps the strap wrote while its clock was reset (phone time − strap
   * time, measured by GET_CLOCK *before* SET_CLOCK). null = unknown.
   */
  skew: number | null = null;
  records = 0;
  /** Frames received in this sync, saved or not yet (what the UI shows while syncing). */
  received = 0;
  /** Historical-record quality of this sync: how many carry HR and R-R intervals. */
  stats = { hist: 0, withHr: 0, withRr: 0, rr: 0 };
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
    this.received = 0;
    this.stats = { hist: 0, withHr: 0, withRr: 0, rr: 0 };
    this.oldestTs = null;
  }

  /** A frame of the open chunk failed its CRC: that chunk must not be acked (the strap would trim it). */
  private corrupt = false;

  /**
   * The offload is being asked for again mid-sync: the open chunk is incomplete and must never be
   * acked. Nothing counts until the strap sends the next HISTORY_START.
   */
  restart() {
    this.open = false;
    this.chunk = [];
    this.corrupt = false;
  }

  stop() {
    this.active = false;
    this.open = false;
    this.chunk = [];
    this.corrupt = false;
  }

  markCorrupt() {
    if (this.open) this.corrupt = true;
  }

  /** Feed frames IN ARRIVAL ORDER; awaits persistence/acks inline. Returns true when complete. */
  async ingest(p: Parsed): Promise<boolean> {
    if (p.kind === 'metadata') {
      if (p.meta === MetaType.HISTORY_START) {
        this.active = true;
        this.open = true;
        this.chunk = [];
        this.corrupt = false;
      } else if (p.meta === MetaType.HISTORY_END) {
        await this.finishChunk(p.endData);
      } else if (p.meta === MetaType.HISTORY_COMPLETE) {
        this.stop();
        return true;
      }
      return false;
    }
    if (this.open && (p.kind === 'historical' || p.kind === 'event' || (p.kind === 'other' && p.raw))) {
      this.chunk.push(p);
      this.received++;
    }
    return false;
  }

  private async finishChunk(endData?: number[]) {
    // !open: the end of a chunk whose start was dropped (restart).
    if (!this.open || !endData || endData.length !== 8) return;
    // Snapshot-and-clear first: records arriving while we await form the next chunk.
    const frames = this.chunk;
    this.chunk = [];
    if (this.corrupt) {
      this.corrupt = false;
      throw new Error('trame corrompue dans le bloc : conservé sur le bracelet, renvoyé à la prochaine synchro');
    }
    if (frames.length > 0) {
      // A reset clock with no known skew: don't ack, so the strap keeps the chunk until we can
      // date it (GET_CLOCK answers within the handshake; the next sync will have it).
      if (this.skew === null && frames.some((f) => frameTs(f) < MIN_PLAUSIBLE_TS)) {
        throw new Error('horloge du bracelet inconnue : bloc conservé sur le bracelet');
      }
      const batch = toBatch(frames, this.skew);
      await this.io.persist(batch); // throws → no ack → strap keeps the chunk
      this.records += frames.length;
      for (const f of frames) {
        if (f.kind !== 'historical') continue;
        this.stats.hist++;
        if (f.hr > 0) this.stats.withHr++;
        if (f.rr.length) this.stats.withRr++;
        this.stats.rr += f.rr.length;
      }
      const first = batch.hr?.[0]?.ts;
      if (first !== undefined) this.oldestTs = Math.min(this.oldestTs ?? first, first);
    }
    // An END with no records is still acked: that's how the offload advances.
    await this.io.ack(endData);
  }
}

function frameTs(p: Parsed): number {
  return p.kind === 'historical' ? p.unix : p.kind === 'event' ? p.ts : Infinity;
}

/** Real unix time for a strap timestamp, or null when it can't be dated. */
export function fixTs(ts: number, skew: number | null): number | null {
  if (ts >= MIN_PLAUSIBLE_TS) return ts;
  if (skew === null) return null;
  const fixed = ts + skew;
  return fixed >= MIN_PLAUSIBLE_TS ? fixed : null;
}

export function toBatch(frames: Parsed[], skew: number | null = null): StreamBatch {
  const b: Required<StreamBatch> = { hr: [], rr: [], gravity: [], skin: [], battery: [], events: [], raw: [] };
  for (const p of frames) {
    if (p.kind === 'historical') {
      const ts = fixTs(p.unix, skew);
      if (ts === null) continue;
      if (p.hr > 0) b.hr.push({ ts, bpm: p.hr });
      for (const ms of p.rr) b.rr.push({ ts, ms });
      if (p.gravity) b.gravity.push({ ts, x: p.gravity[0], y: p.gravity[1], z: p.gravity[2] });
      // Raw skin temperature, kept only inside the plausible worn band (see vitals.ts).
      if (p.raw && p.raw.skinTemp >= SKIN_WORN_MIN && p.raw.skinTemp <= SKIN_WORN_MAX) b.skin.push({ ts, raw: p.raw.skinTemp });
    } else if (p.kind === 'other' && p.raw) {
      // A record layout we can't decode yet: kept byte for byte before the ack lets the strap trim it.
      b.raw.push({ ts: Math.floor(Date.now() / 1000), hex: Array.from(p.raw, (x) => x.toString(16).padStart(2, '0')).join('') });
    } else if (p.kind === 'event') {
      const ts = fixTs(p.ts, skew);
      if (ts === null) continue;
      b.events.push({ ts, kind: p.event });
      if (p.event === EventNum.BATTERY_LEVEL && p.battery) b.battery.push({ ts, ...p.battery });
    }
  }
  b.hr.sort((a, c) => a.ts - c.ts);
  return b;
}
