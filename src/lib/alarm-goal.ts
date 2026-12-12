/**
 * The goal alarm's view of the night (alarm.ts, goalWake): how long the wearer has slept so far
 * and tonight's need, from the streams synced through the night (every 15 min) and the stored days.
 * Read by the phone during the wake window only, at most every few minutes.
 */
import { bankedSleep } from '@/lib/alarm';
import { anchorRR } from '@/lib/analytics/hrv';
import { detectSleep } from '@/lib/analytics/sleep';
import { needTotal, nextNeedParts } from '@/lib/analytics/sleep-need';
import type { Profile, SleepSession } from '@/lib/analytics/types';
import { addDays, dayKeyOfTs } from '@/lib/dates';
import { loadDays, loadSleeps, loadStreams, type DB } from '@/lib/db/database';

/** Streams read back for tonight's sleep. */
const LOOK_BACK_S = 14 * 3600;
/** A sleep ending this close to the last data is still running (its tail may be trimmed). */
const RUNNING_S = 20 * 60;

/** The sleep still running at the end of the data, if any. */
export function runningSleep(sessions: SleepSession[], lastData: number): SleepSession | null {
  return sessions.filter((s) => s.end >= lastData - RUNNING_S).pop() ?? null;
}

/**
 * Minutes banked so far tonight (null: no running sleep found yet) and tonight's need (null without
 * yesterday's row), for the wake at `wakeAt`.
 */
export async function nightSoFar(
  db: DB,
  profile: Profile,
  wakeAt: number,
  now: number,
): Promise<{ banked: number | null; need: number | null }> {
  const yesterday = addDays(dayKeyOfTs(wakeAt), -1);
  const [{ hr, rr, gravity }, [prev], sleeps] = await Promise.all([
    loadStreams(db, now - LOOK_BACK_S, now + 1),
    loadDays(db, yesterday, yesterday),
    loadSleeps(db, yesterday, yesterday),
  ]);
  const main = sleeps.find((s) => !s.isNap);
  const naps = sleeps.filter((s) => s.isNap && (!main || s.end > main.end)).reduce((m, s) => m + s.asleep, 0);
  const need = prev ? needTotal(nextNeedParts(profile, prev, naps)) : null;
  if (!hr.length) return { banked: null, need };
  const lastData = hr[hr.length - 1].ts;
  const running = runningSleep(detectSleep(now - LOOK_BACK_S, lastData + 1, hr, anchorRR(rr, hr), gravity), lastData);
  return { banked: running ? bankedSleep(running, lastData, now) : null, need };
}
