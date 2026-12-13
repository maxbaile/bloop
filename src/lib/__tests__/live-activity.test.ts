import { describe, expect, test } from 'bun:test';

import {
  activityProps,
  decimal,
  hrColor,
  PUSH_EVERY_MS,
  pushedOf,
  REFRESH_MS,
  restingHrOf,
  sessionStatus,
  shouldPush,
  type SessionStats,
  type TimedSession,
} from '@/lib/live-activity-model';
import { C, ZONE_COLORS } from '@/theme';

const T0 = 1_765_000_000;
const stats: SessionStats = { strain: 8.44, calories: 312, avgHr: 141 };
/** `_now`: when the props are built, which doesn't change them (the system timer runs on its own). */
const props = (a: TimedSession, _now: number, hr: number | null, s = stats) =>
  activityProps(a, hr, 190, s, 'Séance chronométrée', 'figure.run');
/** Live's active time (src/lib/live.ts activeSeconds), restated for the check. */
const active = (a: TimedSession, now: number) => {
  const until = a.end ?? now;
  return until - a.start - a.pausedSec - (a.pausedAt !== null ? until - a.pausedAt : 0);
};
/** What the SwiftUI timer shows (s) at `now`. */
const shown = (p: ReturnType<typeof props>, now: number) => ((p.frozenAt ?? now * 1000) - p.timerFrom) / 1000;

describe('Live Activity content', () => {
  test('HR colour and zone follow the Live tab (% of max HR, 50/60/70/80/90)', () => {
    expect(hrColor(null, 190)).toBe(C.text2);
    expect(hrColor(94, 190)).toBe(C.text2); // 49 %
    expect(hrColor(95, 190)).toBe(ZONE_COLORS[0]); // 50 %
    expect(hrColor(152, 190)).toBe(ZONE_COLORS[3]); // 80 %
    expect(hrColor(171, 190)).toBe(ZONE_COLORS[4]); // 90 %
    const a = { start: T0, pausedAt: null, pausedSec: 0, end: null };
    const p = props(a, T0 + 60, 145);
    expect(p.hr).toBe('145');
    expect(p.hrCaption).toBe('76 % FC max');
    expect(p.zone).toBe('Zone 3');
    expect(p.color).toBe(ZONE_COLORS[2]);
    expect(props(a, T0 + 60, 80).zone).toBe('Repos');
  });

  test('Strain with one decimal and a French comma, calories as an integer', () => {
    expect(decimal(8.44)).toBe('8,4');
    expect(decimal(0)).toBe('0,0');
    const p = props({ start: T0, pausedAt: null, pausedSec: 0, end: null }, T0 + 60, 120);
    expect(p.strain).toBe('8,4');
    expect(p.calories).toBe('312');
    expect(p.label).toBe('Séance chronométrée');
  });

  test('running: the timer counts from the start shifted by the pauses, so it shows active time', () => {
    const a = { start: T0, pausedAt: null, pausedSec: 95, end: null };
    const p = props(a, T0 + 600, 130);
    expect(sessionStatus(a, 130)).toBe('running');
    expect(p.status).toBe('');
    expect(p.frozenAt).toBeNull();
    expect(p.timerTo).toBeGreaterThan(p.timerFrom + 8 * 3600_000);
    // The origin doesn't move as time passes: the system timer keeps counting on its own.
    expect(props(a, T0 + 900, 131).timerFrom).toBe(p.timerFrom);
    for (const now of [T0 + 600, T0 + 1234]) expect(shown(p, now)).toBe(active(a, now));
  });

  test('paused: the timer stands still at the active time and the status reads "En pause"', () => {
    const a = { start: T0, pausedAt: T0 + 500, pausedSec: 40, end: null };
    const p = props(a, T0 + 700, 110);
    expect(sessionStatus(a, 110)).toBe('paused');
    expect(p.status).toBe('En pause');
    expect(p.frozenAt).toBe((T0 + 500) * 1000);
    expect(shown(p, T0 + 700)).toBe(active(a, T0 + 700));
    expect(shown(p, T0 + 9999)).toBe(460);
    // HR still shown while paused, as on the Live tab.
    expect(p.hr).toBe('110');
  });

  test('no fresh HR: "Signal perdu" is only a label, the timer runs on (wall clock)', () => {
    const a = { start: T0, pausedAt: null, pausedSec: 30, end: null };
    const p = props(a, T0 + 300, null);
    expect(sessionStatus(a, null)).toBe('signal');
    expect(p.status).toBe('Signal perdu');
    expect(p.hr).toBe('—');
    expect(p.hrCaption).toBe('');
    expect(p.zone).toBe('');
    expect(p.frozenAt).toBeNull();
    expect(p.timerFrom).toBe(props(a, T0 + 300, 120).timerFrom);
    for (const now of [T0 + 300, T0 + 400]) expect(shown(p, now)).toBe(active(a, now));
  });

  test('background: after 98 s away the timer shows 98 s more, as the session counts them', () => {
    // The demo test: the Lock Screen showed 1:38 while the session had counted 0:34.
    const a = { start: T0, pausedAt: null, pausedSec: 0, end: null };
    const p = props(a, T0 + 4, 120);
    expect(shown(p, T0 + 98)).toBe(98);
    expect(active(a, T0 + 98)).toBe(98);
  });

  test('ended: final time frozen at the end (or at the pause it was ended in), average HR', () => {
    const a = { start: T0, pausedAt: null, pausedSec: 60, end: T0 + 1860 };
    const p = props(a, T0 + 1861, 150);
    expect(p.status).toBe('Terminée');
    expect(shown(p, T0 + 5000)).toBe(1800);
    expect(p.hr).toBe('141');
    expect(p.hrCaption).toBe('FC moy.');
    expect(p.zone).toBe('');
    expect(p.color).toBe(C.text);
    const inPause = { start: T0, pausedAt: T0 + 1000, pausedSec: 0, end: T0 + 1200 };
    expect(shown(props(inPause, T0 + 1200, null), T0 + 5000)).toBe(active(inPause, T0 + 1200));
    expect(props(a, T0 + 1861, null, { ...stats, avgHr: null }).hr).toBe('—');
  });

  test('props are plain JSON (ActivityKit stores them as a string)', () => {
    const p = props({ start: T0, pausedAt: T0 + 50, pausedSec: 0, end: null }, T0 + 60, 120);
    expect(JSON.parse(JSON.stringify(p))).toEqual(p);
  });
});

describe('Live Activity refresh', () => {
  const run: TimedSession = { start: T0, pausedAt: null, pausedSec: 0, end: null };
  const at = (a: TimedSession, now: number, hr: number | null, ms: number) =>
    pushedOf(props(a, now, hr), sessionStatus(a, hr), ms);
  const next = (a: TimedSession, now: number, hr: number | null) => {
    const { at: _, ...rest } = at(a, now, hr, 0);
    return rest;
  };

  test('first state is sent at once', () => {
    expect(shouldPush(null, next(run, T0, 120), 0)).toBe(true);
  });

  test('HR changes are sent at most every 5 s', () => {
    const last = at(run, T0 + 10, 120, 10_000);
    expect(shouldPush(last, next(run, T0 + 11, 121), 11_000)).toBe(false);
    expect(shouldPush(last, next(run, T0 + 14, 125), 10_000 + PUSH_EVERY_MS - 1)).toBe(false);
    expect(shouldPush(last, next(run, T0 + 15, 125), 10_000 + PUSH_EVERY_MS)).toBe(true);
  });

  test('nothing new is not re-sent, until the refresh that keeps it from turning stale', () => {
    const last = at(run, T0 + 10, 120, 10_000);
    expect(shouldPush(last, next(run, T0 + 20, 120), 20_000)).toBe(false);
    expect(shouldPush(last, next(run, T0 + 60, 120), 10_000 + REFRESH_MS)).toBe(true);
  });

  test('pause, resume, signal lost and end are sent at once', () => {
    const last = at(run, T0 + 10, 120, 10_000);
    const paused = { ...run, pausedAt: T0 + 11 };
    expect(shouldPush(last, next(paused, T0 + 11, 120), 11_000)).toBe(true);
    const lastPaused = at(paused, T0 + 11, 120, 11_000);
    const resumed = { ...run, pausedSec: 20 };
    expect(shouldPush(lastPaused, next(resumed, T0 + 31, 120), 12_000)).toBe(true);
    expect(shouldPush(last, next(run, T0 + 11, null), 11_000)).toBe(true);
    expect(shouldPush(last, next({ ...run, end: T0 + 11 }, T0 + 11, 120), 11_000)).toBe(true);
  });

  test('a moved timer origin is sent at once', () => {
    const last = at(run, T0 + 10, 120, 10_000);
    expect(shouldPush(last, next({ ...run, pausedSec: 7 }, T0 + 18, 120), 11_000)).toBe(true);
  });

  test('while the signal stays lost, nothing is re-sent before the throttle', () => {
    const last = at(run, T0 + 15, null, 15_000);
    expect(shouldPush(last, next(run, T0 + 16, null), 16_000)).toBe(false);
    expect(shouldPush(last, next(run, T0 + 17, 120), 17_000)).toBe(true); // signal back
  });
});

describe('resting HR for the session Strain', () => {
  test("today's, else the mean of the days before, else 60", () => {
    // The usual resting HR (days before) wins over last night's, as the engine's load.
    expect(restingHrOf([{ day: '2026-12-12', restingHr: 50 }, { day: '2026-12-13', restingHr: 67 }], '2026-12-13')).toBe(50);
    expect(restingHrOf([{ day: '2026-12-13', restingHr: 54 }], '2026-12-13')).toBe(54);
    expect(
      restingHrOf(
        [
          { day: '2026-12-11', restingHr: 50 },
          { day: '2026-12-12', restingHr: 56 },
          { day: '2026-12-13', restingHr: null },
        ],
        '2026-12-13',
      ),
    ).toBe(53);
    expect(restingHrOf([], '2026-12-13')).toBe(60);
  });
});
