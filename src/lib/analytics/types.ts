import type { StressDay } from './stress';

/** Unix seconds everywhere. */
export type HRSample = { ts: number; bpm: number };
/** `gap`: this beat does not directly follow the previous one (a beat between them was removed). */
export type RRSample = { ts: number; ms: number; gap?: boolean };
export type GravitySample = { ts: number; x: number; y: number; z: number };
/** Raw WHOOP 4.0 skin-temperature register (not °C, see vitals.ts). */
export type SkinSample = { ts: number; raw: number };

export type Sex = 'male' | 'female';

export type Profile = {
  name: string;
  age: number;
  sex: Sex;
  weightKg: number;
  heightCm: number;
  /** Optional manual override; otherwise Tanaka 208 − 0.7·age, raised by observed peaks. */
  maxHrOverride?: number;
  /** Baseline nightly sleep need in hours before strain/debt adjustments. */
  sleepNeedHours: number;
};

export const DEFAULT_PROFILE: Profile = {
  name: '',
  age: 30,
  sex: 'male',
  weightKg: 75,
  heightCm: 178,
  sleepNeedHours: 7.75,
};

export type Stage = 'wake' | 'light' | 'deep' | 'rem';
export type StageSegment = { stage: Stage; start: number; end: number };

export type SleepSession = {
  start: number;
  end: number;
  /** Minutes. */
  inBed: number;
  asleep: number;
  light: number;
  deep: number;
  rem: number;
  awake: number;
  /** 0–1, asleep / in bed. */
  efficiency: number;
  disturbances: number;
  restingHr: number | null;
  /** Mean RMSSD over 5-min windows, ms. */
  hrv: number | null;
  stages: StageSegment[];
  isNap: boolean;
};

export type Workout = {
  start: number;
  end: number;
  avgHr: number;
  maxHr: number;
  strain: number;
  calories: number;
  /** Seconds spent in HR zones 1–5 (index 0 = zone 1). */
  zones: number[];
  /** Timed by hand in Live rather than detected. */
  manual?: true;
  /** Kind of activity, when the user said (or similar labelled bouts say, `labelled: 'auto'`). */
  type?: ActivityType;
  /** Not an activity (stored apart, kept out of the lists): what it was instead. */
  dismissed?: NotActivityType;
  /** Who classified it: the user, or the learned labels (activity-learn.ts). Absent: unconfirmed. */
  labelled?: 'user' | 'auto';
  /** Unconfirmed detected bout: the answer similar labelled bouts point to, not applied. */
  suggest?: LabelAnswer;
  /** Detected bout: its feature vector (activity-learn.ts), saved with the user's label. */
  features?: number[];
};

export type ActivityType = 'walk' | 'run' | 'cycle' | 'strength' | 'team' | 'other';
export type NotActivityType = 'shower' | 'drive' | 'chores' | 'other';
/** The user's answer to "C'était quoi ?". */
export type LabelAnswer = { kind: 'activity'; type: ActivityType } | { kind: 'not'; type: NotActivityType };
/**
 * A stored answer, on the span the workout had when answered (unix s). Matched to the bouts of a
 * later analysis by overlap (labelFor), since bout edges move a little on recompute.
 */
export type WorkoutLabel = LabelAnswer & { start: number; end: number; features: number[] | null; at: number };

/** An activity timed by hand in Live (unix s). `paused`: seconds paused, informative only. */
export type ManualSpan = { start: number; end: number; paused: number };

export type BaselineStatus = 'calibrating' | 'provisional' | 'trusted';

export type DayMetrics = {
  /** Local day key, YYYY-MM-DD. */
  day: string;
  recovery: number | null;
  strain: number | null;
  sleepPerformance: number | null;
  /** Minutes of sleep needed for 100 % (baseline + strain + debt). */
  sleepNeed: number | null;
  /** Minutes asleep in the main sleep + naps. */
  sleepMinutes: number | null;
  hrv: number | null;
  restingHr: number | null;
  calories: number | null;
  avgHr: number | null;
  maxHr: number | null;
  /** Seconds in zones 1–5 over the whole day. */
  zones: number[];
  baselineStatus: BaselineStatus;
  nightsOfData: number;
  /** Night respiratory rate, breaths/min (from heart rhythm). */
  respRate?: number | null;
  /** Night median of the raw skin-temperature register; only its change vs baseline is meaningful. */
  skinRaw?: number | null;
  /** Awake resting HR: 10th percentile of still, awake 5-min means (bpm). Absent on old rows. */
  awakeRestHr?: number | null;
  /** HR that stress 0 refers to that day: the awake resting baseline. Absent on old rows. */
  stressRef?: number | null;
  /** Stress over the day in 5-min buckets (absent on rows computed before stress existed). */
  stress?: StressDay | null;
};
