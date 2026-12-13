/**
 * Clock and samples of a session timed in Live, kept free of React and native modules for tests.
 *
 * A session runs on wall-clock time: only the user's Pause stops it. A suspended ticker (phone
 * locked, app in the background) or a lost signal (strap off the wrist, disconnected) leaves holes
 * in its samples, not pauses. The holes are filled afterwards ("catch-up"): from the HR the strap
 * stores (persisted live HR, history sync) in strap mode, from the demo signal in demo mode.
 */
import type { HRSample } from '@/lib/analytics/types';

/** A user pause, [from, to) in unix s. */
export type Pause = [number, number];
/** A stretch of the session without samples to fetch, [from, to] in unix s. */
export type Stretch = [number, number];

export type SessionClock = {
  start: number;
  /** Set while paused. */
  pausedAt: number | null;
  /** Seconds spent in the closed pauses (sum of `pauses`). */
  pausedSec: number;
  /** The user's closed pauses. */
  pauses: Pause[];
  /** Set once finished. */
  end: number | null;
};

/** Longest gap between two ticks still a normal tick; past it the ticker was suspended. */
export const MAX_TICK_GAP = 5;

/**
 * Active time at second `t` of the session's history, whatever its state now (paused, ended):
 * wall clock since the start up to `t`, the user's pauses before `t` excluded.
 */
export function activeAt(a: SessionClock, t: number): number {
  const until = Math.min(t, a.end ?? t);
  let paused = 0;
  for (const [from, to] of a.pauses) paused += Math.max(0, Math.min(to, until) - Math.max(from, a.start));
  if (a.pausedAt !== null) paused += Math.max(0, until - a.pausedAt);
  return Math.max(0, until - a.start - paused);
}

/** Active time: wall clock since the start, the user's pauses excluded. */
export function activeSeconds(a: Omit<SessionClock, 'pauses'>, now: number): number {
  const until = a.end ?? now;
  const pausedNow = a.pausedAt !== null ? until - a.pausedAt : 0;
  return Math.max(0, until - a.start - a.pausedSec - pausedNow);
}

/** Whether second `ts` belongs to the session's active time (in its span, not in a user pause). */
export function counts(a: SessionClock, ts: number, now: number): boolean {
  if (ts < a.start || ts > (a.end ?? now)) return false;
  if (a.pausedAt !== null && ts >= a.pausedAt) return false;
  return !a.pauses.some(([from, to]) => ts >= from && ts < to);
}

/** The stretch the ticker missed between two ticks, if it was suspended (or null). */
export function tickGap(prevNow: number, now: number, start: number): Stretch | null {
  const from = Math.max(prevNow + 1, start);
  return now - Math.max(prevNow, start) > MAX_TICK_GAP && from <= now - 1 ? [from, now - 1] : null;
}

/**
 * The session's samples with `extra` merged in, in order, one per second: a second already sampled
 * keeps its sample; `extra` outside the session's active time is left out. Same array if unchanged.
 */
export function mergeSamples(samples: HRSample[], extra: HRSample[], keep: (ts: number) => boolean): HRSample[] {
  const add = extra.filter((s) => keep(s.ts)).sort((x, y) => x.ts - y.ts);
  if (!add.length) return samples;
  const out: HRSample[] = [];
  let i = 0;
  let j = 0;
  let changed = false;
  while (i < samples.length || j < add.length) {
    const takeOwn = j >= add.length || (i < samples.length && samples[i].ts <= add[j].ts);
    const next = takeOwn ? samples[i++] : add[j++];
    if (out.length && out[out.length - 1].ts === next.ts) continue;
    if (!takeOwn) changed = true;
    out.push(next);
  }
  return changed ? out : samples;
}

/**
 * The parts of `stretch` the stored HR (sorted by time) leaves uncovered: runs of more than
 * MAX_TICK_GAP seconds without a stored sample. Shorter runs are the stream's ordinary jitter.
 */
export function uncovered(stretch: Stretch, stored: HRSample[]): Stretch[] {
  const [from, to] = stretch;
  const out: Stretch[] = [];
  let prev = from - 1;
  for (const s of stored) {
    if (s.ts < from) continue;
    if (s.ts > to) break;
    if (s.ts - prev - 1 > MAX_TICK_GAP) out.push([prev + 1, s.ts - 1]);
    prev = s.ts;
  }
  if (to - prev > MAX_TICK_GAP) out.push([prev + 1, to]);
  return out;
}

/**
 * Stretches still to fetch after a read of the stored HR: what it leaves uncovered (stored HR at
 * the end of a stretch, live HR back after a disconnect, says nothing of its earlier seconds),
 * until a history sync ran to completion after the stretch (`fullSyncAt`): the strap's record is
 * all in by then, the rest was not measured (strap off the wrist).
 */
export function remainingStretches(stretches: Stretch[], stored: HRSample[], fullSyncAt: number): Stretch[] {
  return stretches.flatMap((stretch) => (fullSyncAt >= stretch[1] ? [] : uncovered(stretch, stored)));
}

/** Demo samples for the active seconds of [from, to]: what the demo strap would have recorded. */
export function demoFill(stretch: Stretch, keep: (ts: number) => boolean, hrAt: (ts: number) => number): HRSample[] {
  const out: HRSample[] = [];
  for (let t = stretch[0]; t <= stretch[1]; t++) if (keep(t)) out.push({ ts: t, bpm: hrAt(t) });
  return out;
}

/** Demo signal: a breathing resting rate, or, `active` seconds into a session, warm-up, rolls and surges. */
export function demoHr(t: number, active: number | null): number {
  const noise = Math.random() - 0.5;
  if (active !== null) {
    const effort = 132 + 14 * Math.sin(active / 70) + (active % 300 > 230 ? 22 : 0);
    const warm = 1 - Math.exp(-active / 45);
    return Math.round(66 + (effort - 66) * warm + noise * 3);
  }
  return Math.round(62 + 2 * Math.sin(t / 11) + 2.5 * Math.sin(t / 53) + noise);
}

/** Total of the pauses, in seconds. */
export const pausedTotal = (pauses: Pause[]) => pauses.reduce((s, [from, to]) => s + Math.max(0, to - from), 0);
