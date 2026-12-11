/**
 * Build the demo database: simulate 14 days of strap streams and run them through the real
 * analytics engine. Only results + a per-minute HR series are persisted (fast to seed).
 */
import { analyzeDay, type DayHistory } from '@/lib/analytics/engine';
import { window } from '@/lib/analytics/stats';
import { effectiveMaxHr } from '@/lib/analytics/strain';
import type { HRSample, Profile } from '@/lib/analytics/types';
import { dayKey } from '@/lib/dates';
import { JOURNAL_QUESTIONS } from '@/lib/analytics/journal';
import { insertStreams, kvSet, saveDay, setJournal, wipe, type DB } from '@/lib/db/database';

import { planDays, simulate } from './simulate';

const DAYS = 14;

/** Demo journal: behaviours loosely tied to the day's Recovery, so the impact view has a story. */
const JOURNAL_EFFECT: Record<string, number> = {
  alcohol: -1,
  caffeine_late: -0.6,
  late_meal: -0.6,
  screens: -0.8,
  stressful_day: -0.8,
  reading: 0.7,
  meditation: 0.8,
  hydrated: 0.6,
};

function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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
      ? {
          hr: [...prev.hr, ...cur.hr],
          rr: [...prev.rr, ...cur.rr],
          gravity: [...prev.gravity, ...cur.gravity],
          skin: [...prev.skin, ...cur.skin],
        }
      : cur;
    prev = cur;
    const { metrics, sleeps, workouts, dismissed } = analyzeDay({
      day,
      dayStart: d.dayStart,
      dayEnd: d.dayStart + 86400,
      now,
      ...streams,
      profile,
      maxHr,
      history,
    });
    await saveDay(db, metrics, sleeps, workouts, dismissed);
    if (i < plan.length - 1) {
      const rand = rng(77 + i);
      const r = ((metrics.recovery ?? 50) - 50) / 50;
      for (const q of JOURNAL_QUESTIONS) {
        const p = Math.max(0.05, Math.min(0.95, 0.4 + 0.45 * (JOURNAL_EFFECT[q.key] ?? 0) * r));
        await setJournal(db, day, q.key, rand() < p ? 1 : 0);
      }
    }
    await insertStreams(db, { hr: perMinute(window(streams.hr, d.bedtime - 3600, d.dayStart + 86400)) });
    history.push({
      day,
      hrv: metrics.hrv,
      restingHr: metrics.restingHr,
      strain: metrics.strain,
      sleepNeed: metrics.sleepNeed,
      sleepMinutes: metrics.sleepMinutes,
      awakeRestHr: metrics.awakeRestHr ?? null,
    });
  }
  await kvSet(db, 'seededAt', now);
  onProgress?.(plan.length, plan.length);
}
