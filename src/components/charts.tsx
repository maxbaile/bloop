import { View } from 'react-native';
import Svg, { G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';

import type { HRSample, StageSegment } from '@/lib/analytics/types';
import { C, F } from '@/theme';

/** 7-bar history chart; each bar can carry its own color (e.g. recovery band). */
export function WeekBars({
  values,
  labels,
  max,
  colors,
  format = (v) => String(Math.round(v)),
  width,
  height = 140,
  highlight,
}: {
  values: (number | null)[];
  labels: string[];
  max: number;
  colors: string | string[];
  format?: (v: number) => string;
  width: number;
  height?: number;
  highlight?: number;
}) {
  const n = values.length;
  const top = 20;
  const bottom = 22;
  const h = height - top - bottom;
  const slot = width / n;
  const bw = Math.min(26, slot * 0.5);
  return (
    <Svg width={width} height={height}>
      {values.map((v, i) => {
        const x = slot * i + (slot - bw) / 2;
        const color = Array.isArray(colors) ? colors[i] : colors;
        const bh = v === null ? 0 : Math.max(3, (Math.min(v, max) / max) * h);
        const active = highlight === undefined || highlight === i;
        return (
          <G key={i}>
            <Rect x={x} y={top} width={bw} height={h} rx={4} fill={C.line} opacity={0.5} />
            {v !== null && (
              <Rect x={x} y={top + h - bh} width={bw} height={bh} rx={4} fill={color} opacity={active ? 1 : 0.45} />
            )}
            {v !== null && (
              <SvgText
                x={x + bw / 2}
                y={top + h - bh - 6}
                fill={active ? C.text : C.text2}
                fontSize={12}
                fontFamily={F.num}
                textAnchor="middle">
                {format(v)}
              </SvgText>
            )}
            <SvgText
              x={x + bw / 2}
              y={height - 6}
              fill={highlight === i ? C.text : C.text3}
              fontSize={11}
              fontFamily={F.label}
              textAnchor="middle">
              {labels[i]}
            </SvgText>
          </G>
        );
      })}
    </Svg>
  );
}

const STAGE_ROW: Record<StageSegment['stage'], number> = { wake: 0, rem: 1, light: 2, deep: 3 };
export const STAGE_COLOR: Record<StageSegment['stage'], string> = {
  wake: C.wake,
  rem: C.rem,
  light: C.light,
  deep: C.deep,
};

/** Step hypnogram: one lane per stage (Éveil / Paradoxal / Léger / Profond). */
export function Hypnogram({ stages, width, height = 150 }: { stages: StageSegment[]; width: number; height?: number }) {
  if (stages.length === 0) return null;
  const start = stages[0].start;
  const end = stages[stages.length - 1].end;
  const left = 0;
  const lane = height / 4;
  const x = (t: number) => left + ((t - start) / (end - start)) * (width - left);
  return (
    <Svg width={width} height={height}>
      {[0, 1, 2, 3].map((i) => (
        <Line key={i} x1={left} x2={width} y1={lane * i + lane / 2} y2={lane * i + lane / 2} stroke={C.line} strokeWidth={1} />
      ))}
      {stages.map((s, i) => {
        const row = STAGE_ROW[s.stage];
        return (
          <Rect
            key={i}
            x={x(s.start)}
            y={lane * row + lane * 0.2}
            width={Math.max(1.5, x(s.end) - x(s.start))}
            height={lane * 0.6}
            rx={2}
            fill={STAGE_COLOR[s.stage]}
          />
        );
      })}
    </Svg>
  );
}

/** HR over a time window. Downsamples to ~1 point per pixel. */
export function HrLine({
  samples,
  from,
  to,
  width,
  height = 120,
  color = C.strain,
  minBpm,
  maxBpm,
}: {
  samples: HRSample[];
  from: number;
  to: number;
  width: number;
  height?: number;
  color?: string;
  minBpm?: number;
  maxBpm?: number;
}) {
  if (samples.length < 2) return <View style={{ height }} />;
  const buckets = new Map<number, { s: number; n: number }>();
  for (const p of samples) {
    const bx = Math.round(((p.ts - from) / (to - from)) * width);
    const b = buckets.get(bx) ?? { s: 0, n: 0 };
    b.s += p.bpm;
    b.n++;
    buckets.set(bx, b);
  }
  const pts = [...buckets.entries()].sort((a, b) => a[0] - b[0]).map(([bx, b]) => [bx, b.s / b.n] as const);
  const lo = minBpm ?? Math.min(...pts.map((p) => p[1])) - 5;
  const hi = maxBpm ?? Math.max(...pts.map((p) => p[1])) + 5;
  const y = (v: number) => height - ((v - lo) / (hi - lo)) * height;
  let d = '';
  let prevX = -10;
  for (const [px, v] of pts) {
    d += px - prevX > 6 ? `M${px},${y(v)}` : `L${px},${y(v)}`; // break line over data gaps
    prevX = px;
  }
  return (
    <Svg width={width} height={height}>
      <Path d={d} stroke={color} strokeWidth={1.6} fill="none" strokeLinejoin="round" />
    </Svg>
  );
}

/** Horizontal proportion bar (stages, zones). */
export function SplitBar({ parts, height = 10 }: { parts: { value: number; color: string }[]; height?: number }) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  return (
    <View style={{ flexDirection: 'row', height, borderRadius: height / 2, overflow: 'hidden', backgroundColor: C.line }}>
      {parts.map((p, i) => (
        <View key={i} style={{ flex: p.value / total, backgroundColor: p.color }} />
      ))}
    </View>
  );
}
