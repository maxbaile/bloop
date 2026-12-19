import { AppState } from 'react-native';

import { strap } from '@/lib/ble/client';
import { addDays, todayKey } from '@/lib/dates';
import { exportToHealth } from '@/lib/health';
import { ensureDemoSeeded, loadSettings, recomputeAfterUpgrade } from '@/lib/data/repo';
import { restoreActivity } from '@/lib/live';
import { attachLiveActivity } from '@/lib/live-activity';
import { onBattery, refreshScheduled, requestPermission } from '@/lib/notifications';
import { getState, log, setState, subscribe } from '@/lib/store';

let booting: Promise<void> | null = null;

export function boot() {
  booting ??= (async () => {
    try {
      const settings = await loadSettings();
      setState({ ...settings, lastSync: settings.lastSync ?? null, device: settings.device ?? null });
    } catch (e) {
      log(`Chargement des réglages échoué : ${(e as Error).message}`);
    }
    setState({ booted: true });
    watchForNotifications();
    const { mode } = getState();
    // An activity the app was killed during resumes on the Live tab, and takes back its Live Activity
    // on the Lock Screen (any other one left behind is ended).
    if (mode !== 'onboarding') {
      restoreActivity()
        .catch((e) => log(`Reprise de l’activité échouée : ${(e as Error).message}`))
        .finally(attachLiveActivity);
    } else {
      attachLiveActivity();
    }
    if (mode === 'demo') await ensureDemoSeeded();
    if (mode === 'strap') {
      // Don't block the strap on the permission prompt.
      requestPermission()
        .catch(() => false)
        .then(() => refreshScheduled())
        .catch(() => undefined);
      await strap.start();
      // Today's strain grows with live HR collected since the last run.
      recomputeAfterUpgrade(addDays(todayKey(), -1));
    }
  })();
  return booting;
}

/** Battery watch (low-battery notification) and re-planning on every return to the foreground. */
let watching = false;
export function watchForNotifications() {
  if (watching) return;
  watching = true;
  let last = { battery: getState().battery, charging: getState().charging };
  subscribe(() => {
    const { battery, charging } = getState();
    if (battery === last.battery && charging === last.charging) return;
    last = { battery, charging };
    if (battery !== null) onBattery(battery, charging).catch(() => undefined);
  });
  AppState.addEventListener('change', (s) => {
    if (s !== 'active') return;
    refreshScheduled().catch(() => undefined);
    // Health refuses writes while the phone is locked: catch up on unlock.
    exportToHealth();
  });
}
