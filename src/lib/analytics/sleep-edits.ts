/**
 * The user's sleep corrections (WHOOP lets members adjust a sleep, add a missed one, delete a false
 * one), applied over detection. Each edit is stored on spans, not on a detected session's key, so it
 * survives re-detection: an adjustment or deletion finds its sleep again by overlap with the span it
 * was made on, as activity labels do (activity-learn.ts). The edits are also labelled examples for
 * detection (detected vs. the user's bounds): editErrors reports how far detection usually is.
 */
import { LABEL_OVERLAP } from './activity-learn';
import { mean, median } from './stats';
import type { SleepEdit, SleepSession, Stage, StageSegment } from './types';

/** Edit bounds (our choice): a sleep of 20 min to 16 h, moved by at most 6 h from where it was found. */
export const EDIT_LIMITS = { minMin: 20, maxMin: 16 * 60, moveMin: 6 * 60, stepMin: 5 } as const;

const overlap = (a: { start: number; end: number }, b: { start: number; end: number }) =>
  Math.min(a.end, b.end) - Math.max(a.start, b.start);

/** Does a detected session belong to the span an edit was made on? ≥ 50 % of the shorter one overlaps. */
export function matchesSpan(s: { start: number; end: number }, start: number | null, end: number | null): boolean {
  if (start === null || end === null) return false;
  const o = overlap(s, { start, end });
  return o > 0 && o >= LABEL_OVERLAP * Math.min(s.end - s.start, end - start);
}

/** The user's span of an edit that sets one (adjust, add). */
export const spanOf = (e: SleepEdit) =>
  e.kind !== 'delete' && e.start !== null && e.end !== null && e.end > e.start ? { start: e.start, end: e.end } : null;

/**
 * The day's sleeps once the user's edits apply. `sessions`: the detected ones the day owns;
 * `edits`: every edit near the day; [from, until]: where the day's sleeps end. A detected sleep goes
 * when a deletion or adjustment was made on it, or when any edited span overlaps it (the user's
 * bounds win); each edited span ending in the day is rebuilt by `build` from the stored streams.
 */
export function applySleepEdits(
  sessions: SleepSession[],
  edits: SleepEdit[],
  from: number,
  until: number,
  build: (start: number, end: number, nap: boolean | null) => SleepSession | null,
): SleepSession[] {
  if (!edits.length) return sessions;
  const spans = edits.map(spanOf).filter((s): s is { start: number; end: number } => s !== null);
  const kept = sessions.filter(
    (s) =>
      !edits.some((e) => e.kind !== 'add' && matchesSpan(s, e.detStart, e.detEnd)) &&
      !spans.some((sp) => overlap(s, sp) > 0),
  );
  // Two edited spans that overlap: the newer one wins.
  const newer = (e: SleepEdit, sp: { start: number; end: number }) =>
    edits.some((o) => o !== e && o.at > e.at && spanOf(o) !== null && overlap(spanOf(o)!, sp) > 0);
  const added = edits.flatMap((e) => {
    const sp = spanOf(e);
    if (!sp || sp.end < from || sp.end > until || newer(e, sp)) return [];
    const s = build(sp.start, sp.end, e.nap);
    return s ? [{ ...s, edited: true as const }] : [];
  });
  return [...kept, ...added].sort((a, b) => a.start - b.start);
}

/** The stored edit that produced a sleep shown with `edited`: its span, else the one it overlaps most. */
export function editOf(s: { start: number; end: number }, edits: SleepEdit[]): SleepEdit | null {
  const own = edits.filter((e) => e.kind !== 'delete');
  return (
    own.find((e) => e.start === s.start && e.end === s.end) ??
    own
      .filter((e) => matchesSpan(s, e.start, e.end))
      .sort((a, b) => overlap(s, spanOf(b)!) - overlap(s, spanOf(a)!))[0] ??
    null
  );
}

/**
 * The edit to store when the user sets a sleep's bounds (`span`) or deletes it (`span` null).
 * `s`: the sleep as shown; `existing`: the edit it came from, if any. An added sleep deleted again
 * leaves no edit (null); an adjusted one keeps the detected span it was first made on.
 */
export function nextEdit(
  s: { start: number; end: number; edited?: true },
  existing: SleepEdit | null,
  span: { start: number; end: number } | null,
  at: number,
): SleepEdit | null {
  const det = existing ? { detStart: existing.detStart, detEnd: existing.detEnd } : { detStart: s.start, detEnd: s.end };
  if (span === null) {
    if (existing?.kind === 'add') return null;
    return { ...(existing?.id != null ? { id: existing.id } : {}), kind: 'delete', ...det, start: null, end: null, nap: null, at };
  }
  return {
    ...(existing?.id != null ? { id: existing.id } : {}),
    kind: existing?.kind === 'add' ? 'add' : 'adjust',
    ...det,
    start: span.start,
    end: span.end,
    nap: existing?.nap ?? null,
    at,
  };
}

/**
 * How far detection usually is from the user's bounds, in minutes (positive: the user's bound is
 * later than detected). Onset from adjusted starts, offset from adjusted ends; null without an
 * adjustment of that edge. Just a report: nothing adjusts detection from it yet.
 */
export function editErrors(edits: SleepEdit[]): {
  n: number;
  onset: { median: number; meanAbs: number } | null;
  offset: { median: number; meanAbs: number } | null;
} {
  const adj = edits.filter((e) => e.kind === 'adjust' && e.detStart !== null && e.detEnd !== null && spanOf(e));
  const stat = (d: number[]) => (d.length ? { median: median(d)!, meanAbs: mean(d.map(Math.abs))! } : null);
  const onset = adj.map((e) => (e.start! - e.detStart!) / 60).filter((d) => d !== 0);
  const offset = adj.map((e) => (e.end! - e.detEnd!) / 60).filter((d) => d !== 0);
  return { n: adj.length, onset: stat(onset), offset: stat(offset) };
}

/**
 * A stored sleep fitted to new bounds without the raw streams (demo, and the row shown at once
 * while the day is re-scored): stages clipped to the span, time added at either edge counted as
 * light sleep. HRV and resting HR are kept.
 */
export function reshapeSession(s: SleepSession, start: number, end: number, isNap = s.isNap): SleepSession {
  const segs: StageSegment[] = [];
  const push = (stage: Stage, a: number, b: number) => {
    if (b <= a) return;
    const last = segs[segs.length - 1];
    if (last && last.stage === stage && last.end >= a) last.end = Math.max(last.end, b);
    else segs.push({ stage, start: a, end: b });
  };
  const first = s.stages[0]?.start ?? s.start;
  const last = s.stages[s.stages.length - 1]?.end ?? s.end;
  push('light', start, Math.min(end, first));
  for (const g of s.stages) push(g.stage, Math.max(start, g.start), Math.min(end, g.end));
  push('light', Math.max(start, last), end);
  if (!segs.length) push('light', start, end);
  const mins = (st: Stage) => segs.filter((g) => g.stage === st).reduce((m, g) => m + (g.end - g.start) / 60, 0);
  const inBed = (end - start) / 60;
  const awake = mins('wake');
  const asleep = inBed - awake;
  return {
    ...s,
    start,
    end,
    inBed,
    asleep,
    light: mins('light'),
    deep: mins('deep'),
    rem: mins('rem'),
    awake,
    efficiency: inBed > 0 ? asleep / inBed : 0,
    disturbances: segs.slice(1, -1).filter((g) => g.stage === 'wake').length,
    stages: segs,
    isNap,
    edited: true,
  };
}

/** A time moved by `deltaMin` and snapped to the editor's 5-min grid (unix s). */
export function stepTime(ts: number, deltaMin: number): number {
  const step = EDIT_LIMITS.stepMin * 60;
  return Math.round((ts + deltaMin * 60) / step) * step;
}

/**
 * Where the editor lets each bound go (unix s, inclusive). An adjusted sleep's bounds move at most
 * 6 h from where they were; an added one ends in its day. Never past `now`; a sleep lasts 20 min to
 * 16 h (the start's range depends on the end chosen).
 */
export function editLimits(
  orig: { start: number; end: number } | null,
  [dayStart, dayEnd]: [number, number],
  now: number,
  end: number,
): { start: [number, number]; end: [number, number] } {
  const move = EDIT_LIMITS.moveMin * 60;
  // On the 5-min grid, so an edited sleep's bounds fall on its 30-s epochs exactly.
  now = Math.floor(now / (EDIT_LIMITS.stepMin * 60)) * EDIT_LIMITS.stepMin * 60;
  const endRange: [number, number] = orig
    ? [orig.end - move, Math.min(now, orig.end + move)]
    : [dayStart, Math.min(now, dayEnd - 60)];
  const lo = end - EDIT_LIMITS.maxMin * 60;
  const hi = end - EDIT_LIMITS.minMin * 60;
  const startRange: [number, number] = orig
    ? [Math.max(lo, orig.start - move), Math.min(hi, orig.start + move)]
    : [lo, hi];
  return { start: startRange, end: endRange };
}

/** A span brought inside the editor's limits: the end first, then the start against it. */
export function clampSpan(
  span: { start: number; end: number },
  orig: { start: number; end: number } | null,
  day: [number, number],
  now: number,
): { start: number; end: number } {
  const clamp = (v: number, [a, b]: [number, number]) => Math.min(b, Math.max(a, v));
  const end = clamp(span.end, editLimits(orig, day, now, span.end).end);
  return { start: clamp(span.start, editLimits(orig, day, now, end).start), end };
}
