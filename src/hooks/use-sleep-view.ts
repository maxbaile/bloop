import { useEffect, useState } from 'react';

import { sleepNeedParts } from '@/lib/analytics/engine';
import { consistency, highStressShare, typicalRange } from '@/lib/analytics/sleep-view';
import { mean } from '@/lib/analytics/stats';
import { curve, CURVE_MARGIN_S, type CurvePoint } from '@/lib/analytics/stress-view';
import type { DayMetrics, SleepSession } from '@/lib/analytics/types';
import { addDays, dayBounds } from '@/lib/dates';
import { currentDb } from '@/lib/data/repo';
import { loadDays, loadSleeps } from '@/lib/db/database';
import { useApp } from '@/lib/store';

type Night = SleepSession & { day: string };
type StageKey = 'awake' | 'light' | 'deep' | 'rem';
const STAGE_KEYS: StageKey[] = ['awake', 'light', 'deep', 'rem'];

/** What one night says, for this night and each of the 30 before it. */
type NightFacts = {
  asleep: number;
  efficiency: number;
  disturbances: number;
  restorative: number;
  consistency: number | null;
  highStress: number | null;
};

export type SleepView = {
  night: Night | null;
  facts: NightFacts | null;
  /** 30-night means before this one (null: no data). */
  usual: { [K in keyof NightFacts]: number | null };
  /** Minutes per stage, 25th–75th percentile over the 30 nights before. */
  stageRange: Partial<Record<StageKey, [number, number]>>;
  /** Need of the night by source, minutes. */
  need: { base: number; strain: number; debt: number } | null;
  /** The last 7 main nights up to this one (oldest first). */
  week: Night[];
  /** Stress through the night, 30 min either side. */
  stress: { points: CurvePoint[]; from: number; to: number } | null;
};

const factsOf = (n: Night, mains: Night[], days: Map<string, DayMetrics>): NightFacts => {
  const i = mains.indexOf(n);
  const series = [addDays(n.day, -1), n.day].flatMap((k) => {
    const d = days.get(k);
    return d?.stress ? [{ start: dayBounds(k)[0], series: d.stress.series }] : [];
  });
  return {
    asleep: n.asleep,
    efficiency: Math.round(n.efficiency * 100),
    disturbances: n.disturbances,
    restorative: n.deep + n.rem,
    consistency: consistency(mains.slice(Math.max(0, i - 3), i + 1)),
    highStress: highStressShare(series, n),
  };
};

export function useSleepView(day: string): SleepView | null {
  const version = useApp((s) => s.dataVersion);
  const mode = useApp((s) => s.mode);
  const profile = useApp((s) => s.profile);
  const [view, setView] = useState<SleepView | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const db = await currentDb();
      const [sleeps, dayRows] = await Promise.all([
        loadSleeps(db, addDays(day, -34), day),
        loadDays(db, addDays(day, -32), day),
      ]);
      const mains = sleeps.filter((s) => !s.isNap);
      const days = new Map(dayRows.map((d) => [d.day, d]));
      const night = mains.find((s) => s.day === day) ?? null;
      const before = mains.filter((s) => s.day < day && s.day >= addDays(day, -30));
      const history = before.map((n) => factsOf(n, mains, days));
      const avg = (k: keyof NightFacts) => mean(history.map((h) => h[k]).filter((v): v is number => v !== null));

      const stageRange: SleepView['stageRange'] = {};
      for (const k of STAGE_KEYS) {
        const r = typicalRange(before.map((n) => n[k]));
        if (r) stageRange[k] = r;
      }
      const prev = days.get(addDays(day, -1));
      const m = days.get(day);
      const parts = m?.sleepNeed != null ? sleepNeedParts(profile, prev) : null;
      const from = night ? night.start - 1800 : 0;
      const to = night ? night.end + 1800 : 0;

      if (!alive) return;
      setView({
        night,
        facts: night ? factsOf(night, mains, days) : null,
        usual: {
          asleep: avg('asleep'),
          efficiency: avg('efficiency'),
          disturbances: avg('disturbances'),
          restorative: avg('restorative'),
          consistency: avg('consistency'),
          highStress: avg('highStress'),
        },
        stageRange,
        // The stored need is what the engine used; the baseline is what remains after the extras.
        need: parts && m?.sleepNeed != null
          ? { strain: Math.round(parts.strain), debt: Math.round(parts.debt), base: m.sleepNeed - Math.round(parts.strain) - Math.round(parts.debt) }
          : null,
        week: mains.filter((s) => s.day > addDays(day, -7) && s.day <= day),
        stress: night
          ? {
              // Read past both edges so the line runs to them instead of starting at the first value.
              points: curve(
                [addDays(day, -1), day].map((k) => ({ start: dayBounds(k)[0], stress: days.get(k)?.stress })),
                from - CURVE_MARGIN_S,
                to + CURVE_MARGIN_S,
              ),
              from,
              to,
            }
          : null,
      });
    })().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [day, version, mode, profile]);

  return view;
}

