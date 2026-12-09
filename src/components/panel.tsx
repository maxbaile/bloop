/**
 * Building blocks of the detail screens (stress, strain…), in WHOOP's restrained style: small
 * spaced capitals, flat dark panels, a gradient-bordered insight, a centred header.
 */
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import type { SFSymbol } from "expo-symbols";
import type { ReactNode } from "react";
import { Pressable, Text, View, type ViewStyle } from "react-native";

import { Icon } from "@/components/ui";
import { C, S } from "@/theme";

export const PANEL = "#171C20";
export const CHIP = "#262C31";
/** Up / down vs. the usual, as WHOOP: green up, yellow down (not good / bad). */
export const UP = "#16E08E";
export const DOWN = "#F2C14E";

/** Small spaced capitals. */
export function caps(size: number) {
  return {
    fontSize: size,
    fontWeight: "700" as const,
    letterSpacing: size * 0.12,
    textTransform: "uppercase" as const,
  };
}

/** Back (or close) on the left, a centred title, an optional action on the right. */
export function DetailHeader({
  title,
  close,
  right,
}: {
  title: ReactNode;
  close?: boolean;
  right?: ReactNode;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", height: 32 }}>
      <Pressable
        onPress={() => router.back()}
        hitSlop={14}
        style={{ width: 40 }}
        accessibilityLabel={close ? "Fermer" : "Retour"}
      >
        <Icon name={close ? "xmark" : "chevron.left"} size={18} color={C.text} />
      </Pressable>
      <View style={{ flex: 1, alignItems: "center" }}>
        {typeof title === "string" ? (
          <Text style={[caps(12), { color: C.text }]}>{title}</Text>
        ) : (
          title
        )}
      </View>
      <View style={{ width: 40, alignItems: "flex-end" }}>{right}</View>
    </View>
  );
}

/** The circled "i". */
export function InfoButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={10}
      accessibilityLabel="Comment c'est calculé"
      style={{
        width: 24,
        height: 24,
        borderRadius: 12,
        borderWidth: 1.2,
        borderColor: C.text2,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ color: C.text2, fontSize: 12, fontWeight: "700" }}>i</Text>
    </Pressable>
  );
}

export function Panel({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return (
    <View style={[{ backgroundColor: PANEL, borderRadius: 6, padding: S.lg, gap: S.md }, style]}>
      {children}
    </View>
  );
}

/** Panel heading: a grey icon and small capitals. */
export function PanelTitle({ icon, children }: { icon?: SFSymbol; children: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: S.sm }}>
      {icon && <Icon name={icon} size={14} color={C.text2} />}
      <Text style={[caps(11), { color: C.text }]}>{children}</Text>
    </View>
  );
}

/** One sentence of interpretation, framed by a blue-violet gradient. */
export function Insight({ children }: { children: string }) {
  return (
    <LinearGradient
      colors={["#3C5BFF", "#7A5CFF", "#5FB4D9"]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={{ borderRadius: 12, padding: 1 }}
    >
      <View style={{ backgroundColor: "#0B0F12", borderRadius: 11, padding: S.lg }}>
        <Text style={{ color: C.text, fontSize: 14, lineHeight: 20 }}>{children}</Text>
      </View>
    </LinearGradient>
  );
}

/** ▲ / ▼ against the usual; nothing without a usual value. */
export function Trend({ now, usual }: { now: number | null; usual: number | null | undefined }) {
  if (now === null || usual == null || now === usual) return <View style={{ width: 10 }} />;
  const up = now > usual;
  return <Text style={{ color: up ? UP : DOWN, fontSize: 9, width: 10 }}>{up ? "▲" : "▼"}</Text>;
}
