/**
 * Sleep Performance as WHOOP describes it (2025): a composite of Hours vs. Needed, Sleep
 * Consistency, Sleep Efficiency and Sleep Stress. WHOOP publishes the components, not their
 * weights nor the band thresholds: the numbers below are ours, each kept in one constant.
 */
import type { StressDay } from './stress';
import type { SleepComponents, SleepSession, StageSegment } from './types';

/**
 * Component weights (our choice). Sufficiency dominates, as in WHOOP's original score (which was
 * hours vs. needed alone); the three others refine it. Missing components are left out and the
 * rest renormalized.
 */
export const PERFORMANCE_WEIGHTS = { hours: 0.6, consistency: 0.15, efficiency: 0.15, stress: 0.1 } as const;

/**
 * Bands: Optimal ≥ 85 %, Sufficient 70–84 %, Poor < 70 %. The thresholds commonly quoted for WHOOP,
 * not confirmed by any WHOOP source we found.
 */
export const PERFORMANCE_BANDS = { sufficient: 70, optimal: 85 } as const;

/** Sleep Performance 0–100 from its components (stress: the high-stress share, lower is better). */
export function sleepPerformanceOf(c: SleepComponents): number | null {
  if (c.hours === null) return null;
  const terms: [number, number][] = [[PERFORMANCE_WEIGHTS.hours, c.hours]];
  if (c.consistency !== null) terms.push([PERFORMANCE_WEIGHTS.consistency, c.consistency]);
  if (c.efficiency !== null) terms.push([PERFORMANCE_WEIGHTS.efficiency, c.efficiency]);
  if (c.stress !== null) terms.push([PERFORMANCE_WEIGHTS.stress, 100 - c.stress]);
  const w = terms.reduce((s, [k]) => s + k, 0);
  return Math.round(terms.reduce((s, [k, v]) => s + k * Math.max(0, Math.min(100, v)), 0) / w);
}

/** Hours vs. needed, 0–100: the main sleep's time asleep against the night's need. */
export const hoursVsNeeded = (asleep: number, need: number) => (need > 0 ? Math.min(100, Math.round((asleep / need) * 100)) : null);

// ── Consistency ──────────────────────────────────────────────────────────────

/**
 * Sleep Consistency (our reading of WHOOP's definition: how likely the sleep/wake state at a clock
 * time is the same across the last 4 days). Each day is read noon → noon in 15-min slots, asleep
 * when the slot's middle falls in any sleep, naps included. For each slot where at least one day
 * sleeps, the share of day pairs in the same state; the score is the mean over those slots. Slots
 * where every day is awake are left out (our choice): they agree trivially and would pin everyone
 * near 100 %. One night an hour off of four scores ~89 %, two hours ~80 %; 90 %+ is optimal.
 */
export const CONSISTENCY = { days: 4, slotS: 900, optimal: 90 } as const;

/**
 * `dayStarts`: local midnights of the days compared, oldest first (each read from the noon before
 * to the noon of that day); `now`: slots after it are unknown and left out. A day without any sleep
 * (strap off) is left out; null with fewer than 2 days.
 */
export function sleepConsistency(sleeps: { start: number; end: number }[], dayStarts: number[], now: number): number | null {
  const windows = dayStarts
    .map((d) => d - 12 * 3600)
    .filter((w) => sleeps.some((s) => s.start < w + 24 * 3600 && s.end > w));
  if (windows.length < 2) return null;
  const pairs = (windows.length * (windows.length - 1)) / 2;
  let sum = 0;
  let slots = 0;
  for (let i = 0; i < (24 * 3600) / CONSISTENCY.slotS; i++) {
    const mids = windows.map((w) => w + i * CONSISTENCY.slotS + CONSISTENCY.slotS / 2);
    if (mids.some((t) => t > now)) continue;
    const asleep = mids.filter((t) => sleeps.some((s) => t >= s.start && t < s.end)).length;
    if (asleep === 0) continue;
    const awake = windows.length - asleep;
    sum += ((asleep * (asleep - 1)) / 2 + (awake * (awake - 1)) / 2) / pairs;
    slots++;
  }
  return slots ? Math.round((sum / slots) * 100) : null;
}

/** Local midnights of the `n` days ending with the one starting at `dayStart`, oldest first (DST-safe). */
export function previousDayStarts(dayStart: number, n: number): number[] {
  const d = new Date(dayStart * 1000);
  return Array.from({ length: n }, (_, k) =>
    Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate() - (n - 1 - k)).getTime() / 1000),
  );
}

// ── Sleep Stress ─────────────────────────────────────────────────────────────

/** Stress level that counts as high (WHOOP's 0–3 scale). */
export const HIGH_STRESS = 2;

/**
 * Sleep Stress: % of the measured 5-min buckets of the sleep in high stress (≥ 2), from Bloop's
 * stress series (HR above the awake resting HR, RMSSD below the baseline) computed over the sleep
 * span itself. Null when none is measured.
 */
export function sleepStressShare(stress: StressDay): number | null {
  const measured = stress.series.filter((v) => v >= 0);
  return measured.length ? Math.round((measured.filter((v) => v >= HIGH_STRESS).length / measured.length) * 100) : null;
}

// ── Stages, restorative sleep, latency ──────────────────────────────────────

/**
 * Stage shares WHOOP's own articles give as typical: deep 15–25 % and REM 20–25 % of the time
 * asleep, light about half, awake about 5 % of the time in bed (light and awake ranges are ours
 * around WHOOP's single figures).
 */
export const STAGE_TARGETS = {
  deep: [15, 25],
  rem: [20, 25],
  light: [45, 55],
  awake: [0, 5],
} as const satisfies Record<string, [number, number]>;

/** Restorative sleep (deep + REM): minutes and % of the time asleep. */
export function restorativeOf(s: Pick<SleepSession, 'deep' | 'rem' | 'asleep'>): { minutes: number; pct: number | null } {
  const minutes = s.deep + s.rem;
  return { minutes, pct: s.asleep > 0 ? Math.round((minutes / s.asleep) * 100) : null };
}

/**
 * Sleep latency: minutes from the start of the sleep (in bed) to the first epoch asleep. Null when the sleep starts
 * asleep: the time spent awake in bed before it was not seen, which is not falling asleep in 0 min.
 */
export function latencyOf(stages: StageSegment[]): number | null {
  if (!stages.length || stages[0].stage !== 'wake') return null;
  const first = stages.find((s) => s.stage !== 'wake');
  return ((first ? first.start : stages[stages.length - 1].end) - stages[0].start) / 60;
}

/** A stage's share (%) of the time it is measured against: asleep for sleep stages, in bed for awake. */
export function stageShare(s: Pick<SleepSession, 'light' | 'deep' | 'rem' | 'awake' | 'asleep' | 'inBed'>, k: keyof typeof STAGE_TARGETS): number {
  const of = k === 'awake' ? s.inBed : s.asleep;
  return of > 0 ? Math.round((s[k] / of) * 100) : 0;
}

// ── Planner ─────────────────────────────────────────────────────────────────

/**
 * Sleep Coach goals: the share of the need to sleep. Peak 100 % and Perform 85 % are WHOOP's; Get
 * By is 70 % or 75 % depending on the source: we use WHOOP's own 75 %.
 */
export const SLEEP_GOALS = { peak: 1, perform: 0.85, getby: 0.75 } as const;
export type SleepGoal = keyof typeof SLEEP_GOALS;
export const SLEEP_GOAL_LABEL: Record<SleepGoal, string> = { peak: 'Pic', perform: 'Performance', getby: 'Minimum' };

/** Minutes asleep a goal asks for. */
export const goalMinutes = (need: number, goal: SleepGoal) => Math.round(need * SLEEP_GOALS[goal]);
