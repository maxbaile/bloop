import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  Canvas,
  Circle,
  DashPathEffect,
  Group,
  LinearGradient,
  Path,
  Rect,
  Skia,
  vec,
} from "react-native-skia";

import { GRADIENT, GRADIENT_STOPS } from "@/components/stressometer";
import { Icon } from "@/components/ui";
import type { Band } from "@/hooks/use-stress-view";
import { STRESS_BUCKET_S } from "@/lib/analytics/stress";
import { curveRuns, type CurvePoint } from "@/lib/analytics/stress-view";
import { clock } from "@/lib/dates";
import { C } from "@/theme";

const ICON_ROW = 30;
const PLOT_H = 150;
const AXIS_H = 26;
const PAD_L = 28;
const PAD_R = 10;
const ZOOM_S = 4 * 3600;
const GRID = "rgba(255,255,255,0.07)";
const BAND = {
  sleep: { fill: "rgba(150,170,195,0.07)", bar: "#A3AEBE", icon: "moon.fill" },
  workout: { fill: "rgba(70,140,200,0.13)", bar: "#4C8FC2", icon: "figure.walk" },
} as const;

/**
 * Stress over the last 24 h (WHOOP layout): a thin line coloured by its value, sleep and
 * activities as columns with a bar and an icon on top, the current time dashed on the right.
 */
export function StressDayChart({
  points,
  bands,
  from,
  to,
  width,
  zoomable,
  hourTicks,
}: {
  points: CurvePoint[];
  bands: Band[];
  from: number;
  to: number;
  width: number;
  /** Today only: zoom on the last 4 hours. */
  zoomable?: boolean;
  /** Ticks on whole hours (a night) instead of thirds of the window (a rolling day). */
  hourTicks?: boolean;
}) {
  const [zoom, setZoom] = useState(false);
  const t0 = zoom ? to - ZOOM_S : from;
  const span = to - t0;
  const pw = width - PAD_L - PAD_R;
  const top = ICON_ROW;
  const bottom = top + PLOT_H;
  const height = bottom + AXIS_H;
  const x = (ts: number) => PAD_L + ((ts - t0) / span) * pw;
  const y = (v: number) => bottom - (Math.max(0, Math.min(3, v)) / 3) * PLOT_H;

  // The line runs through the bucket centres; the clip cuts it at the window's edges. Short
  // movement outside a workout is crossed, longer movement gets a dotted link, missing data and
  // workouts break it; a lone bucket between gaps is a dot.
  const runs = curveRuns(points, bands.filter((b) => b.kind === "workout"));
  const line = Skia.PathBuilder.Make();
  const dots = Skia.PathBuilder.Make();
  const links = Skia.PathBuilder.Make();
  for (const r of runs) {
    const [first, ...rest] = r.points.map((p) => [x(p.ts + STRESS_BUCKET_S / 2), y(p.v)] as const);
    if (r.kind === "measured" && rest.length === 0) dots.addCircle(first[0], first[1], 1.6);
    const path = r.kind === "moving" ? links : line;
    path.moveTo(first[0], first[1]);
    for (const [px, py] of rest) path.lineTo(px, py);
  }
  const shader = (
    <LinearGradient start={vec(0, bottom)} end={vec(0, top)} colors={GRADIENT} positions={GRADIENT_STOPS} />
  );
  const measured = points.some((p) => p.v !== null && p.ts + STRESS_BUCKET_S > t0);

  const every = span > 8 * 3600 ? 4 * 3600 : 2 * 3600;
  const hourly: number[] = [];
  for (let t = Math.ceil((t0 + 1800) / every) * every; t < to - 1800; t += every) hourly.push(t);
  const ticks = zoom
    ? [1, 2, 3].map((h) => t0 + h * 3600)
    : hourTicks
      ? hourly
      : [1, 2].map((k) => t0 + (k * span) / 3);
  const seg = (x1: number, y1: number, x2: number, y2: number) =>
    Skia.PathBuilder.Make().moveTo(x1, y1).lineTo(x2, y2).build();
  const shown = bands
    .map((b) => ({ ...b, a: x(Math.max(t0, b.start)), b: x(Math.min(to, b.end)) }))
    .filter((b) => b.b - b.a > 1);

  return (
    <View style={{ width, height }}>
      <Canvas style={{ width, height }}>
        {shown.map((b, i) => (
          <Group key={i}>
            <Rect x={b.a} y={top} width={b.b - b.a} height={PLOT_H} color={BAND[b.kind].fill} />
            <Rect x={b.a} y={top - 1.5} width={b.b - b.a} height={3} color={BAND[b.kind].bar} />
          </Group>
        ))}

        {[0, 1, 2, 3].map((v) => (
          <Path key={v} path={seg(PAD_L, y(v), PAD_L + pw, y(v))} style="stroke" strokeWidth={1} color={GRID} />
        ))}
        {ticks.map((t) => (
          <Path key={t} path={seg(x(t), top, x(t), bottom)} style="stroke" strokeWidth={1} color={GRID} />
        ))}

        <Group clip={Skia.XYWHRect(PAD_L, top - 3, pw, PLOT_H + 6)}>
          <Path path={links.build()} style="stroke" strokeWidth={1.2} strokeCap="round" opacity={0.55}>
            {shader}
            <DashPathEffect intervals={[1, 4]} />
          </Path>
          <Path path={line.build()} style="stroke" strokeWidth={1.6} strokeJoin="round" strokeCap="round">
            {shader}
          </Path>
          <Path path={dots.build()} style="fill">
            {shader}
          </Path>
        </Group>

        <Path path={seg(x(to), top - 14, x(to), bottom + 4)} style="stroke" strokeWidth={1} color="rgba(255,255,255,0.75)">
          <DashPathEffect intervals={[3, 3]} />
        </Path>
        <Circle cx={x(to)} cy={bottom + 4} r={2.5} color="#FFFFFF" />
      </Canvas>

      {shown.map((b, i) => (
        <View
          key={i}
          pointerEvents="none"
          style={{ position: "absolute", top: 4, left: (b.a + b.b) / 2 - 9, width: 18, alignItems: "center" }}
        >
          {b.b - b.a > 14 && <Icon name={BAND[b.kind].icon} size={15} color={C.text} />}
        </View>
      ))}

      {[0, 1, 2, 3].map((v) => (
        <Text
          key={v}
          style={{ position: "absolute", left: 0, width: PAD_L - 6, top: y(v) - 7, textAlign: "right", fontSize: 10, fontWeight: "600", color: C.text3 }}
        >
          {`${v},0`}
        </Text>
      ))}

      {[t0, ...ticks].map((t, i) => (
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
      <Text
        style={{ position: "absolute", top: bottom + 8, right: 0, fontSize: 11, fontWeight: "700", color: C.text }}
      >
        {clock(to)}
      </Text>

      {zoomable && (
        <Pressable
          onPress={() => setZoom((z) => !z)}
          hitSlop={8}
          accessibilityLabel={zoom ? "Voir les 24 heures" : "Zoom sur les dernières heures"}
          style={{
            position: "absolute",
            left: x(to) - 42,
            top: bottom - 40,
            width: 32,
            height: 32,
            borderRadius: 7,
            backgroundColor: "rgba(0,0,0,0.75)",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name={zoom ? "minus.magnifyingglass" : "plus.magnifyingglass"} size={17} color={C.text} />
        </Pressable>
      )}
      {measured ? null : (
        <Text
          style={{ position: "absolute", top: top + PLOT_H / 2 - 8, left: PAD_L, right: PAD_R, textAlign: "center", fontSize: 12, color: C.text3 }}
        >
          Pas de mesure sur ces 24 heures
        </Text>
      )}
    </View>
  );
}
