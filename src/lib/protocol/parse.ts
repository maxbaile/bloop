/**
 * Decode a complete, CRC-checked WHOOP 4.0 frame into a typed record.
 *
 * Offsets are frame-absolute (byte 0 = SOF). Layouts come from the public reverse-engineering
 * of the strap protocol (see docs/PROTOCOL.md for the field map).
 */
import { f32, u16, u32, u8 } from './bytes';
import { PacketType } from './commands';
import { verifyFrame } from './framing';

export const MetaType = { HISTORY_START: 1, HISTORY_END: 2, HISTORY_COMPLETE: 3 } as const;

export const EventNum = {
  BATTERY_LEVEL: 3,
  CHARGING_ON: 7,
  CHARGING_OFF: 8,
  WRIST_ON: 9,
  WRIST_OFF: 10,
  RTC_LOST: 13,
  ALARM_SET: 56,
  ALARM_FIRED: 57,
  HAPTICS_FIRED: 60,
  /** Seen on a real 4.0 (41.17.4.0) ~24 s after a firmware alarm fired: the buzz ended. */
  HAPTICS_TERMINATED: 100,
  DOUBLE_TAP: 14,
  BLE_BONDED: 23,
  EXTENDED_BATTERY_INFORMATION: 63,
} as const;

export type BatteryInfo = { pct?: number; mv?: number; charging?: boolean };

export type Parsed =
  | { kind: 'realtime'; deviceTs: number; hr: number; rr: number[] }
  | {
      kind: 'historical';
      version: number;
      unix: number;
      hr: number;
      rr: number[];
      /** Gravity vector in g (biometric layouts only). */
      gravity?: [number, number, number];
      /**
       * Second accelerometer triplet of the biometric layout (@56/60/64, g). Its meaning is not
       * documented (another filter of the same sensor, or the instantaneous sample); kept to find out
       * whether it carries the motion the low-passed gravity smooths away (walking vs driving).
       */
      gravity2?: [number, number, number];
      /** 0 = off-wrist (biometric layouts only). */
      skinContact?: number;
      /** Raw ADC channels; conversion to %/°C/brpm is not public, kept for future calibration. */
      raw?: { spo2Red: number; spo2Ir: number; skinTemp: number; resp: number };
    }
  | { kind: 'event'; event: number; ts: number; battery?: BatteryInfo }
  | {
      kind: 'response';
      cmd: number;
      batteryPct?: number;
      clock?: number;
      firmware?: string;
      range?: { oldest: number; newest: number };
      /** Raw response body, kept for commands whose layout is not mapped (alarm, haptics). */
      raw?: number[];
    }
  | {
      kind: 'metadata';
      meta: number;
      unix?: number;
      trim?: number;
      /** 8 bytes the HISTORICAL_DATA_RESULT ack must echo back (frame[17..25]). */
      endData?: number[];
    }
  | { kind: 'log'; text: string }
  | { kind: 'other'; type: number; /** Whole frame, for history records we can't decode (kept raw). */ raw?: Uint8Array };

/** Type-47 layouts by version byte. `biometric` carries the DSP block (gravity, raw ADCs). */
const HIST_LAYOUT: Record<number, 'biometric' | 'generic'> = {
  24: 'biometric',
  12: 'biometric',
  5: 'generic',
  7: 'generic',
  9: 'generic',
};

function rrList(frame: Uint8Array, countOff: number, firstOff: number, max = 4): number[] {
  // Never more slots than the payload actually holds.
  const n = Math.min(u8(frame, countOff) ?? 0, max, Math.max(0, Math.floor((frame.length - firstOff) / 2)));
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const v = u16(frame, firstOff + i * 2);
    // 0 ms is a placeholder, not a beat-to-beat interval.
    if (v !== undefined && v > 0) out.push(v);
  }
  return out;
}

/** Plausible unix seconds for strap timestamps (2020 → 2030). */
const isUnix = (v: number) => v >= 1_577_836_800 && v <= 1_893_456_000;

export function parseFrame(full: Uint8Array): Parsed | null {
  const check = verifyFrame(full);
  // CRC32 is the protocol's only payload integrity check: never act on a frame that fails it.
  if (!check.ok || check.length === undefined) return null;
  const length = check.length;
  // Every field read is bounded to the payload: a short frame must never read its CRC as data.
  const frame = full.subarray(0, length);
  const type = frame[4];

  switch (type) {
    case PacketType.REALTIME_DATA:
      if (frame.length < 14) return { kind: 'other', type };
      return {
        kind: 'realtime',
        deviceTs: u32(frame, 6) ?? 0,
        hr: u8(frame, 12) ?? 0,
        rr: rrList(frame, 13, 14, 8),
      };

    case PacketType.HISTORICAL_DATA: {
      const version = frame[5];
      const layout = HIST_LAYOUT[version];
      const unix = u32(frame, 11);
      // Unknown layout or too short to hold HR and the R-R count: not decodable, kept raw.
      if (!layout || unix === undefined || frame.length < 23) return { kind: 'other', type, raw: full };
      const rec: Extract<Parsed, { kind: 'historical' }> = {
        kind: 'historical',
        version,
        unix,
        hr: u8(frame, 21) ?? 0,
        rr: rrList(frame, 22, 23),
      };
      if (layout === 'biometric') {
        const gx = f32(frame, 40);
        const gy = f32(frame, 44);
        const gz = f32(frame, 48);
        if (gx !== undefined && gy !== undefined && gz !== undefined) rec.gravity = [gx, gy, gz];
        const ax = f32(frame, 56);
        const ay = f32(frame, 60);
        const az = f32(frame, 64);
        if (ax !== undefined && ay !== undefined && az !== undefined && [ax, ay, az].every((v) => Number.isFinite(v) && Math.abs(v) <= 16)) {
          rec.gravity2 = [ax, ay, az];
        }
        rec.skinContact = u8(frame, 55);
        const spo2Red = u16(frame, 68);
        if (spo2Red !== undefined) {
          rec.raw = {
            spo2Red,
            spo2Ir: u16(frame, 70) ?? 0,
            skinTemp: u16(frame, 72) ?? 0,
            resp: u16(frame, 80) ?? 0,
          };
        }
      }
      return rec;
    }

    case PacketType.EVENT: {
      const event = frame[6];
      const ts = u32(frame, 8) ?? 0;
      if (event === EventNum.BATTERY_LEVEL) {
        const raw = u16(frame, 17);
        const mv = u16(frame, 21);
        const ch = u8(frame, 26);
        return {
          kind: 'event',
          event,
          ts,
          battery: {
            pct: raw !== undefined && raw <= 1100 ? raw / 10 : undefined,
            mv: mv !== undefined && mv >= 3000 && mv <= 4300 ? mv : undefined,
            charging: ch !== undefined && ch <= 1 ? ch === 1 : undefined,
          },
        };
      }
      return { kind: 'event', event, ts };
    }

    case PacketType.COMMAND_RESPONSE:
    case 38 /* PUFFIN_COMMAND_RESPONSE alias */: {
      const cmd = frame[6];
      const pay = frame.subarray(7, Math.min(length, frame.length));
      const r: Extract<Parsed, { kind: 'response' }> = { kind: 'response', cmd };
      if (cmd === 26 && pay.length >= 4) r.batteryPct = (pay[2] | (pay[3] << 8)) / 10;
      if (cmd === 11 && pay.length >= 6) r.clock = u32(pay, 2);
      if (cmd >= 66 && cmd <= 69) r.raw = [...pay];
      if (cmd === 7 && pay.length >= 19) {
        r.firmware = [3, 7, 11, 15].map((o) => u32(pay, o) ?? 0).join('.');
      }
      if (cmd === 34) {
        // Strap's stored record range: scan aligned u32 words that look like unix seconds.
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = 0; i + 4 <= pay.length; i += 4) {
          const w = u32(pay, i)!;
          if (isUnix(w)) {
            lo = Math.min(lo, w);
            hi = Math.max(hi, w);
          }
        }
        if (hi > 0) r.range = { oldest: lo, newest: hi };
      }
      return r;
    }

    case PacketType.METADATA:
    case 56 /* PUFFIN_METADATA alias */: {
      const meta = frame[6];
      const pay = frame.subarray(7, Math.min(length, frame.length));
      const m: Extract<Parsed, { kind: 'metadata' }> = { kind: 'metadata', meta };
      if (pay.length >= 14) {
        m.unix = u32(pay, 0);
        m.trim = u32(pay, 10);
      }
      if (frame.length >= 25) m.endData = Array.from(frame.subarray(17, 25));
      return m;
    }

    case PacketType.CONSOLE_LOGS: {
      const hi = length - 1;
      let text = '';
      if (11 < hi && hi <= frame.length) {
        for (let i = 11; i < hi && text.length < 2048; i++) {
          const c = frame[i];
          text += c >= 32 && c < 127 ? String.fromCharCode(c) : c === 10 ? '\n' : '';
        }
      }
      return { kind: 'log', text };
    }

    default:
      return { kind: 'other', type };
  }
}

/** Frames that belong to a historical offload. Live realtime traffic (40/43) is excluded. */
export function isOffloadFrame(frame: Uint8Array): boolean {
  const t = frame[4];
  return t === 47 || t === 48 || t === 49 || t === 50;
}
