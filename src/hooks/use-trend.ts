import { useEffect, useState } from 'react';

import type { DayMetrics } from '@/lib/analytics/types';
import { PERIOD_DAYS, periodRange, type TrendPeriod } from '@/lib/analytics/trend-view';
import { addDays } from '@/lib/dates';
import { currentDb } from '@/lib/data/repo';
import { loadDays } from '@/lib/db/database';
import { useApp } from '@/lib/store';

/**
 * The days of one trend page and of the page before it (for the comparison), keyed by day.
 * Loads once per page, whatever metric is shown.
 */
export function useTrendDays(end: string, period: TrendPeriod, offset: number): Map<string, DayMetrics> | null {
  const version = useApp((s) => s.dataVersion);
  const mode = useApp((s) => s.mode);
  const [days, setDays] = useState<{ key: string; map: Map<string, DayMetrics> } | null>(null);
  const key = `${end}|${period}|${offset}|${version}|${mode}`;

  useEffect(() => {
    let alive = true;
    const { to } = periodRange(end, period, offset);
    const from = addDays(to, -(2 * PERIOD_DAYS[period] - 1));
    (async () => {
      const rows = await loadDays(await currentDb(), from, to);
      if (alive) setDays({ key, map: new Map(rows.map((d) => [d.day, d])) });
    })().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [key, end, period, offset]);

  // The previous page stays on screen while the next one loads, so paging does not flash.
  return days?.map ?? null;
}
