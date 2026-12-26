/**
 * Smart alarm, with WHOOP's three ways to wake (alarmMode):
 *  - exact: at the set time;
 *  - smart: in a window before it, at the first light-sleep moment (below);
 *  - goal: once the night's sleep goal is banked (Sleep Coach: Peak / Perform / Get By of the
 *    need), within the window and at the latest at the set time (goalWake).
 *
 * The strap's own firmware alarm is armed at the latest wake time, so it buzzes even if the phone
 * is asleep, out of range or Bloop is killed. On top of that, while the phone stays connected,
 * Bloop watches live heart rate in the wake window before it: a rise from the night's floor marks
 * light sleep / REM / a brief arousal, the easiest moments to wake, and Bloop buzzes the strap
 * right then by moving the firmware alarm to now; once it has rung, the planned wake time is stored
 * again as a backup until the app is opened.
 */
import { goalMinutes, type SleepGoal } from '@/lib/analytics/sleep-score';
import type { HRSample } from '@/lib/analytics/types';

export type AlarmMode = 'exact' | 'smart' | 'goal';

export type AlarmSettings = {
  enabled: boolean;
  hour: number;
  minute: number;
  /** Minutes before the wake time during which Bloop may wake you earlier; 0 = exact time only. */
  window: number;
  /** Active weekdays, index 0 = Sunday. */
  days: boolean[];
  /** How to wake (absent on settings saved before modes: smart with a window, else exact). */
  mode?: AlarmMode;
  /** Sleep Coach goal: the planner's bedtime and the goal alarm (absent: Peak). */
  goal?: SleepGoal;
};

export const alarmMode = (s: Pick<AlarmSettings, 'mode' | 'window'>): AlarmMode =>
  s.mode ?? (s.window > 0 ? 'smart' : 'exact');

/** Window choices per mode, minutes: a goal can be reached well before the set time. */
export const ALARM_WINDOWS: Record<AlarmMode, number[]> = { exact: [], smart: [15, 30, 45], goal: [30, 60, 90] };

export const DEFAULT_ALARM: AlarmSettings = {
  enabled: false,
  hour: 7,
  minute: 0,
  window: 30,
  days: [true, true, true, true, true, true, true],
};

/** Next wake instant (unix seconds) strictly after `now` + 1 min, or null if no day is active. */
export function nextWake(s: AlarmSettings, now = new Date()): number | null {
  if (!s.enabled || !s.days.some(Boolean)) return null;
  for (let i = 0; i < 8; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i, s.hour, s.minute, 0, 0);
    if (s.days[d.getDay()] && d.getTime() > now.getTime() + 60_000) return Math.floor(d.getTime() / 1000);
  }
  return null;
}

/**
 * The wake to store on the strap when (re-)arming at `now` (unix s). Normally the next one after
 * the alarm that already rang (`dismissedFor`), but nextWake skips the coming minute: re-arming
 * then (a reconnect at 06:59:30) keeps the imminent 07:00 already armed instead of jumping to
 * tomorrow's, as long as it still matches the settings.
 */
export function wakeToArm(s: AlarmSettings, now: number, armed: number | null, dismissedFor: number): number | null {
  const wake = nextWake(s, new Date(Math.max(now, dismissedFor + 60) * 1000));
  if (wake === null || armed === null || armed <= now || armed >= wake || armed === dismissedFor) return wake;
  return nextWake(s, new Date((armed - 61) * 1000)) === armed ? armed : wake;
}

/**
 * Inside the wake window, is now a good moment to wake? True when the last 3 minutes of heart
 * rate sit clearly above the night's floor (10th percentile of the last hour), by 8 bpm or 15 %:
 * light sleep, REM or a micro-arousal rather than deep sleep. (+5 bpm fired on ordinary noise.)
 */
export function goodMomentToWake(samples: HRSample[], now: number): boolean {
  const hour = samples.filter((s) => s.ts > now - 3600 && s.ts <= now).map((s) => s.bpm);
  const recent = samples.filter((s) => s.ts > now - 180 && s.ts <= now).map((s) => s.bpm);
  if (hour.length < 300 || recent.length < 60) return false; // not enough live data: wait for the firmware alarm
  const sorted = [...hour].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.1)];
  const recentMedian = [...recent].sort((a, b) => a - b)[recent.length >> 1];
  return recentMedian >= floor + Math.max(8, floor * 0.15);
}

/**
 * The wake time (unix s) the strap says it holds, from the raw body of its GET_ALARM_TIME answer:
 * four header bytes, then the epoch as u32 LE. Null when the body is short or carries no time.
 */
export function alarmInStrap(raw: number[]): number | null {
  if (raw.length < 8) return null;
  return (raw[4] | (raw[5] << 8) | (raw[6] << 16) | (raw[7] << 24)) >>> 0 || null;
}

export const formatAlarm = (s: Pick<AlarmSettings, 'hour' | 'minute'>) =>
  `${String(s.hour).padStart(2, '0')}:${String(s.minute).padStart(2, '0')}`;

/** Banked sleep counted past the last synced data, at most (the strap syncs every 15 min). */
export const BANKED_GAP_MAX_S = 1800;
/** Once the goal is met, wake at a light-sleep moment, or after this long at the latest (s). */
export const GOAL_GRACE_S = 600;

/**
 * Minutes asleep so far tonight: the running sleep's time asleep up to the last synced data
 * (`lastData`), plus the time since then at its efficiency, counted for 30 min at most.
 */
export function bankedSleep(s: { asleep: number; efficiency: number }, lastData: number, now: number): number {
  return s.asleep + (Math.min(BANKED_GAP_MAX_S, Math.max(0, now - lastData)) / 60) * s.efficiency;
}

/**
 * Goal alarm, decided by the phone during the wake window as the smart one is: wake once the
 * banked sleep reaches the goal's share of the need, at a light-sleep moment (`goodMoment`), or
 * GOAL_GRACE_S after the goal was first met (`metSince`, unix s) whatever the stage.
 */
export function goalWake(p: {
  banked: number | null;
  need: number | null;
  goal: SleepGoal;
  goodMoment: boolean;
  metSince: number | null;
  now: number;
}): { met: boolean; wake: boolean } {
  if (p.banked === null || p.need === null) return { met: false, wake: false };
  const met = p.banked >= goalMinutes(p.need, p.goal);
  return { met, wake: met && (p.goodMoment || (p.metSince !== null && p.now - p.metSince >= GOAL_GRACE_S)) };
}
