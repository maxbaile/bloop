import { Text, View } from "react-native";
import { Canvas, Circle, Group, Path, RoundedRect, Skia } from "react-native-skia";

import { C, recoveryColor } from "@/theme";

const GRID = "rgba(255,255,255,0.07)";
const AXIS_W = 36;
const TOP = 22;
const PLOT_H = 170;

const seg = (x1: number, y1: number, x2: number, y2: number) =>
  Skia.PathBuilder.Make().moveTo(x1, y1).lineTo(x2, y2).build();

function line(values: (number | null)[], x: (i: number) => number, y: (v: number) => number) {
  const p = Skia.PathBuilder.Make();
  let open = false;
  values.forEach((v, i) => {
    if (v === null) {
      open = false;
      return;
    }
    if (open) p.lineTo(x(i), y(v));
    else p.moveTo(x(i), y(v));
    open = true;
  });
  return p.build();
}

/**
 * WHOOP's "Strain & Recovery" week: Strain on 0–21 (left, blue), Recovery on 0–100 % (right, in its
 * band colours), both on the same grid so their thirds line up; the last day highlighted.
 */
export function StrainRecoveryChart({
  strain,
  recovery,
  labels,
  width,
}: {
  strain: (number | null)[];
  recovery: (number | null)[];
  labels: string[];
  width: number;
}) {
  const pw = width - AXIS_W * 2;
  const n = labels.length;
  const slot = pw / n;
  const bottom = TOP + PLOT_H;
  const height = bottom + 34;
  const x = (i: number) => AXIS_W + slot * i + slot / 2;
  const yS = (v: number) => bottom - (Math.min(21, Math.max(0, v)) / 21) * PLOT_H;
  const yR = (v: number) => bottom - (Math.min(100, Math.max(0, v)) / 100) * PLOT_H;
  // On each day the higher point gets its value above, the lower one below.
  const strainAbove = (i: number) => recovery[i] === null || yS(strain[i]!) <= yR(recovery[i]!);
  const fr1 = (v: number) => v.toFixed(1).replace(".", ",");
  // A label goes below its point unless that would run into the day names.
  const labelTop = (py: number, above: boolean) => (above || py + 24 > bottom ? py - 20 : py + 8);

  return (
    <View style={{ width, height }}>
      <Canvas style={{ width, height }}>
        {[0, 1, 2, 3].map((k) => (
          <Path key={k} path={seg(AXIS_W, bottom - (k * PLOT_H) / 3, width - AXIS_W, bottom - (k * PLOT_H) / 3)} style="stroke" strokeWidth={1} color={GRID} />
        ))}
        <RoundedRect x={x(n - 1) - slot / 2 + 2} y={TOP - 18} width={slot - 4} height={height - TOP + 18} r={6} color="rgba(255,255,255,0.06)" />
        <Path path={line(recovery, x, yR)} style="stroke" strokeWidth={1.6} color="#7C8389" />
        <Path path={line(strain, x, yS)} style="stroke" strokeWidth={1.8} color={C.strain} />
        {recovery.map((v, i) =>
          v === null ? null : (
            <Group key={`r${i}`}>
              <Circle cx={x(i)} cy={yR(v)} r={4.5} color={C.bg} />
              <Circle cx={x(i)} cy={yR(v)} r={4.5} style="stroke" strokeWidth={1.8} color={recoveryColor(v)} />
            </Group>
          ),
        )}
        {strain.map((v, i) =>
          v === null ? null : (
            <Group key={`s${i}`}>
              <Circle cx={x(i)} cy={yS(v)} r={4.5} color={C.bg} />
              <Circle cx={x(i)} cy={yS(v)} r={4.5} style="stroke" strokeWidth={1.8} color={C.strain} />
            </Group>
          ),
        )}
      </Canvas>

      {[0, 7, 14, 21].map((t) => (
        <Text key={`ls${t}`} style={{ position: "absolute", left: 0, width: AXIS_W - 8, textAlign: "right", top: yS(t) - 7, fontSize: 11, fontWeight: "700", color: C.strain }}>
          {t}
        </Text>
      ))}
      {[0, 33, 66, 100].map((t) => (
        <Text
          key={`lr${t}`}
          style={{ position: "absolute", right: 0, width: AXIS_W - 6, textAlign: "left", top: yR(t) - 7, fontSize: 10, fontWeight: "700", color: t === 0 ? C.red : recoveryColor(t === 100 ? 99 : t) }}
        >
          {`${t}%`}
        </Text>
      ))}
      {strain.map((v, i) =>
        v === null ? null : (
          <Text
            key={`vs${i}`}
            style={{ position: "absolute", left: x(i) - 22, width: 44, textAlign: "center", top: labelTop(yS(v), strainAbove(i)), fontSize: 11, fontWeight: "700", color: C.strain, fontVariant: ["tabular-nums"] }}
          >
            {fr1(v)}
          </Text>
        ),
      )}
      {recovery.map((v, i) =>
        v === null ? null : (
          <Text
            key={`vr${i}`}
            style={{
              position: "absolute",
              left: x(i) - 22,
              width: 44,
              textAlign: "center",
              top: labelTop(yR(v), !(strain[i] !== null && strainAbove(i))),
              fontSize: 11,
              fontWeight: "700",
              color: recoveryColor(v),
              fontVariant: ["tabular-nums"],
            }}
          >
            {`${v}%`}
          </Text>
        ),
      )}
      {labels.map((l, i) => (
        <Text
          key={`d${i}`}
          style={{ position: "absolute", top: bottom + 6, left: x(i) - 24, width: 48, textAlign: "center", fontSize: 10, lineHeight: 13, fontWeight: "600", color: i === n - 1 ? C.text : C.text3 }}
        >
          {l}
        </Text>
      ))}
    </View>
  );
}
