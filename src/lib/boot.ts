import { strap } from '@/lib/ble/client';
import { addDays, todayKey } from '@/lib/dates';
import { ensureDemoSeeded, loadSettings, recompute } from '@/lib/data/repo';
import { getState, log, setState } from '@/lib/store';

let booting: Promise<void> | null = null;

export function boot() {
  booting ??= (async () => {
    try {
      const settings = await loadSettings();
      setState({ ...settings, lastSync: settings.lastSync ?? null, device: settings.device ?? null });
    } catch (e) {
      log(`Chargement des réglages échoué: ${(e as Error).message}`);
    }
    setState({ booted: true });
    const { mode } = getState();
    if (mode === 'demo') await ensureDemoSeeded();
    if (mode === 'strap') {
      await strap.start();
      // Today's strain grows with live HR collected since the last run.
      recompute(addDays(todayKey(), -1));
    }
  })();
  return booting;
}
