// Sleep-stage model bench: per-night normalized features, Gaussian emissions, night-position prior,
// HMM (Viterbi) with class-bias calibration. Evaluated leave-one-subject-out against PSG.
// Usage: bun tools/psg/proto.ts <pre-dir>      (DUMP=1 also prints the constants fitted on all nights)
import { readdirSync, readFileSync } from 'fs';
const dir = process.argv[2];
const { detectSleep } = await import('../../src/lib/analytics/sleep');
const BASE = 1_700_000_000 - (1_700_000_000 % 86400) - 3600;
const map = (l: number) => (l === 0 ? 0 : l === 1 || l === 2 ? 1 : l === 3 || l === 4 ? 2 : l === 5 ? 3 : -1);
const K = 4, NB = 5; // classes, night-position bins

type Night = { id: string; feats: number[][]; pos: number[]; truth: number[]; outside: number[] };
const nights: Night[] = [];
const roll = (x: number[], i: number, h: number, f: (v: number[]) => number) => {
  const v: number[] = []; for (let j = Math.max(0, i - h); j <= Math.min(x.length - 1, i + h); j++) if (!Number.isNaN(x[j])) v.push(x[j]);
  return v.length ? f(v) : NaN;
};
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const sd = (v: number[]) => { const m = mean(v); return Math.sqrt(mean(v.map((x) => (x - m) ** 2))); };
for (const f of readdirSync(dir)) {
  const d = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
  const hrS = d.hr.map(([t, b]: number[]) => ({ ts: BASE + t, bpm: b }));
  const grav = d.grav.map(([t, x, y, z]: number[]) => ({ ts: BASE + t, x, y, z }));
  const end = d.labels[d.labels.length - 1][0] + 30;
  const ses = detectSleep(BASE - 600, BASE + end + 600, hrS, [], grav);
  const inSes = (ts: number) => ses.some((s: any) => ts >= s.start && ts < s.end);
  const n = d.labels.length;
  const hrE = new Array(n).fill(NaN), mvE = new Array(n).fill(NaN);
  const hrMap = new Map<number, number>(d.hr.map(([t, b]: number[]) => [t, b]));
  const gMap = new Map<number, number[]>(d.grav.map(([t, ...g]: number[]) => [t, g]));
  for (let i = 0; i < n; i++) {
    const t0 = d.labels[i][0]; const hs: number[] = []; let mv = 0, mn = 0;
    for (let t = t0; t < t0 + 30; t++) {
      const h = hrMap.get(t); if (h) hs.push(h);
      const a = gMap.get(t - 1), b = gMap.get(t); if (a && b) { mv += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]); mn++; }
    }
    if (hs.length) hrE[i] = mean(hs); if (mn >= 10) mvE[i] = mv / mn;
  }
  // Session-relative position and normalization over in-session epochs.
  const idx = [...Array(n).keys()].filter((i) => inSes(BASE + d.labels[i][0] + 15));
  if (idx.length < 60) continue;
  const hr5 = hrE.map((_, i) => roll(hrE, i, 5, mean));
  const hrSd = hrE.map((_, i) => roll(hrE, i, 10, sd));
  const mv5 = mvE.map((_, i) => roll(mvE, i, 2, mean));
  const inV = (x: number[]) => idx.map((i) => x[i]).filter((v) => !Number.isNaN(v));
  const m1 = mean(inV(hr5)), s1 = sd(inV(hr5)) || 1;
  const lsd = hrSd.map((v) => Math.log(v + 0.3)); const m2 = mean(inV(lsd)), s2 = sd(inV(lsd)) || 1;
  const first = idx[0], last = idx[idx.length - 1];
  const loc = hr5.map((_, i) => roll(hr5, i, 60, (v) => v.slice().sort((a, b) => a - b)[v.length >> 1]));
  const feats: number[][] = [], pos: number[] = [], truth: number[] = [], outside: number[] = [];
  for (let i = 0; i < n; i++) {
    const base = [(hr5[i] - m1) / s1, (lsd[i] - m2) / s2, Math.log((mv5[i] || 0) + 0.002)];
    feats.push([...base, (hr5[i] - loc[i]) / s1]);
    pos.push(Math.min(NB - 1, Math.max(0, Math.floor(((i - first) / Math.max(1, last - first)) * NB))));
    truth.push(map(d.labels[i][1]));
    outside.push(inSes(BASE + d.labels[i][0] + 15) ? 0 : 1);
  }
  nights.push({ id: d.id, feats, pos, truth, outside });
}

type Model = { mu: number[][]; va: number[][]; prior: number[][]; trans: number[][]; bias?: number[] };
function fit(train: Night[]): Model {
  const F = nights[0].feats[0].length; const sum = Array.from({ length: K }, () => new Array(F).fill(0)), sq = Array.from({ length: K }, () => new Array(F).fill(0)), cnt = Array.from({ length: K }, () => new Array(F).fill(0));
  const prior = Array.from({ length: NB }, () => new Array(K).fill(1)), trans = Array.from({ length: K }, () => new Array(K).fill(1));
  for (const nt of train) for (let i = 0; i < nt.truth.length; i++) {
    const c = nt.truth[i]; if (c < 0 || nt.outside[i]) continue;
    prior[nt.pos[i]][c]++;
    nt.feats[i].forEach((v, j) => { if (!Number.isNaN(v)) { sum[c][j] += v; sq[c][j] += v * v; cnt[c][j]++; } });
    const c2 = nt.truth[i + 1]; if (c2 >= 0 && i + 1 < nt.truth.length) trans[c][c2]++;
  }
  const mu = sum.map((r, c) => r.map((s, j) => s / cnt[c][j]));
  const va = sq.map((r, c) => r.map((s, j) => Math.max(0.05, s / cnt[c][j] - mu[c][j] ** 2)));
  return { mu, va, prior: prior.map((r) => r.map((v) => v / r.reduce((a, b) => a + b, 0))), trans: trans.map((r) => r.map((v) => v / r.reduce((a, b) => a + b, 0))) };
}
function predict(m: Model, nt: Night, useHmm = true): number[] {
  const n = nt.truth.length;
  const ll = nt.feats.map((f, i) => [...Array(K).keys()].map((c) => {
    let s = Math.log(m.prior[nt.pos[i]][c]) + (m.bias?.[c] ?? 0);
    f.forEach((v, j) => { if (!Number.isNaN(v)) s += -0.5 * Math.log(m.va[c][j]) - ((v - m.mu[c][j]) ** 2) / (2 * m.va[c][j]); });
    return s;
  }));
  if (!useHmm) return ll.map((r, i) => (nt.outside[i] ? 0 : r.indexOf(Math.max(...r))));
  const lt = m.trans.map((r) => r.map(Math.log));
  const dp = [ll[0].slice()], bp: number[][] = [[0, 0, 0, 0]];
  for (let i = 1; i < n; i++) {
    const row: number[] = [], b: number[] = [];
    for (let c = 0; c < K; c++) { let best = -Infinity, arg = 0; for (let p = 0; p < K; p++) { const v = dp[i - 1][p] + lt[p][c]; if (v > best) { best = v; arg = p; } } row.push(best + ll[i][c]); b.push(arg); }
    dp.push(row); bp.push(b);
  }
  const path = new Array(n); path[n - 1] = dp[n - 1].indexOf(Math.max(...dp[n - 1]));
  for (let i = n - 1; i > 0; i--) path[i - 1] = bp[i][path[i]];
  return path.map((c, i) => (nt.outside[i] ? 0 : c));
}
function calibrate(m: Model, train: Night[]): Model {
  m.bias = [0, 0, 0, 0];
  const truth = [0, 0, 0, 0];
  for (const nt of train) nt.truth.forEach((t, i) => { if (t >= 0 && !nt.outside[i]) truth[t]++; });
  for (let it = 0; it < 8; it++) {
    const pred = [0, 0, 0, 0];
    for (const nt of train) { const p = predict(m, nt, true); nt.truth.forEach((t, i) => { if (t >= 0 && !nt.outside[i]) pred[p[i]]++; }); }
    m.bias = m.bias.map((b, c) => b + 0.5 * Math.log((truth[c] + 1) / (pred[c] + 1)));
  }
  return m;
}
function score(useHmm: boolean) {
  const conf = Array.from({ length: K }, () => new Array(K).fill(0));
  for (const nt of nights) {
    const m = calibrate(fit(nights.filter((x) => x !== nt)), nights.filter((x) => x !== nt));
    const p = predict(m, nt, useHmm);
    nt.truth.forEach((t, i) => { if (t >= 0) conf[t][p[i]]++; });
  }
  const n = conf.flat().reduce((a, b) => a + b, 0); const po = conf.reduce((a, r, i) => a + r[i], 0) / n;
  let pe = 0; for (let k = 0; k < K; k++) pe += (conf[k].reduce((a, b) => a + b, 0) / n) * (conf.reduce((a, r) => a + r[k], 0) / n);
  const names = ['wake', 'light', 'deep', 'rem'];
  console.log(`${useHmm ? 'HMM ' : 'NB  '} acc ${(po * 100).toFixed(1)}%  κ ${((po - pe) / (1 - pe)).toFixed(3)}  ` + names.map((c, k) => `${c} rec ${(conf[k][k] / conf[k].reduce((a, b) => a + b, 0) * 100).toFixed(0)}% pred ${(conf.reduce((a, r) => a + r[k], 0) / n * 100).toFixed(0)}%`).join(' | '));
}
console.log('nights', nights.length);
score(false); score(true);
if (process.env.DUMP) {
  const m = calibrate(fit(nights), nights);
  const r = (x: number) => Math.round(x * 1000) / 1000;
  console.log(JSON.stringify({ bias: m.bias?.map(r), mu: m.mu.map((a) => a.map(r)), va: m.va.map((a) => a.map(r)), prior: m.prior.map((a) => a.map(r)), trans: m.trans.map((a) => a.map((x) => Math.round(x * 10000) / 10000)) }));
}
