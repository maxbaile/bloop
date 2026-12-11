import { Text, View } from "react-native";
import { Canvas, Path, Rect, Skia } from "react-native-skia";

import { ZONE_COLORS } from "@/components/live-hr";
import type { HRSample } from "@/lib/analytics/types";
import { clock } from "@/lib/dates";
import { C } from "@/theme";

const PLOT_H = 150;
const TOP = 8;
const AXIS_H = 24;
const PAD_L = 30;
const PAD_R = 10;
const GRID = "rgba(255,255,255,0.07)";
const BELOW_ZONES = "#4E5961";
const CONTEXT = "rgba(255,255,255,0.22)";

/** Zone index 0–4 of a rate (%HRmax 50/60/70/80/90), −1 below zone 1. */
const zoneOf = (bpm: number, maxHr: number) => Math.max(-1, Math.min(4, Math.floor((10 * bpm) / maxHr) - 5));

/**
 * Heart rate over an activity in the colours of its %HRmax zones, with `context` seconds before and
 * after it dimmed; means over short buckets (≈ 300 points), broken where the strap was off.
 */
export function ActivityHrChart({
  samples,
  start,
  end,
  context,
  maxHr,
  width,
}: {
  samples: HRSample[];
  start: number;
  end: number;
  context: number;
  maxHr: number;
  width: number;
}) {
  const from = start - context;
  const to = end + context;
  const bucket = Math.max(5, Math.ceil((to - from) / 300));
  const sums = new Map<number, { s: number; n: number }>();
  for (const p of samples) {
    if (p.ts < from || p.ts >= to) continue;
    const k = Math.floor((p.ts - from) / bucket);
    const b = sums.get(k) ?? { s: 0, n: 0 };
    b.s += p.bpm;
    b.n++;
    sums.set(k, b);
  }
  const pts = [...sums.entries()].sort((a, b) => a[0] - b[0]).map(([k, b]) => ({ ts: from + (k + 0.5) * bucket, k, v: b.s / b.n }));
  const values = pts.map((p) => p.v);
  const lo = pts.length ? Math.floor((Math.min(...values) - 5) / 20) * 20 : 60;
  const hi = pts.length ? Math.max(lo + 60, Math.ceil((Math.max(...values) + 5) / 20) * 20) : 180;
  const step = hi - lo > 100 ? 40 : 20;
  const levels: number[] = [];
  for (let v = lo; v <= hi; v += step) levels.push(v);

  const pw = width - PAD_L - PAD_R;
  const bottom = TOP + PLOT_H;
  const height = bottom + AXIS_H;
  const x = (ts: number) => PAD_L + ((ts - from) / (to - from)) * pw;
  const y = (v: number) => bottom - ((v - lo) / (hi - lo)) * PLOT_H;

  // One path per colour: the context, below zone 1, zones 1–5. A segment takes the colour of its
  // mean rate; a gap of more than two buckets breaks the line.
  const paths = Array.from({ length: 7 }, () => Skia.PathBuilder.Make());
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (b.k - a.k > 2) continue;
    const mid = (a.ts + b.ts) / 2;
    const p = mid < start || mid >= end ? paths[0] : paths[zoneOf((a.v + b.v) / 2, maxHr) + 2];
    p.moveTo(x(a.ts), y(a.v)).lineTo(x(b.ts), y(b.v));
  }
  const colors = [CONTEXT, BELOW_ZONES, ...ZONE_COLORS];
  const seg = (x1: number, y1: number, x2: number, y2: number) =>
    Skia.PathBuilder.Make().moveTo(x1, y1).lineTo(x2, y2).build();

  return (
    <View style={{ width, height }}>
      <Canvas style={{ width, height }}>
        <Rect x={x(start)} y={TOP} width={x(end) - x(start)} height={PLOT_H} color="rgba(255,255,255,0.04)" />
        {levels.map((v) => (
          <Path key={v} path={seg(PAD_L, y(v), PAD_L + pw, y(v))} style="stroke" strokeWidth={1} color={GRID} />
        ))}
        {[start, end].map((t) => (
          <Path key={t} path={seg(x(t), TOP, x(t), bottom)} style="stroke" strokeWidth={1} color="rgba(255,255,255,0.18)" />
        ))}
        {paths.map((p, i) => (
          <Path
            key={i}
            path={p.build()}
            style="stroke"
            strokeWidth={i ? 2 : 1.5}
            strokeJoin="round"
            strokeCap="round"
            color={colors[i]}
          />
        ))}
      </Canvas>
      {levels.map((v) => (
        <Text
          key={v}
          style={{ position: "absolute", left: 0, width: PAD_L - 6, top: y(v) - 7, textAlign: "right", fontSize: 10, fontWeight: "600", color: C.text3 }}
        >
          {v}
        </Text>
      ))}
      {[start, end].map((t) => (
        <Text
          key={t}
          style={{ position: "absolute", top: bottom + 6, left: x(t) - 24, width: 48, textAlign: "center", fontSize: 10, fontWeight: "700", color: C.text2 }}
        >
          {clock(t)}
        </Text>
      ))}
      {pts.length === 0 && (
        <Text style={{ position: "absolute", top: TOP + PLOT_H / 2 - 8, left: PAD_L, right: PAD_R, textAlign: "center", fontSize: 12, color: C.text3 }}>
          Pas de mesure sur cette période
        </Text>
      )}
    </View>
  );
}
