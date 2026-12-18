// Preprocess sleep-accel (Walch 2019) into 1 Hz HR, 1 Hz gravity and 30 s labels.
import { readdirSync, readFileSync, writeFileSync } from 'fs';
const [src, out] = process.argv.slice(2);
const ids = readdirSync(`${src}/labels`).map((f) => f.split('_')[0]);
for (const id of ids) {
  const lab = readFileSync(`${src}/labels/${id}_labeled_sleep.txt`, 'utf8').trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  const end = lab[lab.length - 1][0] + 30;
  const hrRaw = readFileSync(`${src}/heart_rate/${id}_heartrate.txt`, 'utf8').trim().split('\n').map((l) => l.split(',').map(Number)).filter(([t]) => t >= -600 && t < end + 600)
    .sort((a, b) => a[0] - b[0]).filter((r, i, all) => !i || r[0] > all[i - 1][0]); // some nights repeat readings out of order
  // 1 Hz HR: linear interpolation between readings ≤ 30 s apart (the strap streams 1 Hz).
  const hr: [number, number][] = [];
  for (let i = 1; i < hrRaw.length; i++) {
    const [t0, b0] = hrRaw[i - 1], [t1, b1] = hrRaw[i];
    if (t1 - t0 > 30) continue;
    for (let t = Math.ceil(t0); t < t1; t++) hr.push([t, Math.round(b0 + ((b1 - b0) * (t - t0)) / (t1 - t0))]);
  }
  const sums = new Map<number, [number, number, number, number]>();
  const text = readFileSync(`${src}/motion/${id}_acceleration.txt`, 'utf8');
  let p = 0;
  while (p < text.length) {
    let q = text.indexOf('\n', p); if (q < 0) q = text.length;
    const parts = text.slice(p, q).trim().split(/\s+/);
    p = q + 1;
    if (parts.length < 4) continue;
    const t = Math.floor(+parts[0]);
    if (t < -600 || t >= end + 600) continue;
    const s = sums.get(t) ?? [0, 0, 0, 0];
    s[0] += +parts[1]; s[1] += +parts[2]; s[2] += +parts[3]; s[3]++;
    sums.set(t, s);
  }
  const grav = [...sums.entries()].sort((a, b) => a[0] - b[0]).map(([t, s]) => [t, s[0] / s[3], s[1] / s[3], s[2] / s[3]]);
  writeFileSync(`${out}/${id}.json`, JSON.stringify({ id, labels: lab, hr, grav }));
  console.log(id, 'epochs', lab.length, 'hr', hr.length, 'grav', grav.length);
}
