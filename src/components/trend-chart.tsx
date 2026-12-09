import { Text, View } from "react-native";
import {
  Canvas,
  Circle,
  DashPathEffect,
  Group,
  Path,
  RoundedRect,
  Skia,
} from "react-native-skia";

import type { TrendMetric } from "@/components/trend-metrics";
import {
  monthShort,
  shortDate,
  type TrendPeriod,
  type TrendPoint,
} from "@/lib/analytics/trend-view";
import { parseDayKey, weekdayName } from "@/lib/dates";
import { C } from "@/theme";

const GRID = "rgba(255,255,255,0.08)";
const PAD_L = 40;
const TOP = 12;
const PLOT_H = 200;
const AXIS_H = 34;

const seg = (x1: number, y1: number, x2: number, y2: number) =>
  Skia.PathBuilder.Make().moveTo(x1, y1).lineTo(x2, y2).build();

/** A scale that frames the values with round ticks, for metrics without a fixed one. */
function autoScale(
  values: number[],
  fromZero: boolean,
): { min: number; max: number; ticks: number[] } {
  if (!values.length) return { min: 0, max: 1, ticks: [0, 1] };
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const raw = Math.max(1, (fromZero ? hi : hi - lo) / 3);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step =
    [1, 2, 2.5, 5, 10].map((k) => k * mag).find((k) => k >= raw) ?? 10 * mag;
  // Bars start at zero, or their heights lie; a line may frame its range.
  const min = fromZero
    ? 0
    : Math.max(0, Math.floor((lo - step * 0.3) / step) * step);
  const max = Math.ceil((hi + step * 0.3) / step) * step;
  const ticks: number[] = [];
  for (let v = min; v <= max + 1e-9; v += step)
    ticks.push(Math.round(v * 100) / 100);
  return { min, max, ticks };
}

/** Which points get a date under them, and what it says. */
function xLabels(
  points: TrendPoint[],
  period: TrendPeriod,
): { i: number; text: string }[] {
  if (period === "W")
    return points.map((p, i) => {
      const w = weekdayName(p.from);
      return {
        i,
        text: `${w.charAt(0).toUpperCase()}${w.slice(1, 3)}.\n${parseDayKey(p.from).getDate()}`,
      };
    });
  if (period === "M") {
    const n = points.length;
    return points.flatMap((p, i) =>
      (n - 1 - i) % 7 === 0
        ? [{ i, text: shortDate(p.from).replace(" ", "\n") }]
        : [],
    );
  }
  // Six months: the first week of each month (the opening one only if its month lasts long enough to fit its name).
  const starts = points.flatMap((p, i) => (i > 0 && monthShort(p.from) !== monthShort(points[i - 1].from) ? [i] : []));
  const first = starts[0] === undefined || starts[0] >= 4 ? [0] : [];
  return [...first, ...starts].map((i) => ({ i, text: monthShort(points[i].from) }));
}

/** Bars (or a line) over the period, the period's average dashed across with its "MOY." tag. */
export function TrendChart({
  metric,
  points,
  period,
  average,
  width,
}: {
  metric: TrendMetric;
  points: TrendPoint[];
  period: TrendPeriod;
  average: number | null;
  width: number;
}) {
  const vals = points
    .map((p) => p.value)
    .filter((v): v is number => v !== null);
  const scale: NonNullable<TrendMetric["scale"]> =
    metric.scale ?? autoScale(vals, metric.kind === "bars");
  const pw = width - PAD_L;
  const n = points.length;
  const slot = pw / n;
  const bw = Math.max(3, Math.min(24, slot * (period === "W" ? 0.45 : 0.62)));
  const bottom = TOP + PLOT_H;
  const height = bottom + AXIS_H;
  const x = (i: number) => PAD_L + slot * i + slot / 2;
  const y = (v: number) =>
    bottom -
    ((Math.max(scale.min, Math.min(scale.max, v)) - scale.min) /
      (scale.max - scale.min)) *
      PLOT_H;

  const line = Skia.PathBuilder.Make();
  let open = false;
  points.forEach((p, i) => {
    if (p.value === null) {
      open = false;
      return;
    }
    if (open) line.lineTo(x(i), y(p.value));
    else line.moveTo(x(i), y(p.value));
    open = true;
  });

  return (
    <View style={{ width, height }}>
      <Canvas style={{ width, height }}>
        {scale.ticks.map((t) => (
          <Path
            key={t}
            path={seg(PAD_L, y(t), width, y(t))}
            style="stroke"
            strokeWidth={1}
            color={GRID}
          />
        ))}
        {metric.kind === "bars" ? (
          points.map((p, i) =>
            p.value === null ? null : (
              <RoundedRect
                key={p.from}
                x={x(i) - bw / 2}
                y={y(p.value)}
                width={bw}
                height={Math.max(2, bottom - y(p.value))}
                r={Math.min(3, bw / 3)}
                color={metric.color(p.value)}
              />
            ),
          )
        ) : (
          <Group>
            <Path
              path={line.build()}
              style="stroke"
              strokeWidth={1.8}
              strokeJoin="round"
              color={metric.color(0)}
            />
            {points.map((p, i) =>
              p.value === null || n > 31 ? null : (
                <Group key={p.from}>
                  <Circle cx={x(i)} cy={y(p.value)} r={3.5} color={C.bg} />
                  <Circle
                    cx={x(i)}
                    cy={y(p.value)}
                    r={3.5}
                    style="stroke"
                    strokeWidth={1.6}
                    color={metric.color(p.value)}
                  />
                </Group>
              ),
            )}
          </Group>
        )}
        {average !== null && (
          <Path
            path={seg(PAD_L, y(average), width, y(average))}
            style="stroke"
            strokeWidth={1}
            color="rgba(255,255,255,0.75)"
          >
            <DashPathEffect intervals={[4, 4]} />
          </Path>
        )}
      </Canvas>

      {scale.ticks
        .filter((t) => average === null || Math.abs(y(t) - y(average)) > 14)
        .map((t) => (
          <Text
            key={t}
            style={{
              position: "absolute",
              left: 0,
              width: PAD_L - 6,
              top: y(t) - 7,
              textAlign: "right",
              fontSize: 10,
              fontWeight: "700",
              color: scale.tickColor?.(t) ?? C.text3,
            }}
          >
            {metric.axis(t)}
          </Text>
        ))}
      {average !== null && (
        <View
          style={{
            position: "absolute",
            left: 0,
            top: y(average) - 10,
            backgroundColor: C.text,
            borderRadius: 4,
            paddingHorizontal: 6,
            height: 20,
            justifyContent: "center",
          }}
        >
          <Text
            style={{
              color: C.bg,
              fontSize: 10,
              fontWeight: "800",
              letterSpacing: 1,
            }}
          >
            MOY.
          </Text>
        </View>
      )}
      {xLabels(points, period).map(({ i, text }) => (
        <Text
          key={i}
          style={{
            position: "absolute",
            top: bottom + 6,
            left: x(i) - 28,
            width: 56,
            textAlign: "center",
            fontSize: 10,
            fontWeight: "600",
            lineHeight: 13,
            color: i === n - 1 ? C.text : C.text3,
          }}
        >
          {text}
        </Text>
      ))}
    </View>
  );
}
