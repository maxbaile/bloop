import { useEffect, useState } from 'react';

import type { DayMetrics } from '@/lib/analytics/types';
import { vitalStatus, type VitalKey, type VitalStatus } from '@/lib/analytics/vitals';
import { addDays } from '@/lib/dates';
import { currentDb } from '@/lib/data/repo';
import { loadDays } from '@/lib/db/database';
import { useApp } from '@/lib/store';

export type Health = {
  vitals: VitalStatus[];
  /** Vitals measured last night that have a personal range. */
  measured: number;
  inRange: number;
  /** Last 14 nights (oldest first) per vital, for sparklines; skin as raw. */
  trend: Record<VitalKey, (number | null)[]>;
  hasNight: boolean;
};

/**
 * Skin temperature is left out: on a real strap its raw value jumps between two levels within
 * minutes (a gain or contact mode, ~8 °C apart at the assumed scale), so no °C deviation from it
 * can be trusted until the sensor is understood.
 */
const KEYS: VitalKey[] = ['restingHr', 'hrv', 'respRate'];

const pick = (m: DayMetrics | undefined, k: VitalKey): number | null =>
  !m ? null : k === 'skinTemp' ? (m.skinRaw ?? null) : k === 'respRate' ? (m.respRate ?? null) : m[k];

export function useHealth(day: string): Health | null {
  const version = useApp((s) => s.dataVersion);
  const mode = useApp((s) => s.mode);
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const days = await loadDays(await currentDb(), addDays(day, -30), day);
      const byDay = new Map(days.map((d) => [d.day, d]));
      const today = byDay.get(day);
      const before = days.filter((d) => d.day < day);
      const vitals = KEYS.map((k) => vitalStatus(k, pick(today, k), before.map((d) => pick(d, k))));
      const trend = Object.fromEntries(
        KEYS.map((k) => [k, Array.from({ length: 14 }, (_, i) => pick(byDay.get(addDays(day, i - 13)), k))]),
      ) as Health['trend'];
      const measured = vitals.filter((v) => v.inRange !== null);
      if (!alive) return;
      setHealth({
        vitals,
        measured: measured.length,
        inRange: measured.filter((v) => v.inRange).length,
        trend,
        hasNight: today?.sleepMinutes != null,
      });
    })();
    return () => {
      alive = false;
    };
  }, [day, version, mode]);

  return health;
}
