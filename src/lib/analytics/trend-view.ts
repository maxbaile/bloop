/** Trend view: a metric over a week, a month or six months, with paging back in time. */
import { mean } from '@/lib/analytics/stats';
import { addDays, parseDayKey } from '@/lib/dates';

export type TrendPeriod = 'W' | 'M' | '6M';

/** Days covered by one page of each period (6 months = 26 whole weeks). */
export const PERIOD_DAYS: Record<TrendPeriod, number> = { W: 7, M: 30, '6M': 182 };

/** The page `offset` steps back from `end` (0 = the page ending at `end`), as day keys. */
export function periodRange(end: string, period: TrendPeriod, offset: number): { from: string; to: string } {
  const len = PERIOD_DAYS[period];
  const to = addDays(end, -offset * len);
  return { from: addDays(to, -(len - 1)), to };
}

export type TrendPoint = { from: string; to: string; value: number | null };

/**
 * One point per day for a week or a month; one per week (mean of the days with a value) over six
 * months, so 182 thin bars become 26 readable ones.
 */
export function trendPoints(
  values: Map<string, number>,
  { from, to }: { from: string; to: string },
  period: TrendPeriod,
): TrendPoint[] {
  const step = period === '6M' ? 7 : 1;
  const out: TrendPoint[] = [];
  for (let k = from; k <= to; k = addDays(k, step)) {
    const last = step === 1 ? k : addDays(k, step - 1);
    const xs: number[] = [];
    for (let d = k; d <= last; d = addDays(d, 1)) {
      const v = values.get(d);
      if (v !== undefined) xs.push(v);
    }
    out.push({ from: k, to: last, value: mean(xs) });
  }
  return out;
}

/** Mean over the days of the range with a value (not the mean of weekly means). */
export function periodAverage(values: Map<string, number>, { from, to }: { from: string; to: string }): number | null {
  const xs: number[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const v = values.get(d);
    if (v !== undefined) xs.push(v);
  }
  return mean(xs);
}

/** How many days of the range fall in each level. */
export function breakdownCounts<L extends string>(
  values: Map<string, number>,
  { from, to }: { from: string; to: string },
  levelOf: (v: number) => L,
): Partial<Record<L, number>> {
  const out: Partial<Record<L, number>> = {};
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const v = values.get(d);
    if (v === undefined) continue;
    const l = levelOf(v);
    out[l] = (out[l] ?? 0) + 1;
  }
  return out;
}

const MONTHS_FR = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

/** "31 août – 29 sept. 2026" (the year once, at the end). */
export function rangeLabel({ from, to }: { from: string; to: string }): string {
  const a = parseDayKey(from);
  const b = parseDayKey(to);
  const left = `${a.getDate()} ${MONTHS_FR[a.getMonth()]}${a.getFullYear() !== b.getFullYear() ? ` ${a.getFullYear()}` : ''}`;
  return `${left} – ${b.getDate()} ${MONTHS_FR[b.getMonth()]} ${b.getFullYear()}`;
}

/** "3 déc." */
export const shortDate = (key: string) => {
  const d = parseDayKey(key);
  return `${d.getDate()} ${MONTHS_FR[d.getMonth()]}`;
};

/** "déc." */
export const monthShort = (key: string) => MONTHS_FR[parseDayKey(key).getMonth()];
