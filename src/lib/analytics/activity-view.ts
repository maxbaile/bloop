/** Names and icons of workouts and of the answers to "C'était quoi ?". */
import type { SFSymbol } from 'expo-symbols';

import type { ActivityType, LabelAnswer, NotActivityType, Workout } from './types';

export const ACTIVITY_TYPES: { type: ActivityType; name: string; icon: SFSymbol }[] = [
  { type: 'walk', name: 'Marche', icon: 'figure.walk' },
  { type: 'run', name: 'Course', icon: 'figure.run' },
  { type: 'cycle', name: 'Vélo', icon: 'figure.outdoor.cycle' },
  { type: 'strength', name: 'Musculation', icon: 'dumbbell.fill' },
  { type: 'team', name: 'Sport collectif', icon: 'figure.soccer' },
  { type: 'other', name: 'Autre', icon: 'figure.mixed.cardio' },
];

export const NOT_TYPES: { type: NotActivityType; name: string; icon: SFSymbol }[] = [
  { type: 'shower', name: 'Douche', icon: 'shower.fill' },
  { type: 'drive', name: 'Conduite', icon: 'car.fill' },
  { type: 'chores', name: 'Cuisine / ménage', icon: 'fork.knife' },
  { type: 'other', name: 'Autre', icon: 'questionmark.circle' },
];

const entry = (a: LabelAnswer) =>
  a.kind === 'activity' ? ACTIVITY_TYPES.find((t) => t.type === a.type)! : NOT_TYPES.find((t) => t.type === a.type)!;

/** "Marche", "Douche"; "Autre" reads "Autre activité" / "Pas une activité" out of its list. */
export function answerName(a: LabelAnswer): string {
  if (a.type === 'other') return a.kind === 'activity' ? 'Autre activité' : 'Pas une activité';
  return entry(a).name;
}

export const answerIcon = (a: LabelAnswer): SFSymbol => entry(a).icon;

/** The answer a workout carries, if any. */
export function answerOf(w: Workout): LabelAnswer | null {
  if (w.dismissed) return { kind: 'not', type: w.dismissed };
  if (w.type) return { kind: 'activity', type: w.type };
  return null;
}

/** Name and icon of a session timed in Live before it gets a type (Live, its Live Activity, the day's list). */
export const TIMED_NAME = 'Séance chronométrée';
export const UNTYPED_ICON: SFSymbol = 'figure.run';

/** "Marche", else "Séance chronométrée" for a timed one, "Activité" for a detected one. */
export function workoutName(w: Workout): string {
  const a = answerOf(w);
  if (a) return answerName(a);
  return w.manual ? TIMED_NAME : 'Activité';
}

export function workoutIcon(w: Workout): SFSymbol {
  const a = answerOf(w);
  return a ? answerIcon(a) : UNTYPED_ICON;
}

/** A detected bout nobody has classified yet: the user is asked about it. */
export const unconfirmed = (w: Workout) => !w.manual && !w.labelled;
