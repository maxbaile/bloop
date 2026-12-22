import { describe, expect, test } from 'bun:test';

import { uncovered } from '@/lib/live-session';
import { tracePaths } from '@/lib/live-trace';

const run = (from: number, to: number, bpm = 120) =>
  Array.from({ length: to - from + 1 }, (_, i) => ({ ts: from + i, bpm: bpm + (i % 7) }));

describe('live HR trace paths', () => {
  test('a stall in the stream breaks the line and the fill into separate closed stretches', () => {
    const samples = [...run(0, 100), ...run(130, 300, 140)];
    const { line, area, last } = tracePaths(samples, 0, 300, 290, 116);
    expect(line.match(/M/g)?.length).toBe(2);
    // Each stretch is closed down to the baseline on its own: no chord across the break.
    expect(area.match(/M/g)?.length).toBe(2);
    expect(area.match(/Z/g)?.length).toBe(2);
    for (const sub of area.split('M').filter(Boolean)) {
      expect(sub.startsWith(`${sub.split(',')[0]},116`)).toBe(true);
      expect(sub.endsWith(',116Z')).toBe(true);
    }
    expect(last?.[0]).toBeCloseTo(280, 0);
  });

  test('a lone sample after a break is drawn in the line but not filled', () => {
    const { line, area } = tracePaths([...run(0, 50), { ts: 200, bpm: 130 }], 0, 300, 290, 116);
    expect(line.match(/M/g)?.length).toBe(2);
    expect(area.match(/M/g)?.length).toBe(1);
  });

  test('the line breaks exactly where there is a hole to refill', () => {
    for (const gap of [5, 6, 7, 8]) {
      const samples = [...run(0, 100), ...run(100 + gap, 300)];
      const breaks = tracePaths(samples, 0, 300, 290, 116).line.match(/M/g)!.length - 1;
      expect(breaks).toBe(uncovered([0, 300], samples).length);
    }
  });

  test('nothing to draw below two samples', () => {
    expect(tracePaths([{ ts: 1, bpm: 60 }], 0, 300, 290, 116)).toEqual({ line: '', area: '', last: null });
  });
});
