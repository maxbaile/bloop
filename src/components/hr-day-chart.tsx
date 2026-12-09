import { Text, View } from "react-native";
import { Canvas, Circle, DashPathEffect, Group, LinearGradient, Path, Rect, Skia, vec } from "react-native-skia";

import { Icon } from "@/components/ui";
import type { HRSample } from "@/lib/analytics/types";
import { clock } from "@/lib/dates";
import { C } from "@/theme";

const ICON_ROW = 26;
const PLOT_H = 140;
const AXIS_H = 26;
const PAD_L = 30;
const PAD_R = 10;
const GRID = "rgba(255,255,255,0.07)";
const BUCKET = 120;

/**
 * Heart rate over the day in the stress chart's style: 2-min means, broken where the strap was
 * off, workouts as blue columns with an icon, the current time dashed when the day is today.
 */
export function HrDayChart({
  samples,
  workouts,
  from,
  to,
  now,
  width,
}: {
  samples: HRSample[];
  workouts: { start: number; end: number }[];
  from: number;
  to: number;
  /** Today: where the data stops. */
  now: number | null;
  width: number;
}) {
  const sums = new Map<number, { s: number; n: number }>();
  for (const p of samples) {
    if (p.ts < from || p.ts >= to) continue;
    const k = Math.floor((p.ts - from) / BUCKET);
    const b = sums.get(k) ?? { s: 0, n: 0 };
    b.s += p.bpm;
    b.n++;
    sums.set(k, b);
  }
  const pts = [...sums.entries()].sort((a, b) => a[0] - b[0]).map(([k, b]) => ({ k, v: b.s / b.n }));
  const lo = pts.length ? Math.floor((Math.min(...pts.map((p) => p.v)) - 5) / 20) * 20 : 40;
  const hi = pts.length ? Math.max(lo + 60, Math.ceil((Math.max(...pts.map((p) => p.v)) + 5) / 20) * 20) : 160;
  const step = hi - lo > 100 ? 40 : 20;
  const levels: number[] = [];
  for (let v = lo; v <= hi; v += step) levels.push(v);

  const pw = width - PAD_L - PAD_R;
  const top = ICON_ROW;
  const bottom = top + PLOT_H;
  const height = bottom + AXIS_H;
  const x = (ts: number) => PAD_L + ((ts - from) / (to - from)) * pw;
  const y = (v: number) => bottom - ((v - lo) / (hi - lo)) * PLOT_H;

  const line = Skia.PathBuilder.Make();
  let prev = -10;
  for (const p of pts) {
    const px = x(from + (p.k + 0.5) * BUCKET);
    if (p.k - prev > 2) line.moveTo(px, y(p.v));
    else line.lineTo(px, y(p.v));
    prev = p.k;
  }

  const seg = (x1: number, y1: number, x2: number, y2: number) =>
    Skia.PathBuilder.Make().moveTo(x1, y1).lineTo(x2, y2).build();
  // Today, hour labels too close to the "now" label give way.
  const hours = [6, 12, 18].map((h) => from + h * 3600).filter((t) => now === null || Math.abs(x(t) - x(now)) > 44);
  const bands = workouts
    .map((w) => ({ a: x(Math.max(from, w.start)), b: x(Math.min(to, w.end)) }))
    .filter((b) => b.b - b.a > 1);

  return (
    <View style={{ width, height }}>
      <Canvas style={{ width, height }}>
        {bands.map((b, i) => (
          <Group key={i}>
            <Rect x={b.a} y={top} width={b.b - b.a} height={PLOT_H} color="rgba(0,147,231,0.14)" />
            <Rect x={b.a} y={top - 1.5} width={b.b - b.a} height={3} color={C.strain} />
          </Group>
        ))}
        {levels.map((v) => (
          <Path key={v} path={seg(PAD_L, y(v), PAD_L + pw, y(v))} style="stroke" strokeWidth={1} color={GRID} />
        ))}
        {hours.map((t) => (
          <Path key={t} path={seg(x(t), top, x(t), bottom)} style="stroke" strokeWidth={1} color={GRID} />
        ))}
        <Path path={line.build()} style="stroke" strokeWidth={1.5} strokeJoin="round" strokeCap="round">
          <LinearGradient start={vec(0, bottom)} end={vec(0, top)} colors={["#6F7B85", "#2FA8F0", "#FFFFFF"]} />
        </Path>
        {now !== null && (
          <>
            <Path path={seg(x(now), top - 12, x(now), bottom + 4)} style="stroke" strokeWidth={1} color="rgba(255,255,255,0.75)">
              <DashPathEffect intervals={[3, 3]} />
            </Path>
            <Circle cx={x(now)} cy={bottom + 4} r={2.5} color="#FFFFFF" />
          </>
        )}
      </Canvas>

      {bands.map((b, i) =>
        b.b - b.a > 10 ? (
          <View key={i} pointerEvents="none" style={{ position: "absolute", top: 2, left: (b.a + b.b) / 2 - 9, width: 18, alignItems: "center" }}>
            <Icon name="figure.run" size={14} color={C.text} />
          </View>
        ) : null,
      )}
      {levels.map((v) => (
        <Text
          key={v}
          style={{ position: "absolute", left: 0, width: PAD_L - 6, top: y(v) - 7, textAlign: "right", fontSize: 10, fontWeight: "600", color: C.text3 }}
        >
          {v}
        </Text>
      ))}
      {[from, ...hours].map((t, i) => (
        <Text
          key={t}
          style={{
            position: "absolute",
            top: bottom + 8,
            left: i === 0 ? PAD_L - 4 : x(t) - 24,
            width: 48,
            textAlign: i === 0 ? "left" : "center",
            fontSize: 10,
            fontWeight: "600",
            color: C.text3,
          }}
        >
          {clock(t)}
        </Text>
      ))}
      {now !== null && now < to - 3 * 3600 ? (
        <Text style={{ position: "absolute", top: bottom + 8, left: x(now) - 24, width: 48, textAlign: "center", fontSize: 11, fontWeight: "700", color: C.text }}>
          {clock(now)}
        </Text>
      ) : now !== null ? (
        <Text style={{ position: "absolute", top: bottom + 8, right: 0, fontSize: 11, fontWeight: "700", color: C.text }}>{clock(now)}</Text>
      ) : null}
      {pts.length === 0 && (
        <Text style={{ position: "absolute", top: top + PLOT_H / 2 - 8, left: PAD_L, right: PAD_R, textAlign: "center", fontSize: 12, color: C.text3 }}>
          Pas de mesure ce jour-là
        </Text>
      )}
    </View>
  );
}
