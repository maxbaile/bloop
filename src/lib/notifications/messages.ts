/**
 * Notification texts and timing, pure (no native module) so they are unit-testable.
 */
import { inBedMinutes } from '@/lib/analytics/home-view';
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
      body: [sleep, m.hrv !== null ? `VFC ${m.hrv} ms` : null, t ? `objectif de Strain : ${t[0]} à ${t[1]}` : null]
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

/** The bedtime reminder fires this long before the advised bedtime. */
export const BEDTIME_LEAD_MIN = 30;

/**
 * Advised bedtime (unix s, whole minute) to get `needMin` of sleep before waking at `wake`: the one the
 * home and the sleep planner show (home-view.ts, tonight), for the same usual `efficiency`.
 */
export const bedtimeFor = (wake: number, needMin: number, efficiency: number | null) =>
  Math.round(wake / 60 - inBedMinutes(needMin, efficiency)) * 60;

export function bedtimeMessage(wake: number, needMin: number, efficiency: number | null): Message {
  return {
    title: 'Bientôt l’heure de dormir',
    body: `Au lit vers ${clock(bedtimeFor(wake, needMin, efficiency))} pour ${hm(needMin)} de sommeil avant ton réveil de ${clock(wake)}.`,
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

export const batteryTonightMessage = (pct: number, atWake: number): Message => ({
  title: 'Recharge ton bracelet ce soir',
  body: `${pct} % restants, environ ${atWake} % à ton réveil : la batterie se clipse sans l’enlever du poignet.`,
  url: '/live',
});

/** Below this, %, the strap battery is low. */
export const BATTERY_LOW = 20;
/** Strap discharge, % per hour (about 20 % a day measured on a 4.0, rounded up). */
const BATTERY_DRAIN = 0.9;
/** The evening heads-up can be sent from this long before bedtime: time left for a charge. */
const BATTERY_EVENING_S = 4 * 3600;

/** Expected battery at `wake`, %. */
export const batteryAtWake = (pct: number, now: number, wake: number) =>
  Math.max(0, Math.round(pct - (BATTERY_DRAIN * (wake - now)) / 3600));

/**
 * What to say about the strap battery now: 'low' under BATTERY_LOW, 'tonight' in the evening when it
 * would get there before `wake`, so the warning doesn't come in the middle of the night. Nothing is
 * sent between `bedtime` and `wake` (unix s): a low battery is then announced after waking.
 */
export function batteryAlert(pct: number, now: number, bedtime: number, wake: number): 'low' | 'tonight' | null {
  if (now >= bedtime && now < wake) return null;
  if (pct < BATTERY_LOW) return 'low';
  return now >= bedtime - BATTERY_EVENING_S && now < bedtime && batteryAtWake(pct, now, wake) < BATTERY_LOW ? 'tonight' : null;
}

/** Delay before warning about a lost strap. */
export const DISCONNECTED_AFTER_S = 30 * 60;

export const disconnectedMessage: Message = {
  title: 'Bracelet déconnecté',
  body: 'Plus de lien depuis 30 min. Rien n’est perdu : le bracelet garde tes mesures et les transmettra au retour, mais le réveil intelligent et le direct ont besoin de lui.',
  url: '/live',
};
