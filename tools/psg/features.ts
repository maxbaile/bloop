// Dump what the app's own code sees on each labelled night (detected sleep, stage features) for train.py.
// Usage: bun tools/psg/features.ts <pre-dir> <out.json>
import { readdirSync, readFileSync, writeFileSync } from 'fs';
import { buildEpochs, detectSleep, stageFeatures } from '../../src/lib/analytics/sleep';

const [dir, out] = process.argv.slice(2);
const BASE = 1_700_000_000 - (1_700_000_000 % 86400) - 3600; // 23:00 UTC
const CLASS: Record<number, number> = { 0: 0, 1: 1, 2: 1, 3: 2, 4: 2, 5: 3 }; // wake, light, deep, REM
const SHORT = [20, 25, 30, 40, 50, 60, 75, 90, 105, 120, 150, 175]; // min
/** Copies of each night with another sensor's accelerometer: more or less noise (g) and gain. */
const COPIES = 2;
const MAX_NOISE = 0.003;
const MAX_GAIN = 1.7;
let seed = 1;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const gauss = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());

type Sleep = {
  id: string;
  /** night: as detected; nap: cut from sleep onset, up to an hour; piece: any other cut. */
  kind: 'night' | 'nap' | 'piece';
  /** From an altered copy: for training, never for calibration. */
  altered: boolean;
  x: (number | null)[][];
  y: number[];
};
const sleeps: Sleep[] = [];
for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
  const d = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
  const hr = d.hr.map(([t, bpm]: number[]) => ({ ts: BASE + t, bpm }));
  const clean = d.grav.map(([t, x, y, z]: number[]) => ({ ts: BASE + t, x, y, z }));
  const label = new Map<number, number>(d.labels.map(([t, l]: number[]) => [t / 30, CLASS[l] ?? -1]));
  const end = d.labels[d.labels.length - 1][0] + 30;
  const found = detectSleep(BASE - 600, BASE + end + 600, hr, [], clean);
  for (let copy = 0; copy <= COPIES; copy++) {
    const noise = copy ? MAX_NOISE * random() : 0;
    const gain = copy ? Math.exp((2 * random() - 1) * Math.log(MAX_GAIN)) : 1;
    const alter = (v: number) => gain * v + noise * gauss();
    const grav = copy ? clean.map((g: (typeof clean)[0]) => ({ ts: g.ts, x: alter(g.x), y: alter(g.y), z: alter(g.z) })) : clean;
    for (const s of found) {
      const ep = buildEpochs(s.start, s.end, hr, grav);
      const add = (part: typeof ep, kind: Sleep['kind']) =>
        sleeps.push({
          id: d.id,
          kind,
          altered: copy > 0,
          x: stageFeatures(part).map((r) => r.map((v) => (Number.isNaN(v) ? null : +v.toFixed(5)))),
          y: part.map((e) => label.get(Math.floor((e.ts - BASE + 15) / 30)) ?? -1),
        });
      add(ep, 'night');
      // Features are relative to the sleep they belong to, so a nap looks different from a piece of night:
      // short sleeps cut out of the night teach the model naps, which the dataset doesn't have.
      for (let k = 0; k < SHORT.length; k++) {
        const n = SHORT[k] * 2;
        if (ep.length < n) continue;
        add(ep.slice(0, n), SHORT[k] <= 60 ? 'nap' : 'piece');
        const at = Math.floor(random() * (ep.length - n));
        if (k % 2) add(ep.slice(at, at + n), 'piece');
      }
    }
  }
}
writeFileSync(out, JSON.stringify(sleeps));
const count = (kind: Sleep['kind']) => sleeps.filter((s) => s.kind === kind && !s.altered).length;
console.log(`${count('night')} sleeps, ${count('nap')} naps and ${count('piece')} pieces cut out of them, ${COPIES} altered copies of each; ${new Set(sleeps.map((s) => s.id)).size} people`);
