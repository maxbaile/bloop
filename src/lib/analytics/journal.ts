/**
 * Journal: yes/no behaviours answered each morning about the previous day/evening, and their
 * measured effect on the user's own Recovery and sleep performance.
 *
 * An answer saved for day D describes the evening before D's main sleep, so it is compared with
 * D's Recovery (computed from that same sleep).
 */
import type { SFSymbol } from 'expo-symbols';

export type JournalQuestion = { key: string; label: string; icon: SFSymbol };

export const JOURNAL_QUESTIONS: JournalQuestion[] = [
  { key: 'alcohol', label: 'Alcool', icon: 'wineglass.fill' },
  { key: 'caffeine_late', label: 'Caféine après 14 h', icon: 'cup.and.saucer.fill' },
  { key: 'late_meal', label: 'Repas moins de 2 h avant le coucher', icon: 'fork.knife' },
  { key: 'screens', label: 'Écrans au lit', icon: 'iphone' },
  { key: 'evening_workout', label: 'Sport en soirée', icon: 'figure.run' },
  { key: 'stressful_day', label: 'Journée stressante', icon: 'bolt.heart.fill' },
  { key: 'reading', label: 'Lecture avant de dormir', icon: 'book.fill' },
  { key: 'meditation', label: 'Méditation ou respiration', icon: 'wind' },
  { key: 'hydrated', label: 'Bien hydraté', icon: 'drop.fill' },
  { key: 'shared_bed', label: 'Lit partagé', icon: 'bed.double.fill' },
];

/** Answers needed on EACH side (yes and no) before an impact is shown. */
export const MIN_EACH = 3;

export type JournalAnswer = { day: string; key: string; value: 0 | 1 };
export type DayOutcome = { day: string; recovery: number | null; sleepPerformance: number | null };

export type Impact = {
  key: string;
  yes: number;
  no: number;
  /** Mean Recovery with − without the behaviour, in points; null until MIN_EACH answers each side. */
  recovery: number | null;
  sleep: number | null;
};

const meanOf = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function journalImpacts(answers: JournalAnswer[], outcomes: DayOutcome[]): Impact[] {
  const byDay = new Map(outcomes.map((o) => [o.day, o]));
  return JOURNAL_QUESTIONS.map(({ key }) => {
    const rec: [number[], number[]] = [[], []];
    const slp: [number[], number[]] = [[], []];
    let yes = 0;
    let no = 0;
    for (const a of answers) {
      if (a.key !== key) continue;
      const o = byDay.get(a.day);
      if (a.value) yes++;
      else no++;
      if (o?.recovery != null) rec[a.value].push(o.recovery);
      if (o?.sleepPerformance != null) slp[a.value].push(o.sleepPerformance);
    }
    const delta = ([without, withIt]: [number[], number[]]) =>
      withIt.length >= MIN_EACH && without.length >= MIN_EACH ? Math.round(meanOf(withIt)! - meanOf(without)!) : null;
    return { key, yes, no, recovery: delta(rec), sleep: delta(slp) };
  });
}
