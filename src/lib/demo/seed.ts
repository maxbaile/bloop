/**
 * Build the demo database: simulate 14 days of strap streams and run them through the real
 * analytics engine. Only results + a per-minute HR series are persisted (fast to seed).
 */
import { analyzeDay, type DayHistory } from '@/lib/analytics/engine';
import { window } from '@/lib/analytics/stats';
import { effectiveMaxHr } from '@/lib/analytics/strain';
import type { HRSample, Profile, SleepEdit, SleepSession } from '@/lib/analytics/types';
import { dayKey } from '@/lib/dates';
import { DEFAULT_TRACKED } from '@/lib/analytics/journal-catalog';
import {
  addCustomBehavior,
  insertStreams,
  kvSet,
  saveDay,
  saveSleepEdit,
  saveTracked,
  setJournal,
  wipe,
  type DB,
} from '@/lib/db/database';

import { planDays, simulate } from './simulate';

/** Three weeks: past 14 nights the sleep need blends in the learned baseline (sleep-need.ts). */
const DAYS = 21;
/**
 * Demo naps and sleep edits, by days before today: two days ago a 45-min nap detection finds (it
 * lowers the next night's need); yesterday a 15-min doze too short to detect, added by hand around
 * it; last night's start moved 20 min earlier by hand (in bed before falling asleep).
 */
const DEMO_NAP = { daysAgo: 2, hour: 14, minutes: 45 };
const DEMO_DOZE = { daysAgo: 1, hour: 13.5, minutes: 15, added: [-5, 20] };
const DEMO_EARLIER_BED_MIN = 20;

/**
 * Demo journal: behaviours loosely tied to the day's Recovery (sign and strength), so the impact
 * view has a story. Each one gets about half "oui" over the measured days, so most unlock.
 */
const JOURNAL_EFFECT: Record<string, number> = {
  alcohol: -1,
  caffeine_late: -0.6,
  late_meal: -0.6,
  screens: -0.8,
  stressful_day: -0.8,
  reading: 0.7,
  meditation: 0.8,
  hydrated: 0.6,
  evening_workout: 0,
};
/**
 * A rough night (Recovery under 30) is blamed on these, answered "oui"; the other questions are
 * left blank that day, as a user skipping the journal after a bad night. Otherwise that one night
 * would swing every behaviour's mean by 20 points over two weeks of demo.
 */
const ROUGH_KEYS = ['alcohol', 'late_meal'];
const ROUGH_BELOW = 30;
/** Tracked but answered "oui" too rarely to unlock: shows a locked insight. */
const RARE = 'shared_bed';
/** A behaviour of the user's own, also still locked. */
const DEMO_CUSTOM = {
  key: 'custom_demo_walk',
  label: 'Marche après le dîner',
  question: 'Hier : marche après le dîner ?',
  icon: 'figure.walk',
};

/** Writes the demo journal for `days` (each with its Recovery, null while calibrating). */
async function seedJournal(db: DB, days: { day: string; recovery: number | null }[]) {
  await saveTracked(db, [...DEFAULT_TRACKED, DEMO_CUSTOM.key]);
  await addCustomBehavior(db, DEMO_CUSTOM, Math.floor(Date.now() / 1000));
  const rand = rng(77);
  const rough = (d: { recovery: number | null }) => d.recovery !== null && d.recovery < ROUGH_BELOW;
  const measured = days.filter((d) => d.recovery !== null && !rough(d));
  const mean = measured.reduce((a, d) => a + d.recovery!, 0) / Math.max(1, measured.length);
  // Recovery's rank among the measured days, −1 (lowest) to 1: an outlier night weighs no more.
  const sorted = measured.map((d) => d.recovery!).sort((a, b) => a - b);
  const rank = (r: number) => (sorted.length > 1 ? (2 * sorted.indexOf(r)) / (sorted.length - 1) - 1 : 0);
  for (const key of [...DEFAULT_TRACKED, DEMO_CUSTOM.key]) {
    const e = JOURNAL_EFFECT[key] ?? 0.5;
    // "Oui" on the half of the measured days that score highest (Recovery's rank in the
    // effect's direction, blurred by noise); alternate on the days before Recovery.
    const scored = measured
      .map((d) => ({ day: d.day, score: e * rank(d.recovery!) + (rand() * 2 - 1) * 0.9 }))
      .sort((a, b) => b.score - a.score);
    let yes = [
      ...scored.slice(0, Math.floor(scored.length / 2)).map((d) => d.day),
      ...days.filter((d) => d.recovery === null && days.indexOf(d) % 2 === 0).map((d) => d.day),
    ];
    // The custom one was added a week ago; the rare one stays below 5 "oui".
    const answered = key === DEMO_CUSTOM.key ? days.slice(-8) : days;
    if (key === DEMO_CUSTOM.key) yes = yes.filter((d) => answered.some((a) => a.day === d)).slice(0, 4);
    if (key === RARE) yes = yes.slice(0, 3);
    for (const { day, recovery } of answered) {
      if (rough({ recovery }) && !ROUGH_KEYS.includes(key)) continue;
      const v = yes.includes(day) || rough({ recovery }) ? 1 : 0;
      const low = recovery !== null && recovery < mean;
      if (v && key === 'alcohol') await setJournal(db, day, key, 1, (low ? 3 : 1) + Math.floor(rand() * 2));
      else if (v && key === 'caffeine_late')
        await setJournal(db, day, key, 1, 1 + Math.floor(rand() * 2), 14 * 60 + 15 * Math.floor(rand() * 16));
      else await setJournal(db, day, key, v);
    }
  }
}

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
  const last = plan.length - 1;
  const at = (i: number, hour: number) => plan[i].dayStart + Math.round(hour * 3600);
  plan[last - DEMO_NAP.daysAgo].nap = { start: at(last - DEMO_NAP.daysAgo, DEMO_NAP.hour), minutes: DEMO_NAP.minutes };
  const doze = at(last - DEMO_DOZE.daysAgo, DEMO_DOZE.hour);
  plan[last - DEMO_DOZE.daysAgo].nap = { start: doze, minutes: DEMO_DOZE.minutes };
  const edits: SleepEdit[] = [];
  // Only once the doze is over (the demo is seeded at any hour).
  if (doze + DEMO_DOZE.added[1] * 60 <= now)
    edits.push({
      kind: 'add',
      detStart: null,
      detEnd: null,
      start: doze + DEMO_DOZE.added[0] * 60,
      end: doze + DEMO_DOZE.added[1] * 60,
      nap: true,
      at: now,
    });

  const history: DayHistory[] = [];
  const saved: SleepSession[] = [];
  const journalDays: { day: string; recovery: number | null }[] = [];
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
    const input = {
      day,
      dayStart: d.dayStart,
      dayEnd: d.dayStart + 86400,
      now,
      ...streams,
      profile,
      maxHr,
      history,
      sleepEdits: edits,
      recentSleeps: saved.filter((s) => s.end >= d.dayStart - 5 * 86400),
    };
    let result = analyzeDay(input);
    // Last night, moved earlier by hand: run again with the edit, as the app would after it.
    const night = result.sleeps.find((s) => !s.isNap);
    if (i === last && night) {
      edits.push({
        kind: 'adjust',
        detStart: night.start,
        detEnd: night.end,
        start: night.start - DEMO_EARLIER_BED_MIN * 60,
        end: night.end,
        nap: null,
        at: now,
      });
      result = analyzeDay({ ...input, sleepEdits: edits });
    }
    const { metrics, sleeps, workouts, dismissed } = result;
    saved.push(...sleeps);
    await saveDay(db, metrics, sleeps, workouts, dismissed);
    // Today's journal is left for the user to fill.
    if (i < plan.length - 1) journalDays.push({ day, recovery: metrics.recovery });
    await insertStreams(db, { hr: perMinute(window(streams.hr, d.bedtime - 3600, d.dayStart + 86400)) });
    history.push({
      day,
      hrv: metrics.hrv,
      restingHr: metrics.restingHr,
      strain: metrics.strain,
      sleepNeed: metrics.sleepNeed,
      sleepMinutes: metrics.sleepMinutes,
      awakeRestHr: metrics.awakeRestHr ?? null,
      mainSleep: metrics.mainSleep ?? null,
      unconstrained: metrics.unconstrained ?? null,
    });
  }
  for (const e of edits) await saveSleepEdit(db, e);
  await seedJournal(db, journalDays);
  await kvSet(db, 'seededAt', now);
  onProgress?.(plan.length, plan.length);
}
