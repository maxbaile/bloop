/**
 * App-level data access: picks the demo or strap database based on the mode, persists settings,
 * and drives recomputation.
 */
import type { Profile } from '@/lib/analytics/types';
import { addDays, dayKeyOfTs, todayKey } from '@/lib/dates';
import { kvGet, kvSet, oldestHrTs, openDb, type DB } from '@/lib/db/database';
import { seedDemo } from '@/lib/demo/seed';
import { bumpData, getState, log, setState, type Mode } from '@/lib/store';

import { recomputeDays } from './recompute';

/** Settings always live in the real database. */
const settingsDb = () => openDb('bloop.db');

export const currentDb = (): Promise<DB> =>
  openDb(getState().mode === 'demo' ? 'bloop-demo.db' : 'bloop.db');

type Settings = { mode: Mode; profile: Profile; device: { id: string; name: string } | null; lastSync: number | null };

export async function loadSettings(): Promise<Partial<Settings>> {
  const db = await settingsDb();
  const [mode, profile, device, lastSync] = await Promise.all([
    kvGet<Mode>(db, 'mode'),
    kvGet<Profile>(db, 'profile'),
    kvGet<Settings['device']>(db, 'device'),
    kvGet<number>(db, 'lastSync'),
  ]);
  return {
    ...(mode ? { mode } : {}),
    ...(profile ? { profile: { ...getState().profile, ...profile } } : {}),
    device,
    lastSync,
  };
}

export async function saveSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
  await kvSet(await settingsDb(), key, value);
}

let recomputing: Promise<void> | null = null;

/** Recompute [fromDay, today] on the strap DB, serialized so overlapping triggers queue up. */
export async function recompute(fromDay?: string) {
  const run = async () => {
    if (getState().mode !== 'strap') return;
    const db = await openDb('bloop.db');
    let from = fromDay;
    if (!from) {
      const oldest = await oldestHrTs(db);
      if (oldest === null) return;
      from = dayKeyOfTs(oldest);
    }
    const floor = addDays(todayKey(), -30);
    if (from < floor) from = floor;
    const t0 = Date.now();
    await recomputeDays(db, from, todayKey(), getState().profile, undefined, (done, total) =>
      setState({ recompute: done < total ? { done, total } : null }),
    );
    log(`Analyse ${from} → aujourd'hui en ${Date.now() - t0} ms`);
    bumpData();
  };
  const prev = recomputing ?? Promise.resolve();
  const next = prev.then(run, run);
  recomputing = next.finally(() => {
    if (recomputing === next) recomputing = null;
  });
  return next;
}

export async function ensureDemoSeeded(force = false) {
  const db = await openDb('bloop-demo.db');
  const seededAt = await kvGet<number>(db, 'seededAt');
  // Re-seed when stale so "today" always has fresh data.
  if (!force && seededAt && todayKey() === dayKeyOfTs(seededAt)) return;
  await seedDemo(db, getState().profile, (done, total) =>
    setState({ recompute: done < total ? { done, total } : null }),
  );
  bumpData();
}

export async function setMode(mode: Mode) {
  setState({ mode });
  await saveSetting('mode', mode);
  if (mode === 'demo') await ensureDemoSeeded();
  bumpData();
}

export async function updateProfile(profile: Profile) {
  setState({ profile });
  await saveSetting('profile', profile);
  if (getState().mode === 'demo') await ensureDemoSeeded(true);
  else await recompute(addDays(todayKey(), -30));
}
