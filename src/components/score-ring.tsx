import { useEffect, type ReactNode } from "react";
import { Text, View } from "react-native";
import { Canvas, Path, Skia } from "react-native-skia";
import { Easing, useDerivedValue, useSharedValue, withTiming } from "react-native-reanimated";

import { C } from "@/theme";

const STROKE = 13;
const TRACK = "#2C3236";
const BAND = "#5B6166";

/**
 * A day score as WHOOP draws it (strain, sleep, recovery): a full ring filled clockwise from the
 * top, optionally a lighter band on the track with a white tick at its middle (strain's target),
 * the wordmark, the value and its label in the middle.
 */
export function ScoreRing({
  progress,
  value,
  unit,
  label,
  color,
  width,
  band,
  footer,
}: {
  /** 0–1, null when there is no score. */
  progress: number | null;
  value: string;
  /** Smaller suffix after the value, e.g. "%". */
  unit?: string;
  label: string;
  color: string;
  width: number;
  /** Fractions 0–1 of the ring to show lighter on the track. */
  band?: [number, number] | null;
  footer?: ReactNode;
}) {
  const r = Math.min(132, width * 0.34);
  const size = 2 * r + STROKE + 4;
  const c = size / 2;
  const oval = Skia.XYWHRect(c - r, c - r, 2 * r, 2 * r);
  const arc = (from: number, to: number) =>
    Skia.PathBuilder.Make()
      .addArc(oval, -90 + from * 360, (to - from) * 360)
      .build();
  const ring = arc(0, 0.9999);

  const p = Math.max(0, Math.min(1, progress ?? 0));
  const shown = useSharedValue(0);
  useEffect(() => {
    shown.value = withTiming(p, { duration: 800, easing: Easing.out(Easing.cubic) });
  }, [p, shown]);
  const end = useDerivedValue(() => shown.value);

  const mid = band ? (band[0] + band[1]) / 2 : null;
  const a = mid !== null ? (mid * 360 - 90) * (Math.PI / 180) : 0;
  const tick = Skia.PathBuilder.Make()
    .moveTo(c + (r - STROKE / 2) * Math.cos(a), c + (r - STROKE / 2) * Math.sin(a))
    .lineTo(c + (r + STROKE / 2) * Math.cos(a), c + (r + STROKE / 2) * Math.sin(a))
    .build();

  return (
    <View style={{ width: size, height: size, alignSelf: "center" }}>
      <Canvas style={{ width: size, height: size }}>
        <Path path={ring} style="stroke" strokeWidth={STROKE} color={TRACK} />
        {band && <Path path={arc(band[0], band[1])} style="stroke" strokeWidth={STROKE} color={BAND} />}
        {mid !== null && <Path path={tick} style="stroke" strokeWidth={2.5} color="#FFFFFF" />}
        {progress !== null && <Path path={ring} style="stroke" strokeWidth={STROKE} color={color} start={0} end={end} />}
      </Canvas>
      <View
        pointerEvents="none"
        style={{ position: "absolute", inset: 0, alignItems: "center", justifyContent: "center", paddingHorizontal: r * 0.45 }}
      >
        <Text style={{ color: C.text2, fontSize: 17, fontWeight: "300", letterSpacing: 3 }}>BLOOP</Text>
        <Text numberOfLines={1} style={{ color: progress !== null ? C.text : C.text3, marginTop: -4 }}>
          <Text style={{ fontSize: String(value).length > 2 && unit ? 60 : 70, fontWeight: "800", letterSpacing: -1, fontVariant: ["tabular-nums"] }}>{value}</Text>
          {unit && progress !== null ? <Text style={{ fontSize: 40, fontWeight: "700" }}>{unit}</Text> : null}
        </Text>
        <Text
          style={{ color: C.text, fontSize: 12, fontWeight: "700", letterSpacing: 1.6, marginTop: -2, textAlign: "center", lineHeight: 17 }}
        >
          {label.toUpperCase()}
        </Text>
        {footer}
      </View>
    </View>
  );
}
