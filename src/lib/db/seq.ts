import type { RRSample } from '@/lib/analytics/types';
/** Arrival order of the beats within each second (the batch is in arrival order). */
export function withSeq(rr: RRSample[]): number[][] {
  const n = new Map<number, number>();
  return rr.map((s) => {
    const seq = n.get(s.ts) ?? 0;
    n.set(s.ts, seq + 1);
    return [s.ts, seq, s.ms];
  });
}
