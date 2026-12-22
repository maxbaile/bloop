/** Geometry of the live HR trace (health monitor header), kept free of React for tests. */
import type { HRSample } from '@/lib/analytics/types';
import { MAX_TICK_GAP } from '@/lib/live-session';

/**
 * SVG paths of the HR trace: the line, broken where the stream paused, and its fill, closed down
 * to the baseline stretch by stretch (closing it once would draw chords across the breaks).
 */
export function tracePaths(samples: HRSample[], from: number, to: number, width: number, height: number) {
  const pad = 10;
  if (samples.length < 2) return { line: '', area: '', last: null };
  const bpm = samples.map((s) => s.bpm);
  const lo = Math.min(...bpm) - 12;
  const hi = Math.max(...bpm) + 12;
  const x = (ts: number) => ((ts - from) / (to - from)) * (width - pad);
  const y = (v: number) => height - ((v - lo) / (hi - lo)) * height;
  const runs: [number, number][][] = [];
  let prev = -Infinity;
  for (const s of samples) {
    // Breaks exactly where `uncovered` finds a hole to refill: none is drawn that is never filled.
    if (s.ts - prev - 1 > MAX_TICK_GAP) runs.push([]);
    runs[runs.length - 1].push([x(s.ts), y(s.bpm)]);
    prev = s.ts;
  }
  const xy = ([px, py]: [number, number]) => `${px.toFixed(1)},${py.toFixed(1)}`;
  const line = runs.map((r) => r.map((p, i) => (i ? 'L' : 'M') + xy(p)).join('')).join('');
  const area = runs
    .filter((r) => r.length > 1)
    .map((r) => `M${r[0][0].toFixed(1)},${height}${r.map((p) => 'L' + xy(p)).join('')}L${r[r.length - 1][0].toFixed(1)},${height}Z`)
    .join('');
  const tail = runs[runs.length - 1];
  return { line, area, last: tail[tail.length - 1] };
}
