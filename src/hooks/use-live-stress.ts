import { useDay } from '@/hooks/use-day';
import { useToday } from '@/hooks/use-now';
import { stressNow } from '@/components/stress';
import { stressValue } from '@/lib/analytics/stress';
import { effectiveMaxHr } from '@/lib/analytics/strain';
import { useApp } from '@/lib/store';

/**
 * Instant stress from live HR and HRV against the user's resting baseline (30-day means, else
 * last night). Null without a baseline, without live data, or during effort (stress excludes
 * exercise). Demo mode replays the simulated day.
 */
export function useLiveStress(): { value: number | null; hr: number | null; effort: boolean; baseline: boolean } {
  const mode = useApp((s) => s.mode);
  const hr = useApp((s) => s.hr);
  const liveHrv = useApp((s) => s.liveHrv);
  const profile = useApp((s) => s.profile);
  const today = useToday();
  const { data } = useDay(today);
  const rhr = data?.avg30.restingHr ?? data?.metrics?.restingHr ?? null;
  // Stress 0 is the awake resting HR the engine settled on for today; sleeping RHR + 10 before.
  const ref = data?.metrics?.stressRef ?? (rhr !== null ? rhr + 10 : null);
  const hrvBase = data?.avg30.hrv ?? data?.metrics?.hrv ?? null;

  if (mode === 'demo') {
    return { value: stressNow(data?.metrics?.stress, today), hr: 64, effort: false, baseline: true };
  }
  const maxHr = effectiveMaxHr(profile);
  const effort = hr !== null && rhr !== null && hr >= rhr + 0.5 * (maxHr - rhr);
  const value = hr !== null && ref !== null && !effort ? stressValue(hr, liveHrv, ref, hrvBase) : null;
  return { value, hr, effort, baseline: rhr !== null };
}
