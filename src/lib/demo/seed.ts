/**
 * Build the demo database: simulate 14 days of strap streams and run them through the real
 * analytics engine. Only results + a per-minute HR series are persisted (fast to seed).
 */
import { analyzeDay, type DayHistory } from '@/lib/analytics/engine';
import { window } from '@/lib/analytics/stats';
import { effectiveMaxHr } from '@/lib/analytics/strain';
import type { HRSample, Profile } from '@/lib/analytics/types';
import { dayKey } from '@/lib/dates';
import { insertStreams, kvSet, saveDay, wipe, type DB } from '@/lib/db/database';

import { planDays, simulate } from './simulate';

const DAYS = 14;

function perMinute(hr: HRSample[]): HRSample[] {
  const out: HRSample[] = [];
  let bucket = -1;
  let sum = 0;
  let n = 0;
  for (const s of hr) {
    const b = Math.floor(s.ts / 60);
    if (b !== bucket && n) {
      out.push({ ts: bucket * 60, bpm: Math.round(sum / n) });
      sum = 0;
      n = 0;
    }
    bucket = b;
    sum += s.bpm;
    n++;
  }
  if (n) out.push({ ts: bucket * 60, bpm: Math.round(sum / n) });
  return out;
}

export async function seedDemo(db: DB, profile: Profile, onProgress?: (done: number, total: number) => void) {
  const now = Math.floor(Date.now() / 1000);
  const plan = planDays(DAYS, new Date());
  await wipe(db);

  const history: DayHistory[] = [];
  const maxHr = effectiveMaxHr(profile);
  let prev: ReturnType<typeof simulate> | null = null;
  for (let i = 0; i < plan.length; i++) {
    onProgress?.(i, plan.length);
    await new Promise((r) => setTimeout(r, 0));
    const d = plan[i];
    const day = dayKey(new Date(d.dayStart * 1000));
    // Each day (its night + daytime) is simulated once; analysis also needs the previous
    // day's afternoon, so keep a two-chunk sliding window (memory stays small on device).
    const cur = simulate([d], Math.min(now, plan[i + 1]?.bedtime ?? now), 1000 + i);
    const streams = prev
      ? { hr: [...prev.hr, ...cur.hr], rr: [...prev.rr, ...cur.rr], gravity: [...prev.gravity, ...cur.gravity] }
      : cur;
    prev = cur;
    const { metrics, sleeps, workouts } = analyzeDay({
      day,
      dayStart: d.dayStart,
      dayEnd: d.dayStart + 86400,
      now,
      ...streams,
      profile,
      maxHr,
      history,
    });
    await saveDay(db, metrics, sleeps, workouts);
    await insertStreams(db, { hr: perMinute(window(streams.hr, d.bedtime - 3600, d.dayStart + 86400)) });
    history.push({
      day,
      hrv: metrics.hrv,
      restingHr: metrics.restingHr,
      strain: metrics.strain,
      sleepNeed: metrics.sleepNeed,
      sleepMinutes: metrics.sleepMinutes,
    });
  }
  await kvSet(db, 'seededAt', now);
  onProgress?.(plan.length, plan.length);
}
