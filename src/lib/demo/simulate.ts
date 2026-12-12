/**
 * Deterministic physiological simulator: produces strap-like 1 Hz HR / R-R / gravity streams
 * with realistic nights (90-min cycles, deep early, REM late), daytime activity and workouts.
 *
 * Used for the demo mode (so the demo runs through the REAL analytics pipeline) and in tests.
 */
import type { GravitySample, HRSample, RRSample, SkinSample, Stage } from '@/lib/analytics/types';

export type SimDay = {
  /** Local midnight, unix seconds. */
  dayStart: number;
  bedtime: number;
  wake: number;
  /** Night parameters: resting HR and vagal tone (RMSSD-ish, ms). */
  rhr: number;
  hrv: number;
  workout?: { start: number; minutes: number; intensity: number };
  /** A still doze in the day (unix s): sleeping HR, no movement. */
  nap?: { start: number; minutes: number };
};

export type SimStreams = { hr: HRSample[]; rr: RRSample[]; gravity: GravitySample[]; skin: SkinSample[] };

/** Mulberry32 PRNG. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(r: () => number) {
  const u = Math.max(1e-9, r());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

/** Local midnight for a Date in the device timezone. */
export function localMidnight(d: Date): number {
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.floor(m.getTime() / 1000);
}

/** Plan `days` days ending today (inclusive). Night k belongs to the morning of day k. */
export function planDays(days: number, now = new Date(), seed = 42): SimDay[] {
  const r = rng(seed);
  const today = localMidnight(now);
  const plan: SimDay[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const dayStart = localMidnight(new Date((today - i * 86400) * 1000 + 12 * 3600 * 1000));
    const rough = r() < 0.18; // a rough night: late, short, low HRV
    const bedtime = dayStart - 3600 * (rough ? 0.2 : 1 + r() * 0.8);
    const wake = dayStart + 3600 * (6.3 + r() * 1.5 - (rough ? 0.6 : 0));
    const hasWorkout = r() < 0.55;
    plan.push({
      dayStart,
      bedtime: Math.round(bedtime),
      wake: Math.round(wake),
      rhr: Math.round(52 + gauss(r) * 2 + (rough ? 5 : 0)),
      hrv: Math.max(18, 62 + gauss(r) * 8 - (rough ? 22 : 0)),
      workout: hasWorkout
        ? {
            start: dayStart + Math.round(3600 * (12 + r() * 7)),
            minutes: Math.round(35 + r() * 50),
            intensity: 0.55 + r() * 0.35,
          }
        : undefined,
    });
  }
  return plan;
}

/** Hypnogram for one night: ~90-min cycles, deep front-loaded, REM growing toward morning. */
function nightStages(minutes: number, r: () => number): Stage[] {
  const out: Stage[] = [];
  const onset = 8 + Math.floor(r() * 12);
  for (let i = 0; i < onset; i++) out.push('wake');
  let cycle = 0;
  while (out.length < minutes) {
    const len = 85 + Math.floor(r() * 20);
    const deep = Math.max(0, Math.round((cycle < 2 ? 35 : cycle < 3 ? 15 : 3) * (0.8 + r() * 0.4)));
    const rem = Math.round((cycle === 0 ? 6 : 12 + cycle * 6) * (0.8 + r() * 0.4));
    const light = Math.max(10, len - deep - rem);
    const seq: [Stage, number][] = [
      ['light', Math.round(light * 0.6)],
      ['deep', deep],
      ['light', Math.round(light * 0.4)],
      ['rem', rem],
    ];
    for (const [s, n] of seq) for (let i = 0; i < n; i++) out.push(s);
    if (r() < 0.35) for (let i = 0; i < 2 + Math.floor(r() * 4); i++) out.push('wake');
    cycle++;
  }
  return out.slice(0, minutes);
}

const STAGE_HR: Record<Stage, number> = { deep: -1, light: 3, rem: 8, wake: 14 };
const STAGE_VAGAL: Record<Stage, number> = { deep: 1.25, light: 1, rem: 0.6, wake: 0.45 };

export function simulate(plan: SimDay[], until: number, seed = 7): SimStreams {
  const r = rng(seed);
  const hr: HRSample[] = [];
  const rr: RRSample[] = [];
  const gravity: GravitySample[] = [];
  const skin: SkinSample[] = [];
  let g = { x: 0.05, y: 0.1, z: 0.99 };

  const emit = (ts: number, bpm: number, moving: number) => {
    hr.push({ ts, bpm: Math.round(bpm) });
    if (moving > 0) {
      g = {
        x: g.x + gauss(r) * moving,
        y: g.y + gauss(r) * moving,
        z: g.z + gauss(r) * moving * 0.5,
      };
      const n = Math.hypot(g.x, g.y, g.z) || 1;
      g = { x: g.x / n, y: g.y / n, z: g.z / n };
    }
    gravity.push({ ts, x: g.x + gauss(r) * 0.001, y: g.y + gauss(r) * 0.001, z: g.z + gauss(r) * 0.001 });
  };

  for (let k = 0; k < plan.length; k++) {
    const d = plan[k];
    // Night → wake.
    const minutes = Math.floor((d.wake - d.bedtime) / 60);
    const stages = nightStages(minutes, r);
    let beatT = d.bedtime;
    let prevRR = 60000 / d.rhr;
    // Breathing ~13–16 /min modulates R-R (respiratory sinus arrhythmia); skin ~ raw 826 ± night drift.
    const breath = (13 + r() * 3) / 60;
    const skinNight = 826 + gauss(r) * 4;
    for (let m = 0; m < minutes; m++) {
      const st = stages[m];
      const turning = st === 'wake' ? 0.05 : r() < 0.012 ? 0.04 : 0;
      for (let s = 0; s < 60; s++) {
        const ts = d.bedtime + m * 60 + s;
        if (ts >= until) break;
        if (s === 0) skin.push({ ts, raw: Math.round(skinNight + gauss(r) * 2) });
        const bpm = d.rhr + STAGE_HR[st] + gauss(r) * 1.2 + (m < 60 ? 2 : 0);
        emit(ts, bpm, s === 0 ? turning : turning * 0.2);
      }
      // Beat-to-beat R-R with stage-dependent vagal modulation.
      const end = d.bedtime + (m + 1) * 60;
      while (beatT < end && beatT < until) {
        const base = 60000 / (d.rhr + STAGE_HR[st]);
        const rsa = d.hrv * STAGE_VAGAL[st] * 0.9 * Math.sin(2 * Math.PI * breath * (beatT - d.bedtime));
        const next = base + rsa + (prevRR - base) * 0.3 + gauss(r) * d.hrv * STAGE_VAGAL[st] * 0.5;
        prevRR = Math.max(400, Math.min(1700, next));
        rr.push({ ts: Math.floor(beatT), ms: Math.round(prevRR) });
        beatT += prevRR / 1000;
      }
    }

    // Day: wake → next bedtime (or until). 5 s cadence, 1 Hz during the workout.
    const nextBed = k + 1 < plan.length ? plan[k + 1].bedtime : until;
    const w = d.workout;
    let ts = d.wake;
    let drift = 0;
    while (ts < Math.min(nextBed, until)) {
      const inWorkout = w && ts >= w.start && ts < w.start + w.minutes * 60;
      const inNap = d.nap && ts >= d.nap.start && ts < d.nap.start + d.nap.minutes * 60;
      if (inNap) {
        emit(ts, d.rhr + 5 + gauss(r) * 1.2, 0);
        ts += 1;
      } else if (inWorkout) {
        const p = (ts - w.start) / (w.minutes * 60);
        const ramp = Math.min(1, p * 6, (1 - p) * 8);
        const bpm = d.rhr + 25 + (190 - d.rhr - 25) * w.intensity * ramp + gauss(r) * 3;
        // Wrist swing of a walk or run: activities are detected from walking minutes (workouts.ts).
        emit(ts, bpm, 0.2);
        ts += 1;
      } else {
        drift = drift * 0.98 + gauss(r) * 1.5;
        const hour = (ts - d.dayStart) / 3600;
        const circadian = hour > 9 && hour < 19 ? 8 : 0;
        // Commute / errands: two walking blocks a day.
        const walking = (hour > 8.2 && hour < 8.9) || (hour > 18.3 && hour < 19.1) ? 30 : 0;
        emit(ts, d.rhr + 20 + circadian + walking + drift + gauss(r) * 2, walking ? 0.06 : 0.03);
        ts += 5;
      }
    }
  }
  return { hr, rr, gravity, skin };
}
