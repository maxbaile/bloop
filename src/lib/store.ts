/**
 * Tiny global store (useSyncExternalStore). Holds app mode, profile, live strap state and a
 * `dataVersion` counter that screens watch to reload from SQLite after a sync/recompute.
 */
import { useSyncExternalStore } from 'react';

import { DEFAULT_PROFILE, type Profile } from '@/lib/analytics/types';
import { DEFAULT_ALARM, type AlarmSettings } from '@/lib/alarm';
import { DEFAULT_NOTIF, type NotifSettings } from '@/lib/notifications/messages';

export type Mode = 'onboarding' | 'demo' | 'strap';
export type Conn = 'unavailable' | 'bluetoothOff' | 'idle' | 'scanning' | 'connecting' | 'connected';

export type AppState = {
  booted: boolean;
  mode: Mode;
  profile: Profile;
  device: { id: string; name: string } | null;
  conn: Conn;
  bonded: boolean;
  battery: number | null;
  charging: boolean;
  worn: boolean | null;
  /** Smoothed live HR (10 s median). */
  hr: number | null;
  /** When `hr` was last measured (ms). */
  hrAt: number | null;
  /** RMSSD over the last 5 min of synced beats (fallback: live beats). */
  liveHrv: number | null;
  /** End of the window behind `liveHrv` (unix s). */
  liveHrvAt: number | null;
  lastSync: number | null;
  /** When a history sync last ran to completion this run (unix s): the strap's record is in up to then. */
  lastFullSync: number | null;
  syncing: { records: number } | null;
  /** Records saved by the last finished sync. */
  lastSyncRecords: number | null;
  recompute: { done: number; total: number } | null;
  firmware: string | null;
  /**
   * iOS holds a bond the strap has forgotten (it bonded to another device since). Only the user
   * can clear it: Settings → Bluetooth → Forget This Device.
   */
  pairingLost: boolean;
  alarm: AlarmSettings;
  /** Wake instant currently armed on the strap's firmware alarm (unix s), if any. */
  alarmArmed: number | null;
  notif: NotifSettings;
  /** Apple Health export enabled. */
  health: boolean;
  healthLastExport: number | null;
  scanResults: { id: string; name: string; rssi: number | null }[];
  dataVersion: number;
  logs: string[];
};

let state: AppState = {
  booted: false,
  mode: 'onboarding',
  profile: DEFAULT_PROFILE,
  device: null,
  conn: 'idle',
  bonded: false,
  battery: null,
  charging: false,
  worn: null,
  hrAt: null,
  hr: null,
  liveHrv: null,
  liveHrvAt: null,
  lastSync: null,
  lastFullSync: null,
  syncing: null,
  lastSyncRecords: null,
  recompute: null,
  firmware: null,
  pairingLost: false,
  alarm: DEFAULT_ALARM,
  alarmArmed: null,
  notif: DEFAULT_NOTIF,
  health: false,
  healthLastExport: null,
  scanResults: [],
  dataVersion: 0,
  logs: [],
};

const listeners = new Set<() => void>();

export const getState = () => state;

export function setState(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  const next = typeof patch === 'function' ? patch(state) : patch;
  let changed = false;
  for (const k in next) {
    if ((next as Record<string, unknown>)[k] !== (state as Record<string, unknown>)[k]) {
      changed = true;
      break;
    }
  }
  if (!changed) return;
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

export function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Select a slice; re-renders only when the selected value changes (by Object.is). */
export function useApp<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state), () => selector(state));
}

export function bumpData() {
  setState((s) => ({ dataVersion: s.dataVersion + 1 }));
}

export function log(message: string) {
  const d = new Date();
  const t = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
  setState((s) => ({ logs: [...s.logs.slice(-199), `${t} ${message}`] }));
}
