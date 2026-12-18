// Score the app's whole sleep pipeline (detectSleep) against laboratory stages.
// Usage: bun tools/psg/eval.ts <pre-dir> [folds-dir]
// With folds (train.py --folds), each person is scored by the models fitted without them, one per random start.
// Prints totals only. Epochs without any recording are left out.
import { existsSync, readdirSync, readFileSync } from 'fs';
import { buildEpochs, detectSleep, stageEpochs } from '../../src/lib/analytics/sleep';
import { STAGE_MODEL } from '../../src/lib/analytics/sleep-model';

const [dir, folds] = process.argv.slice(2);
const shipped = { ...STAGE_MODEL };
const BASE = 1_700_000_000 - (1_700_000_000 % 86400) - 3600; // 23:00 UTC
const NAMES = ['wake', 'light', 'deep', 'rem'];
const CLASS: Record<number, number> = { 0: 0, 1: 1, 2: 1, 3: 2, 4: 2, 5: 3 };
let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const gauss = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());

type Table = number[][]; // [true stage][found stage] → epochs
const table = (): Table => NAMES.map(() => [0, 0, 0, 0]);
const total = (v: number[]) => v.reduce((a, b) => a + b, 0);
const average = (v: number[]) => total(v) / v.length;
const row = (c: Table, k: number) => total(c[k]);
const col = (c: Table, k: number) => total(c.map((r) => r[k]));
const add = (into: Table, c: Table) => c.forEach((r, i) => r.forEach((v, j) => (into[i][j] += v)));
const agreement = (c: Table) => total(c.map((r, i) => r[i])) / total(c.flat());
function kappa(c: Table) {
  const n = total(c.flat());
  const chance = total(NAMES.map((_, k) => (row(c, k) / n) * (col(c, k) / n)));
  return (agreement(c) - chance) / (1 - chance);
}
const pct = (v: number) => `${Math.round(100 * v)}%`;

const nights = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => {
  const d = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
  const hr = d.hr.map(([t, bpm]: number[]) => ({ ts: BASE + t, bpm }));
  const grav = d.grav.map(([t, x, y, z]: number[]) => ({ ts: BASE + t, x, y, z }));
  const end = d.labels[d.labels.length - 1][0] + 30;
  const truth = new Map<number, number>(d.labels.map(([t, l]: number[]) => [BASE + t, CLASS[l] ?? -1]));
  for (const e of buildEpochs(BASE, BASE + end, hr, grav)) if (!e.hasData) truth.delete(e.ts);
  return { id: String(d.id), hr, grav, end, truth };
});
const starts = folds ? readdirSync(folds).filter((s) => existsSync(`${folds}/${s}`)).sort() : ['shipped'];
const use = (start: string, id: string) => {
  const file = `${folds}/${start}/${id}.json`;
  Object.assign(STAGE_MODEL, folds && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : shipped);
};

/** One table per night: what the app shows over the whole recording. */
function score(start: string, noise = 0): Table[] {
  return nights.map((n) => {
    use(start, n.id);
    const grav = noise ? n.grav.map((g: any) => ({ ts: g.ts, x: g.x + noise * gauss(), y: g.y + noise * gauss(), z: g.z + noise * gauss() })) : n.grav;
    const found = detectSleep(BASE - 600, BASE + n.end + 600, n.hr, [], grav).flatMap((s) => s.stages);
    const c = table();
    for (const [ts, stage] of n.truth) {
      if (stage < 0) continue;
      const seg = found.find((g) => ts + 15 >= g.start && ts + 15 < g.end);
      c[stage][seg ? NAMES.indexOf(seg.stage) : 0]++;
    }
    return c;
  });
}
const pool = (tables: Table[]) => tables.reduce((sum, c) => (add(sum, c), sum), table());

const runs = starts.map((s) => score(s));
const kappas = runs.map((r) => kappa(pool(r)));
const resampled = Array.from({ length: 2000 }, () => {
  const run = runs[Math.floor(random() * runs.length)];
  return kappa(pool(run.map(() => run[Math.floor(random() * run.length)])));
}).sort((a, b) => a - b);
const all = pool(runs.map(pool));
console.log(`${nights.length} nights, ${starts.length} model(s) per person`);
console.log(`κ ${average(kappas).toFixed(3)} (by random start ${Math.min(...kappas).toFixed(3)}–${Math.max(...kappas).toFixed(3)}; 95 % interval over people ${resampled[50].toFixed(2)}–${resampled[1949].toFixed(2)}), agreement ${pct(agreement(all))}`);
NAMES.forEach((name, k) =>
  console.log(`  ${name.padEnd(5)} true ${pct(row(all, k) / total(all.flat()))} found ${pct(col(all, k) / total(all.flat()))} recall ${pct(all[k][k] / row(all, k))} precision ${pct(all[k][k] / col(all, k))}`),
);
const error = (name: string, minutes: (c: Table, side: (c: Table, k: number) => number) => number) => {
  const d = runs.flat().map((c) => minutes(c, col) - minutes(c, row));
  console.log(`  ${name}: ${average(d.map(Math.abs)).toFixed(0)} min off per night on average (bias ${average(d).toFixed(0)})`);
};
error('asleep', (c, side) => (side(c, 1) + side(c, 2) + side(c, 3)) / 2);
error('deep  ', (c, side) => side(c, 2) / 2);
error('REM   ', (c, side) => side(c, 3) / 2);
for (const noise of [0.001, 0.002]) {
  const c = starts.map((s) => pool(score(s, noise)));
  const sum = pool(c);
  console.log(`with ${noise} g of accelerometer noise: κ ${average(c.map(kappa)).toFixed(3)}, deep found ${pct(col(sum, 2) / total(sum.flat()))}`);
}

// Naps are not in the dataset: the first minutes of each night stand in for them.
for (const minutes of [20, 30, 45, 60, 90]) {
  const c = table();
  let missed = 0;
  let naps = 0;
  for (const s of starts)
    for (const n of nights) {
      use(s, n.id);
      const ts = [...n.truth.keys()].sort((a, b) => a - b);
      const onset = ts.findIndex((_, i) => ts.slice(i, i + 10).filter((t) => n.truth.get(t)! > 0).length >= 8);
      if (onset < 0) continue;
      const ep = buildEpochs(ts[onset], ts[onset] + minutes * 60, n.hr, n.grav);
      const stages = stageEpochs(ep).map((x) => NAMES.indexOf(x));
      ep.forEach((e, i) => (n.truth.get(e.ts) ?? -1) >= 0 && c[n.truth.get(e.ts)!][stages[i]]++);
      naps++;
      if (stages.filter((x) => x === 0).length > ep.length / 2) missed++;
    }
  const of = (k: number, side: (c: Table, k: number) => number) => pct(side(c, k) / total(c.flat()));
  console.log(`first ${minutes} min of sleep: κ ${kappa(c).toFixed(2)}, mostly awake ${pct(missed / naps)}, found/true wake ${of(0, col)}/${of(0, row)} deep ${of(2, col)}/${of(2, row)} REM ${of(3, col)}/${of(3, row)}`);
}
