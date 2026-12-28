import type { StreamBatch } from '../db/database';
/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import { Backfiller, fixTs, MIN_PLAUSIBLE_TS, toBatch } from '../ble/backfiller';
import { fromBase64, fromHex, toBase64 } from '../protocol/bytes';
import { Cmd, commandFrame, setClockPayload } from '../protocol/commands';
import { crc32, crc8 } from '../protocol/crc';
import { buildFrame, Reassembler, verifyFrame } from '../protocol/framing';
import { parseStandardHR } from '../protocol/heart-rate';
import { parseFrame, type Parsed } from '../protocol/parse';

// Frames captured/synthesized in the public WHOOP 4.0 reverse-engineering test vectors.
const REALTIME = 'aa1800ff28000f3de10100003c01e8030000000000000000c64efbea';
const BATTERY_CMD_FRAMES = ['aa1800ff2801103de101e8033d000000000000000000000032c66b23'];

describe('checksums', () => {
  test('crc32 matches zlib', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
  test('crc8 poly 0x07', () => {
    expect(crc8(new TextEncoder().encode('123456789'))).toBe(0xf4);
  });
});

describe('framing', () => {
  test('command frames verify', () => {
    const f = commandFrame(Cmd.GET_BATTERY_LEVEL, 7);
    expect(verifyFrame(f).ok).toBe(true);
    expect(Array.from(f.subarray(4, 8))).toEqual([35, 7, 26, 0]);
  });

  test('destructive commands cannot be built', () => {
    expect(() => commandFrame(25 as never, 1)).toThrow(); // FORCE_TRIM
    expect(() => commandFrame(29 as never, 1)).toThrow(); // REBOOT
  });

  test('SET_CLOCK payload is the 9-byte WHOOP 4.0 body (the 8-byte form is ignored by fw 41.17)', () => {
    expect(setClockPayload(0x01020304)).toEqual([4, 3, 2, 1, 0, 0, 0, 0, 0]);
  });

  test('reassembles fragments and skips garbage / false SOF', () => {
    const a = fromHex(REALTIME);
    const b = fromHex(BATTERY_CMD_FRAMES[0]);
    const stream = new Uint8Array([0x00, 0xaa, 0xff, 0xff, 0x13, ...a, 0x42, ...b]);
    const r = new Reassembler();
    const out: Uint8Array[] = [];
    for (let i = 0; i < stream.length; i += 7) out.push(...r.feed(stream.subarray(i, i + 7)));
    expect(out.length).toBe(2);
    expect(out.every((f) => verifyFrame(f).ok)).toBe(true);
  });

  test('reports damaged header bytes in order (a history chunk must not be acked)', () => {
    const a = fromHex(REALTIME);
    const bad = fromHex(REALTIME);
    bad[3] ^= 0xff; // header CRC8
    const out = new Reassembler().feedMarked(new Uint8Array([...a, ...bad, ...a]));
    expect(out.map((f) => (f === null ? 'lost' : 'frame'))).toEqual(['frame', 'lost', 'frame']);
  });

  test('base64 round trip', () => {
    const bytes = Uint8Array.from({ length: 257 }, (_, i) => (i * 37) & 0xff);
    for (const n of [0, 1, 2, 3, 100, 257]) {
      expect(Array.from(fromBase64(toBase64(bytes.subarray(0, n))))).toEqual(Array.from(bytes.subarray(0, n)));
    }
    expect(toBase64(new TextEncoder().encode('hello'))).toBe('aGVsbG8=');
  });
});

describe('parse', () => {
  test('realtime HR + RR', () => {
    expect(parseFrame(fromHex(REALTIME))).toEqual({ kind: 'realtime', deviceTs: 31538447, hr: 60, rr: [1000] });
  });

  test('rejects corrupted frames', () => {
    const f = fromHex(REALTIME);
    f[12] ^= 0xff;
    expect(parseFrame(f)).toBeNull();
  });

  test('historical v24 record', () => {
    const inner = new Array(86).fill(0);
    inner[0] = 47;
    inner[1] = 24;
    const put32 = (off: number, v: number) => {
      for (let i = 0; i < 4; i++) inner[off - 4 + i] = (v >>> (8 * i)) & 0xff;
    };
    put32(11, 1_765_000_000);
    inner[21 - 4] = 58;
    inner[22 - 4] = 2;
    inner[23 - 4] = 0x10;
    inner[24 - 4] = 0x04; // 1040 ms
    inner[25 - 4] = 0x00;
    inner[26 - 4] = 0x04; // 1024 ms
    const g = new DataView(new ArrayBuffer(4));
    g.setFloat32(0, 0.98, true);
    for (let i = 0; i < 4; i++) inner[48 - 4 + i] = g.getUint8(i);
    g.setFloat32(0, 1.3, true);
    for (let i = 0; i < 4; i++) inner[64 - 4 + i] = g.getUint8(i);
    const p = parseFrame(buildFrame(inner));
    expect(p?.kind).toBe('historical');
    if (p?.kind !== 'historical') return;
    expect(p.unix).toBe(1_765_000_000);
    expect(p.hr).toBe(58);
    expect(p.rr).toEqual([1040, 1024]);
    expect(p.gravity?.[2]).toBeCloseTo(0.98, 5);
    // The triplet at @56/60/64 duplicates gravity on real straps: it is neither parsed nor stored.
    expect('gravity2' in p).toBe(false);
    expect(Object.keys(toBatch([p]))).not.toContain('gravity2');
  });

  test('standard 0x2A37 HR with RR', () => {
    expect(parseStandardHR(Uint8Array.from([0x10, 62, 0x00, 0x04]))).toEqual({ hr: 62, rr: [1000] });
    expect(parseStandardHR(Uint8Array.from([0x01, 0x2c, 0x01]))).toEqual({ hr: 300, rr: [] });
  });
});

describe('backfiller safe-trim', () => {
  const T0 = 1_796_000_000; // a real 2026 timestamp: small offsets keep the tests readable
  const hist = (unix: number, hr: number): Parsed => ({ kind: 'historical', version: 24, unix: T0 + unix, hr, rr: [] });
  const end = (trim: number): Parsed => ({ kind: 'metadata', meta: 2, trim, endData: [trim, 0, 0, 0, 1, 2, 3, 4] });

  test('acks only after persistence, in order', async () => {
    const log: string[] = [];
    const bf = new Backfiller({
      persist: async (b) => {
        log.push(`persist ${b.hr?.length}`);
      },
      ack: async (d) => {
        log.push(`ack ${d[0]}`);
      },
    });
    bf.begin();
    await bf.ingest({ kind: 'metadata', meta: 1 });
    await bf.ingest(hist(100, 60));
    await bf.ingest(hist(101, 61));
    await bf.ingest(end(1));
    await bf.ingest(end(2)); // empty chunk is still acked
    expect(await bf.ingest({ kind: 'metadata', meta: 3 })).toBe(true);
    expect(log).toEqual(['persist 2', 'ack 1', 'ack 2']);
    expect(bf.records).toBe(2);
    expect(bf.oldestTs).toBe(T0 + 100);
  });

  test('undecodable records are stored raw before the ack; a corrupt frame blocks it', async () => {
    const saved: StreamBatch[] = [];
    const acks: number[] = [];
    const bf = new Backfiller({ persist: async (b) => void saved.push(b), ack: async (d) => void acks.push(d[0]) });
    bf.begin();
    await bf.ingest({ kind: 'metadata', meta: 1 });
    await bf.ingest({ kind: 'other', type: 47, raw: Uint8Array.from([0xaa, 0x01]) });
    await bf.ingest(end(1));
    expect(saved[0].raw).toEqual([{ ts: expect.any(Number), hex: 'aa01' }]);
    expect(acks).toEqual([1]);
    await bf.ingest({ kind: 'metadata', meta: 1 });
    await bf.ingest(hist(100, 60));
    bf.markCorrupt();
    await expect(bf.ingest(end(2))).rejects.toThrow();
    expect(acks).toEqual([1]);
  });

  test('a restarted offload never acks the chunk it cut short', async () => {
    const saved: StreamBatch[] = [];
    const acks: number[] = [];
    const bf = new Backfiller({ persist: async (b) => void saved.push(b), ack: async (d) => void acks.push(d[0]) });
    bf.begin();
    await bf.ingest({ kind: 'metadata', meta: 1 });
    await bf.ingest(hist(100, 60));
    bf.restart();
    await bf.ingest(hist(101, 61)); // left over from the old stream
    await bf.ingest(end(1));
    expect(acks).toEqual([]);
    expect(bf.active).toBe(true);
    await bf.ingest({ kind: 'metadata', meta: 1 });
    await bf.ingest(hist(100, 60));
    await bf.ingest(hist(101, 61));
    await bf.ingest(end(2));
    expect(acks).toEqual([2]);
    expect(saved).toHaveLength(1);
    expect(bf.records).toBe(2);
  });

  test('never acks when persistence fails', async () => {
    const acks: number[] = [];
    const bf = new Backfiller({
      persist: async () => {
        throw new Error('disk full');
      },
      ack: async (d) => {
        acks.push(d[0]);
      },
    });
    bf.begin();
    await bf.ingest(hist(100, 60));
    await expect(bf.ingest(end(1))).rejects.toThrow('disk full');
    expect(acks).toEqual([]);
  });

  test('toBatch drops startup hr=0', () => {
    expect(toBatch([hist(1, 0), hist(2, 70)]).hr).toEqual([{ ts: T0 + 2, bpm: 70 }]);
  });
});

// ── Real strap traffic (WHOOP 4.0, firmware 41.17.4.0, RTC reset after a dead battery) ──

describe('real strap: reset clock', () => {
  const clockResp = fromHex('aa140003240c0b0301c64ce101d84600000000007ffe476e');

  test('GET_CLOCK [0] response decodes the raw (1971) strap clock', () => {
    const p = parseFrame(clockResp);
    expect(p?.kind).toBe('response');
    if (p?.kind !== 'response') return;
    expect(p.cmd).toBe(Cmd.GET_CLOCK);
    expect(p.clock).toBe(31542470);
  });

  test('records stamped by a reset clock are re-dated with the measured skew', () => {
    const skew = 1796747814 - 31542470;
    expect(fixTs(31542470, skew)).toBe(1796747814);
    expect(fixTs(1796747814, skew)).toBe(1796747814); // plausible stamps are left alone
    expect(fixTs(31542470, null)).toBeNull();
    const b = toBatch([{ kind: 'historical', version: 24, unix: 31542470, hr: 61, rr: [980] }], skew);
    expect(b.hr).toEqual([{ ts: 1796747814, bpm: 61 }]);
    expect(b.rr).toEqual([{ ts: 1796747814, ms: 980 }]);
  });

  test('no ack while a reset-clock chunk cannot be dated', async () => {
    const acks: number[][] = [];
    const bf = new Backfiller({ persist: async () => {}, ack: async (d) => void acks.push(d) });
    bf.begin();
    await bf.ingest({ kind: 'historical', version: 24, unix: 31542470, hr: 61, rr: [] });
    const end: Parsed = { kind: 'metadata', meta: 2, endData: [1, 2, 3, 4, 5, 6, 7, 8] };
    await expect(bf.ingest(end)).rejects.toThrow();
    expect(acks).toHaveLength(0);
    bf.skew = 1796747814 - 31542470;
    await bf.ingest({ kind: 'historical', version: 24, unix: 31542470, hr: 61, rr: [] });
    await bf.ingest(end);
    expect(acks).toHaveLength(1);
    expect(MIN_PLAUSIBLE_TS).toBeGreaterThan(31542470);
  });
});
