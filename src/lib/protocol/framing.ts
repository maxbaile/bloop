/**
 * WHOOP 4.0 frame envelope.
 *
 *   [0xAA][length u16 LE][crc8(length bytes)][type][seq][cmd][payload…][crc32 u32 LE]
 *
 * `length` is the offset at which the CRC32 trailer begins; total frame size = length + 4.
 * CRC32 (zlib) covers the inner record `frame[4 .. length)`.
 */
import { crc32, crc8 } from './crc';
import { u16, u32, u32leBytes } from './bytes';

export const SOF = 0xaa;
/** Largest frame we accept. Type-43 raw IMU/optical frames are the biggest at ~1.93 KB. */
const MAX_FRAME = 4096;

export type FrameCheck = { ok: boolean; length?: number; crc8OK?: boolean; crc32OK?: boolean };

export function verifyFrame(frame: Uint8Array): FrameCheck {
  if (frame.length < 8 || frame[0] !== SOF) return { ok: false };
  const length = u16(frame, 1)!;
  const crc8OK = crc8([frame[1], frame[2]]) === frame[3];
  let crc32OK: boolean | undefined;
  // Exactly header + payload + CRC32: trailing bytes would otherwise ride along unchecked.
  if (length >= 7 && length + 4 === frame.length) {
    crc32OK = crc32(frame, 4, length) === u32(frame, length);
  }
  return { ok: crc8OK && crc32OK === true, length, crc8OK, crc32OK };
}

/** Build a complete frame around an inner record `[type, seq, cmd, ...payload]`. */
export function buildFrame(inner: number[]): Uint8Array {
  const length = inner.length + 4;
  const len = [length & 0xff, (length >> 8) & 0xff];
  return Uint8Array.from([SOF, ...len, crc8(len), ...inner, ...u32leBytes(crc32(inner))]);
}

/**
 * Turns MTU-sized BLE notification fragments back into complete frames.
 *
 * Unlike a naive length-only scanner, a candidate SOF is accepted only when its header CRC8
 * matches and its length is sane — a stray 0xAA inside garbage can't stall the buffer waiting
 * for a bogus 60 KB frame.
 */
export class Reassembler {
  private buf = new Uint8Array(0);

  feed(fragment: Uint8Array): Uint8Array[] {
    return this.feedMarked(fragment).filter((f): f is Uint8Array => f !== null);
  }

  /**
   * Like feed, with a `null` in arrival order wherever bytes were thrown away (a frame whose
   * header CRC8 or length was damaged, or bytes between frames): data was lost there, and a
   * history chunk containing it must not be acknowledged.
   */
  feedMarked(fragment: Uint8Array): (Uint8Array | null)[] {
    const merged = new Uint8Array(this.buf.length + fragment.length);
    merged.set(this.buf, 0);
    merged.set(fragment, this.buf.length);
    let buf = merged;
    const out: (Uint8Array | null)[] = [];
    const lost = () => {
      if (out[out.length - 1] !== null) out.push(null);
    };

    for (;;) {
      const sof = buf.indexOf(SOF);
      if (sof < 0) {
        if (buf.length) lost();
        buf = new Uint8Array(0);
        break;
      }
      if (sof > 0) {
        lost();
        buf = buf.subarray(sof);
      }
      if (buf.length < 4) break;
      const length = buf[1] | (buf[2] << 8);
      const headerOK = crc8([buf[1], buf[2]]) === buf[3] && length >= 7 && length + 4 <= MAX_FRAME;
      if (!headerOK) {
        lost();
        buf = buf.subarray(1); // false SOF: resync on the next 0xAA
        continue;
      }
      const total = length + 4;
      if (buf.length < total) break;
      out.push(buf.slice(0, total));
      buf = buf.subarray(total);
    }

    this.buf = buf.slice();
    return out;
  }

  reset() {
    this.buf = new Uint8Array(0);
  }
}
