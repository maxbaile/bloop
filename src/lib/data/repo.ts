/**
 * App-level data access: picks the demo or strap database based on the mode, persists settings,
 * and drives recomputation.
 */
import { AppState } from 'react-native';

import type { Profile } from '@/lib/analytics/types';
import { DEFAULT_ALARM, type AlarmSettings } from '@/lib/alarm';
import { exportToHealth, noteDaysRecomputed } from '@/lib/health';
import { afterRecompute, refreshScheduled, requestPermission } from '@/lib/notifications';
import { DEFAULT_NOTIF, type NotifSettings } from '@/lib/notifications/messages';
import { addDays, dayKeyOfTs, todayKey } from '@/lib/dates';
import { kvGet, kvSet, oldestHrTs, openDb, type DB } from '@/lib/db/database';
import { seedDemo } from '@/lib/demo/seed';
import { bumpData, getState, log, setState, type Mode } from '@/lib/store';

import { recomputeDays } from './recompute';

/** Settings always live in the real database. */
const settingsDb = () => openDb('bloop.db');

export const currentDb = (): Promise<DB> =>
  openDb(getState().mode === 'demo' ? 'bloop-demo.db' : 'bloop.db');

type Settings = {
  mode: Mode;
  profile: Profile;
  device: { id: string; name: string } | null;
  lastSync: number | null;
  alarm: AlarmSettings;
  alarmArmed: number | null;
  notif: NotifSettings;
  health: boolean;
  healthLastExport: number | null;
};

export async function loadSettings(): Promise<Partial<Settings>> {
  const db = await settingsDb();
  const [mode, profile, device, lastSync, alarm, alarmArmed, notif, health, healthLastExport] = await Promise.all([
    kvGet<Mode>(db, 'mode'),
    kvGet<Profile>(db, 'profile'),
    kvGet<Settings['device']>(db, 'device'),
    kvGet<number>(db, 'lastSync'),
    kvGet<AlarmSettings>(db, 'alarm'),
    kvGet<number>(db, 'alarmArmed'),
    kvGet<NotifSettings>(db, 'notif'),
    kvGet<boolean>(db, 'health'),
    kvGet<number>(db, 'healthLastExport'),
  ]);
  return {
    alarm: { ...DEFAULT_ALARM, ...alarm },
    notif: { ...DEFAULT_NOTIF, ...notif },
    alarmArmed,
    health: health ?? false,
    healthLastExport,
    ...(mode ? { mode } : {}),
    ...(profile ? { profile: { ...getState().profile, ...profile } } : {}),
    device,
    lastSync,
  };
}

export async function saveSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
  await kvSet(await settingsDb(), key, value);
}

/** Bump when the demo gains data (2: stress + journal, 3: night vitals, 4: workouts swing the wrist like a walk). */
const DEMO_SEED_VERSION = 4;

let recomputing: Promise<void> | null = null;

/**
 * Last moment the user was seen using the app (unix s): proof they were awake then. The app is in
 * the foreground only by the user's doing (a Bluetooth wake runs it in the background), so entering
 * or leaving the active state counts.
 */
let seenAwakeAt: number | null = null;
let appState = AppState.currentState;
const nowS = () => Math.floor(Date.now() / 1000);
AppState.addEventListener('change', (s) => {
  if (s === 'active' || appState === 'active') seenAwakeAt = nowS();
  appState = s;
});
function lastSeenAwake(): number | null {
  if (AppState.currentState === 'active') seenAwakeAt = nowS();
  return seenAwakeAt;
}

/** Bump when the engine gains a metric that past days should get (2: night vitals, 3: HR-anchored R-R, 4: beat continuity, 5: awake-in-bed edges, 3-h night, 6: HR coverage required, 7: workouts need motion, naps need a resting HR, 8: awake stress reference, calories billed on motion, 9: activity HR must drop when the wrist stops, 10: fidgeting is not activity for stress, 11: sleep stages from a model fitted on PSG, 12: awake-in-bed edges by their share of awake blocks, 13: activities and calories from walking minutes, not a moving wrist). */
const ANALYTICS_VERSION = 13;

/** Recompute the last 30 days once after an engine upgrade, else from `fallbackDay`. */
export async function recomputeAfterUpgrade(fallbackDay: string) {
  const db = await openDb('bloop.db');
  const v = (await kvGet<number>(db, 'analyticsVersion')) ?? 1;
  if (v >= ANALYTICS_VERSION) return recompute(fallbackDay);
  await recompute(addDays(todayKey(), -30));
  await kvSet(db, 'analyticsVersion', ANALYTICS_VERSION);
}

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
    await recomputeDays(
      db,
      from,
      todayKey(),
      getState().profile,
      undefined,
      (done, total) => setState({ recompute: done < total ? { done, total } : null }),
      lastSeenAwake(),
    );
    log(`Analyse ${from} → aujourd'hui en ${Date.now() - t0} ms`);
    await noteDaysRecomputed(db, from);
    bumpData();
    await afterRecompute().catch((e) => log(`Notifications : ${(e as Error).message}`));
    exportToHealth();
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
  const version = await kvGet<number>(db, 'seedVersion');
  // Re-seed when stale so "today" always has fresh data, or when the demo gained new data.
  if (!force && seededAt && todayKey() === dayKeyOfTs(seededAt) && version === DEMO_SEED_VERSION) return;
  await seedDemo(db, getState().profile, (done, total) =>
    setState({ recompute: done < total ? { done, total } : null }),
  );
  await kvSet(db, 'seedVersion', DEMO_SEED_VERSION);
  bumpData();
}

export async function setMode(mode: Mode) {
  setState({ mode });
  await saveSetting('mode', mode);
  if (mode === 'demo') await ensureDemoSeeded();
  // Boot only asks in strap mode, so entering it from onboarding or demo must ask too.
  if (mode === 'strap') void requestPermission().catch(() => false);
  bumpData();
  await refreshScheduled().catch(() => undefined);
}

export async function updateProfile(profile: Profile) {
  setState({ profile });
  await saveSetting('profile', profile);
  if (getState().mode === 'demo') await ensureDemoSeeded(true);
  else await recompute(addDays(todayKey(), -30));
}
