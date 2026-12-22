import { describe, expect, mock, test } from 'bun:test';

// database.ts imports expo-sqlite (native).
mock.module('expo-sqlite', () => ({ openDatabaseAsync: async () => null }));
const { loadPlanDay } = await import('@/lib/data/plan-day');

type Row = { day: string; json: string };
const at = (d: number, h: number, m = 0) => new Date(2026, 5, d, h, m);
const s = (d: Date) => d.getTime() / 1000;
const days: Row[] = [10, 11].map((d) => ({ day: `2026-06-${d}`, json: JSON.stringify({ day: `2026-06-${d}`, strain: d === 10 ? 15 : 0 }) }));
const sleep = (end: Date, isNap: boolean): Row => ({ day: `2026-06-${end.getDate()}`, json: JSON.stringify({ end: s(end), isNap, asleep: 30 }) });
const db = (sleeps: Row[]) =>
  ({ getAllAsync: async (sql: string) => (sql.includes('day_metric') ? days : sleeps) }) as unknown as Parameters<typeof loadPlanDay>[0];

const night10 = sleep(at(10, 7), false);
const nap10 = sleep(at(10, 15), true);
const night11 = sleep(at(11, 7), false);

describe('day tonight is planned from', () => {
  test('still up after midnight: yesterday, with its strain and naps', async () => {
    const p = await loadPlanDay(db([night10, nap10]), at(11, 0, 30));
    expect(p).toMatchObject({ day: '2026-06-10', naps: 30, metrics: { strain: 15 } });
  });
  test('once the night is in: today, yesterday’s naps already spent', async () => {
    expect(await loadPlanDay(db([night10, nap10, night11]), at(11, 8))).toMatchObject({ day: '2026-06-11', naps: 0 });
  });
  test('from noon: today, even without a night', async () => {
    expect((await loadPlanDay(db([night10, nap10]), at(11, 12))).day).toBe('2026-06-11');
  });
});
