/// <reference types="bun" />
/**
 * Journal insights (WHOOP's unlock rule: 5 "oui" and 5 "non" within 90 days), the catalogue, and
 * the migration that made the journal customisable, run on bun:sqlite.
 */
import { Database } from 'bun:sqlite';
import { beforeEach, describe, expect, mock, test } from 'bun:test';

import {
  completion,
  firstUnanswered,
  insightKeys,
  journalImpact,
  journalImpacts,
  MIN_MEASURED,
  rankImpacts,
  timeLabel,
  UNLOCK_EACH,
  WINDOW_DAYS,
  type DayOutcome,
  type JournalAnswer,
} from '@/lib/analytics/journal';
import {
  behaviorOf,
  CATALOG,
  CATEGORIES,
  customKey,
  DEFAULT_TRACKED,
  matchesSearch,
  suggestQuestion,
} from '@/lib/analytics/journal-catalog';
import { addDays } from '@/lib/dates';

// database.ts imports expo-sqlite (native); the tests drive it with bun:sqlite instead.
mock.module('expo-sqlite', () => ({ openDatabaseAsync: async () => null }));
const dbm = await import('@/lib/db/database');

const TODAY = '2026-12-11';
const day = (n: number) => addDays(TODAY, -n);

/** `yes` "oui" then `no` "non" answers for `key`, one per day going back from `start` days ago. */
function answers(key: string, yes: number, no: number, start = 0): JournalAnswer[] {
  return Array.from({ length: yes + no }, (_, i) => ({ day: day(start + i), key, value: i < yes ? 1 : 0 }) as JournalAnswer);
}

/** Recovery 40 on the days answered "oui" for `key`, 70 on the others; sleep 70 vs 90. */
function outcomesFor(as: JournalAnswer[]): DayOutcome[] {
  return as.map((a) => ({ day: a.day, recovery: a.value ? 40 : 70, sleepPerformance: a.value ? 70 : 90 }));
}

describe('journal insights', () => {
  test('locked below 5 "oui" or 5 "non", with what is missing', () => {
    const as = answers('alcohol', 4, 9);
    const imp = journalImpact('alcohol', as, outcomesFor(as), TODAY);
    expect(UNLOCK_EACH).toBe(5);
    expect(imp.unlocked).toBe(false);
    expect(imp.needYes).toBe(1);
    expect(imp.needNo).toBe(0);
    expect(imp.recovery).toBeNull();
    expect(imp.sleep).toBeNull();
    // The sides are still described.
    expect(imp.withIt.recovery).toBe(40);
  });

  test('unlocks at exactly 5 and 5, with signed differences in points', () => {
    const as = answers('alcohol', 5, 5);
    const imp = journalImpact('alcohol', as, outcomesFor(as), TODAY);
    expect(imp.unlocked).toBe(true);
    expect(imp.needYes + imp.needNo).toBe(0);
    expect(imp.recovery).toBe(-30);
    expect(imp.sleep).toBe(-20);
    expect(imp.withIt).toMatchObject({ days: 5, recoveryDays: 5, recovery: 40 });
    expect(imp.without).toMatchObject({ days: 5, sleepDays: 5, sleep: 90 });
  });

  test('positive association and rounding', () => {
    const as = answers('meditation', 5, 5);
    const out = as.map((a) => ({ day: a.day, recovery: a.value ? 72.6 : 64.2, sleepPerformance: null }));
    const imp = journalImpact('meditation', as, out, TODAY);
    expect(imp.recovery).toBe(8);
    expect(imp.sleep).toBeNull();
  });

  test('only the last 90 days count', () => {
    expect(WINDOW_DAYS).toBe(90);
    // 5 "oui" from 85 to 89 days ago (inside), 5 "non" today…4 days ago.
    const inside = [...answers('screens', 0, 5), ...answers('screens', 5, 0, 85)];
    const ok = journalImpact('screens', inside, outcomesFor(inside), TODAY);
    expect(ok.yes).toBe(5);
    expect(ok.unlocked).toBe(true);
    // Moved one day further back, the oldest "oui" (90 days ago) falls out.
    const outside = [...answers('screens', 0, 5), ...answers('screens', 5, 0, 86)];
    const ko = journalImpact('screens', outside, outcomesFor(outside), TODAY);
    expect(ko.yes).toBe(4);
    expect(ko.unlocked).toBe(false);
    expect(ko.days.every((d) => d.day >= addDays(TODAY, -89))).toBe(true);
    // Future days (a clock change) don't count either.
    const future = journalImpact('screens', [{ day: addDays(TODAY, 1), key: 'screens', value: 1 }], [], TODAY);
    expect(future.yes).toBe(0);
  });

  test('unlocked, but no difference until each side has enough measured days', () => {
    const as = answers('alcohol', 5, 5);
    // Recovery calibrating: only the two most recent days have one; sleep is there all along.
    const out = as.map((a, i) => ({ day: a.day, recovery: i < 2 || i === 5 ? 50 : null, sleepPerformance: a.value ? 80 : 85 }));
    const imp = journalImpact('alcohol', as, out, TODAY);
    expect(imp.unlocked).toBe(true);
    expect(imp.withIt.recoveryDays).toBeLessThan(MIN_MEASURED);
    expect(imp.recovery).toBeNull();
    expect(imp.sleep).toBe(-5);
  });

  test('days are listed newest first with their follow-ups', () => {
    const as: JournalAnswer[] = [
      { day: day(2), key: 'alcohol', value: 1, amount: 3 },
      { day: day(0), key: 'alcohol', value: 1, amount: 1 },
      { day: day(1), key: 'alcohol', value: 0 },
    ];
    const imp = journalImpact('alcohol', as, [], TODAY);
    expect(imp.days.map((d) => d.day)).toEqual([day(0), day(1), day(2)]);
    expect(imp.withIt.amount).toBe(2);
    expect(imp.without.amount).toBeNull();
    expect(imp.days[1]).toMatchObject({ amount: null, time: null, recovery: null });
  });

  test('custom behaviours work like catalogue ones', () => {
    const key = customKey(1_700_000_000_000);
    expect(key.startsWith('custom_')).toBe(true);
    const as = [...answers(key, 6, 5), ...answers('alcohol', 1, 1)];
    const [imp] = journalImpacts([key], as, outcomesFor(as.filter((a) => a.key === key)), TODAY);
    expect(imp.key).toBe(key);
    expect(imp.unlocked).toBe(true);
    expect(imp.recovery).toBe(-30);
    expect(behaviorOf(key, [{ key, label: 'Marche', question: 'Hier : marche ?', icon: 'figure.walk' }])).toMatchObject({
      category: 'custom',
      custom: true,
    });
    expect(behaviorOf('custom_gone', [])).toBeNull();
  });

  test('ranking: measured differences by size, then unlocked, then closest to unlocking', () => {
    const out = (k: string, gap: number): DayOutcome[] =>
      answers(k, 5, 5).map((a) => ({ day: a.day, recovery: a.value ? 50 + gap : 50, sleepPerformance: null }));
    const a = journalImpact('a', answers('a', 2, 2), [], TODAY);
    const c = journalImpact('c', answers('c', 4, 5), [], TODAY);
    const big = journalImpact('b', answers('b', 5, 5), out('b', -20), TODAY);
    const small = journalImpact('s', answers('s', 5, 5), out('s', 4), TODAY);
    const unmeasured = journalImpact('u', answers('u', 5, 5), [], TODAY);
    const ranked = rankImpacts([a, c, unmeasured, small, big], 'recovery').map((i) => i.key);
    expect(ranked).toEqual(['b', 's', 'u', 'c', 'a']);
  });

  test('insight keys: tracked first, then others answered in the window', () => {
    const as: JournalAnswer[] = [
      { day: day(3), key: 'sauna', value: 1 },
      { day: day(120), key: 'nap', value: 1 },
      { day: day(1), key: 'alcohol', value: 0 },
    ];
    expect(insightKeys(['alcohol', 'reading'], as, TODAY)).toEqual(['alcohol', 'reading', 'sauna']);
  });

  test('completion and the first unanswered question', () => {
    expect(completion(['a', 'b', 'c'], ['a', 'x'])).toEqual({ done: 1, total: 3, complete: false });
    expect(completion(['a'], ['a']).complete).toBe(true);
    expect(completion([], []).complete).toBe(false);
    expect(firstUnanswered(['a', 'b', 'c'], ['a', 'c'])).toBe(1);
    expect(firstUnanswered(['a'], ['a'])).toBe(1);
    expect(timeLabel(15 * 60 + 45)).toBe('15:45');
    expect(timeLabel(0)).toBe('00:00');
  });
});

describe('journal catalogue', () => {
  test('keeps the ten original keys, tracked by default', () => {
    expect(DEFAULT_TRACKED).toEqual([
      'alcohol',
      'caffeine_late',
      'late_meal',
      'screens',
      'evening_workout',
      'stressful_day',
      'reading',
      'meditation',
      'hydrated',
      'shared_bed',
    ]);
    for (const k of DEFAULT_TRACKED) expect(behaviorOf(k, [])).not.toBeNull();
  });

  test('unique keys, every category used, a solid size', () => {
    const keys = CATALOG.map((b) => b.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(CATALOG.length).toBeGreaterThanOrEqual(50);
    expect(CATALOG.length).toBeLessThanOrEqual(80);
    for (const c of CATEGORIES.filter((x) => x.key !== 'custom'))
      expect(CATALOG.some((b) => b.category === c.key)).toBe(true);
    expect(keys.some((k) => k.startsWith('custom_'))).toBe(false);
  });

  test('caffeine asks servings and the last serving time; alcohol the number of drinks', () => {
    expect(behaviorOf('caffeine', [])!.followUp?.time).toBeDefined();
    expect(behaviorOf('caffeine_late', [])!.followUp?.amount.unit[0]).toBe('portion');
    expect(behaviorOf('alcohol', [])!.followUp?.amount.unit[1]).toBe('verres');
    expect(behaviorOf('alcohol', [])!.followUp?.time).toBeUndefined();
  });

  test('search ignores case and accents, and matches categories', () => {
    const cafe = behaviorOf('caffeine', [])!;
    expect(matchesSearch(cafe, 'CAFE')).toBe(true);
    expect(matchesSearch(cafe, 'nutrition')).toBe(true);
    expect(matchesSearch(cafe, 'sauna')).toBe(false);
    expect(matchesSearch(cafe, '  ')).toBe(true);
  });

  test('a custom question is suggested from the name', () => {
    expect(suggestQuestion(' Marche après le dîner ')).toBe('Hier : marche après le dîner ?');
    expect(suggestQuestion('')).toBe('');
  });
});

/** The expo-sqlite calls database.ts makes, on bun:sqlite. */
function adapter(raw: Database) {
  const args = (p: unknown[]) => (p.length === 1 && Array.isArray(p[0]) ? p[0] : p) as never[];
  const db = {
    execAsync: async (sql: string) => void raw.exec(sql),
    runAsync: async (sql: string, ...p: unknown[]) => void raw.prepare(sql).run(...args(p)),
    getAllAsync: async (sql: string, ...p: unknown[]) => raw.prepare(sql).all(...args(p)),
    getFirstAsync: async (sql: string, ...p: unknown[]) => raw.prepare(sql).get(...args(p)) ?? null,
    withTransactionAsync: async (fn: () => Promise<void>) => {
      raw.exec('BEGIN');
      try {
        await fn();
        raw.exec('COMMIT');
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
  return db as unknown as Parameters<typeof dbm.setJournal>[0];
}

describe('journal migration', () => {
  let raw: Database;
  const migrate = (from: number, to: number) => {
    for (let v = from; v < to; v++) raw.exec(`BEGIN; ${dbm.MIGRATIONS[v]} PRAGMA user_version = ${v + 1}; COMMIT;`);
  };
  beforeEach(() => {
    raw = new Database(':memory:');
  });

  test('keeps existing answers and tracks the ten original questions', async () => {
    migrate(0, 10);
    raw.exec("INSERT INTO journal (day, key, value) VALUES ('2026-12-01', 'alcohol', 1), ('2026-12-01', 'reading', 0)");
    migrate(10, dbm.MIGRATIONS.length);
    expect(dbm.MIGRATIONS.length).toBe(11);
    const db = adapter(raw);
    expect(await dbm.allJournal(db)).toEqual([
      { day: '2026-12-01', key: 'alcohol', value: 1, amount: null, time: null },
      { day: '2026-12-01', key: 'reading', value: 0, amount: null, time: null },
    ]);
    expect(await dbm.loadTracked(db)).toEqual(DEFAULT_TRACKED);
    expect(await dbm.journalFor(db, '2026-12-01')).toEqual({ alcohol: 1, reading: 0 });
  });

  test('stores follow-ups, the tracked order and custom behaviours', async () => {
    migrate(0, dbm.MIGRATIONS.length);
    const db = adapter(raw);
    await dbm.setJournal(db, '2026-12-02', 'caffeine', 1, 2, 15 * 60 + 30);
    await dbm.setJournal(db, '2026-12-02', 'alcohol', 0);
    expect(await dbm.allJournal(db)).toEqual([
      { day: '2026-12-02', key: 'alcohol', value: 0, amount: null, time: null },
      { day: '2026-12-02', key: 'caffeine', value: 1, amount: 2, time: 930 },
    ]);
    // An answer changed to "non" loses its follow-ups; cleared, it is gone.
    await dbm.setJournal(db, '2026-12-02', 'caffeine', 0);
    expect((await dbm.allJournal(db)).find((a) => a.key === 'caffeine')).toMatchObject({ value: 0, amount: null });
    await dbm.setJournal(db, '2026-12-02', 'caffeine', null);
    expect((await dbm.allJournal(db)).map((a) => a.key)).toEqual(['alcohol']);

    await dbm.saveTracked(db, ['sauna', 'alcohol', 'custom_x']);
    expect(await dbm.loadTracked(db)).toEqual(['sauna', 'alcohol', 'custom_x']);

    await dbm.addCustomBehavior(db, { key: 'custom_x', label: 'Marche', question: 'Hier : marche ?', icon: 'figure.walk' }, 1);
    await dbm.setJournal(db, '2026-12-02', 'custom_x', 1);
    expect(await dbm.loadCustomBehaviors(db)).toEqual([
      { key: 'custom_x', label: 'Marche', question: 'Hier : marche ?', icon: 'figure.walk' },
    ]);
    await dbm.deleteCustomBehavior(db, 'custom_x');
    expect(await dbm.loadCustomBehaviors(db)).toEqual([]);
    expect(await dbm.loadTracked(db)).toEqual(['sauna', 'alcohol']);
    expect((await dbm.allJournal(db)).map((a) => a.key)).toEqual(['alcohol']);
  });

  test('wipe (demo re-seed) empties the journal tables', async () => {
    migrate(0, dbm.MIGRATIONS.length);
    const db = adapter(raw);
    await dbm.setJournal(db, '2026-12-02', 'alcohol', 1);
    await dbm.wipe(db);
    expect(await dbm.allJournal(db)).toEqual([]);
    expect(await dbm.loadTracked(db)).toEqual([]);
  });
});
