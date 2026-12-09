/** Little-endian readers over a byte array. Return `undefined` when out of range. */

export function u8(b: Uint8Array, off: number): number | undefined {
  return off >= 0 && off < b.length ? b[off] : undefined;
}

export function u16(b: Uint8Array, off: number): number | undefined {
  return off >= 0 && off + 2 <= b.length ? b[off] | (b[off + 1] << 8) : undefined;
}

export function u32(b: Uint8Array, off: number): number | undefined {
  if (off < 0 || off + 4 > b.length) return undefined;
  // `>>> 0` keeps the result an unsigned 32-bit integer.
  return (b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)) >>> 0;
}

export function f32(b: Uint8Array, off: number): number | undefined {
  if (off < 0 || off + 4 > b.length) return undefined;
  return new DataView(b.buffer, b.byteOffset + off, 4).getFloat32(0, true);
}

export function u32leBytes(v: number): number[] {
  return [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
}

export function hex(b: Uint8Array | number[]): string {
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}

export function fromHex(s: string): Uint8Array {
  const out = new Uint8Array(s.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP = (() => {
  const t = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64.length; i++) t[B64.charCodeAt(i)] = i;
  return t;
})();

export function toBase64(bytes: Uint8Array | number[]): string {
  let out = '';
  const n = bytes.length;
  for (let i = 0; i < n; i += 3) {
    const a = bytes[i];
    const b = i + 1 < n ? bytes[i + 1] : 0;
    const c = i + 2 < n ? bytes[i + 2] : 0;
    const t = (a << 16) | (b << 8) | c;
    out += B64[(t >> 18) & 63] + B64[(t >> 12) & 63];
    out += i + 1 < n ? B64[(t >> 6) & 63] : '=';
    out += i + 2 < n ? B64[t & 63] : '=';
  }
  return out;
}

export function fromBase64(s: string): Uint8Array {
  const clean = s.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64_LOOKUP[clean.charCodeAt(i)];
    const b = B64_LOOKUP[clean.charCodeAt(i + 1)];
    const c = i + 2 < clean.length ? B64_LOOKUP[clean.charCodeAt(i + 2)] : 0;
    const d = i + 3 < clean.length ? B64_LOOKUP[clean.charCodeAt(i + 3)] : 0;
    const t = (a << 18) | (b << 12) | (c << 6) | d;
    if (o < out.length) out[o++] = (t >> 16) & 0xff;
    if (o < out.length) out[o++] = (t >> 8) & 0xff;
    if (o < out.length) out[o++] = t & 0xff;
  }
  return out;
}
