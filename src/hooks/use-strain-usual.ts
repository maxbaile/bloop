import { useEffect, useState } from 'react';

import { mean } from '@/lib/analytics/stats';
import { zoneGroups } from '@/lib/analytics/strain-view';
import { addDays } from '@/lib/dates';
import { currentDb } from '@/lib/data/repo';
import { loadDays } from '@/lib/db/database';
import { useApp } from '@/lib/store';

/** 30-day averages before `day` of what the strain screen compares with. */
export type StrainUsual = { zLow: number | null; zHigh: number | null; calories: number | null; maxHr: number | null };

export function useStrainUsual(day: string): StrainUsual | null {
  const version = useApp((s) => s.dataVersion);
  const mode = useApp((s) => s.mode);
  const [usual, setUsual] = useState<StrainUsual | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const days = await loadDays(await currentDb(), addDays(day, -30), addDays(day, -1));
      const worn = days.filter((d) => d.strain !== null);
      const avg = (f: (d: (typeof worn)[number]) => number | null) =>
        mean(worn.map(f).filter((v): v is number => v !== null));
      if (!alive) return;
      setUsual({
        zLow: avg((d) => zoneGroups(d.zones).low),
        zHigh: avg((d) => zoneGroups(d.zones).high),
        calories: avg((d) => d.calories),
        maxHr: avg((d) => d.maxHr),
      });
    })().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [day, version, mode]);

  return usual;
}
