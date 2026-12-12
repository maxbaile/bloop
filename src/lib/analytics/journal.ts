/**
 * Journal: behaviours answered each morning about the previous day/evening, and their association
 * with the user's own Recovery and sleep performance.
 *
 * An answer saved for day D describes the evening before D's main sleep, so it is compared with
 * D's Recovery (computed from that same sleep).
 *
 * WHOOP's rule: a behaviour's insight unlocks once it has at least 5 "yes" AND 5 "no" answers
 * within the last 90 days. The numbers are associations on the user's own days, not causes.
 */
import { addDays } from '@/lib/dates';

/** Answers needed on EACH side (yes and no), within the window, before an insight unlocks. */
export const UNLOCK_EACH = 5;
/** Insights look at the last 90 days (today included). */
export const WINDOW_DAYS = 90;
/** Measured days needed on each side for a difference: an unlocked behaviour may lack them while Recovery calibrates. */
export const MIN_MEASURED = 3;

export type JournalAnswer = {
  day: string;
  key: string;
  value: 0 | 1;
  /** Follow-up: how many (servings, drinks…); null when not given. */
  amount?: number | null;
  /** Follow-up: time of the last one, minutes after midnight; null when not given. */
  time?: number | null;
};
export type DayOutcome = { day: string; recovery: number | null; sleepPerformance: number | null };

/** One side of a behaviour (the days answered "yes", or "no"). */
export type Side = {
  days: number;
  /** Mean Recovery over the side's days that have one. */
  recovery: number | null;
  recoveryDays: number;
  sleep: number | null;
  sleepDays: number;
  /** Mean follow-up amount over the days that gave one. */
  amount: number | null;
};

export type ImpactDay = {
  day: string;
  value: 0 | 1;
  amount: number | null;
  time: number | null;
  recovery: number | null;
  sleep: number | null;
};

export type Impact = {
  key: string;
  yes: number;
  no: number;
  unlocked: boolean;
  /** Answers still missing on each side before it unlocks. */
  needYes: number;
  needNo: number;
  /** Mean Recovery on "yes" days − on "no" days, in points; null when locked or not measured enough. */
  recovery: number | null;
  /** Same for sleep performance. */
  sleep: number | null;
  withIt: Side;
  without: Side;
  /** The window's answered days, newest first. */
  days: ImpactDay[];
};

export type ImpactMetric = 'recovery' | 'sleep';

const meanOf = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** First day of the insight window ending on `today`. */
export const windowStart = (today: string) => addDays(today, -(WINDOW_DAYS - 1));

function side(days: ImpactDay[]): Side {
  const rec = days.map((d) => d.recovery).filter((v): v is number => v !== null);
  const slp = days.map((d) => d.sleep).filter((v): v is number => v !== null);
  const amt = days.map((d) => d.amount).filter((v): v is number => v != null);
  return {
    days: days.length,
    recovery: meanOf(rec),
    recoveryDays: rec.length,
    sleep: meanOf(slp),
    sleepDays: slp.length,
    amount: meanOf(amt),
  };
}

/** One behaviour's insight over the 90 days ending on `today`. */
export function journalImpact(key: string, answers: JournalAnswer[], outcomes: DayOutcome[], today: string): Impact {
  const from = windowStart(today);
  const byDay = new Map(outcomes.map((o) => [o.day, o]));
  const days: ImpactDay[] = answers
    .filter((a) => a.key === key && a.day >= from && a.day <= today)
    .map((a) => {
      const o = byDay.get(a.day);
      return {
        day: a.day,
        value: a.value,
        amount: a.amount ?? null,
        time: a.time ?? null,
        recovery: o?.recovery ?? null,
        sleep: o?.sleepPerformance ?? null,
      };
    })
    .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  const withIt = side(days.filter((d) => d.value === 1));
  const without = side(days.filter((d) => d.value === 0));
  const yes = withIt.days;
  const no = without.days;
  const unlocked = yes >= UNLOCK_EACH && no >= UNLOCK_EACH;
  const delta = (a: number | null, na: number, b: number | null, nb: number) =>
    unlocked && a !== null && b !== null && na >= MIN_MEASURED && nb >= MIN_MEASURED ? Math.round(a - b) : null;
  return {
    key,
    yes,
    no,
    unlocked,
    needYes: Math.max(0, UNLOCK_EACH - yes),
    needNo: Math.max(0, UNLOCK_EACH - no),
    recovery: delta(withIt.recovery, withIt.recoveryDays, without.recovery, without.recoveryDays),
    sleep: delta(withIt.sleep, withIt.sleepDays, without.sleep, without.sleepDays),
    withIt,
    without,
    days,
  };
}

export function journalImpacts(keys: string[], answers: JournalAnswer[], outcomes: DayOutcome[], today: string): Impact[] {
  return keys.map((k) => journalImpact(k, answers, outcomes, today));
}

/**
 * Display order: unlocked with a difference (largest first), unlocked still unmeasured, then
 * locked ones closest to unlocking.
 */
export function rankImpacts(impacts: Impact[], metric: ImpactMetric): Impact[] {
  const rank = (i: Impact) => (i[metric] !== null ? 0 : i.unlocked ? 1 : 2);
  return [...impacts].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      Math.abs(b[metric] ?? 0) - Math.abs(a[metric] ?? 0) ||
      a.needYes + a.needNo - (b.needYes + b.needNo),
  );
}

/** Tracked behaviours answered on a day. */
export function completion(tracked: string[], answered: Iterable<string>) {
  const set = new Set(answered);
  const done = tracked.filter((k) => set.has(k)).length;
  return { done, total: tracked.length, complete: tracked.length > 0 && done === tracked.length };
}

/** Index of the first tracked behaviour without an answer; `tracked.length` when all are answered. */
export function firstUnanswered(tracked: string[], answered: Iterable<string>): number {
  const set = new Set(answered);
  const i = tracked.findIndex((k) => !set.has(k));
  return i < 0 ? tracked.length : i;
}

/** "21:30" from minutes after midnight. */
export const timeLabel = (min: number) =>
  `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** Behaviours with an insight: the tracked ones, then any other answered within the window. */
export function insightKeys(tracked: string[], answers: JournalAnswer[], today: string): string[] {
  const from = windowStart(today);
  const keys = [...tracked];
  for (const a of answers) if (a.day >= from && a.day <= today && !keys.includes(a.key)) keys.push(a.key);
  return keys;
}
