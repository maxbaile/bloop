/**
 * Live heart rate shared by every screen that shows it (Live tab, health monitor), plus the
 * activity being tracked. One 1 s ticker samples the strap's smoothed HR (or the demo signal)
 * into a 5-min trace and, while an activity runs, into its samples. The ticker keeps going
 * while an activity runs even if no screen is watching, so switching tabs loses nothing.
 *
 * An activity runs on wall-clock time: only the user's Pause pauses it. Neither a suspended ticker
 * (phone locked, app in the background) nor a lost signal (strap off the wrist, disconnected:
 * "Signal perdu") stops its clock; they leave holes in its samples, filled afterwards (catch-up,
 * live-session.ts): from the HR stored in the database in strap mode (live HR written once a
 * minute, the strap's history at each sync), regenerated in demo mode.
 *
 * A running activity is saved in `kv` (start, pauses) so an app kill doesn't lose it: the next
 * launch resumes it (restoreActivity) and refills its samples the same way. Once ended, it is
 * stored as a timed workout over [start, end] minus the user's pauses, its day re-scored from the
 * stored HR (saveManualActivity); the kv save is cleared only once the workout is stored.
 */
import { useSyncExternalStore } from 'react';

import { calories, strain } from '@/lib/analytics/strain';
import type { HRSample, Profile } from '@/lib/analytics/types';
import { strap } from '@/lib/ble/client';
import { modeDb, saveManualActivity } from '@/lib/data/repo';
import { hrRange, kvGet, kvSet } from '@/lib/db/database';
import {
  activeSeconds,
  counts,
  demoFill,
  demoHr as demoSignal,
  mergeSamples,
  activeAt,
  remainingStretches,
  tickGap,
  uncovered,
  type Pause,
  type Stretch,
} from '@/lib/live-session';
import { getState, log, type Mode } from '@/lib/store';

export { hrZone } from '@/lib/analytics/strain';
export { activeSeconds } from '@/lib/live-session';

const TRACE_SEC = 300;

export type Activity = {
  start: number;
  /** Set while paused. */
  pausedAt: number | null;
  /** Seconds spent paused before the current pause (sum of `pauses`). */
  pausedSec: number;
  /** The user's closed pauses, [from, to): left out of the samples and of the stored workout. */
  pauses: Pause[];
  /** Set once finished. */
  end: number | null;
  samples: HRSample[];
};

export type Live = { now: number; hr: number | null; trace: HRSample[]; activity: Activity | null };

/** A strap HR older than this is not a measurement of now (strap off the wrist, stream stalled). */
const HR_STALE_MS = 5000;

/** kv key of the running activity, in the current mode's database. */
const RUNNING_KEY = 'liveActivity';
/** `end`: ended, but not stored as a workout yet (the next launch stores it). */
type Saved = Pick<Activity, 'start' | 'pausedAt' | 'pausedSec'> & { at: number; end?: number; pauses?: Pause[] };
/** Seconds between saves of a running activity (`at`: when it was last seen running). */
const SAVE_EVERY = 15;
/** Stored HR is read again for the session's holes this often (s) while some remain. */
const CATCH_UP_EVERY = 60;
/** The 5-min trace is read again from the stored HR this often (s) while it has holes. */
const TRACE_REFILL_EVERY = 60;
/** After a held-up ticker, time left to the queued beats to be handled before the refill (s). */
const TRACE_SETTLE = 2;
/** An unfinished activity started longer ago than this is dropped at launch, not resumed. */
const RESTORE_MAX_AGE = 6 * 3600;

let snap: Live = { now: 0, hr: null, trace: [], activity: null };
/** Mode the snapshot was collected in: demo and strap samples never mix. */
let snapMode: Mode | null = null;
const listeners = new Set<() => void>();
/** Non-UI followers (the Lock Screen Live Activity): unlike listeners, they don't keep the ticker alive. */
const observers = new Set<(live: Live) => void>();
let observerError: string | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

let savedAt = 0;
/** Holes of the running activity still to fill from the stored HR (strap mode). */
let holes: Stretch[] = [];
let catchingUp = false;
let caughtUpAt = 0;
let lastSyncSeen: number | null = null;
let traceReading = false;
let traceReadAt = 0;
/** When to refill the trace after the ticker was held up (s), or null. */
let traceDueAt: number | null = null;
/** Since when the running activity has had no fresh HR ("Signal perdu"), or null. */
let lostSince: number | null = null;
/** kv writes chained, so a later state never lands before an earlier one. */
let saving: Promise<unknown> = Promise.resolve();

const nowSec = () => Math.floor(Date.now() / 1000);
const running = (a: Activity | null) => !!a && a.end === null && a.pausedAt === null;

/** Demo signal: a breathing resting rate, or a session that warms up, rolls and surges. */
const demoHr = (t: number, a: Activity | null) => demoSignal(t, a && running(a) ? activeSeconds(a, t) : null);

/** Fills the activity's holes with demo samples (demo) or queues them for the stored HR (strap). */
function fillHoles(a: Activity, stretch: Stretch, mode: Mode, now: number): Activity {
  if (mode === 'demo') {
    // Each second as the session was then (active time so far), not as it is now (paused, ended).
    const filled = demoFill(stretch, (t) => counts(a, t, now), (t) => demoSignal(t, activeAt(a, t)));
    const samples = mergeSamples(a.samples, filled, () => true);
    return samples === a.samples ? a : { ...a, samples };
  }
  holes.push(stretch);
  catchUp(mode);
  return a;
}

/**
 * Merges the stored HR over the activity's holes into its samples, so Strain, calories, zones and
 * averages catch up. Never awaited by the tick. Retried every minute while holes remain (live HR is
 * written once a minute, the strap's history at each sync), until the store covers them or a
 * history sync ran to completion after them.
 */
async function catchUp(mode: Mode) {
  if (catchingUp || !holes.length) return;
  catchingUp = true;
  caughtUpAt = nowSec();
  const start = snap.activity?.start;
  const fullSyncAt = getState().lastFullSync ?? 0;
  const asked = [...holes];
  try {
    const from = Math.min(...asked.map((h) => h[0]));
    const to = Math.max(...asked.map((h) => h[1]));
    const stored = await hrRange(await modeDb(mode), from, to + 1);
    const a = snap.activity;
    // Another activity, or another mode, since: its holes are not these.
    if (!a || a.start !== start || snapMode !== mode) return;
    const now = nowSec();
    const samples = mergeSamples(a.samples, stored, (t) => counts(a, t, now));
    // Holes found by ticks during the read stay queued.
    holes = [...remainingStretches(asked, stored, fullSyncAt), ...holes.slice(asked.length)];
    if (samples !== a.samples) {
      snap = { ...snap, activity: { ...a, samples } };
      emit();
    }
  } catch (e) {
    log(`Rattrapage de l’activité échoué : ${(e as Error).message}`);
  } finally {
    catchingUp = false;
  }
}

/**
 * Fills the 5-min trace's holes from the stored HR. The live stream skips seconds (a history sync, a
 * stalled notification, the ticker suspended in the background) that the strap's own record, brought
 * by the next sync, covers; the trace drew them as breaks. Beats received while the JS thread was busy
 * are still in the client's buffer: written first, so they are read back too. Never awaited by the tick.
 */
async function refillTrace(mode: Mode) {
  if (traceReading) return;
  traceReading = true;
  traceReadAt = nowSec();
  traceDueAt = null;
  try {
    await strap.flushLive();
    const now = nowSec();
    const stored = await hrRange(await modeDb(mode), now - TRACE_SEC, now + 1);
    if (snapMode !== mode) return;
    const trace = mergeSamples(snap.trace, stored, (t) => t > snap.now - TRACE_SEC);
    if (trace !== snap.trace) {
      snap = { ...snap, trace };
      emit();
    }
  } catch (e) {
    log(`Lecture de la FC enregistrée échouée : ${(e as Error).message}`);
  } finally {
    traceReading = false;
  }
}

function emit() {
  for (const l of listeners) l();
  for (const o of observers) {
    try {
      o(snap);
    } catch (e) {
      // Logged once per distinct failure: this runs every second.
      const message = (e as Error).message;
      if (message !== observerError) log(`Suivi de l’activité en échec : ${message}`);
      observerError = message;
    }
  }
}

/** Follows every change of the live snapshot (each tick, start, pause, end) outside React. */
export function observeLive(o: (live: Live) => void) {
  observers.add(o);
  return () => {
    observers.delete(o);
  };
}

export const getLive = (): Live => snap;

function tick() {
  const now = nowSec();
  const s = getState();
  if (snapMode !== s.mode) {
    snap = { now: 0, hr: null, trace: [], activity: null };
    snapMode = s.mode;
    holes = [];
    lostSince = null;
  }
  let a = snap.activity;
  const fresh = s.worn !== false && s.hrAt !== null && Date.now() - s.hrAt <= HR_STALE_MS;
  const hr = s.mode === 'demo' ? demoHr(now, a) : fresh ? s.hr : null;
  // The clock runs on: a suspended ticker leaves a hole in the samples, filled from the stored HR
  // (or the demo signal). No fresh HR (strap off, disconnected) just adds no sample: "Signal perdu".
  const synced = s.lastSync !== lastSyncSeen;
  lastSyncSeen = s.lastSync;
  if (a && a.end === null) {
    const gap = tickGap(snap.now, now, a.start);
    if (gap) a = fillHoles(a, gap, s.mode, now);
    // Signal back: the strap may have recorded the lost stretch, the next sync brings it.
    if (hr == null && running(a)) lostSince ??= now;
    else if (hr != null && lostSince !== null) {
      if (lostSince < now) a = fillHoles(a, [lostSince, now - 1], s.mode, now);
      lostSince = null;
    }
    // A sync just finished, or a minute went by: the holes may be in the store now.
    if (holes.length && (synced || now - caughtUpAt >= CATCH_UP_EVERY)) catchUp(s.mode);
  }
  const trace = snap.trace.filter((p) => p.ts > now - TRACE_SEC);
  // Demo: start with five minutes already drawn, as if the strap had been streaming.
  if (s.mode === 'demo' && !trace.length) for (let t = now - TRACE_SEC + 1; t < now; t++) trace.push({ ts: t, bpm: demoHr(t, null) });
  if (hr != null) trace.push({ ts: now, bpm: hr });
  if (snap.now && tickGap(snap.now, now, 0)) traceDueAt = now + TRACE_SETTLE;
  const due = synced || now - traceReadAt >= TRACE_REFILL_EVERY || (traceDueAt !== null && now >= traceDueAt);
  if (s.mode !== 'demo' && due && uncovered([now - TRACE_SEC + 1, now], trace).length) {
    refillTrace(s.mode);
  }
  let activity = a;
  if (a && running(a) && hr != null && a.samples.at(-1)?.ts !== now) {
    a.samples.push({ ts: now, bpm: hr });
    activity = { ...a };
  }
  snap = { now, hr, trace, activity };
  emit();
  if (running(activity) && now - savedAt >= SAVE_EVERY) saveRunning(activity, s.mode);
  if (!listeners.size && !running(activity) && timer) {
    clearInterval(timer);
    timer = null;
  }
}

function ensureTicker() {
  if (timer) return;
  timer = setInterval(tick, 1000);
  setTimeout(tick, 0);
}

function subscribe(l: () => void) {
  listeners.add(l);
  ensureTicker();
  return () => {
    listeners.delete(l);
  };
}

function setActivity(activity: Activity | null) {
  snap = { ...snap, activity };
  emit();
}

/** Saves the activity (null: clears the save) in the database of the mode it was recorded in. */
function saveRunning(a: Activity | null, mode: Mode) {
  savedAt = nowSec();
  const value: Saved | null = a && {
    start: a.start,
    pausedAt: a.pausedAt,
    pausedSec: a.pausedSec,
    pauses: a.pauses,
    at: savedAt,
  };
  if (value && a?.end != null) value.end = a.end;
  const write = saving.then(async () => kvSet(await modeDb(mode), RUNNING_KEY, value));
  saving = write.catch((e) => log(`Activité en cours non sauvée : ${(e as Error).message}`));
  return write;
}

/**
 * Stores an ended activity as a timed workout, then clears its kv save, unless another activity was
 * started meanwhile (its own save replaced it). A failure leaves the save for the next launch.
 */
function storeEnded(a: Activity & { end: number }, mode: Mode) {
  // The live HR is written to the database once a minute: its last samples must be in to be scored.
  const flushed = mode === 'strap' ? strap.flushLive() : Promise.resolve();
  flushed
    .then(() => {
      // A pause still open at the end runs to it.
      const pauses: Pause[] = a.pausedAt !== null ? [...a.pauses, [a.pausedAt, a.end]] : a.pauses;
      const paused = a.end - a.start - activeSeconds(a, a.end);
      return saveManualActivity({ start: a.start, end: a.end, paused, pauses }, a.samples, mode);
    })
    .then(() => {
      // Another activity started since owns the save now, running or ended and still storing.
      if (snap.activity && snap.activity.start !== a.start) return;
      return saveRunning(null, mode);
    })
    .catch((e) => log(`Activité non enregistrée : ${(e as Error).message}`));
}

/**
 * At launch: resumes an activity the app was killed during, if it started less than 6 h ago. Its
 * clock ran on meanwhile; its samples are refilled from the start (stored HR, or demo signal).
 */
export async function restoreActivity() {
  const mode = getState().mode;
  const saved = await kvGet<Saved>(await modeDb(mode), RUNNING_KEY);
  if (!saved || snap.activity) return;
  if (saved.end !== undefined) {
    const { start, pausedAt, pausedSec, end } = saved;
    const ended: Activity & { end: number } = { start, pausedAt, pausedSec, pauses: saved.pauses ?? [], end, samples: [] };
    // Demo scores the workout from its samples: regenerate them (strap scores the stored HR).
    if (mode === 'demo') ended.samples = fillHoles(ended, [start, end], mode, end).samples;
    return storeEnded(ended, mode);
  }
  const now = nowSec();
  if (now - saved.start > RESTORE_MAX_AGE) {
    await saveRunning(null, mode);
    return;
  }
  const { start, pausedAt, pausedSec } = saved;
  holes = [];
  lostSince = null;
  const activity: Activity = { start, pausedAt, pausedSec, pauses: saved.pauses ?? [], end: null, samples: [] };
  // `now` set so the ticker doesn't see the stretch since the start as a hole a second time.
  snap = snapMode === mode ? { ...snap, now, activity } : { now, hr: null, trace: [], activity };
  snapMode = mode;
  // Samples from the start, so the session's Strain doesn't restart from zero (once in place: the
  // catch-up only fills the activity on screen).
  snap = { ...snap, activity: fillHoles(activity, [start, now], mode, now) };
  emit();
  saveRunning(activity, mode);
  ensureTicker();
}

export function useLive(): Live {
  return useSyncExternalStore(subscribe, () => snap);
}

export function startActivity() {
  const a: Activity = { start: nowSec(), pausedAt: null, pausedSec: 0, pauses: [], end: null, samples: [] };
  holes = [];
  lostSince = null;
  setActivity(a);
  saveRunning(a, getState().mode);
  ensureTicker();
}

export function togglePause() {
  const a = snap.activity;
  if (!a || a.end !== null) return;
  const now = nowSec();
  const next: Activity =
    a.pausedAt === null
      ? { ...a, pausedAt: now }
      : {
          ...a,
          pausedAt: null,
          pausedSec: a.pausedSec + now - a.pausedAt,
          pauses: [...a.pauses, [a.pausedAt, now]],
        };
  setActivity(next);
  saveRunning(next, getState().mode);
}

/**
 * Ends the activity and keeps it as a timed workout over [start, end], the user's pauses cut out:
 * scored from the stored HR (strap; the engine re-scores it as the strap's history comes in) or
 * from its samples, holes filled (demo).
 */
export function endActivity() {
  const a = snap.activity;
  if (!a || a.end !== null) return;
  const done = { ...a, end: nowSec() };
  const mode = getState().mode;
  setActivity(done);
  saveRunning(done, mode);
  storeEnded(done, mode);
}

export function closeActivity() {
  setActivity(null);
}

export type ActivityStats = { seconds: number; strain: number; avgHr: number | null; maxHr: number | null; calories: number };

export function activityStats(a: Activity, now: number, profile: Profile, restingHr: number, maxHr: number): ActivityStats {
  const s = a.samples;
  let sum = 0;
  let top = 0;
  for (const p of s) {
    sum += p.bpm;
    if (p.bpm > top) top = p.bpm;
  }
  return {
    seconds: activeSeconds(a, now),
    strain: s.length > 1 ? strain(s, restingHr, maxHr) : 0,
    avgHr: s.length ? Math.round(sum / s.length) : null,
    maxHr: s.length ? top : null,
    // One sample a second, so the window is the sample count; pause gaps are not billed.
    calories: s.length > 1 ? Math.round(calories(s, profile, restingHr, maxHr, s.length)) : 0,
  };
}
