/**
 * Local notifications only: built and scheduled on the phone, no server, no push (the APNs
 * entitlement is disabled in app.json, which a free Apple team could not sign anyway).
 *
 * Event notifications (morning, activity, battery) are posted when Bloop sees the data, which in
 * the background happens because BLE notifications wake the app. Time-based ones (journal,
 * bedtime, disconnected strap) are scheduled ahead with a fixed identifier, so iOS delivers them
 * even if Bloop is suspended, and rescheduling replaces them.
 */
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';

import { nextWake } from '@/lib/alarm';
import { needTotal, nextNeedParts } from '@/lib/analytics/sleep-need';
import { goalMinutes } from '@/lib/analytics/sleep-score';
import { todayKey } from '@/lib/dates';
import { journalFor, kvGet, kvSet, loadDays, loadSleeps, loadWorkouts, openDb } from '@/lib/db/database';
import { getState, log } from '@/lib/store';

import {
  activityMessage,
  BEDTIME_LEAD_MIN,
  batteryAlert,
  batteryAtWake,
  batteryMessage,
  batteryTonightMessage,
  bedtimeFor,
  bedtimeMessage,
  DISCONNECTED_AFTER_S,
  disconnectedMessage,
  journalMessage,
  morningMessage,
  type Message,
  type NotifSettings,
} from './messages';

export { DEFAULT_NOTIF, type NotifSettings } from './messages';

const ID = { journal: 'journal-reminder', bedtime: 'bedtime-reminder', disconnected: 'strap-disconnected' } as const;

type Sent = { morning?: string; activities?: number[]; battery?: boolean };

const settings = (): NotifSettings => getState().notif;
const active = () => getState().mode === 'strap';
const settingsDb = () => openDb('bloop.db');

/** Show banners in the foreground too, and open the right screen when one is tapped. */
export function setupNotifications() {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: false,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
  const open = (n: Notifications.Notification) => {
    const url = n.request.content.data?.url;
    if (typeof url === 'string') {
      router.push(url as never);
      Notifications.clearLastNotificationResponse();
    }
  };
  const last = Notifications.getLastNotificationResponse();
  if (last?.notification) setTimeout(() => open(last.notification), 600);
  Notifications.addNotificationResponseReceivedListener((r) => open(r.notification));
}

export async function permissionStatus(): Promise<'granted' | 'denied' | 'undetermined'> {
  const p = await Notifications.getPermissionsAsync();
  return p.granted ? 'granted' : p.canAskAgain ? 'undetermined' : 'denied';
}

export async function requestPermission(): Promise<boolean> {
  const p = await Notifications.getPermissionsAsync();
  if (p.granted) return true;
  if (!p.canAskAgain) return false;
  return (await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true } })).granted;
}

async function post(m: Message, at?: number, identifier?: string) {
  try {
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: { title: m.title, body: m.body, data: { url: m.url }, sound: 'default' },
      trigger: at ? { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at * 1000 } : null,
    });
  } catch (e) {
    log(`Notification impossible : ${(e as Error).message}`);
  }
}

const cancel = (id: string) => Notifications.cancelScheduledNotificationAsync(id).catch(() => undefined);

async function sent(): Promise<Sent> {
  return (await kvGet<Sent>(await settingsDb(), 'notified')) ?? {};
}
async function markSent(patch: Sent) {
  await kvSet(await settingsDb(), 'notified', { ...(await sent()), ...patch });
}

/** After each analysis: the morning summary, freshly finished activities and tonight's bedtime. */
export async function afterRecompute() {
  if (!active()) return;
  const db = await openDb('bloop.db');
  const today = todayKey();
  const now = Date.now() / 1000;
  const [days, sleeps, workouts, done] = await Promise.all([
    loadDays(db, today, today),
    loadSleeps(db, today, today),
    loadWorkouts(db, today, today),
    sent(),
  ]);
  const m = days[0];

  // Morning: once a day, when the night that ended today is analysed (and is recent).
  const night = sleeps.find((s) => !s.isNap);
  if (settings().morning && m && night && done.morning !== today && now - night.end < 6 * 3600) {
    const msg = morningMessage(m);
    if (msg) {
      await post(msg);
      await markSent({ morning: today });
      log('Notification : résumé du matin');
    }
  }

  // Activities that finished in the last 2 h and were not announced yet.
  if (settings().activity) {
    const announced = new Set(done.activities ?? []);
    // A session timed by hand was just seen ending in Live: no need to announce it.
    const fresh = workouts.filter((w) => !w.manual && !announced.has(w.start) && w.end < now - 300 && w.end > now - 7200);
    for (const w of fresh) await post(activityMessage(w));
    if (fresh.length) {
      await markSent({ activities: [...announced, ...fresh.map((w) => w.start)].slice(-50) });
      log(`Notification : ${fresh.length} activité(s)`);
    }
  }

  await refreshBedtime();
}

/** Bedtime advice before tonight's alarm: the Sleep Coach goal's share of tonight's need, minus 30 min of warning. */
export async function refreshBedtime() {
  await cancel(ID.bedtime);
  const { alarm, profile } = getState();
  if (!active() || !settings().bedtime || !alarm.enabled) return;
  const wake = nextWake(alarm);
  const now = Date.now() / 1000;
  if (wake === null || wake - now > 20 * 3600) return;
  const today = todayKey();
  const db = await openDb('bloop.db');
  const [[m], sleeps] = await Promise.all([loadDays(db, today, today), loadSleeps(db, today, today)]);
  // Naps since this morning's sleep lower tonight's need.
  const main = sleeps.find((s) => !s.isNap);
  const naps = sleeps.filter((s) => s.isNap && (!main || s.end > main.end)).reduce((t, s) => t + s.asleep, 0);
  const need = goalMinutes(needTotal(nextNeedParts(profile, m, naps)), alarm.goal ?? 'peak');
  const at = bedtimeFor(wake, need) - BEDTIME_LEAD_MIN * 60;
  if (at > now + 60) await post(bedtimeMessage(wake, need), at, ID.bedtime);
}

/** Journal reminder at the chosen hour, today if not answered yet, else tomorrow. */
export async function refreshJournalReminder() {
  await cancel(ID.journal);
  if (!active() || !settings().journal) return;
  const now = new Date();
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), settings().journalHour, 0, 0);
  const answered = Object.keys(await journalFor(await openDb('bloop.db'), todayKey())).length > 0;
  if (answered || at.getTime() <= now.getTime() + 60_000) at.setDate(at.getDate() + 1);
  await post(journalMessage, Math.floor(at.getTime() / 1000), ID.journal);
}

/** Next wake time: the alarm's within a day, else 08:00. */
function wakeTime(now: Date): number {
  const alarm = nextWake(getState().alarm, now);
  const s = now.getTime() / 1000;
  if (alarm !== null && alarm - s <= 24 * 3600) return alarm;
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 8, 0, 0);
  if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
  return Math.floor(d.getTime() / 1000);
}

/**
 * Low strap battery, or one that won't last the night: once per discharge, re-armed when charging or
 * back above BATTERY_REARM (well over the levels the evening warning is sent at).
 */
const BATTERY_REARM = 50;
export async function onBattery(pct: number, charging: boolean) {
  if (!active()) return;
  const done = await sent();
  if (charging || pct >= BATTERY_REARM) {
    if (done.battery) await markSent({ battery: false });
    return;
  }
  if (done.battery || !settings().battery) return;
  const date = new Date();
  const now = date.getTime() / 1000;
  const wake = wakeTime(date);
  const alert = batteryAlert(pct, now, bedtimeFor(wake, getState().profile.sleepNeedHours * 60), wake);
  if (!alert) return;
  await post(alert === 'low' ? batteryMessage(pct) : batteryTonightMessage(pct, batteryAtWake(pct, now, wake)));
  await markSent({ battery: true });
}

/** Strap lost: pre-schedule the warning (fires even if iOS suspends Bloop), cancelled on reconnect. */
export async function onStrapDisconnected() {
  if (!active() || !settings().disconnected || !getState().device) return;
  await post(disconnectedMessage, Math.floor(Date.now() / 1000) + DISCONNECTED_AFTER_S, ID.disconnected);
}

export async function onStrapConnected() {
  await cancel(ID.disconnected);
  await Notifications.dismissNotificationAsync(ID.disconnected).catch(() => undefined);
}

/** Re-plan every scheduled notification (boot, foreground, settings change). */
export async function refreshScheduled() {
  if (!active()) {
    await Notifications.cancelAllScheduledNotificationsAsync().catch(() => undefined);
    return;
  }
  await refreshJournalReminder();
  await refreshBedtime();
  if (!settings().disconnected) await cancel(ID.disconnected);
}

export async function sendTest() {
  await post({ title: 'Bloop', body: 'Les notifications fonctionnent.', url: '/notifications' });
}
