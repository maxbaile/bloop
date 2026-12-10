import { useEffect, useState } from 'react';

import type { Breakdown, CurvePoint, Span, Summary } from '@/lib/analytics/stress-view';
import { breakdown, curve, CURVE_MARGIN_S, summary, typical } from '@/lib/analytics/stress-view';
import type { StressDay } from '@/lib/analytics/stress';
import { addDays, dayBounds, parseDayKey, todayKey, weekdayName } from '@/lib/dates';
import { currentDb } from '@/lib/data/repo';
import { loadDays, loadSleeps, loadWorkouts } from '@/lib/db/database';
import { useApp } from '@/lib/store';

export type Band = Span & { kind: 'sleep' | 'workout' };

export type StressView = {
  stress: StressDay | null;
  /** Rolling 24 h ending now (today) or at the end of the day (past days). */
  from: number;
  to: number;
  points: CurvePoint[];
  bands: Band[];
  breakdown: Breakdown | null;
  typical: Breakdown | null;
  /** "un mardi habituel" or "ta moyenne". */
  typicalLabel: string;
  summary: Summary | null;
};

const HISTORY_DAYS = 56;

export function useStressView(day: string): StressView | null {
  const version = useApp((s) => s.dataVersion);
  const mode = useApp((s) => s.mode);
  const [view, setView] = useState<StressView | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const db = await currentDb();
      const first = addDays(day, -HISTORY_DAYS);
      const [days, sleeps, workouts] = await Promise.all([
        loadDays(db, first, day),
        loadSleeps(db, first, addDays(day, 1)),
        loadWorkouts(db, addDays(day, -2), day),
      ]);
      const [dayStart, dayEnd] = dayBounds(day);
      const to = day === todayKey() ? Math.min(dayEnd, Date.now() / 1000) : dayEnd;
      const from = to - 86400;
      const byDay = new Map(days.map((d) => [d.day, d.stress ?? null]));
      const stress = byDay.get(day) ?? null;
      const spans = sleeps.map((s) => ({ start: s.start, end: s.end }));
      // Today is compared with typical days up to the same time of day.
      const until = day === todayKey() ? to - dayStart : Infinity;
      const breakdownOf = (k: string) => {
        const s = byDay.get(k);
        return s ? breakdown(s, dayBounds(k)[0], spans, until) : null;
      };

      // Typical: the same weekday over the last 8 weeks, else every earlier day of the last 4.
      const weekday = parseDayKey(day).getDay();
      const earlier = days.map((d) => d.day).filter((k) => k < day && byDay.get(k));
      const same = earlier.filter((k) => parseDayKey(k).getDay() === weekday);
      const pool = same.length ? same : earlier.filter((k) => k >= addDays(day, -28));
      const usual = typical(pool.map(breakdownOf).filter((b): b is Breakdown => b !== null));

      const bands: Band[] = [
        ...sleeps.map((s) => ({ start: s.start, end: s.end, kind: 'sleep' as const })),
        ...workouts.map((w) => ({ start: w.start, end: w.end, kind: 'workout' as const })),
      ].filter((b) => b.end > from - CURVE_MARGIN_S && b.start < to);

      if (!alive) return;
      setView({
        stress,
        from,
        to,
        // From a bit before the window: the line enters from the left edge.
        points: curve(
          [-2, -1, 0].map((n) => ({ start: dayBounds(addDays(day, n))[0], stress: byDay.get(addDays(day, n)) })),
          from - CURVE_MARGIN_S,
          to,
        ),
        bands,
        breakdown: breakdownOf(day),
        typical: usual,
        typicalLabel: same.length ? `un ${weekdayName(day)} habituel` : 'ta moyenne',
        summary: stress ? summary(stress, dayStart) : null,
      });
    })().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [day, version, mode]);

  return view;
}
