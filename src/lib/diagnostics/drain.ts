/** Battery drain from sparse level samples (pure). */
import type { MetricPoint } from '@/lib/db/database';

export type Drain = {
  /** Percent per hour (positive = discharging). */
  perHour: number;
  /** Hours covered by the discharge segment used. */
  spanH: number;
};

/**
 * Drain over the most recent uninterrupted discharge: walk back from the newest sample until a
 * charge (flag or a level rise of more than 1 %), then least-squares slope. Needs ≥ 45 min and
 * ≥ 3 samples, and at least 1 % lost, else null (too little to say anything honest).
 */
export function drainRate(level: MetricPoint[], charging: MetricPoint[], now: number, windowS = 86_400): Drain | null {
  const chg = new Map(charging.map((c) => [c.ts, c.value]));
  const pts = level.filter((p) => p.ts >= now - windowS && p.ts <= now).sort((a, b) => a.ts - b.ts);
  const seg: MetricPoint[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    if (chg.get(p.ts) === 1) break;
    if (seg.length && p.value < seg[seg.length - 1].value - 1) break; // older is lower: a charge in between
    seg.push(p);
  }
  if (seg.length < 3) return null;
  const spanS = seg[0].ts - seg[seg.length - 1].ts;
  if (spanS < 45 * 60) return null;
  if (seg[seg.length - 1].value - seg[0].value < 1) return { perHour: 0, spanH: spanS / 3600 };
  const n = seg.length;
  const mx = seg.reduce((a, p) => a + p.ts, 0) / n;
  const my = seg.reduce((a, p) => a + p.value, 0) / n;
  let num = 0;
  let den = 0;
  for (const p of seg) {
    num += (p.ts - mx) * (p.value - my);
    den += (p.ts - mx) ** 2;
  }
  const slope = den ? num / den : 0; // % per second
  return { perHour: Math.max(0, -slope * 3600), spanH: spanS / 3600 };
}

/** Hours left at this drain, or null. */
export const hoursLeft = (level: number | null, d: Drain | null): number | null =>
  level === null || !d || d.perHour < 0.05 ? null : level / d.perHour;
