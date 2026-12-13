/**
 * What the Lock Screen Live Activity of a timed session shows, and when it is refreshed. Pure (no
 * native module) so it is unit-tested; src/lib/live-activity.ts drives ActivityKit with it.
 *
 * The widget runs in its own runtime and can't import anything: every string and colour it shows is
 * prepared here and sent as props. The elapsed time is the one value it renders itself, as a
 * SwiftUI timer counting up from the activity's start shifted by the user's pauses (wall-clock time
 * otherwise: a locked phone or a lost signal doesn't stop it), frozen at `frozenAt`.
 */
import type { SFSymbol } from 'expo-symbols';

import { hrZone } from '@/lib/analytics/strain';
import type { DayMetrics } from '@/lib/analytics/types';
import { C, ZONE_COLORS } from '@/theme';

/** Fields of a Live `Activity` (src/lib/live.ts) the Live Activity reads, in seconds. */
export type TimedSession = { start: number; pausedAt: number | null; pausedSec: number; end: number | null };
export type SessionStats = { strain: number; calories: number; avgHr: number | null };

/** Props of the WorkoutActivity widget: JSON only (ActivityKit stores them as a string). */
export type WorkoutActivityProps = {
  /** "Séance chronométrée", and its SF Symbol. */
  label: string;
  icon: SFSymbol;
  /** Timer origin (ms): the start shifted forward by the time spent paused, so it shows active time. */
  timerFrom: number;
  /** Timer upper bound (ms): the timer stops counting there. */
  timerTo: number;
  /** When set (ms), the timer stands still at `frozenAt − timerFrom`: paused by the user, or ended. */
  frozenAt: number | null;
  /** "" while running, else "En pause", "Signal perdu" or "Terminée". */
  status: string;
  /** "142", "—" without a measure; the session's average once ended. */
  hr: string;
  /** "76 % FC max"; "FC moy." once ended; "" without a measure. */
  hrCaption: string;
  /** "Zone 3", "Repos"; "" without a measure. */
  zone: string;
  /** Zone colour of the HR, grey without one. */
  color: string;
  /** Session Strain, "8,4". */
  strain: string;
  /** Active calories of the session, "312". */
  calories: string;
};

export type Status = 'running' | 'paused' | 'signal' | 'ended';

/** HR, Strain and calories are refreshed at most this often; pause, resume and end at once. */
export const PUSH_EVERY_MS = 5000;
/** Content not refreshed for this long is marked stale by iOS (app killed, stream stopped). */
export const STALE_AFTER_MS = 90_000;
/** Unchanged content is re-sent this often anyway, so it never turns stale while the app runs. */
export const REFRESH_MS = 45_000;
/** The final state stays on the Lock Screen this long after the session ends. */
export const END_LINGER_MS = 2 * 60_000;
/** The timer counts up to this: past ActivityKit's 8 h limit and Live's 6 h restore limit. */
const TIMER_SPAN_MS = 12 * 3600_000;

export const STATUS_TEXT: Record<Status, string> = {
  running: '',
  paused: 'En pause',
  signal: 'Signal perdu',
  ended: 'Terminée',
};

export const decimal = (v: number) => v.toFixed(1).replace('.', ',');

/**
 * Running, paused, ended, or running without a fresh HR ("Signal perdu"): only a label, the session
 * and its timer run on (src/lib/live.ts), the missing HR is filled in later.
 */
export function sessionStatus(a: TimedSession, hr: number | null): Status {
  if (a.end !== null) return 'ended';
  if (a.pausedAt !== null) return 'paused';
  return hr == null ? 'signal' : 'running';
}

/** Zone colour as the Live tab's zone bar; grey below zone 1 or without a measure. */
export const hrColor = (hr: number | null, maxHr: number) => {
  const zone = hrZone(hr, maxHr);
  return zone ? ZONE_COLORS[zone - 1] : C.text2;
};

/** Timer origin and freeze point (ms), so that `frozenAt − timerFrom` is Live's active time. */
export function timerOf(a: TimedSession, status: Status): { timerFrom: number; frozenAt: number | null } {
  const from = a.start + a.pausedSec;
  const frozen =
    status === 'ended' ? (a.pausedAt ?? a.end!) : status === 'paused' ? a.pausedAt! : null;
  return { timerFrom: from * 1000, frozenAt: frozen === null ? null : Math.max(frozen, from) * 1000 };
}

export function activityProps(
  a: TimedSession,
  hr: number | null,
  maxHr: number,
  stats: SessionStats,
  label: string,
  icon: SFSymbol,
): WorkoutActivityProps {
  const status = sessionStatus(a, hr);
  const timer = timerOf(a, status);
  const ended = status === 'ended';
  const shown = ended ? stats.avgHr : hr;
  const zone = hrZone(hr, maxHr);
  return {
    label,
    icon,
    ...timer,
    timerTo: timer.timerFrom + TIMER_SPAN_MS,
    status: STATUS_TEXT[status],
    hr: shown != null ? String(shown) : '—',
    hrCaption: ended ? (shown != null ? 'FC moy.' : '') : hr != null ? `${Math.round((hr / maxHr) * 100)} % FC max` : '',
    zone: ended || hr == null ? '' : zone ? `Zone ${zone}` : 'Repos',
    color: ended ? C.text : hrColor(hr, maxHr),
    strain: decimal(stats.strain),
    calories: String(stats.calories),
  };
}

/** What was last sent to the Live Activity. */
export type Pushed = { at: number; status: Status; timer: string; content: string };

/** The timer as the user sees it: its origin while it runs, its frozen value otherwise. */
export const timerKey = (p: Pick<WorkoutActivityProps, 'timerFrom' | 'frozenAt'>) =>
  p.frozenAt === null ? `run ${p.timerFrom}` : `stop ${p.frozenAt - p.timerFrom}`;

export function pushedOf(p: WorkoutActivityProps, status: Status, at: number): Pushed {
  const { timerFrom: _f, timerTo: _t, frozenAt: _z, ...content } = p;
  return { at, status, timer: timerKey(p), content: JSON.stringify(content) };
}

/** A state change (pause, resume, signal lost or back, end) or a timer jump: shown at once. */
export const urgent = (last: Pushed | null, next: Pick<Pushed, 'status' | 'timer'>) =>
  !last || last.status !== next.status || last.timer !== next.timer;

/** Whether `next` should be sent now (ms), given what was sent last. */
export function shouldPush(last: Pushed | null, next: Omit<Pushed, 'at'>, now: number): boolean {
  if (urgent(last, next)) return true;
  const since = now - last!.at;
  if (since >= REFRESH_MS) return true;
  return since >= PUSH_EVERY_MS && next.content !== last!.content;
}

/**
 * Resting HR the Live tab scores with: the mean of the 30 days before (the usual one, so a bad
 * night doesn't shrink the effort), else today's, else 60.
 */
export function restingHrOf(days: Pick<DayMetrics, 'day' | 'restingHr'>[], today: string): number {
  const before = days.filter((d) => d.day < today && d.restingHr != null).map((d) => d.restingHr!);
  if (before.length) return before.reduce((s, v) => s + v, 0) / before.length;
  return days.find((d) => d.day === today)?.restingHr ?? 60;
}
