/// <reference types="bun" />
/**
 * Decode a capture.jsonl (from tools/capture.py) with Bloop's TypeScript protocol layer and
 * print a summary, to validate the decoder on real strap traffic.
 *
 *   bun tools/decode-capture.ts capture.jsonl
 */
import { fromHex } from '../src/lib/protocol/bytes';
import { cmdName } from '../src/lib/protocol/commands';
import { Reassembler, verifyFrame } from '../src/lib/protocol/framing';
import { parseStandardHR } from '../src/lib/protocol/heart-rate';
import { parseFrame } from '../src/lib/protocol/parse';

const path = process.argv[2] ?? 'capture.jsonl';
const lines = (await Bun.file(path).text()).trim().split('\n').map((l) => JSON.parse(l) as { t: number; ch: string; hex: string });

const reasm = new Reassembler();
const counts: Record<string, number> = {};
let bad = 0;
const hist: { unix: number; hr: number; rr: number[]; v: number; g?: number[] }[] = [];
const liveHr: number[] = [];

for (const l of lines) {
  const bytes = fromHex(l.hex);
  if (l.ch === 'hr') {
    const m = parseStandardHR(bytes);
    if (m) liveHr.push(m.hr);
    continue;
  }
  if (l.ch === 'battery') {
    console.log(`battery 0x2A19: ${bytes[0]} %`);
    continue;
  }
  for (const f of reasm.feed(bytes)) {
    const p = parseFrame(f);
    if (!p) {
      bad++;
      console.log('BAD CRC', JSON.stringify(verifyFrame(f)), Buffer.from(f).toString('hex').slice(0, 80));
      continue;
    }
    const key = p.kind === 'other' ? `other(${p.type})` : p.kind;
    counts[key] = (counts[key] ?? 0) + 1;
    if (p.kind === 'response') console.log(`response ${cmdName(p.cmd)}`, JSON.stringify(p));
    if (p.kind === 'metadata') console.log('metadata', JSON.stringify(p));
    if (p.kind === 'event') console.log('event', JSON.stringify(p));
    if (p.kind === 'historical') hist.push({ unix: p.unix, hr: p.hr, rr: p.rr, v: p.version, g: p.gravity });
  }
}

console.log('\nframe counts', counts, 'bad', bad);
if (liveHr.length) console.log(`live 0x2A37 HR: n=${liveHr.length} min=${Math.min(...liveHr)} max=${Math.max(...liveHr)}`);
if (hist.length) {
  const versions = [...new Set(hist.map((h) => h.v))];
  console.log(`historical records: ${hist.length}, versions ${versions.join(',')}`);
  console.log(`  time ${new Date(hist[0].unix * 1000).toISOString()} → ${new Date(hist[hist.length - 1].unix * 1000).toISOString()}`);
  console.log(`  HR ${Math.min(...hist.map((h) => h.hr))}–${Math.max(...hist.map((h) => h.hr))} bpm, RR samples ${hist.reduce((s, h) => s + h.rr.length, 0)}`);
  const g = hist.find((h) => h.g)?.g;
  if (g) console.log(`  gravity sample ${g.map((x) => x.toFixed(3)).join(', ')} |g|=${Math.hypot(...g).toFixed(3)}`);
  for (const h of hist.slice(0, 5)) console.log('  ', JSON.stringify(h));
}
