import { useEffect } from "react";
import { Pressable, Text, View } from "react-native";
import {
  Easing,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import {
  BlurMask,
  Canvas,
  Group,
  LinearGradient,
  Path,
  Skia,
  SweepGradient,
  vec,
} from "react-native-skia";

import { STRESS_COLOR, STRESS_LABEL } from "@/components/stress";
import { stressLevel } from "@/lib/analytics/stress";
import { C } from "@/theme";

/** Open at the bottom: from 155° (bottom left) clockwise over the top to 25° (bottom right). */
const START = 155;
const SWEEP = 230;
const STROKE = 4;
/** Blue (calm) → green → orange (stressed), shared with the day chart. */
export const GRADIENT = [
  STRESS_COLOR.low,
  "#2FD3C9",
  STRESS_COLOR.medium,
  "#C9D85A",
  STRESS_COLOR.high,
];
/** Position of each GRADIENT colour along the 0–3 scale. */
export const GRADIENT_STOPS = [0, 0.25, 0.5, 0.75, 1];

/**
 * The sweep gradient starts at angle 0 (3 o'clock): the drawing is rotated by START, so the
 * gradient's seam sits at the arc's own start and positions map straight onto the 0–3 scale.
 */
const GAP_MID = (SWEEP + (360 - SWEEP) / 2) / 360;
// Past the arc's end, orange holds to the middle of the bottom gap, then blue: the round cap at
// the 0 end (just "before" angle 0, i.e. near 360°) must not pick up the orange.
const SWEEP_COLORS = [...GRADIENT, GRADIENT[GRADIENT.length - 1], GRADIENT[0], GRADIENT[0]];
const SWEEP_POS = [...GRADIENT_STOPS.map((p) => (p * SWEEP) / 360), GAP_MID, GAP_MID, 1];

function polar(cx: number, cy: number, r: number, deg: number) {
  const a = (deg * Math.PI) / 180;
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
}

/**
 * WHOOP-style stress gauge: a thin 230° arc (dim past the value), a short white needle on the
 * radius at the value, the value, its level and when it was measured.
 */
export function StressoMeter({
  value,
  width,
  caption,
  onInfo,
}: {
  /** Stress 0–3, or null without a measurement. */
  value: number | null;
  width: number;
  /** Small grey line under the level: the time of the value, "En direct"… */
  caption?: string | null;
  onInfo?: () => void;
}) {
  const valid = value !== null && Number.isFinite(value);
  const v = valid ? Math.max(0, Math.min(3, value)) : 0;
  const level = valid ? stressLevel(v) : null;

  const r = Math.min(112, width * 0.3);
  const cx = width / 2;
  const cy = r + 18;
  const begin = polar(cx, cy, r, START);
  const end = polar(cx, cy, r, START + SWEEP);
  const height = Math.max(begin.y, end.y) + 34;
  const center = vec(cx, cy);
  const oval = { x: cx - r, y: cy - r, width: 2 * r, height: 2 * r };
  const full = Skia.PathBuilder.Make().addArc(oval, 0, SWEEP).build();

  const progress = useSharedValue(v / 3);
  useEffect(() => {
    progress.value = withTiming(v / 3, {
      duration: 700,
      easing: Easing.out(Easing.cubic),
    });
  }, [v, progress]);

  const lit = useDerivedValue(() => {
    return Skia.PathBuilder.Make()
      .addArc(oval, 0, Math.max(0.01, progress.value * SWEEP))
      .build();
  });
  const inner = useDerivedValue(() => {
    const a = (progress.value * SWEEP * Math.PI) / 180;
    return vec(cx + (r - 26) * Math.cos(a), cy + (r - 26) * Math.sin(a));
  });
  const outer = useDerivedValue(() => {
    const a = (progress.value * SWEEP * Math.PI) / 180;
    return vec(cx + (r + 4) * Math.cos(a), cy + (r + 4) * Math.sin(a));
  });
  const needle = useDerivedValue(() => {
    return Skia.PathBuilder.Make()
      .moveTo(inner.value.x, inner.value.y)
      .lineTo(outer.value.x, outer.value.y)
      .build();
  });

  return (
    <View style={{ width, height }}>
      <Canvas style={{ width, height }}>
        <Group
          origin={center}
          transform={[{ rotate: (START * Math.PI) / 180 }]}
        >
          <Path
            path={full}
            style="stroke"
            strokeWidth={STROKE}
            strokeCap="round"
            opacity={valid ? 0.28 : 0.18}
          >
            <SweepGradient c={center} colors={SWEEP_COLORS} positions={SWEEP_POS} />
          </Path>
          {valid && (
            <>
              <Path
                path={lit}
                style="stroke"
                strokeWidth={STROKE}
                strokeCap="round"
              >
                <SweepGradient
                  c={center}
                  colors={SWEEP_COLORS}
                  positions={SWEEP_POS}
                />
              </Path>
              <Path
                path={needle}
                style="stroke"
                strokeWidth={8}
                strokeCap="round"
                color="#FFFFFF"
                opacity={0.2}
              >
                <BlurMask blur={5} style="normal" />
              </Path>
              <Path
                path={needle}
                style="stroke"
                strokeWidth={3}
                strokeCap="round"
              >
                <LinearGradient
                  start={inner}
                  end={outer}
                  colors={["rgba(255,255,255,0)", "#FFFFFF"]}
                />
              </Path>
            </>
          )}
        </Group>
      </Canvas>

      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: cy - 42,
          alignItems: "center",
        }}
      >
        <Text
          style={{
            fontSize: 54,
            lineHeight: 60,
            fontWeight: "700",
            color: valid ? C.text : C.text3,
            fontVariant: ["tabular-nums"],
            letterSpacing: -0.5,
          }}
        >
          {valid ? v.toFixed(1).replace(".", ",") : "–"}
        </Text>
        <Text
          style={{
            fontSize: 13,
            fontWeight: "700",
            letterSpacing: 1.6,
            color: level ? STRESS_COLOR[level] : C.text3,
            marginTop: 4,
          }}
        >
          {level ? STRESS_LABEL[level].toUpperCase() : "PAS DE MESURE"}
        </Text>
        {caption ? (
          <Text style={{ fontSize: 11, color: C.text2, marginTop: 6 }}>
            {caption}
          </Text>
        ) : null}
      </View>

      {[
        { p: begin, t: "0,0" },
        { p: end, t: "3,0" },
      ].map(({ p, t }) => (
        <Text
          key={t}
          style={{
            position: "absolute",
            left: p.x - 20,
            width: 40,
            top: p.y + 12,
            textAlign: "center",
            fontSize: 10,
            fontWeight: "600",
            color: C.text3,
          }}
        >
          {t}
        </Text>
      ))}

      {onInfo && (
        <Pressable
          onPress={onInfo}
          hitSlop={10}
          accessibilityLabel="Comment c'est calculé"
          style={{
            position: "absolute",
            top: 0,
            left: cx + r + 2,
            width: 24,
            height: 24,
            borderRadius: 12,
            borderWidth: 1.2,
            borderColor: C.text2,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ color: C.text2, fontSize: 12, fontWeight: "700" }}>
            i
          </Text>
        </Pressable>
      )}
    </View>
  );
}
