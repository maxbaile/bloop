/**
 * Notification texts and timing, pure (no native module) so they are unit-testable.
 */
import { recoveryBand, strainTarget } from '@/lib/analytics/recovery';
import type { DayMetrics, Workout } from '@/lib/analytics/types';
import { clock, hm } from '@/lib/dates';

export type NotifSettings = {
  morning: boolean;
  journal: boolean;
  activity: boolean;
  bedtime: boolean;
  battery: boolean;
  disconnected: boolean;
  /** Local hour of the journal reminder. */
  journalHour: number;
};

export const DEFAULT_NOTIF: NotifSettings = {
  morning: true,
  journal: true,
  activity: true,
  bedtime: true,
  battery: true,
  disconnected: true,
  journalHour: 10,
};

export type Message = { title: string; body: string; url: string };

const BAND_LABEL = { green: 'verte', yellow: 'jaune', red: 'rouge' } as const;
const NIGHTS_FOR_RECOVERY = 4;

/** Morning summary once the night is analysed (null if there is no night yet). */
export function morningMessage(m: DayMetrics): Message | null {
  if (m.sleepMinutes === null) return null;
  const sleep = `Sommeil ${hm(m.sleepMinutes)}${m.sleepPerformance !== null ? ` (${m.sleepPerformance} %)` : ''}`;
  if (m.recovery !== null) {
    const t = strainTarget(m.recovery);
    return {
      title: `Recovery ${m.recovery} % · ${BAND_LABEL[recoveryBand(m.recovery)]}`,
      body: [sleep, m.hrv !== null ? `VFC ${m.hrv} ms` : null, t ? `objectif de Strain ${t[0]}–${t[1]}` : null]
        .filter(Boolean)
        .join(' · '),
      url: '/recovery',
    };
  }
  const left = Math.max(1, NIGHTS_FOR_RECOVERY - m.nightsOfData);
  return {
    title: 'Ta nuit est analysée',
    body: `${sleep}. Ta Recovery arrive dans ${left} nuit${left > 1 ? 's' : ''} : Bloop apprend ta base.`,
    url: '/sleep',
  };
}

export function activityMessage(w: Workout): Message {
  return {
    title: 'Activité détectée',
    body: `${clock(w.start)} – ${clock(w.end)} · ${Math.round((w.end - w.start) / 60)} min · Strain ${w.strain.toFixed(1)} · ${w.avgHr} bpm de moyenne`,
    url: '/strain',
  };
}

/** Minutes between lying down and falling asleep, counted in the bedtime advice. */
const SLEEP_LATENCY_MIN = 15;
/** The bedtime reminder fires this long before the advised bedtime. */
export const BEDTIME_LEAD_MIN = 30;

/** Advised bedtime (unix s) to get `needMin` of sleep before waking at `wake`. */
export const bedtimeFor = (wake: number, needMin: number) => wake - (needMin + SLEEP_LATENCY_MIN) * 60;

export function bedtimeMessage(wake: number, needMin: number): Message {
  return {
    title: 'Bientôt l’heure de dormir',
    body: `Au lit vers ${clock(bedtimeFor(wake, needMin))} pour ${hm(needMin)} de sommeil avant ton réveil de ${clock(wake)}.`,
    url: '/sleep',
  };
}

export const journalMessage: Message = {
  title: 'Journal du jour',
  body: '30 secondes pour noter ta soirée d’hier : Bloop mesure ce qui change vraiment ta Recovery.',
  url: '/journal/log',
};

export const batteryMessage = (pct: number): Message => ({
  title: 'Batterie du bracelet faible',
  body: `${pct} % restants : pense à le recharger, la batterie se clipse sans l’enlever du poignet.`,
  url: '/live',
});

/** Delay before warning about a lost strap. */
export const DISCONNECTED_AFTER_S = 30 * 60;

export const disconnectedMessage: Message = {
  title: 'Bracelet déconnecté',
  body: 'Plus de lien depuis 30 min. Rien n’est perdu : le bracelet garde tes mesures et les transmettra au retour, mais le réveil intelligent et le direct ont besoin de lui.',
  url: '/live',
};
