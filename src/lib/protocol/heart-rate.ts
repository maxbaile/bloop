/**
 * BLE-standard Heart Rate Measurement (0x2A37). Works even before bonding and is the most
 * reliable live source of HR + R-R on the strap.
 */
export function parseStandardHR(data: Uint8Array): { hr: number; rr: number[] } | null {
  if (data.length === 0) return null;
  const flags = data[0];
  let i = 1;
  let hr: number;
  if (flags & 0x01) {
    if (i + 1 >= data.length) return null;
    hr = data[i] | (data[i + 1] << 8);
    i += 2;
  } else {
    if (i >= data.length) return null;
    hr = data[i];
    i += 1;
  }
  if (flags & 0x08) i += 2; // Energy Expended present: skip
  const rr: number[] = [];
  if (flags & 0x10) {
    for (; i + 1 < data.length; i += 2) {
      const raw = data[i] | (data[i + 1] << 8);
      rr.push(Math.round((raw / 1024) * 1000)); // 1/1024 s → ms
    }
  }
  return { hr, rr };
}
