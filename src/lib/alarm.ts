/**
 * Smart alarm.
 *
 * The strap's own firmware alarm is armed at the latest wake time, so it buzzes even if the phone
 * is asleep, out of range or Bloop is killed. On top of that, while the phone stays connected,
 * Bloop watches live heart rate in the wake window before it: a rise from the night's floor marks
 * light sleep / REM / a brief arousal, the easiest moments to wake, and Bloop buzzes the strap
 * right then by moving the firmware alarm to now; once it has rung, the planned wake time is stored
 * again as a backup until the app is opened.
 */
import type { HRSample } from '@/lib/analytics/types';

export type AlarmSettings = {
  enabled: boolean;
  hour: number;
  minute: number;
  /** Minutes before the wake time during which Bloop may wake you earlier; 0 = exact time only. */
  window: number;
  /** Active weekdays, index 0 = Sunday. */
  days: boolean[];
};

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

export const formatAlarm = (s: Pick<AlarmSettings, 'hour' | 'minute'>) =>
  `${String(s.hour).padStart(2, '0')}:${String(s.minute).padStart(2, '0')}`;
