// Score the repo's real detectSleep pipeline against PSG labels (sleep-accel).
// Usage: bun tools/psg/eval.ts <pre-dir> [folds-dir]
// With folds (train.py --folds), each person is scored by the model fitted without them. Prints totals only.
import { existsSync, readdirSync, readFileSync } from 'fs';
import { STAGE_MODEL } from '../../src/lib/analytics/sleep-model';
const [dir, folds] = process.argv.slice(2);
const shipped = { ...STAGE_MODEL };
const { detectSleep } = await import('../../src/lib/analytics/sleep');
const BASE = 1_700_000_000 - (1_700_000_000 % 86400) - 3600; // 23:00 UTC
const CLS = ['wake', 'light', 'deep', 'rem'] as const;
const map = (l: number) => (l === 0 ? 0 : l === 1 || l === 2 ? 1 : l === 3 || l === 4 ? 2 : l === 5 ? 3 : -1);
const conf = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
const per: number[] = [];
for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
  const d = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
  const fold = `${folds}/${d.id}.json`;
  Object.assign(STAGE_MODEL, folds && existsSync(fold) ? JSON.parse(readFileSync(fold, 'utf8')) : shipped);
  const hr = d.hr.map(([t, b]: number[]) => ({ ts: BASE + t, bpm: b }));
  const grav = d.grav.map(([t, x, y, z]: number[]) => ({ ts: BASE + t, x, y, z }));
  const end = d.labels[d.labels.length - 1][0] + 30;
  const sessions = detectSleep(BASE - 600, BASE + end + 600, hr, [], grav);
  const segs = sessions.flatMap((s: any) => s.stages);
  const c = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
  for (const [t, l] of d.labels) {
    const truth = map(l);
    if (truth < 0) continue;
    const ts = BASE + t + 15;
    const seg = segs.find((g: any) => ts >= g.start && ts < g.end);
    const pred = seg ? CLS.indexOf(seg.stage) : 0;
    c[truth][pred]++;
    conf[truth][pred]++;
  }
  per.push(kappa(c));
}
function acc(c: number[][]) { let s = 0, n = 0; c.forEach((r, i) => r.forEach((v, j) => { n += v; if (i === j) s += v; })); return s / n; }
function kappa(c: number[][]) {
  const n = c.flat().reduce((a, b) => a + b, 0); const po = acc(c);
  let pe = 0; for (let k = 0; k < 4; k++) pe += (c[k].reduce((a, b) => a + b, 0) / n) * (c.reduce((a, r) => a + r[k], 0) / n);
  return (po - pe) / (1 - pe);
}
const n = conf.flat().reduce((a, b) => a + b, 0);
per.sort((a, b) => a - b);
console.log(`${per.length} nights, κ per night: median ${per[per.length >> 1].toFixed(2)}, worst ${per[0].toFixed(2)}, best ${per[per.length - 1].toFixed(2)}`);
console.log(`ALL acc ${(acc(conf) * 100).toFixed(1)}%  κ ${kappa(conf).toFixed(3)}`);
console.log('truth\\pred  ' + CLS.map((c) => c.padStart(6)).join(''));
conf.forEach((r, i) => console.log(CLS[i].padEnd(10) + r.map((v) => String(v).padStart(6)).join('') + `   recall ${(r[i] / r.reduce((a, b) => a + b, 0) * 100).toFixed(0)}%  precision ${(r[i] / conf.reduce((a, q) => a + q[i], 0) * 100).toFixed(0)}%`));
CLS.forEach((c, k) => console.log(`${c}: truth ${(conf[k].reduce((a, b) => a + b, 0) / n * 100).toFixed(0)}%  pred ${(conf.reduce((a, r) => a + r[k], 0) / n * 100).toFixed(0)}%`));
