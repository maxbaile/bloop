import { useEffect, useState } from 'react';

import { editOf } from '@/lib/analytics/sleep-edits';
import { needTotal, sleepNeedParts } from '@/lib/analytics/sleep-need';
import { latencyOf, restorativeOf } from '@/lib/analytics/sleep-score';
import { highStressShare, nightWindow, typicalRange } from '@/lib/analytics/sleep-view';
import { mean } from '@/lib/analytics/stats';
import { curve, CURVE_MARGIN_S, type CurvePoint } from '@/lib/analytics/stress-view';
import type { DayMetrics, NeedParts, SleepEdit, SleepSession } from '@/lib/analytics/types';
import { addDays, dayBounds } from '@/lib/dates';
import { currentDb } from '@/lib/data/repo';
import { loadDays, loadSleepEdits, loadSleeps } from '@/lib/db/database';
import { useApp } from '@/lib/store';

export type Night = SleepSession & { day: string };
type StageKey = 'awake' | 'light' | 'deep' | 'rem';
const STAGE_KEYS: StageKey[] = ['awake', 'light', 'deep', 'rem'];

/** What one night says, for this night and each of the 30 before it. */
type NightFacts = {
  asleep: number;
  /** Sleep Performance components, 0–100 (null on rows computed before them). */
  hours: number | null;
  efficiency: number;
  disturbances: number;
  restorative: number;
  restorativePct: number | null;
  consistency: number | null;
  highStress: number | null;
  /** In bed → asleep, minutes. */
  latency: number | null;
  awake: number;
};

export type SleepView = {
  night: Night | null;
  /** The day's naps, in order. */
  naps: Night[];
  facts: NightFacts | null;
  /** 30-night means before this one (null: no data). */
  usual: { [K in keyof NightFacts]: number | null };
  /** Minutes per stage, 25th–75th percentile over the 30 nights before. */
  stageRange: Partial<Record<StageKey, [number, number]>>;
  /** Need of the night by source, minutes. */
  need: NeedParts | null;
  /** The last 7 main nights up to this one (oldest first). */
  week: Night[];
  /** Stress through the night, 30 min either side (up to now). */
  stress: { points: CurvePoint[]; from: number; to: number } | null;
  /** The edit behind the night, when its bounds are the user's (its detected span: what was found). */
  edit: SleepEdit | null;
};

const factsOf = (n: Night, days: Map<string, DayMetrics>): NightFacts => {
  const m = days.get(n.day);
  const series = [addDays(n.day, -1), n.day].flatMap((k) => {
    const d = days.get(k);
    return d?.stress ? [{ start: dayBounds(k)[0], series: d.stress.series }] : [];
  });
  const r = restorativeOf(n);
  return {
    asleep: n.asleep,
    hours: m?.sleepScore?.hours ?? null,
    efficiency: Math.round(n.efficiency * 100),
    disturbances: n.disturbances,
    restorative: r.minutes,
    restorativePct: r.pct,
    consistency: m?.sleepScore?.consistency ?? null,
    highStress: m?.sleepScore ? m.sleepScore.stress : highStressShare(series, n),
    latency: latencyOf(n.stages),
    awake: n.awake,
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
      const [sleeps, dayRows, edits] = await Promise.all([
        loadSleeps(db, addDays(day, -34), day),
        loadDays(db, addDays(day, -32), day),
        loadSleepEdits(db),
      ]);
      const mains = sleeps.filter((s) => !s.isNap);
      const days = new Map(dayRows.map((d) => [d.day, d]));
      const night = mains.find((s) => s.day === day) ?? null;
      const before = mains.filter((s) => s.day < day && s.day >= addDays(day, -30));
      const history = before.map((n) => factsOf(n, days));
      const avg = (k: keyof NightFacts) => mean(history.map((h) => h[k]).filter((v): v is number => v !== null));

      const stageRange: SleepView['stageRange'] = {};
      for (const k of STAGE_KEYS) {
        const r = typicalRange(before.map((n) => n[k]));
        if (r) stageRange[k] = r;
      }
      const m = days.get(day);
      // Rows from before the breakdown was stored: rebuilt from the day before, the stored total wins.
      const need =
        m?.needParts ??
        (m?.sleepNeed != null
          ? (() => {
              const p = sleepNeedParts(profile, days.get(addDays(day, -1)));
              return { ...p, base: p.base + (m.sleepNeed - needTotal(p)) };
            })()
          : null);
      const { from, to } = night ? nightWindow(night, Date.now() / 1000) : { from: 0, to: 0 };

      if (!alive) return;
      setView({
        night,
        naps: sleeps.filter((s) => s.isNap && s.day === day),
        facts: night ? factsOf(night, days) : null,
        usual: {
          asleep: avg('asleep'),
          hours: avg('hours'),
          efficiency: avg('efficiency'),
          disturbances: avg('disturbances'),
          restorative: avg('restorative'),
          restorativePct: avg('restorativePct'),
          consistency: avg('consistency'),
          highStress: avg('highStress'),
          latency: avg('latency'),
          awake: avg('awake'),
        },
        stageRange,
        need,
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
        edit: night?.edited ? editOf(night, edits) : null,
      });
    })().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [day, version, mode, profile]);

  return view;
}
