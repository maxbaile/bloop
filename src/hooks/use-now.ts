import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { todayKey } from '@/lib/dates';

/** The current time in unix seconds, refreshed every `everyMs` (a minute by default). */
export function useNow(everyMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

/**
 * Today's day key, kept current: re-read every minute and on every return to the foreground, so
 * a screen left open overnight (the app suspended in the background) moves to the new day.
 */
export function useToday(): string {
  const [today, setToday] = useState(todayKey);
  useEffect(() => {
    const check = () => setToday(todayKey());
    const t = setInterval(check, 60_000);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && check());
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, []);
  return today;
}
