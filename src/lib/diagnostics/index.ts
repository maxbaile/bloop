/**
 * Technical monitoring, stored locally in the `metric` table (14 days):
 *   phone_batt / phone_chg / phone_lowpower  iPhone battery (%), charging, Low Power Mode
 *   strap_batt / strap_chg                   strap battery (%), charging
 *   link                                     1 = bonded to the strap at sample time
 *   bg                                       1 = app in background at sample time
 *   notif_rate                               BLE notifications per minute since the last sample
 *   live_rr_in / live_rr_kept                live R-R per minute received / kept (HR-consistent)
 *   sync_records / sync_hr / sync_rr / sync_s  per sync: records, % with HR, R-R per record, duration
 *   connect                                  a (re)connection
 * Samples are taken at most every 5 min, driven by incoming data (JS timers may sleep in background).
 */
import * as Battery from 'expo-battery';
import { AppState } from 'react-native';

import { addMetrics, openDb, pruneMetrics } from '@/lib/db/database';
import { getState } from '@/lib/store';

const SAMPLE_S = 300;
const KEEP_S = 14 * 86_400;

let lastSample = 0;
let lastPrune = 0;
let notifications = 0;
let notifSince = Date.now();
let liveIn = 0;
let liveKept = 0;
const startedAt = Date.now();

export const countNotification = () => {
  notifications++;
};

/** Live R-R received from the realtime stream, and kept after the HR check. */
export const countLiveRr = (received: number, kept: number) => {
  liveIn += received;
  liveKept += kept;
};

export type SyncStats = {
  records: number;
  /** Historical (type-47) records in the sync. */
  hist: number;
  withHr: number;
  withRr: number;
  rr: number;
  durationS: number;
};

async function write(rows: { key: string; ts: number; value: number }[]) {
  if (getState().mode !== 'strap') return;
  try {
    const db = await openDb('bloop.db');
    await addMetrics(db, rows);
    const now = Date.now() / 1000;
    if (now - lastPrune > 86_400) {
      lastPrune = now;
      await pruneMetrics(db, now - KEEP_S);
    }
  } catch {
    // Monitoring must never break the app.
  }
}

/** Battery / link sample, throttled to one per 5 min. Cheap to call on every beat. */
export function sampleDevices(force = false) {
  const now = Math.floor(Date.now() / 1000);
  if (!force && now - lastSample < SAMPLE_S) return;
  lastSample = now;
  (async () => {
    const st = getState();
    const rows: { key: string; ts: number; value: number }[] = [];
    try {
      const p = await Battery.getPowerStateAsync();
      if (p.batteryLevel >= 0) rows.push({ key: 'phone_batt', ts: now, value: Math.round(p.batteryLevel * 100) });
      const charging = p.batteryState === Battery.BatteryState.CHARGING || p.batteryState === Battery.BatteryState.FULL;
      rows.push({ key: 'phone_chg', ts: now, value: charging ? 1 : 0 });
      rows.push({ key: 'phone_lowpower', ts: now, value: p.lowPowerMode ? 1 : 0 });
    } catch {
      // Simulator / unavailable.
    }
    if (st.bonded && st.battery !== null) {
      rows.push({ key: 'strap_batt', ts: now, value: st.battery });
      rows.push({ key: 'strap_chg', ts: now, value: st.charging ? 1 : 0 });
    }
    // The first minute after launch is always "not yet connected": not a link failure.
    if (Date.now() - startedAt > 60_000) rows.push({ key: 'link', ts: now, value: st.bonded ? 1 : 0 });
    rows.push({ key: 'bg', ts: now, value: AppState.currentState === 'active' ? 0 : 1 });
    const minutes = (Date.now() - notifSince) / 60_000;
    if (minutes >= 1) {
      rows.push({ key: 'notif_rate', ts: now, value: Math.round((notifications / minutes) * 10) / 10 });
      if (liveIn > 0) {
        rows.push({ key: 'live_rr_in', ts: now, value: Math.round((liveIn / minutes) * 10) / 10 });
        rows.push({ key: 'live_rr_kept', ts: now, value: Math.round((liveKept / minutes) * 10) / 10 });
      }
      notifications = 0;
      liveIn = 0;
      liveKept = 0;
      notifSince = Date.now();
    }
    await write(rows);
  })();
}

export function recordSync(s: SyncStats) {
  const ts = Math.floor(Date.now() / 1000);
  write([
    { key: 'sync_records', ts, value: s.records },
    { key: 'sync_hr', ts, value: s.hist ? Math.round((s.withHr / s.hist) * 100) : 0 },
    { key: 'sync_rr', ts, value: s.hist ? Math.round((s.rr / s.hist) * 100) / 100 : 0 },
    { key: 'sync_s', ts, value: Math.round(s.durationS) },
  ]);
}

export function recordConnect() {
  write([{ key: 'connect', ts: Math.floor(Date.now() / 1000), value: 1 }]);
}
