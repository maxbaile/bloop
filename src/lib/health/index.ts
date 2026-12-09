/**
 * Apple Health export (write-only). Runs after each analysis in strap mode. Every write replaces
 * Bloop's own samples in its window, so re-sending is safe and nothing duplicates.
 * The phone refuses Health writes while locked: a failed run is simply retried next time.
 */
import { BloopHealth, type HealthQuantity } from '@modules/bloop-health';

import { addDays, dayBounds, todayKey } from '@/lib/dates';
import { hrRange, kvGet, kvSet, loadDays, loadSleeps, loadWorkouts, openDb, type DB } from '@/lib/db/database';
import { getState, log, setState } from '@/lib/store';

import { minuteHr, nightVitals, sleepSpans, workoutSpans } from './spans';

export const healthAvailable = BloopHealth?.isAvailable() ?? false;

/** First export covers 30 days; later ones re-send the last 2 days (recomputed nights). */
const FIRST_DAYS = 30;
const RESEND_DAYS = 2;
const HR_OVERLAP_S = 600;
/** Oldest HR stored since the last export (history offload): HR is re-sent from there. */
const HR_DIRTY = 'healthHrDirtyFrom';

/**
 * Record that HR down to `ts` was just stored. An offload after a long disconnect brings HR older
 * than the export cursor, which an export run in the meantime (foreground) may already have
 * moved to "now": without this, those hours would never reach Health.
 */
export async function noteHrStored(db: DB, ts: number) {
  const prev = await kvGet<number>(db, HR_DIRTY);
  if (prev === null || ts < prev) await kvSet(db, HR_DIRTY, ts);
}

/** Oldest day recomputed since the last export: its nights, vitals and workouts are re-sent. */
const DAYS_DIRTY = 'healthDaysDirtyFrom';

/** Called after an analysis run that rewrote days from `day` (e.g. after a long offload). */
export async function noteDaysRecomputed(db: DB, day: string) {
  const prev = await kvGet<string>(db, DAYS_DIRTY);
  if (prev === null || day < prev) await kvSet(db, DAYS_DIRTY, day);
}

export async function connectHealth(): Promise<string[]> {
  if (!BloopHealth || !healthAvailable) return [];
  await BloopHealth.requestAuthorization();
  return BloopHealth.authorizedTypes();
}

export const authorizedHealthTypes = (): string[] => (BloopHealth && healthAvailable ? BloopHealth.authorizedTypes() : []);

let running: Promise<void> | null = null;

export function exportToHealth(): Promise<void> {
  running ??= run().finally(() => {
    running = null;
  });
  return running;
}

async function run() {
  const st = getState();
  if (!BloopHealth || !healthAvailable || st.mode !== 'strap' || !st.health) return;
  const H = BloopHealth;
  const db = await openDb('bloop.db');
  const now = Math.floor(Date.now() / 1000);
  const hrTo = Math.floor(now / 60) * 60;
  const hrCursor = await kvGet<number>(db, 'healthHrTo');
  const oldestDay = addDays(todayKey(), -FIRST_DAYS);
  const daysDirty = await kvGet<string>(db, DAYS_DIRTY);
  let fromDay = addDays(todayKey(), hrCursor === null ? -FIRST_DAYS : -RESEND_DAYS);
  if (daysDirty !== null && daysDirty < fromDay) fromDay = daysDirty < oldestDay ? oldestDay : daysDirty;
  const windowStart = dayBounds(fromDay)[0];
  const allowed = new Set(H.authorizedTypes());
  const sent: string[] = [];

  try {
    // Heart rate, per minute, day by day from the cursor.
    if (allowed.has('heartRate')) {
      let from = hrCursor === null ? windowStart : Math.max(windowStart, hrCursor - HR_OVERLAP_S);
      // Backfilled HR behind the cursor: go back to it (bounded by the first-export depth).
      const dirty = await kvGet<number>(db, HR_DIRTY);
      if (dirty !== null) from = Math.min(from, Math.max(dirty, dayBounds(oldestDay)[0]));
      from = Math.floor(from / 60) * 60;
      let total = 0;
      while (from < hrTo) {
        const to = Math.min(hrTo, from + 86400);
        total += await H.replaceQuantity('heartRate', from, to, minuteHr(await hrRange(db, from, to)));
        await kvSet(db, 'healthHrTo', to);
        from = to;
      }
      // Clear the mark only if no newer offload moved it during this run.
      if (dirty !== null && (await kvGet<number>(db, HR_DIRTY)) === dirty) await kvSet(db, HR_DIRTY, null);
      sent.push(`${total} min de FC`);
    }

    const [days, sleeps, workouts] = await Promise.all([
      loadDays(db, fromDay, todayKey()),
      loadSleeps(db, fromDay, todayKey()),
      loadWorkouts(db, fromDay, todayKey()),
    ]);
    // Sessions of `fromDay` start the evening before: widen the window to the earliest one.
    const from = Math.min(windowStart, ...sleeps.map((s) => s.start), ...workouts.map((w) => w.start));

    const vitals = nightVitals(days, sleeps);
    for (const key of ['restingHeartRate', 'hrv', 'respiratoryRate'] as HealthQuantity[]) {
      // Health's only HRV type is SDNN; Bloop measures RMSSD, a different statistic. Not sent: an
      // empty replace also removes any value Bloop wrote earlier in the window.
      const samples = key === 'hrv' ? [] : vitals[key as keyof typeof vitals];
      if (allowed.has(key)) await H.replaceQuantity(key, from, now, samples);
    }
    if (allowed.has('sleep')) sent.push(`${await H.replaceSleep(from, now, sleepSpans(sleeps))} segments de sommeil`);
    if (allowed.has('workout')) sent.push(`${await H.replaceWorkouts(from, now, workoutSpans(workouts))} séances`);

    // Everything from that day is sent: clear the mark unless an analysis moved it meanwhile.
    if (daysDirty !== null && (await kvGet<string>(db, DAYS_DIRTY)) === daysDirty) await kvSet(db, DAYS_DIRTY, null);
    await kvSet(db, 'healthLastExport', now);
    setState({ healthLastExport: now });
    log(`Apple Santé : ${sent.join(', ') || 'rien à envoyer'}`);
  } catch (e) {
    log(`Apple Santé : export reporté (${(e as Error).message})`);
  }
}
