/**
 * The sleep screen's charts, after WHOOP's "Last Night's Sleep": the night's heart rate, stage
 * bars on a hatched track with the usual range, regularity, asleep / awake bands, 7-day lines.
 */
import { Text, View } from "react-native";
import {
  Canvas,
  Circle,
  DashPathEffect,
  Group,
  LinearGradient,
  Path,
  Rect,
  RoundedRect,
  Skia,
  vec,
} from "react-native-skia";

import type { HRSample } from "@/lib/analytics/types";
import { clock } from "@/lib/dates";
import { C } from "@/theme";

const GRID = "rgba(255,255,255,0.07)";
const HATCH = "rgba(255,255,255,0.07)";
const TRACK = "rgba(255,255,255,0.03)";
const label = { fontSize: 10, fontWeight: "600" as const, color: C.text3 };

const seg = (x1: number, y1: number, x2: number, y2: number) =>
  Skia.PathBuilder.Make().moveTo(x1, y1).lineTo(x2, y2).build();

/** Diagonal stripes over a box, for the empty part of a bar. */
function hatch(x: number, y: number, w: number, h: number, step = 7) {
  const p = Skia.PathBuilder.Make();
  for (let i = -h; i < w; i += step) p.moveTo(x + i, y + h).lineTo(x + i + h, y);
  return p.build();
}

/** Heart rate from 30 min before bedtime to 30 min after waking, dashed at both ends. */
export function NightHrChart({
  samples,
  start,
  end,
  width,
}: {
  samples: HRSample[];
  start: number;
  end: number;
  width: number;
}) {
  const PAD_L = 28;
  const top = 8;
  const plotH = 130;
  const bottom = top + plotH;
  const height = bottom + 26;
  const from = start - 1800;
  const to = end + 1800;
  const BUCKET = 60;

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
  const lo = pts.length ? Math.max(30, Math.floor((Math.min(...pts.map((p) => p.v)) - 10) / 20) * 20 + 10) : 30;
  const hi = pts.length ? Math.max(lo + 60, Math.ceil((Math.max(...pts.map((p) => p.v)) - 10) / 20) * 20 + 10) : 110;
  const levels: number[] = [];
  for (let v = lo; v <= hi; v += 20) levels.push(v);
  const x = (ts: number) => PAD_L + ((ts - from) / (to - from)) * (width - PAD_L);
  const y = (v: number) => bottom - ((v - lo) / (hi - lo)) * plotH;

  const line = Skia.PathBuilder.Make();
  const area = Skia.PathBuilder.Make();
  let prev = -10;
  let runStart = 0;
  const close = (lastX: number) => area.lineTo(lastX, bottom).lineTo(runStart, bottom).close();
  let lastX = 0;
  for (const p of pts) {
    const px = x(from + (p.k + 0.5) * BUCKET);
    if (p.k - prev > 3) {
      if (prev >= 0) close(lastX);
      line.moveTo(px, y(p.v));
      area.moveTo(px, bottom).lineTo(px, y(p.v));
      runStart = px;
    } else {
      line.lineTo(px, y(p.v));
      area.lineTo(px, y(p.v));
    }
    prev = p.k;
    lastX = px;
  }
  if (pts.length) close(lastX);

  return (
    <View style={{ width, height }}>
      <Canvas style={{ width, height }}>
        {levels.map((v) => (
          <Path key={v} path={seg(PAD_L, y(v), width, y(v))} style="stroke" strokeWidth={1} color={GRID} />
        ))}
        <Path path={area.build()}>
          <LinearGradient start={vec(0, top)} end={vec(0, bottom)} colors={["rgba(143,176,206,0.28)", "rgba(143,176,206,0)"]} />
        </Path>
        <Path path={line.build()} style="stroke" strokeWidth={1.4} strokeJoin="round" color={C.sleep} />
        {[start, end].map((t) => (
          <Group key={t}>
            <Path path={seg(x(t), top, x(t), bottom + 4)} style="stroke" strokeWidth={1} color="rgba(255,255,255,0.8)">
              <DashPathEffect intervals={[3, 3]} />
            </Path>
            <Circle cx={x(t)} cy={bottom + 4} r={2.5} color="#FFFFFF" />
          </Group>
        ))}
      </Canvas>
      {levels.map((v) => (
        <Text key={v} style={[label, { position: "absolute", left: 0, width: PAD_L - 6, top: y(v) - 7, textAlign: "right" }]}>
          {v}
        </Text>
      ))}
      <Text style={{ position: "absolute", top: bottom + 9, left: Math.max(0, x(start) - 6), fontSize: 12, fontWeight: "700", color: C.text }}>
        {clock(start)}
      </Text>
      <Text
        style={{ position: "absolute", top: bottom + 9, right: Math.max(0, width - x(end) - 6), fontSize: 12, fontWeight: "700", color: C.text }}
      >
        {clock(end)}
      </Text>
    </View>
  );
}

/**
 * A rounded bar filled up to `value` (0–1) over a hatched track; `range` (0–1) draws the usual
 * band as a lighter box between dashed ticks.
 */
export function HatchBar({
  value,
  color,
  width,
  range,
  height = 16,
}: {
  value: number;
  color: string;
  width: number;
  range?: [number, number] | null;
  height?: number;
}) {
  const pad = 3;
  const h = height;
  const y0 = pad;
  const fillW = Math.max(h / 2, Math.min(1, value) * width);
  const clip = Skia.RRectXY(Skia.XYWHRect(0, y0, width, h), 5, 5);
  return (
    <Canvas style={{ width, height: h + pad * 2 }}>
      <Group clip={clip}>
        <Rect x={0} y={y0} width={width} height={h} color={TRACK} />
        <Path path={hatch(0, y0, width, h)} style="stroke" strokeWidth={1.2} color={HATCH} />
        {value > 0 && <RoundedRect x={0} y={y0} width={fillW} height={h} r={5} color={color} />}
      </Group>
      {range && (
        <Group>
          <Rect
            x={range[0] * width}
            y={0}
            width={Math.max(2, (range[1] - range[0]) * width)}
            height={h + pad * 2}
            color="rgba(255,255,255,0.13)"
          />
          {range.map((r, i) => (
            <Path key={i} path={seg(r * width, 0, r * width, h + pad * 2)} style="stroke" strokeWidth={1.2} color="rgba(255,255,255,0.85)">
              <DashPathEffect intervals={[3, 2.5]} />
            </Path>
          ))}
        </Group>
      )}
    </Canvas>
  );
}

/** Two rows over the night: asleep spans (blue) and awake spans (white), each on its hatched track. */
export function WakeBands({
  spans,
  start,
  end,
  width,
}: {
  spans: { awake: boolean; start: number; end: number }[];
  start: number;
  end: number;
  width: number;
}) {
  const h = 20;
  const gap = 18;
  const x = (t: number) => ((t - start) / (end - start)) * width;
  const row = (awake: boolean, y: number) => (
    <Group key={String(awake)}>
      <Group clip={Skia.XYWHRect(0, y, width, h)}>
        <Rect x={0} y={y} width={width} height={h} color={TRACK} />
        <Path path={hatch(0, y, width, h)} style="stroke" strokeWidth={1.2} color={HATCH} />
      </Group>
      {spans
        .filter((s) => s.awake === awake)
        .map((s) => (
          <Rect
            key={s.start}
            x={x(s.start)}
            y={y}
            width={Math.max(1.5, x(s.end) - x(s.start) - 1.5)}
            height={h}
            color={awake ? C.wake : "#7FA6C4"}
          />
        ))}
    </Group>
  );
  return (
    <Canvas style={{ width, height: h * 2 + gap }}>
      {row(false, 0)}
      {row(true, h + gap)}
    </Canvas>
  );
}

/**
 * Bed and wake times of the last nights as vertical bars on a clock axis (evening at the top),
 * the ideal times as dashed lines.
 */
export function RegularityChart({
  nights,
  ideal,
  labels,
  width,
}: {
  /** Minutes after 18:00 of bedtime and wake time. */
  nights: { bed: number; wake: number }[];
  ideal: { bed: number; wake: number } | null;
  labels: string[];
  width: number;
}) {
  const PAD_L = 40;
  const top = 6;
  const plotH = 150;
  const bottom = top + plotH;
  const height = bottom + 24;
  const all = nights.flatMap((n) => [n.bed, n.wake]).concat(ideal ? [ideal.bed, ideal.wake] : []);
  const lo = Math.floor((Math.min(...all) - 30) / 120) * 120;
  const hi = Math.ceil((Math.max(...all) + 30) / 120) * 120;
  const y = (m: number) => top + ((m - lo) / (hi - lo)) * plotH;
  const slot = (width - PAD_L) / Math.max(1, nights.length);
  const levels: number[] = [];
  for (let m = lo; m <= hi; m += (hi - lo) / 120 > 6 ? 240 : 120) levels.push(m);
  const hourOf = (m: number) => `${String(((Math.round(m / 60) + 18) % 24)).padStart(2, "0")}:00`;

  return (
    <View style={{ width, height }}>
      <Canvas style={{ width, height }}>
        {levels.map((m) => (
          <Path key={m} path={seg(PAD_L, y(m), width, y(m))} style="stroke" strokeWidth={1} color={GRID} />
        ))}
        <RoundedRect
          x={PAD_L + slot * (nights.length - 1) + 2}
          y={top - 4}
          width={slot - 4}
          height={height - top}
          r={6}
          color="rgba(255,255,255,0.05)"
        />
        {nights.map((n, i) => (
          <RoundedRect
            key={i}
            x={PAD_L + slot * i + slot / 2 - 7}
            y={y(n.bed)}
            width={14}
            height={Math.max(4, y(n.wake) - y(n.bed))}
            r={4}
            color={i === nights.length - 1 ? C.sleep : "rgba(143,176,206,0.55)"}
          />
        ))}
        {ideal &&
          [ideal.bed, ideal.wake].map((m) => (
            <Path key={m} path={seg(PAD_L, y(m), width, y(m))} style="stroke" strokeWidth={1.2} color="rgba(255,255,255,0.7)">
              <DashPathEffect intervals={[5, 4]} />
            </Path>
          ))}
      </Canvas>
      {levels.map((m) => (
        <Text key={m} style={[label, { position: "absolute", left: 0, top: y(m) - 7 }]}>
          {hourOf(m)}
        </Text>
      ))}
      {labels.map((l, i) => (
        <Text
          key={i}
          style={[
            label,
            { position: "absolute", top: bottom + 8, left: PAD_L + slot * i, width: slot, textAlign: "center" },
            i === labels.length - 1 && { color: C.text },
          ]}
        >
          {l}
        </Text>
      ))}
    </View>
  );
}

/** Two series over the week as lines with hollow points and their values, the last day highlighted. */
export function WeekLines({
  series,
  labels,
  format,
  width,
}: {
  series: { values: (number | null)[]; color: string }[];
  labels: string[];
  format: (v: number) => string;
  width: number;
}) {
  const top = 26;
  const plotH = 150;
  const bottom = top + plotH;
  const height = bottom + 26;
  const n = labels.length;
  const slot = width / n;
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const lo = all.length ? Math.min(...all) : 0;
  const hi = all.length ? Math.max(...all) : 1;
  const span = Math.max(1, hi - lo);
  const x = (i: number) => slot * i + slot / 2;
  const y = (v: number) => bottom - 24 - ((v - lo) / span) * (plotH - 56);
  // At each day the higher point gets its value above, the lower one below, so they never collide.
  const above = (si: number, i: number) => {
    const v = series[si].values[i]!;
    const others = series.filter((_, k) => k !== si).map((o) => o.values[i]);
    return others.every((o) => o === null || o === undefined || v > o || (v === o && si === 0));
  };

  return (
    <View style={{ width, height }}>
      <Canvas style={{ width, height }}>
        {[0, 1, 2, 3].map((i) => (
          <Path key={i} path={seg(0, top + (i * plotH) / 3, width, top + (i * plotH) / 3)} style="stroke" strokeWidth={1} color={GRID} />
        ))}
        <RoundedRect x={x(n - 1) - slot / 2 + 3} y={top - 22} width={slot - 6} height={height - top + 22} r={6} color="rgba(255,255,255,0.05)" />
        {series.map((s, si) => {
          const p = Skia.PathBuilder.Make();
          let open = false;
          s.values.forEach((v, i) => {
            if (v === null) {
              open = false;
              return;
            }
            if (open) p.lineTo(x(i), y(v));
            else p.moveTo(x(i), y(v));
            open = true;
          });
          return (
            <Group key={si}>
              <Path path={p.build()} style="stroke" strokeWidth={1.6} color={s.color} />
              {s.values.map((v, i) =>
                v === null ? null : (
                  <Group key={i}>
                    <Circle cx={x(i)} cy={y(v)} r={4.5} color={C.bg} />
                    <Circle cx={x(i)} cy={y(v)} r={4.5} style="stroke" strokeWidth={1.6} color={s.color} />
                  </Group>
                ),
              )}
            </Group>
          );
        })}
      </Canvas>
      {series.map((s, si) =>
        s.values.map((v, i) =>
          v === null ? null : (
            <Text
              key={`${si}-${i}`}
              style={{
                position: "absolute",
                left: x(i) - 24,
                width: 48,
                textAlign: "center",
                top: y(v) + (above(si, i) ? -22 : 8),
                fontSize: 11,
                fontWeight: "700",
                color: s.color,
                fontVariant: ["tabular-nums"],
              }}
            >
              {format(v)}
            </Text>
          ),
        ),
      )}
      {labels.map((l, i) => (
        <Text
          key={i}
          style={[label, { position: "absolute", top: bottom + 8, left: slot * i, width: slot, textAlign: "center" }, i === n - 1 && { color: C.text }]}
        >
          {l}
        </Text>
      ))}
    </View>
  );
}
