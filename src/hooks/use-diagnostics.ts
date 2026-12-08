import { useEffect, useState } from 'react';

import { loadMetrics, openDb, streamCounts, type MetricPoint } from '@/lib/db/database';
import { sampleDevices } from '@/lib/diagnostics';
import { useApp } from '@/lib/store';

const KEYS = [
  'phone_batt',
  'phone_chg',
  'phone_lowpower',
  'strap_batt',
  'strap_chg',
  'link',
  'bg',
  'notif_rate',
  'live_rr_in',
  'live_rr_kept',
  'sync_records',
  'sync_hr',
  'sync_rr',
  'sync_s',
  'connect',
] as const;

export type Diagnostics = {
  m: Record<(typeof KEYS)[number], MetricPoint[]>;
  counts24: { hr: number; rr: number };
  now: number;
};

/** Last 48 h of technical metrics, refreshed every minute and after each sync. */
export function useDiagnostics(): Diagnostics | null {
  const version = useApp((s) => s.dataVersion);
  const [data, setData] = useState<Diagnostics | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    sampleDevices(true);
    const id = setInterval(() => setTick((t) => t + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      const db = await openDb('bloop.db');
      const now = Math.floor(Date.now() / 1000);
      const [m, counts24] = await Promise.all([loadMetrics(db, [...KEYS], now - 48 * 3600), streamCounts(db, now - 86_400)]);
      if (alive) setData({ m: m as Diagnostics['m'], counts24, now });
    })();
    return () => {
      alive = false;
    };
  }, [version, tick]);

  return data;
}
