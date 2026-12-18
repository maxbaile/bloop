// Dump what the app's own code sees on each labelled night (detected sleep, stage features) for train.py.
// Usage: bun tools/psg/features.ts <pre-dir> <out.json>
import { readdirSync, readFileSync, writeFileSync } from 'fs';
import { buildEpochs, detectSleep, stageFeatures } from '../../src/lib/analytics/sleep';

const [dir, out] = process.argv.slice(2);
const BASE = 1_700_000_000 - (1_700_000_000 % 86400) - 3600; // 23:00 UTC
const CLASS: Record<number, number> = { 0: 0, 1: 1, 2: 1, 3: 2, 4: 2, 5: 3 }; // wake, light, deep, REM
const SHORT = [20, 25, 30, 40, 50, 60, 75, 90, 105, 120, 150, 175]; // min
let seed = 1;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const nights: { id: string; short: boolean; x: (number | null)[][]; y: number[] }[] = [];
for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
  const d = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
  const hr = d.hr.map(([t, bpm]: number[]) => ({ ts: BASE + t, bpm }));
  const grav = d.grav.map(([t, x, y, z]: number[]) => ({ ts: BASE + t, x, y, z }));
  const label = new Map<number, number>(d.labels.map(([t, l]: number[]) => [t / 30, CLASS[l] ?? -1]));
  const end = d.labels[d.labels.length - 1][0] + 30;
  for (const s of detectSleep(BASE - 600, BASE + end + 600, hr, [], grav)) {
    const ep = buildEpochs(s.start, s.end, hr, grav);
    const add = (part: typeof ep, short: boolean) =>
      nights.push({
        id: d.id,
        short,
        x: stageFeatures(part).map((r) => r.map((v) => (Number.isNaN(v) ? null : +v.toFixed(5)))),
        y: part.map((e) => label.get(Math.floor((e.ts - BASE + 15) / 30)) ?? -1),
      });
    add(ep, false);
    // Features are relative to the sleep they belong to, so a nap looks different from a piece of night:
    // short sleeps cut out of the night teach the model naps, which the dataset doesn't have.
    for (let k = 0; k < SHORT.length; k++) {
      const n = SHORT[k] * 2;
      if (ep.length < n) continue;
      const at = k % 2 ? Math.floor(random() * (ep.length - n)) : 0; // half of them start at sleep onset
      add(ep.slice(at, at + n), true);
    }
  }
}
writeFileSync(out, JSON.stringify(nights));
console.log(`${nights.length} sleeps (${nights.filter((n) => n.short).length} short ones cut out) of ${new Set(nights.map((n) => n.id)).size} people`);
