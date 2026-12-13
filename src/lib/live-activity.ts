/**
 * Lock Screen Live Activity of the session timed in Live (src/lib/live.ts), driven from the data
 * layer rather than the Live tab, which isn't rendered while the phone is locked.
 *
 * - Follows the live snapshot (observeLive): each 1 s tick of src/lib/live.ts samples the strap's
 *   HR (or the demo signal) into the session, the same samples the Live tab scores. The strap's HR
 *   notifications keep the app running while locked (bluetooth-central), so the ticker keeps going.
 *   As a safety net, a strap HR arriving while that ticker lags still refreshes the HR shown.
 * - Starts the Live Activity with the session, refreshes HR / Strain / calories at most every 5 s
 *   (pause, resume, signal lost at once), ends it with the final state, dismissed 2 min later.
 * - At launch (attachLiveActivity, after restoreActivity): a resumed session takes over the Live
 *   Activity left by the previous run, or starts a new one; any other one left behind is ended.
 *
 * Reads only what the app already has: no BLE command.
 */
import { after, type LiveActivity } from 'expo-widgets';

import { TIMED_NAME, UNTYPED_ICON } from '@/lib/analytics/activity-view';
import { effectiveMaxHr } from '@/lib/analytics/strain';
import { currentDb } from '@/lib/data/repo';
import { addDays, todayKey } from '@/lib/dates';
import { loadDays } from '@/lib/db/database';
import { activityStats, getLive, observeLive, type Activity, type Live } from '@/lib/live';
import {
  activityProps,
  END_LINGER_MS,
  PUSH_EVERY_MS,
  pushedOf,
  restingHrOf,
  sessionStatus,
  shouldPush,
  STALE_AFTER_MS,
  timerKey,
  timerOf,
  urgent,
  type Pushed,
  type WorkoutActivityProps,
} from '@/lib/live-activity-model';
import { getState, log, subscribe } from '@/lib/store';
import WorkoutActivity from '@/widgets/workout-activity';

/** A refused start (Live Activities off, app in the background) is retried this often. */
const RETRY_START_MS = 30_000;
/** The ticker is considered lagging once its last sample is this old (s). */
const TICK_LAG_S = 3;

type Session = {
  /** Start (s) of the Live session it shows. */
  start: number;
  instance: LiveActivity<WorkoutActivityProps> | null;
  last: Pushed | null;
  /** Ended, or dismissed by the user: left alone until the next session. */
  done: boolean;
  failedAt: number;
};

let session: Session | null = null;
let attached = false;
let restingHr = 60;
/** ActivityKit calls in order: an update never lands after the end. */
let queue: Promise<unknown> = Promise.resolve();
let lastError: string | null = null;

function report(what: string, e: unknown) {
  const message = `${what} : ${(e as Error)?.message ?? String(e)}`;
  if (message !== lastError) log(message);
  lastError = message;
}

function enqueue(what: string, op: () => Promise<unknown>) {
  queue = queue.then(op).catch((e) => report(what, e));
  return queue;
}

/** Ends Live Activities left by an earlier run (or a session that vanished) at once. */
function endAll(keep: LiveActivity<WorkoutActivityProps> | null = null) {
  if (!WorkoutActivity) return;
  let all: LiveActivity<WorkoutActivityProps>[] = [];
  try {
    all = WorkoutActivity.getInstances() as LiveActivity<WorkoutActivityProps>[];
  } catch (e) {
    report('Live Activities illisibles', e);
  }
  for (const la of all) {
    if (keep && la.getId() === keep.getId()) continue;
    enqueue('Fin de Live Activity échouée', () => la.end('immediate'));
  }
}

/** Resting HR the Live tab scores this session with (today's, else the 30-day mean). */
async function loadRestingHr() {
  try {
    const today = todayKey();
    restingHr = restingHrOf(await loadDays(await currentDb(), addDays(today, -30), today), today);
  } catch {
    // keep the previous value (60 before the first load, as the Live tab while loading)
  }
}

function propsOf(a: Activity, now: number, hr: number | null): WorkoutActivityProps {
  const { profile } = getState();
  const maxHr = effectiveMaxHr(profile);
  const stats = activityStats(a, now, profile, restingHr, maxHr);
  return activityProps(a, hr, maxHr, stats, TIMED_NAME, UNTYPED_ICON);
}

function onLive(live: Live) {
  if (!attached || !WorkoutActivity) return;
  const a = live.activity;

  if (!a || (session && session.start !== a.start)) {
    // Closed, replaced, or gone with a mode switch: a session still showing ends now.
    if (session && !session.done && session.instance) {
      const instance = session.instance;
      enqueue('Fin de Live Activity échouée', () => instance.end('immediate'));
    }
    session = null;
    if (!a) return;
  }

  if (!session) {
    if (a.end !== null) return; // ended before it could be shown
    session = { start: a.start, instance: null, last: null, done: false, failedAt: 0 };
    loadRestingHr();
  }
  const s = session;
  if (s.done) return;
  const nowMs = Date.now();

  if (!s.instance) {
    if (a.end !== null || nowMs - s.failedAt < RETRY_START_MS) return;
    const props = propsOf(a, live.now, live.hr);
    try {
      // A new session: whatever an earlier one left on the Lock Screen goes.
      endAll();
      s.instance = WorkoutActivity.start(props, 'bloop://live', new Date(nowMs + STALE_AFTER_MS));
      s.last = pushedOf(props, sessionStatus(a, live.hr), nowMs);
    } catch (e) {
      // Live Activities turned off in Settings, or not allowed from the background.
      s.failedAt = nowMs;
      report('Live Activity non démarrée', e);
    }
    return;
  }

  const status = sessionStatus(a, live.hr);
  const head = { status, timer: timerKey(timerOf(a, status)) };
  // Cheap check first: the stats walk every sample of the session.
  if (!urgent(s.last, head) && nowMs - s.last!.at < PUSH_EVERY_MS) return;
  const props = propsOf(a, live.now, live.hr);
  const next = pushedOf(props, status, nowMs);
  if (!shouldPush(s.last, next, nowMs)) return;
  s.last = next;
  const instance = s.instance;

  if (status === 'ended') {
    s.done = true;
    enqueue('Fin de Live Activity échouée', () =>
      instance.end(after(new Date(nowMs + END_LINGER_MS)), props, new Date(nowMs)),
    );
    return;
  }
  enqueue('Mise à jour de la Live Activity échouée', async () => {
    try {
      await instance.update(props, new Date(nowMs + STALE_AFTER_MS));
    } catch (e) {
      // Gone: swiped away by the user (or ended by iOS after 8 h). Not brought back for this session.
      if (session === s) s.done = true;
      throw e;
    }
  });
}

/** A strap HR while the 1 s ticker lags (frozen in the background): shown without waiting for it. */
let lastHrAt: number | null = null;
function onStore() {
  const { hr, hrAt, mode } = getState();
  if (hrAt === lastHrAt) return;
  lastHrAt = hrAt;
  const live = getLive();
  if (mode !== 'strap' || !live.activity || live.activity.end !== null || hr == null) return;
  const now = Math.floor(Date.now() / 1000);
  if (now - live.now < TICK_LAG_S) return;
  // The session runs on wall-clock time (only the user's Pause stops it): the timer needs no
  // correction; Strain and calories catch up once the ticker fills the stretch it missed.
  onLive({ ...live, now, hr });
}

/**
 * Starts following Live, once, after restoreActivity: a resumed session re-attaches to the Live
 * Activity it left (the first one found; others end), any Live Activity without a session ends.
 */
export function attachLiveActivity() {
  if (attached || !WorkoutActivity) return;
  attached = true;
  const a = getLive().activity;
  if (a && a.end === null) {
    let found: LiveActivity<WorkoutActivityProps> | null = null;
    try {
      found = (WorkoutActivity.getInstances()[0] as LiveActivity<WorkoutActivityProps> | undefined) ?? null;
    } catch (e) {
      report('Live Activities illisibles', e);
    }
    // `last` null: the first snapshot refreshes it with the resumed session.
    session = { start: a.start, instance: found, last: null, done: false, failedAt: 0 };
    loadRestingHr();
    endAll(found);
  } else {
    endAll();
  }
  observeLive(onLive);
  subscribe(onStore);
  onLive(getLive());
}
