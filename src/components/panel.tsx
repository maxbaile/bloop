/**
 * Building blocks of the detail screens (stress, strain…), in WHOOP's restrained style: small
 * spaced capitals, flat dark panels, a gradient-bordered insight, a centred header.
 */
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import type { SFSymbol } from "expo-symbols";
import type { ReactNode } from "react";
import { Alert, Pressable, Text, View, type ViewStyle } from "react-native";

import { Icon } from "@/components/ui";
import { addDays, dayTitle, todayKey } from "@/lib/dates";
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

/** Detail screen header: back, "‹ AUJOURD'HUI ›" switching days, the circled "i". */
export function DayHeader({ day, info }: { day: string; info: [title: string, body: string] }) {
  const isToday = day === todayKey();
  const go = (n: number) => router.setParams({ day: addDays(day, n) });
  return (
    <DetailHeader
      title={
        <View style={{ flexDirection: "row", alignItems: "center", gap: S.lg }}>
          <Pressable onPress={() => go(-1)} hitSlop={14} accessibilityLabel="Jour précédent">
            <Icon name="chevron.left" size={12} color={C.text2} />
          </Pressable>
          <Text style={[caps(12), { color: C.text, minWidth: 96, textAlign: "center" }]}>{dayTitle(day)}</Text>
          <Pressable onPress={() => go(1)} hitSlop={14} disabled={isToday} accessibilityLabel="Jour suivant">
            <Icon name="chevron.right" size={12} color={isToday ? C.text3 : C.text2} />
          </Pressable>
        </View>
      }
      right={<InfoButton onPress={() => Alert.alert(info[0], info[1])} />}
    />
  );
}

/** "Aujourd'hui", "Hier", "Mar. 8 déc." in a sentence. */
export const daySentence = (day: string) => {
  const t = dayTitle(day);
  return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
};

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
/** Opens the trend view on a metric (a key of TREND_METRICS), ending on `day` when it is not today. */
export function openTrend(metric: string, day?: string) {
  router.push({ pathname: "/trends", params: day && day !== todayKey() ? { metric, day } : { metric } });
}

/** Opens an activity's detail screen. */
export function openActivity(w: { day: string; start: number; end: number }) {
  router.push({ pathname: "/activity", params: { day: w.day, start: String(w.start), end: String(w.end) } });
}

/** Opens the sleep editor on a sleep (by its start), or to add one ending on `day`. */
export function openSleepEditor(day: string, s?: { start: number }) {
  router.push({ pathname: "/sleep-edit", params: s ? { day, start: String(s.start) } : { day } });
}

/** Panel heading; with `trend`, the whole line opens that metric's trend view and ends in a chevron. */
export function PanelTitle({
  icon,
  children,
  trend,
  day,
}: {
  icon?: SFSymbol;
  children: string;
  trend?: string;
  day?: string;
}) {
  const body = (
    <>
      {icon && <Icon name={icon} size={14} color={C.text2} />}
      <Text style={[caps(11), { color: C.text, flex: trend ? 1 : undefined }]}>{children}</Text>
      {trend && <Icon name="chevron.right" size={12} color={C.text3} />}
    </>
  );
  return trend ? (
    <Pressable
      onPress={() => openTrend(trend, day)}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityHint="Ouvre les tendances"
      style={{ flexDirection: "row", alignItems: "center", gap: S.sm }}
    >
      {body}
    </Pressable>
  ) : (
    <View style={{ flexDirection: "row", alignItems: "center", gap: S.sm }}>{body}</View>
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

/**
 * ▲ / ▼ against the usual, as WHOOP: green when the change is good, yellow when it is not, grey
 * when neither (`good` null); a grey dot when within `tol` of the usual; nothing without a usual.
 */
export function Trend({
  now,
  usual,
  good = "up",
  tol = 0,
}: {
  now: number | null;
  usual: number | null | undefined;
  good?: "up" | "down" | null;
  tol?: number;
}) {
  if (now === null || usual == null) return <View style={{ width: 10 }} />;
  if (Math.abs(now - usual) <= tol)
    return (
      <View style={{ width: 10, alignItems: "center" }}>
        <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: C.text2 }} />
      </View>
    );
  const up = now > usual;
  const color = good === null ? C.text2 : up === (good === "up") ? UP : DOWN;
  return <Text style={{ color, fontSize: 9, width: 10 }}>{up ? "▲" : "▼"}</Text>;
}

/** `before`: drawn left of the value (sleep's level bars); `after`: right of it (a trend). */
export type MetricRow = { icon: SFSymbol; label: string; value: string | null; before?: ReactNode; after?: ReactNode   /** Key of the metric's trend view: the row opens it and shows a chevron. */
  trend?: string;
};

/** The panel hanging under a score ring (a small point towards it): metric rows, then a footer. */
export function MetricPanel({ rows, footer, day }: { rows: MetricRow[]; footer?: ReactNode; day?: string }) {
  return (
    <View>
      <View style={{ alignItems: "center", height: 8 }}>
        <View
          style={{
            width: 0,
            height: 0,
            borderLeftWidth: 9,
            borderRightWidth: 9,
            borderBottomWidth: 8,
            borderLeftColor: "transparent",
            borderRightColor: "transparent",
            borderBottomColor: "#2A2F33",
          }}
        />
      </View>
      <LinearGradient
        colors={["#2A2F33", "#1B1F22"]}
        style={{ borderRadius: 10, paddingHorizontal: S.lg, paddingTop: S.xs, paddingBottom: S.md }}
      >
        {rows.map((r, i) => (
          <Pressable
            key={r.label}
            onPress={r.trend ? () => openTrend(r.trend!, day) : undefined}
            accessibilityRole={r.trend ? "button" : undefined}
            accessibilityHint={r.trend ? "Ouvre les tendances" : undefined}
            style={({ pressed }) => ({
              opacity: pressed ? 0.6 : 1,
              flexDirection: "row",
              alignItems: "center",
              gap: S.md,
              minHeight: 58,
              borderBottomWidth: i < rows.length - 1 ? 1 : 0,
              borderBottomColor: "rgba(255,255,255,0.06)",
            })}
          >
            <Icon name={r.icon} size={17} color={C.text2} />
            <Text style={[caps(11), { flex: 1, color: C.text, lineHeight: 15 }]}>{r.label}</Text>
            {r.before}
            <Text
              style={{ color: r.value ? C.text : C.text3, fontSize: 17, fontWeight: "600", fontVariant: ["tabular-nums"], minWidth: 44, textAlign: "right" }}
            >
              {r.value ?? "—"}
            </Text>
            {r.after}
            {rows.some((x) => x.trend) && (
              <View style={{ width: 10, marginLeft: -4 }}>
                {r.trend && <Icon name="chevron.right" size={11} color={C.text3} />}
              </View>
            )}
          </Pressable>
        ))}
        {footer && (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              marginTop: S.sm,
              backgroundColor: "rgba(0,0,0,0.35)",
              borderRadius: 6,
              paddingHorizontal: S.md,
              paddingVertical: 7,
            }}
          >
            {footer}
          </View>
        )}
      </LinearGradient>
    </View>
  );
}

/** Footer of a metric panel: "▲▼ Aujourd'hui par rapport aux 30 derniers jours". */
export function VsUsual({ day }: { day: string }) {
  return (
    <>
      <Text style={{ fontSize: 8 }}>
        <Text style={{ color: UP }}>▲</Text>
        <Text style={{ color: DOWN }}>▼</Text>
      </Text>
      <Text style={{ color: C.text3, fontSize: 12 }}>
        <Text style={{ color: C.text, fontWeight: "600" }}>{day}</Text>
        {" par rapport aux 30 derniers jours"}
      </Text>
    </>
  );
}

/**
 * WHOOP's call to action: a full-width pill, spaced capitals. `primary` is white with dark text,
 * `secondary` a translucent chip with white text, `danger` red text on a chip. `size="compact"` fits
 * two side by side.
 */
export function PanelButton({
  title,
  onPress,
  kind = "primary",
  icon,
  disabled,
  size = "regular",
}: {
  title: string;
  onPress: () => void;
  kind?: "primary" | "secondary" | "danger";
  icon?: SFSymbol;
  disabled?: boolean;
  size?: "regular" | "compact";
}) {
  const bg = kind === "primary" ? C.text : kind === "danger" ? CHIP : C.tileFill;
  const fg = kind === "primary" ? C.page : kind === "danger" ? C.red : C.text;
  const compact = size === "compact";
  return (
    <Pressable
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPress();
      }}
      style={({ pressed }) => ({
        height: compact ? 44 : 50,
        borderRadius: compact ? 22 : 25,
        backgroundColor: bg,
        opacity: disabled ? 0.4 : pressed ? 0.8 : 1,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: S.sm,
        paddingHorizontal: S.md,
      })}
    >
      {icon && <Icon name={icon} color={fg} size={compact ? 14 : 16} />}
      <Text numberOfLines={1} style={[caps(compact ? 11 : 13), { color: fg, letterSpacing: compact ? 1.1 : 1.4 }]}>
        {title}
      </Text>
    </Pressable>
  );
}
