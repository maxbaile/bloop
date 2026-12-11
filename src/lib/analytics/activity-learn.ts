/**
 * Learning from the user's answers to "C'était quoi ?" on detected activities.
 *
 * The 1 Hz accelerometer can't tell a hot shower's scrubbing arm, or a drive's steering wrist, from a
 * walk (workouts.ts), so the user labels detected bouts and Bloop learns from those labels:
 *  - labelFor: matches a stored label to a bout of a later analysis by overlap, since bout edges
 *    move a little on recompute;
 *  - boutFeatures: a small feature vector per bout from HR and gravity, saved with each label;
 *  - classify: k-NN (k = 3, standardized features) over the labels, to suggest an answer or, when
 *    the evidence is strong, apply it automatically. An explicit label always wins (labelWorkouts).
 */
import { lowerBound, mean, median, sd, window } from './stats';
import type { GravitySample, HRSample, LabelAnswer, Workout, WorkoutLabel } from './types';

/** Share of the shorter span two spans must overlap for a label to belong to a bout. */
export const LABEL_OVERLAP = 0.5;

/** The label belonging to a span: overlapping ≥ 50 % of the shorter one; best overlap, then latest. */
export function labelFor<L extends WorkoutLabel>(w: { start: number; end: number }, labels: L[]): L | null {
  let best: L | null = null;
  let bestOverlap = 0;
  for (const l of labels) {
    const overlap = Math.min(w.end, l.end) - Math.max(w.start, l.start);
    const shorter = Math.min(w.end - w.start, l.end - l.start);
    if (overlap <= 0 || overlap < LABEL_OVERLAP * shorter) continue;
    if (overlap > bestOverlap || (overlap === bestOverlap && best && l.at > best.at)) {
      best = l;
      bestOverlap = overlap;
    }
  }
  return best;
}

export const sameAnswer = (a: LabelAnswer, b: LabelAnswer) => a.kind === b.kind && a.type === b.type;

// ── Features ─────────────────────────────────────────────────────────────────

/**
 * Feature order (keep in step with FEATURE_SCALE): start hour as sin and cos (23:00 is close to
 * 01:00), duration (min), mean and max HR as a share of heart-rate reserve, HR rise over the first
 * 3 min (bpm/min), median per-second |Δg| (g), share of seconds with |Δg| > 0.1 g, and orientation
 * spread (how much the wrist's mean direction changes from minute to minute: 0 still, 1 every way).
 */
export const FEATURE_NAMES = [
  'hourSin',
  'hourCos',
  'minutes',
  'meanHrr',
  'maxHrr',
  'riseBpmPerMin',
  'medianDg',
  'fastShare',
  'orientationSpread',
] as const;

/**
 * Smallest spread used to standardize each feature: with a handful of labels, a feature that
 * happens to be nearly equal across them (all showers at 7 am) would otherwise make any difference
 * on it look huge.
 */
const FEATURE_SCALE = [0.3, 0.3, 5, 0.05, 0.05, 2, 0.03, 0.1, 0.05];

const FAST_G = 0.1;

/**
 * Feature vector of [start, end) (see FEATURE_NAMES); `dayStart`: local midnight, for the hour.
 * Null without enough HR (60 s) or gravity (60 one-second steps) to describe it.
 */
export function boutFeatures(
  hr: HRSample[],
  gravity: GravitySample[],
  start: number,
  end: number,
  restingHr: number,
  maxHr: number,
  dayStart: number,
): number[] | null {
  const bout = window(hr, start, end);
  const hrr = maxHr - restingHr;
  if (bout.length < 60 || hrr <= 0) return null;
  const deltas: number[] = [];
  for (let i = Math.max(1, lowerBound(gravity, start)); i < gravity.length && gravity[i].ts < end; i++) {
    const a = gravity[i - 1];
    const b = gravity[i];
    if (a.ts < start || b.ts - a.ts > 2) continue;
    deltas.push(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z));
  }
  if (deltas.length < 60) return null;

  const hour = ((((start - dayStart) / 3600) % 24) + 24) % 24;
  const angle = (2 * Math.PI * hour) / 24;
  const bpm = bout.map((s) => s.bpm);
  let top = bpm[0];
  for (const v of bpm) if (v > top) top = v;
  return [
    Math.sin(angle),
    Math.cos(angle),
    (end - start) / 60,
    (mean(bpm)! - restingHr) / hrr,
    (top - restingHr) / hrr,
    riseSlope(window(hr, start, start + 180)),
    median(deltas)!,
    deltas.filter((d) => d > FAST_G).length / deltas.length,
    orientationSpread(gravity, start, end),
  ];
}

/** Least-squares slope of HR, bpm per minute; 0 with fewer than 10 samples. */
function riseSlope(hr: HRSample[]): number {
  if (hr.length < 10) return 0;
  const t0 = hr[0].ts;
  const mt = mean(hr.map((s) => s.ts - t0))!;
  const mb = mean(hr.map((s) => s.bpm))!;
  let num = 0;
  let den = 0;
  for (const s of hr) {
    num += (s.ts - t0 - mt) * (s.bpm - mb);
    den += (s.ts - t0 - mt) ** 2;
  }
  return den ? (num / den) * 60 : 0;
}

/**
 * Spread of the per-minute mean gravity direction: √(1 − R²), R the length of the mean of the
 * minutes' unit vectors (the summed variance of their components). 0 when the wrist keeps one
 * orientation (steering, a still arm), towards 1 when it keeps changing.
 */
function orientationSpread(gravity: GravitySample[], start: number, end: number): number {
  const units: [number, number, number][] = [];
  for (let t = start; t < end; t += 60) {
    const g = window(gravity, t, Math.min(end, t + 60));
    if (g.length < 20) continue;
    const x = mean(g.map((s) => s.x))!;
    const y = mean(g.map((s) => s.y))!;
    const z = mean(g.map((s) => s.z))!;
    const n = Math.hypot(x, y, z);
    if (n > 0) units.push([x / n, y / n, z / n]);
  }
  if (units.length < 2) return 0;
  const r = Math.hypot(mean(units.map((u) => u[0]))!, mean(units.map((u) => u[1]))!, mean(units.map((u) => u[2]))!);
  return Math.sqrt(Math.max(0, 1 - r * r));
}

// ── k-NN ─────────────────────────────────────────────────────────────────────

export const K = 3;
/**
 * Thresholds on the distance between two bouts: root-mean-square difference per feature, in units
 * of the labels' standard deviation (floored by FEATURE_SCALE). FIRST GUESSES from the shape of the
 * problem, not fitted: tune them once there are a few dozen labels.
 *  - SUGGEST_DIST: the two nearest labels agree and both lie within it → the card pre-selects
 *    their answer ("Ça ressemble à : Douche"), one tap to confirm.
 *  - AUTO_DIST: the three nearest agree and all lie within it → applied without asking, shown as
 *    "Classée automatiquement".
 *  - AUTO_MIN_LABELS: answers given fewer times than this are never applied automatically.
 */
export const SUGGEST_DIST = 1.0;
export const AUTO_DIST = 0.6;
export const AUTO_MIN_LABELS = 3;

export type Verdict = { answer: LabelAnswer; auto: boolean; distance: number };

/** What the user's labels say about a bout with features `x`, or null when they don't agree. */
export function classify(x: number[], labels: WorkoutLabel[]): Verdict | null {
  const train = labels.filter(
    (l): l is WorkoutLabel & { features: number[] } =>
      l.features != null && l.features.length === x.length && l.features.every(Number.isFinite),
  );
  if (train.length < 2 || !x.every(Number.isFinite)) return null;
  const scale = x.map((_, i) => Math.max(FEATURE_SCALE[i] ?? 0, sd(train.map((l) => l.features[i])) ?? 0) || 1);
  const dist = (f: number[]) => Math.sqrt(mean(f.map((v, i) => ((v - x[i]) / scale[i]) ** 2))!);
  const near = train
    .map((l) => ({ l, d: dist(l.features) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, K);
  const answer: LabelAnswer = { kind: near[0].l.kind, type: near[0].l.type } as LabelAnswer;
  const agree = (n: number) => near.length >= n && near.slice(0, n).every((p) => sameAnswer(p.l, answer));
  if (!agree(2) || near[1].d > SUGGEST_DIST) return null;
  const given = train.filter((l) => sameAnswer(l, answer)).length;
  // Three agreeing nearest neighbours imply three such labels; the count is the rule as stated.
  const auto = agree(K) && near[K - 1].d <= AUTO_DIST && given >= AUTO_MIN_LABELS;
  return { answer, auto, distance: near[auto ? K - 1 : 1].d };
}

// ── Applying answers ─────────────────────────────────────────────────────────

/** A workout carrying an answer: an activity keeps its type; "not an activity" is dismissed. */
export function withAnswer(w: Workout, answer: LabelAnswer, by: 'user' | 'auto'): Workout {
  const { type: _t, dismissed: _d, suggest: _s, labelled: _l, ...base } = w;
  if (answer.kind === 'activity') return { ...base, type: answer.type, labelled: by };
  // A session timed by hand is an activity by definition: only its type can be set.
  if (w.manual) return base;
  return { ...base, dismissed: answer.type, labelled: by };
}

/**
 * Applies the labels to a day's workouts: an explicit label (by overlap) first; else, for detected
 * bouts with features, the k-NN verdict, applied when `auto` and only suggested otherwise.
 */
export function labelWorkouts(workouts: Workout[], labels: WorkoutLabel[]): Workout[] {
  return workouts.map((w) => {
    const own = labelFor(w, labels);
    if (own) return withAnswer(w, own, 'user');
    if (w.manual || !w.features) return w;
    const v = classify(w.features, labels);
    if (!v) return w;
    return v.auto ? withAnswer(w, v.answer, 'auto') : { ...w, suggest: v.answer };
  });
}
