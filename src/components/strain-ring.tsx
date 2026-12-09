import { useEffect } from "react";
import { Text, View } from "react-native";
import { Canvas, Path, Skia } from "react-native-skia";
import { Easing, useDerivedValue, useSharedValue, withTiming } from "react-native-reanimated";

import { C } from "@/theme";

const MAX = 21;
const STROKE = 13;
const TRACK = "#2C3236";
const TARGET = "#5B6166";

/**
 * Day strain as WHOOP draws it: a full ring filled clockwise from the top in proportion to the
 * 0–21 scale, the target band of the day lighter on the track with a white tick at its middle.
 */
export function StrainRing({
  value,
  target,
  width,
  label,
}: {
  value: number | null;
  target: [number, number] | null;
  width: number;
  label: string;
}) {
  const r = Math.min(132, width * 0.34);
  const size = 2 * r + STROKE + 4;
  const c = size / 2;
  const oval = Skia.XYWHRect(c - r, c - r, 2 * r, 2 * r);
  const arc = (from: number, to: number) =>
    Skia.PathBuilder.Make()
      .addArc(oval, -90 + (from / MAX) * 360, ((to - from) / MAX) * 360)
      .build();
  const ring = arc(0, MAX * 0.9999);

  const v = Math.max(0, Math.min(MAX, value ?? 0));
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withTiming(v / MAX, { duration: 800, easing: Easing.out(Easing.cubic) });
  }, [v, progress]);
  const end = useDerivedValue(() => progress.value);

  const mid = target ? (target[0] + target[1]) / 2 : null;
  const a = mid !== null ? ((mid / MAX) * 360 - 90) * (Math.PI / 180) : 0;
  const tick = Skia.PathBuilder.Make()
    .moveTo(c + (r - STROKE / 2) * Math.cos(a), c + (r - STROKE / 2) * Math.sin(a))
    .lineTo(c + (r + STROKE / 2) * Math.cos(a), c + (r + STROKE / 2) * Math.sin(a))
    .build();

  return (
    <View style={{ width: size, height: size, alignSelf: "center" }}>
      <Canvas style={{ width: size, height: size }}>
        <Path path={ring} style="stroke" strokeWidth={STROKE} color={TRACK} />
        {target && <Path path={arc(target[0], target[1])} style="stroke" strokeWidth={STROKE} color={TARGET} />}
        {mid !== null && <Path path={tick} style="stroke" strokeWidth={2.5} color="#FFFFFF" />}
        {value !== null && <Path path={ring} style="stroke" strokeWidth={STROKE} color={C.strain} start={0} end={end} />}
      </Canvas>
      <View
        pointerEvents="none"
        style={{ position: "absolute", inset: 0, alignItems: "center", justifyContent: "center" }}
      >
        <Text style={{ color: C.text2, fontSize: 17, fontWeight: "300", letterSpacing: 3 }}>BLOOP</Text>
        <Text
          style={{
            color: C.text,
            fontSize: 70,
            fontWeight: "800",
            letterSpacing: -1,
            fontVariant: ["tabular-nums"],
            marginTop: -4,
          }}
        >
          {value !== null ? value.toFixed(1).replace(".", ",") : "—"}
        </Text>
        <Text style={{ color: C.text, fontSize: 12, fontWeight: "700", letterSpacing: 1.6, marginTop: -2 }}>
          {label.toUpperCase()}
        </Text>
      </View>
    </View>
  );
}
