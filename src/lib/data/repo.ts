/**
 * App-level data access: picks the demo or strap database based on the mode, persists settings,
 * and drives recomputation.
 */
import { AppState } from 'react-native';

import { effectiveMaxHr } from '@/lib/analytics/strain';
import { labelFor, withAnswer } from '@/lib/analytics/activity-learn';
import { customKey, type CustomBehavior } from '@/lib/analytics/journal-catalog';
import { editOf, nextEdit, reshapeSession } from '@/lib/analytics/sleep-edits';
import type { SleepGoal } from '@/lib/analytics/sleep-score';
import type { HRSample, LabelAnswer, ManualSpan, Profile, SleepSession, Workout } from '@/lib/analytics/types';
import { manualWorkout } from '@/lib/analytics/workouts';
import { DEFAULT_ALARM, type AlarmSettings } from '@/lib/alarm';
import { exportToHealth, noteDaysRecomputed } from '@/lib/health';
import { afterRecompute, refreshJournalReminder, refreshScheduled, requestPermission } from '@/lib/notifications';
import { DEFAULT_NOTIF, type NotifSettings } from '@/lib/notifications/messages';
import { addDays, dayKeyOfTs, todayKey } from '@/lib/dates';
import {
  addCustomBehavior,
  addManualWorkout,
  addWorkout,
  deleteCustomBehavior,
  deleteLabels,
  deleteManualWorkout,
  deleteSleepEdit,
  deleteSleepRow,
  deleteWorkout,
  kvGet,
  kvSet,
  loadDays,
  loadLabels,
  loadSleepEdits,
  oldestHrTs,
  putSleep,
  saveSleepEdit,
  loadTracked,
  openDb,
  saveLabel,
  saveTracked,
  setJournal,
  type DB,
} from '@/lib/db/database';
import { seedDemo } from '@/lib/demo/seed';
import { bumpData, getState, log, setState, type Mode } from '@/lib/store';

import { recomputeDays } from './recompute';

/** Settings always live in the real database. */
const settingsDb = () => openDb('bloop.db');

/** The database a mode's data lives in. */
export const modeDb = (mode: Mode): Promise<DB> => openDb(mode === 'demo' ? 'bloop-demo.db' : 'bloop.db');

export const currentDb = (): Promise<DB> => modeDb(getState().mode);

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

/** Bump when the demo gains data (2: stress + journal, 3: night vitals, 4: workouts swing the wrist like a walk, 5: journal follow-ups and unlocked insights, 6: three weeks (a learned sleep need), sleep edits and a nap). */
const DEMO_SEED_VERSION = 6;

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

/** Bump when the engine gains a metric that past days should get (2: night vitals, 3: HR-anchored R-R, 4: beat continuity, 5: awake-in-bed edges, 3-h night, 6: HR coverage required, 7: workouts need motion, naps need a resting HR, 8: awake stress reference, calories billed on motion, 9: activity HR must drop when the wrist stops, 10: fidgeting is not activity for stress, 11: sleep stages from a model fitted on PSG, 12: awake-in-bed edges by their share of awake blocks, 13: activities and calories from walking minutes, not a moving wrist, 14: activities timed in Live are workouts, billed as effort and kept out of stress; detected activities need 15 min and an activity Strain of 8, as WHOOP, 15: workouts carry the user's answers and learned ones; a drive's HR leaves the day's load, 16: a long motionless stretch at a raised HR (alcohol) is sleep, not lying awake; the first Recovery on the 4th night, 17: WHOOP's sleep: Sleep Performance as a composite (hours vs. needed, consistency over 4 days, efficiency, sleep stress), need with a learned base and nap credit, nightly HRV weighted toward deep sleep and the end of the night (past HRV and Recovery change), the user's sleep edits, 18: sleep stages from a softmax + HMM over drift-robust HR, HR-variability and movement features, fitted on two open Apple Watch datasets (PSG and EEG-headband scored), deep share calibrated to WHOOP-like ~20 %; resting HR as WHOOP's, the deep-sleep HR weighted toward the last deep period (past Recovery changes), 19: Strain, workouts and calories against the resting HR baseline, not last night's alone, 20: naps mostly scored awake are dropped, 21: sleep stages from a small neural network with 10- and 30-min context, trained on laboratory nights only (less deep sleep than before); sleeps the user adds or moves are staged on their still part; resting HR is the night's median, no longer tied to the stages (past Recovery changes); a night worn alone is no longer dropped; maximum HR must hold over 15 s, 22: two real sleeps less than 1 h apart are one night, staged as a whole, 23: respiratory rate to 0.12 /min instead of 0.6, 24: a movement with a rise in HR is an awakening, 25: a still evening no longer hides a bedtime at a raised HR). */
const ANALYTICS_VERSION = 25;

/** Recompute the last 30 days once after an engine upgrade, else from `fallbackDay`. */
export async function recomputeAfterUpgrade(fallbackDay: string) {
  const db = await openDb('bloop.db');
  const v = (await kvGet<number>(db, 'analyticsVersion')) ?? 1;
  if (v >= ANALYTICS_VERSION) return recompute(fallbackDay);
  await recompute(addDays(todayKey(), -30));
  await kvSet(db, 'analyticsVersion', ANALYTICS_VERSION);
}

/**
 * Recompute [fromDay, today] on the strap DB (at most the last 30 days), serialized so overlapping
 * triggers queue up. `only`: just `fromDay`, however old (an answer about an old activity).
 */
/**
 * `only`: that one day. `clamp`: start no earlier than 30 days ago (an engine upgrade); a sleep
 * correction passes false, since every day after the corrected one depends on it.
 */
export async function recompute(fromDay?: string, only = false, clamp = true) {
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
    if (from < floor && !only && clamp) from = floor;
    const to = only ? from : todayKey();
    const t0 = Date.now();
    await recomputeDays(
      db,
      from,
      to,
      getState().profile,
      undefined,
      (done, total) => setState({ recompute: done < total ? { done, total } : null }),
      lastSeenAwake(),
    );
    log(`Analyse ${from} → ${only ? from : "aujourd'hui"} en ${Date.now() - t0} ms`);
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

/** Shortest timed activity kept: a start tapped by mistake is not a workout. */
const MIN_MANUAL_S = 60;

/**
 * Keeps an activity timed in Live and re-scores its day so it shows at once. Strap: stored as a
 * span the engine scores from the stored HR; resolves once stored, the recompute runs on. Demo: the
 * live demo HR is never stored and the demo day is not recomputed, so the workout row is scored
 * from the session's own samples. `mode`: the one the activity was recorded in.
 */
export async function saveManualActivity(span: ManualSpan, samples: HRSample[], mode: Mode) {
  if (span.end - span.start < MIN_MANUAL_S) return;
  const day = dayKeyOfTs(span.start);
  if (mode === 'strap') {
    await addManualWorkout(await openDb('bloop.db'), span);
    recompute(day).catch((e) => log(`Analyse après l’activité échouée : ${(e as Error).message}`));
    return;
  }
  const db = await openDb('bloop-demo.db');
  const { profile } = getState();
  // The same reference as Live: the mean resting HR of the past 30 days, else today's.
  const past = (await loadDays(db, addDays(day, -30), addDays(day, -1)))
    .map((d) => d.restingHr)
    .filter((v): v is number => v !== null);
  const restingHr = past.length
    ? past.reduce((a, b) => a + b, 0) / past.length
    : ((await loadDays(db, day, day))[0]?.restingHr ?? 60);
  const w = manualWorkout(samples, span, restingHr, effectiveMaxHr(profile), profile);
  if (w) await addWorkout(db, day, w);
  bumpData();
}

/**
 * Saves the user's answer about a workout as a label (replacing the one it supersedes) that the
 * engine applies, and re-scores from its day (strap; the recompute runs on). A day older than the
 * 30-day window is re-scored alone.
 */
export async function labelWorkout(w: Workout & { day: string }, answer: LabelAnswer) {
  const mode = getState().mode;
  const db = await currentDb();
  const label = {
    ...answer,
    start: w.start,
    end: w.end,
    // Only detected bouts train the k-NN: a timed session is a different population.
    features: w.manual ? null : (w.features ?? null),
    at: nowS(),
  };
  const stored = await loadLabels(db);
  const replaces = stored.filter((l) => labelFor(w, [l])).map((l) => l.start);
  await saveLabel(db, label, replaces);
  // The row takes the answer at once (demo: the day is never recomputed); in strap mode the
  // recompute then re-scores the day, and the following ones whose k-NN the answer may change.
  const { day: _, ...row } = w;
  await addWorkout(db, w.day, withAnswer(row, answer, 'user'));
  bumpData();
  if (mode !== 'strap') return;
  const old = w.day < addDays(todayKey(), -30);
  recompute(w.day, old).catch((e) => log(`Analyse après la réponse échouée : ${(e as Error).message}`));
}

/** Deletes an activity timed in Live, and its answer, then re-scores its day. */
export async function deleteManualActivity(w: Workout & { day: string }) {
  const mode = getState().mode;
  const db = await currentDb();
  await deleteLabels(db, (await loadLabels(db)).filter((l) => labelFor(w, [l])).map((l) => l.start));
  // The span first, so a recompute already running can't bring the row back; the row goes at once.
  if (mode === 'strap') await deleteManualWorkout(db, w.start);
  await deleteWorkout(db, w.start);
  bumpData();
  if (mode === 'strap') recompute(w.day).catch((e) => log(`Analyse après la suppression échouée : ${(e as Error).message}`));
}

// ── Sleep edits ──────────────────────────────────────────────────────────────

type ShownSleep = SleepSession & { day: string };

/**
 * Stores the user's correction of a sleep (`span`: its new bounds; null: delete it) and re-scores
 * from the earliest day it touches. The row changes at once (fitted to the new bounds, see
 * reshapeSession); in strap mode the recompute then rebuilds it from the stored streams, with the
 * days after it (need, consistency and baselines follow). The demo keeps the fitted row.
 */
export async function editSleep(s: ShownSleep, span: { start: number; end: number } | null) {
  const mode = getState().mode;
  const db = await currentDb();
  const existing = s.edited ? editOf(s, await loadSleepEdits(db)) : null;
  const edit = nextEdit(s, existing, span, nowS());
  if (edit) await saveSleepEdit(db, edit);
  else if (existing?.id != null) await deleteSleepEdit(db, existing.id);
  const { day: _, ...row } = s;
  await deleteSleepRow(db, s.start);
  const day = span ? dayKeyOfTs(span.end) : s.day;
  if (span) await putSleep(db, day, reshapeSession(row, span.start, span.end));
  bumpData();
  if (mode === 'strap') rescoreFrom(day < s.day ? day : s.day);
}

/** Records a sleep or nap detection missed, ending on its day, and re-scores from that day. */
export async function addSleep(span: { start: number; end: number }, nap: boolean) {
  const mode = getState().mode;
  const db = await currentDb();
  await saveSleepEdit(db, { kind: 'add', detStart: null, detEnd: null, start: span.start, end: span.end, nap, at: nowS() });
  const day = dayKeyOfTs(span.end);
  const empty: SleepSession = {
    start: span.start,
    end: span.end,
    inBed: 0,
    asleep: 0,
    light: 0,
    deep: 0,
    rem: 0,
    awake: 0,
    efficiency: 0,
    disturbances: 0,
    restingHr: null,
    hrv: null,
    stages: [],
    isNap: nap,
  };
  await putSleep(db, day, reshapeSession(empty, span.start, span.end, nap));
  bumpData();
  if (mode === 'strap') rescoreFrom(day);
}

/** The Sleep Coach goal (planner and goal alarm): only the bedtime advice changes, not the strap's alarm. */
export async function setSleepGoal(goal: SleepGoal) {
  const alarm = { ...getState().alarm, goal };
  setState({ alarm });
  await saveSetting('alarm', alarm);
  await refreshScheduled().catch(() => undefined);
}

/** Re-scores every day from `day` (the earliest the correction touches) to today: need, consistency and baselines follow. */
function rescoreFrom(day: string) {
  recompute(day, false, false).catch((e) => log(`Analyse après la correction du sommeil échouée : ${(e as Error).message}`));
}

// ── Journal ──────────────────────────────────────────────────────────────────
// Answers, tracked and custom behaviours live in the mode's database, beside the days they explain.
// None of it feeds the analytics engine: no recompute, no ANALYTICS_VERSION.

/** Saves (null: clears) a journal answer for `day`, with its optional follow-ups. */
export async function answerJournal(
  day: string,
  key: string,
  value: 0 | 1 | null,
  amount: number | null = null,
  time: number | null = null,
) {
  await setJournal(await currentDb(), day, key, value, value === 1 ? amount : null, value === 1 ? time : null);
  bumpData();
  refreshJournalReminder().catch((e) => log(`Rappel du journal : ${(e as Error).message}`));
}

/** Changes of the tracked list, one at a time: each reads the list the previous one saved. */
let trackedEdits: Promise<unknown> = Promise.resolve();
function editTracked(change: (tracked: string[]) => string[]): Promise<void> {
  const run = trackedEdits.then(async () => {
    const db = await currentDb();
    await saveTracked(db, change(await loadTracked(db)));
  });
  trackedEdits = run.catch(() => {});
  return run;
}

/** Tracks (or stops tracking) a behaviour; a newly tracked one is asked last. */
export async function setBehaviorTracked(key: string, on: boolean) {
  await editTracked((list) => {
    const tracked = list.filter((k) => k !== key);
    return on ? [...tracked, key] : tracked;
  });
  bumpData();
}

/** Adds the user's own yes/no behaviour and tracks it; returns its key. */
export async function createCustomBehavior(b: Omit<CustomBehavior, 'key'>): Promise<string> {
  const db = await currentDb();
  const key = customKey();
  await addCustomBehavior(db, { ...b, key }, nowS());
  await editTracked((list) => [...list.filter((k) => k !== key), key]);
  bumpData();
  return key;
}

/** Deletes a custom behaviour and its answers. */
export async function removeCustomBehavior(key: string) {
  await deleteCustomBehavior(await currentDb(), key);
  bumpData();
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
