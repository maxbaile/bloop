/**
 * Live heart rate shared by every screen that shows it (Live tab, health monitor), plus the
 * activity being tracked. One 1 s ticker samples the strap's smoothed HR (or the demo signal)
 * into a 5-min trace and, while an activity runs, into its samples. The ticker keeps going
 * while an activity runs even if no screen is watching, so switching tabs loses nothing.
 *
 * A running activity is saved in `kv` (start, pauses) so an app kill doesn't lose it: the next
 * launch resumes it (restoreActivity), its samples restarting empty. Once ended, it is stored as a
 * timed workout and its day re-scored from the stored HR (saveManualActivity); the kv save is
 * cleared only once the workout is stored.
 */
import { useSyncExternalStore } from 'react';

import { calories, strain } from '@/lib/analytics/strain';
import type { HRSample, Profile } from '@/lib/analytics/types';
import { strap } from '@/lib/ble/client';
import { modeDb, saveManualActivity } from '@/lib/data/repo';
import { kvGet, kvSet } from '@/lib/db/database';
import { getState, log, type Mode } from '@/lib/store';

const TRACE_SEC = 300;

export type Activity = {
  start: number;
  /** Set while paused. */
  pausedAt: number | null;
  /** Seconds spent paused before the current pause. */
  pausedSec: number;
  /** Set once finished. */
  end: number | null;
  samples: HRSample[];
};

export type Live = { now: number; hr: number | null; trace: HRSample[]; activity: Activity | null };

/** Longest tick gap still counted as tracked time; past it the gap was not measured. */
const MAX_TICK_GAP = 5;
/** A strap HR older than this is not a measurement of now (strap off the wrist, stream stalled). */
const HR_STALE_MS = 5000;

/** kv key of the running activity, in the current mode's database. */
const RUNNING_KEY = 'liveActivity';
/** `end`: ended, but not stored as a workout yet (the next launch stores it). */
type Saved = Pick<Activity, 'start' | 'pausedAt' | 'pausedSec'> & { at: number; end?: number };
/** Seconds between saves of a running activity: its auto-pauses grow pausedSec on their own. */
const SAVE_EVERY = 15;
/** An unfinished activity started longer ago than this is dropped at launch, not resumed. */
const RESTORE_MAX_AGE = 6 * 3600;

let snap: Live = { now: 0, hr: null, trace: [], activity: null };
/** Mode the snapshot was collected in: demo and strap samples never mix. */
let snapMode: Mode | null = null;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

let savedAt = 0;
/** kv writes chained, so a later state never lands before an earlier one. */
let saving: Promise<unknown> = Promise.resolve();

const nowSec = () => Math.floor(Date.now() / 1000);
const running = (a: Activity | null) => !!a && a.end === null && a.pausedAt === null;

/** Active time, pauses excluded. */
export function activeSeconds(a: Activity, now: number): number {
  const until = a.end ?? now;
  const pausedNow = a.pausedAt !== null ? until - a.pausedAt : 0;
  return Math.max(0, until - a.start - a.pausedSec - pausedNow);
}

/** Demo signal: a breathing resting rate, or a session that warms up, rolls and surges. */
function demoHr(t: number, a: Activity | null): number {
  const noise = Math.random() - 0.5;
  if (a && running(a)) {
    const e = activeSeconds(a, t);
    const effort = 132 + 14 * Math.sin(e / 70) + (e % 300 > 230 ? 22 : 0);
    const warm = 1 - Math.exp(-e / 45);
    return Math.round(66 + (effort - 66) * warm + noise * 3);
  }
  return Math.round(62 + 2 * Math.sin(t / 11) + 2.5 * Math.sin(t / 53) + noise);
}

function emit() {
  for (const l of listeners) l();
}

function tick() {
  const now = nowSec();
  const s = getState();
  if (snapMode !== s.mode) {
    snap = { now: 0, hr: null, trace: [], activity: null };
    snapMode = s.mode;
  }
  let a = snap.activity;
  const fresh = s.worn !== false && s.hrAt !== null && Date.now() - s.hrAt <= HR_STALE_MS;
  const hr = s.mode === 'demo' ? demoHr(now, a) : fresh ? s.hr : null;
  // Unmeasured time is not tracked time: a suspended ticker (phone locked, app in background) or
  // no fresh HR (strap off the wrist or disconnected) counts as a pause, or the duration would
  // outgrow the samples that strain, calories and zones are computed from.
  const last = a ? Math.max(snap.now, a.start, a.samples.at(-1)?.ts ?? 0) : 0;
  if (a && running(a)) {
    const gap = hr == null ? now - last : now - last > MAX_TICK_GAP ? now - last - 1 : 0;
    if (gap > 0) a = { ...a, pausedSec: a.pausedSec + gap };
  }
  const trace = snap.trace.filter((p) => p.ts > now - TRACE_SEC);
  // Demo: start with five minutes already drawn, as if the strap had been streaming.
  if (s.mode === 'demo' && !trace.length) for (let t = now - TRACE_SEC + 1; t < now; t++) trace.push({ ts: t, bpm: demoHr(t, null) });
  if (hr != null) trace.push({ ts: now, bpm: hr });
  let activity = a;
  if (a && running(a) && hr != null) {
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
  const value: Saved | null = a && { start: a.start, pausedAt: a.pausedAt, pausedSec: a.pausedSec, at: savedAt };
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
      const paused = a.end - a.start - activeSeconds(a, a.end);
      return saveManualActivity({ start: a.start, end: a.end, paused }, a.samples, mode);
    })
    .then(() => {
      // Another activity started since owns the save now, running or ended and still storing.
      if (snap.activity && snap.activity.start !== a.start) return;
      return saveRunning(null, mode);
    })
    .catch((e) => log(`Activité non enregistrée : ${(e as Error).message}`));
}

/**
 * At launch: resumes an activity the app was killed during, if it started less than 6 h ago. The
 * time since its last save was not measured by the app: it counts as paused, like a locked phone.
 */
export async function restoreActivity() {
  const mode = getState().mode;
  const saved = await kvGet<Saved>(await modeDb(mode), RUNNING_KEY);
  if (!saved || snap.activity) return;
  if (saved.end !== undefined) {
    const { start, pausedAt, pausedSec, end } = saved;
    return storeEnded({ start, pausedAt, pausedSec, end, samples: [] }, mode);
  }
  const now = nowSec();
  if (now - saved.start > RESTORE_MAX_AGE) {
    await saveRunning(null, mode);
    return;
  }
  const dead = saved.pausedAt === null ? Math.max(0, now - saved.at) : 0;
  const { start, pausedAt, pausedSec } = saved;
  const activity: Activity = { start, pausedAt, pausedSec: pausedSec + dead, end: null, samples: [] };
  // `now` set so the ticker doesn't count the dead time a second time.
  snap = snapMode === mode ? { ...snap, now, activity } : { now, hr: null, trace: [], activity };
  snapMode = mode;
  emit();
  saveRunning(activity, mode);
  ensureTicker();
}

export function useLive(): Live {
  return useSyncExternalStore(subscribe, () => snap);
}

export function startActivity() {
  const a: Activity = { start: nowSec(), pausedAt: null, pausedSec: 0, end: null, samples: [] };
  setActivity(a);
  saveRunning(a, getState().mode);
  ensureTicker();
}

export function togglePause() {
  const a = snap.activity;
  if (!a || a.end !== null) return;
  const now = nowSec();
  const next =
    a.pausedAt === null ? { ...a, pausedAt: now } : { ...a, pausedAt: null, pausedSec: a.pausedSec + now - a.pausedAt };
  setActivity(next);
  saveRunning(next, getState().mode);
}

/**
 * Ends the activity and keeps it as a timed workout over [start, end]. Pauses are stored but not
 * cut out of it: Live pauses whenever the phone is locked, while the strap keeps recording.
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

/** Zone 0–5 by % of max HR (50/60/70/80/90), as WHOOP's live view. */
export function hrZone(hr: number | null, maxHr: number): number {
  if (!hr) return 0;
  const p = hr / maxHr;
  return p >= 0.9 ? 5 : p >= 0.8 ? 4 : p >= 0.7 ? 3 : p >= 0.6 ? 2 : p >= 0.5 ? 1 : 0;
}
