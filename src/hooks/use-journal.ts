import { useEffect, useState } from 'react';

import type { DayOutcome, JournalAnswer } from '@/lib/analytics/journal';
import { behaviorOf, type Behavior, type CustomBehavior } from '@/lib/analytics/journal-catalog';
import { todayKey } from '@/lib/dates';
import { currentDb } from '@/lib/data/repo';
import { allJournal, loadCustomBehaviors, loadDays, loadTracked } from '@/lib/db/database';
import { useApp } from '@/lib/store';

export type JournalData = {
  /** Tracked behaviour keys in question order (deleted custom ones left out). */
  tracked: string[];
  custom: CustomBehavior[];
  /** Every answer, oldest first. */
  answers: JournalAnswer[];
  /** Answers by day, by key. */
  byDay: Map<string, Map<string, JournalAnswer>>;
  /** Recovery and sleep performance from the oldest answered day on. */
  outcomes: Map<string, DayOutcome>;
  behavior: (key: string) => Behavior | null;
};

/** Everything the journal screens show, reloaded when data changes (answers, sync, mode). */
export function useJournal(): JournalData | null {
  const version = useApp((s) => s.dataVersion);
  const mode = useApp((s) => s.mode);
  const [data, setData] = useState<JournalData | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const db = await currentDb();
      const [tracked, customRows, answers] = await Promise.all([loadTracked(db), loadCustomBehaviors(db), allJournal(db)]);
      const today = todayKey();
      const days = await loadDays(db, answers[0]?.day ?? today, today);
      if (!alive) return;
      const custom = customRows as CustomBehavior[];
      const behavior = (key: string) => behaviorOf(key, custom);
      const byDay = new Map<string, Map<string, JournalAnswer>>();
      for (const a of answers) {
        let m = byDay.get(a.day);
        if (!m) byDay.set(a.day, (m = new Map()));
        m.set(a.key, a);
      }
      setData({
        tracked: tracked.filter((k) => behavior(k) !== null),
        custom,
        answers,
        byDay,
        outcomes: new Map(days.map((d) => [d.day, { day: d.day, recovery: d.recovery, sleepPerformance: d.sleepPerformance }])),
        behavior,
      });
    })().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [version, mode]);

  return data;
}
