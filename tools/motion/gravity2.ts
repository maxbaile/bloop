// Compare the strap's second accelerometer triplet (gravity2) with the primary gravity vector.
// Usage: bun tools/motion/gravity2.ts <db-path> <label-file>
// Label file lines: `HH:MM-HH:MM label YYYY-MM-DD` (local time).
import { Database } from 'bun:sqlite';
import { readFileSync } from 'fs';

type V = [number, number, number];
type Row = { ts: number; x: number; y: number; z: number };
const [dbPath, labelPath] = process.argv.slice(2);
if (!dbPath || !labelPath) {
  console.error('usage: bun gravity2.ts <db-path> <label-file>');
  process.exit(1);
}

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const sd = (v: number[]) => { const m = mean(v); return Math.sqrt(mean(v.map((x) => (x - m) ** 2))); };
const p90 = (v: number[]) => v.slice().sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * 0.9))];
const norm = (a: V) => Math.hypot(a[0], a[1], a[2]);
const f = (x: number) => (Number.isFinite(x) ? x.toFixed(3) : '  n/a');
const corr = (a: number[], b: number[]) => {
  const ma = mean(a), mb = mean(b);
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < a.length; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  return sab / Math.sqrt(saa * sbb);
};

const db = new Database(dbPath, { readonly: true });
const has = (t: string) => !!db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
if (!has('gravity2')) { console.log('gravity2 table is MISSING (app not on migration 7?)'); process.exit(0); }
const n2 = (db.query('SELECT COUNT(*) AS n FROM gravity2').get() as { n: number }).n;
if (n2 === 0) { console.log('gravity2 table is EMPTY: no history synced since the update.'); process.exit(0); }

const load = (t: string, a: number, b: number) =>
  db.query(`SELECT ts, x, y, z FROM ${t} WHERE ts >= ? AND ts < ? ORDER BY ts`).all(a, b) as Row[];
const toMap = (rows: Row[]) => new Map(rows.map((r) => [r.ts, [r.x, r.y, r.z] as V]));

// Overall stats over every second that has both.
const bounds = db.query('SELECT MIN(ts) AS a, MAX(ts) AS b FROM gravity2').get() as { a: number; b: number };
const all2 = toMap(load('gravity2', bounds.a, bounds.b + 1));
const all1 = toMap(load('gravity', bounds.a, bounds.b + 1));
const both: [V, V][] = [];
for (const [t, g2] of all2) { const g1 = all1.get(t); if (g1) both.push([g1, g2]); }
console.log(`gravity2 rows ${n2}, range ${new Date(bounds.a * 1000).toISOString()} .. ${new Date(bounds.b * 1000).toISOString()}`);
console.log(`coverage: ${both.length} s with both gravity and gravity2 (${((both.length / all2.size) * 100).toFixed(1)} % of gravity2)`);
if (both.length > 2) {
  // Incremental: spreading ~1 M samples into Math.max overflows the argument limit.
  let maxDiff = 0;
  for (const [a, b] of both) maxDiff = Math.max(maxDiff, Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
  console.log(`identical copy of gravity: ${maxDiff < 1e-4 ? 'YES' : 'no'} (max abs diff ${maxDiff.toExponential(2)})`);
  console.log('correlation per axis (x y z): ' + [0, 1, 2].map((k) => f(corr(both.map((p) => p[0][k]), both.map((p) => p[1][k])))).join('  '));
}

// Labelled windows.
const labels = readFileSync(labelPath, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
for (const line of labels) {
  const m = line.match(/^(\d\d):(\d\d)-(\d\d):(\d\d)\s+(\S+)\s+(\d{4})-(\d\d)-(\d\d)$/);
  if (!m) { console.log(`\nskip unparsable label line: ${line}`); continue; }
  const [, h1, m1, h2, m2, label, Y, M, D] = m;
  const day = (h: string, mi: string) => Math.floor(new Date(+Y, +M - 1, +D, +h, +mi).getTime() / 1000);
  const a = day(h1, m1);
  let b = day(h2, m2);
  if (b <= a) b += 86400;
  const w1 = toMap(load('gravity', a, b)), w2 = toMap(load('gravity2', a, b));
  const secs: { min: number; n2: number; n1: number; d: number; dg2: number; dg1: number }[] = [];
  for (let t = a + 1; t < b; t++) {
    const g2 = w2.get(t), g1 = w1.get(t), p2 = w2.get(t - 1), p1 = w1.get(t - 1);
    if (!g2 || !g1 || !p2 || !p1) continue;
    secs.push({
      min: Math.floor((t - a) / 60), n2: norm(g2), n1: norm(g1),
      d: Math.hypot(g2[0] - g1[0], g2[1] - g1[1], g2[2] - g1[2]),
      dg2: Math.hypot(g2[0] - p2[0], g2[1] - p2[1], g2[2] - p2[2]),
      dg1: Math.hypot(g1[0] - p1[0], g1[1] - p1[1], g1[2] - p1[2]),
    });
  }
  console.log(`\n== ${label} ${h1}:${m1}-${h2}:${m2} ${Y}-${M}-${D}: ${secs.length} s with both (${w2.size} gravity2, ${w1.size} gravity)`);
  if (secs.length < 10) { console.log('  too little data'); continue; }
  const cols: [string, (s: (typeof secs)[number]) => number][] = [
    ['|g2|', (s) => s.n2], ['|g|', (s) => s.n1], ['|g2-g|', (s) => s.d], ['d(g2)/s', (s) => s.dg2], ['d(g)/s', (s) => s.dg1],
  ];
  console.log('  per-second        mean     sd    p90');
  for (const [name, fn] of cols) { const v = secs.map(fn); console.log(`  ${name.padEnd(12)} ${f(mean(v))} ${f(sd(v))} ${f(p90(v))}`); }
  // Per-minute means of |g2-g| and d(g2)/s, then stats across minutes.
  const mins = new Map<number, typeof secs>();
  for (const s of secs) mins.set(s.min, [...(mins.get(s.min) ?? []), s]);
  const perMin = (fn: (s: (typeof secs)[number]) => number) => [...mins.values()].filter((g) => g.length >= 30).map((g) => mean(g.map(fn)));
  console.log('  per-minute mean   mean     sd    p90');
  for (const [name, fn] of cols.slice(2)) { const v = perMin(fn); if (v.length) console.log(`  ${name.padEnd(12)} ${f(mean(v))} ${f(sd(v))} ${f(p90(v))}`); }
  // SD of |g2| over 10 s windows.
  const win: number[] = [];
  for (let i = 0; i + 10 <= secs.length; i += 10) win.push(sd(secs.slice(i, i + 10).map((s) => s.n2)));
  if (win.length) console.log(`  SD(|g2|) over 10 s windows: mean ${f(mean(win))}  sd ${f(sd(win))}  p90 ${f(p90(win))}`);
}
