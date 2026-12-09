import { Stack, useLocalSearchParams, router } from "expo-router";
import { useRef } from "react";
import { Pressable, ScrollView, type ScrollViewInstance, Text, useWindowDimensions, View } from "react-native";

import { caps, DetailHeader, Panel, PanelTitle } from "@/components/panel";
import { TrendChart } from "@/components/trend-chart";
import { TREND_METRICS, trendMetric, type TrendMetric } from "@/components/trend-metrics";
import { Icon, Screen } from "@/components/ui";
import { useTrendDays } from "@/hooks/use-trend";
import type { DayMetrics } from "@/lib/analytics/types";
import {
  breakdownCounts,
  PERIOD_DAYS,
  periodAverage,
  periodRange,
  rangeLabel,
  trendPoints,
  type TrendPeriod,
} from "@/lib/analytics/trend-view";
import { todayKey } from "@/lib/dates";
import { C, S } from "@/theme";

const PERIODS: { key: TrendPeriod; label: string }[] = [
  { key: "W", label: "1 S" },
  { key: "M", label: "1 M" },
  { key: "6M", label: "6 M" },
];
const PERIOD_WORD: Record<TrendPeriod, string> = { W: "cette semaine", M: "ces 30 jours", "6M": "ces 6 mois" };
const PREVIOUS_WORD: Record<TrendPeriod, string> = { W: "la semaine d'avant", M: "les 30 jours d'avant", "6M": "les 6 mois d'avant" };

function valuesOf(days: Map<string, DayMetrics> | null, metric: TrendMetric): Map<string, number> {
  const out = new Map<string, number>();
  days?.forEach((d, k) => {
    const v = metric.get(d);
    if (v !== null && Number.isFinite(v)) out.set(k, v);
  });
  return out;
}

export default function TrendsScreen() {
  const params = useLocalSearchParams<{ metric?: string; period?: TrendPeriod; offset?: string; day?: string }>();
  const metric = trendMetric(params.metric);
  const period: TrendPeriod = params.period && params.period in PERIOD_DAYS ? params.period : "M";
  const offset = Math.max(0, Number(params.offset ?? 0) || 0);
  const end = params.day ?? todayKey();
  const { width } = useWindowDimensions();
  const innerW = width - S.lg * 4;

  const chips = useRef<ScrollViewInstance>(null);
  const days = useTrendDays(end, period, offset);
  const values = valuesOf(days, metric);
  const range = periodRange(end, period, offset);
  const prevRange = periodRange(end, period, offset + 1);
  const points = trendPoints(values, range, period);
  const avg = periodAverage(values, range);
  const prevAvg = periodAverage(values, prevRange);
  const measured = points.length && period !== "6M" ? points.filter((p) => p.value !== null).length : null;
  const inRange = [...values].filter(([k]) => k >= range.from && k <= range.to).map(([, v]) => v);
  const counts = metric.levels ? breakdownCounts(values, range, metric.levels.of) : null;
  const total = counts ? Object.values(counts).reduce((a: number, b) => a + (b ?? 0), 0) : 0;

  const set = (p: Partial<Record<"metric" | "period" | "offset", string>>) => router.setParams(p);

  return (
    <Screen glow="#1F262C">
      <Stack.Screen options={{ headerShown: false }} />
      <DetailHeader title="Tendances" />

      <ScrollView ref={chips} horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -S.lg }} contentContainerStyle={{ paddingHorizontal: S.lg, gap: S.sm }}>
        {TREND_METRICS.map((m) => {
          const on = m.key === metric.key;
          return (
            <Pressable
              key={m.key}
              onPress={() => set({ metric: m.key })}
              onLayout={on ? (e) => chips.current?.scrollTo({ x: Math.max(0, e.nativeEvent.layout.x - 60), animated: false }) : undefined}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 12,
                height: 32,
                borderRadius: 16,
                backgroundColor: on ? C.text : "rgba(255,255,255,0.07)",
              }}
            >
              <Icon name={m.icon} size={12} color={on ? C.bg : C.text2} />
              <Text style={{ color: on ? C.bg : C.text2, fontSize: 13, fontWeight: "600" }}>{m.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={{ flexDirection: "row", alignItems: "flex-end", marginTop: S.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[caps(11), { color: C.text3 }]}>Moyenne</Text>
          <Text
            style={{
              color: avg !== null && metric.levels ? metric.color(avg) : C.text,
              fontSize: 40,
              fontWeight: "700",
              fontVariant: ["tabular-nums"],
            }}
          >
            {avg !== null ? metric.format(avg) : "—"}
          </Text>
        </View>
        <View style={{ flexDirection: "row", backgroundColor: "rgba(255,255,255,0.07)", borderRadius: 9, padding: 3, marginBottom: 8 }}>
          {PERIODS.map((p) => {
            const on = p.key === period;
            return (
              <Pressable
                key={p.key}
                onPress={() => set({ period: p.key, offset: "0" })}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                style={{ paddingHorizontal: 11, height: 28, justifyContent: "center", borderRadius: 7, backgroundColor: on ? "#3A4146" : "transparent" }}
              >
                <Text style={{ color: on ? C.text : C.text3, fontSize: 12, fontWeight: "700" }}>{p.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Pressable onPress={() => set({ offset: String(offset + 1) })} hitSlop={12} accessibilityLabel="Période précédente">
          <Icon name="chevron.left" size={16} color={C.text} />
        </Pressable>
        <Text style={[caps(12), { color: C.text }]}>{rangeLabel(range)}</Text>
        <Pressable
          onPress={() => offset > 0 && set({ offset: String(offset - 1) })}
          hitSlop={12}
          disabled={offset === 0}
          accessibilityLabel="Période suivante"
        >
          <Icon name="chevron.right" size={16} color={offset === 0 ? C.text3 : C.text} />
        </Pressable>
      </View>

      <Panel>
        <Text style={{ color: C.text2, fontSize: 14, lineHeight: 20 }}>
          {summary(metric, avg, prevAvg, period, offset)}
        </Text>
        {days && <TrendChart metric={metric} points={points} period={period} average={avg} width={innerW} />}
        <View style={{ flexDirection: "row" }}>
          {[
            ["Min.", inRange.length ? metric.format(Math.min(...inRange)) : "—"],
            ["Max.", inRange.length ? metric.format(Math.max(...inRange)) : "—"],
            ["Jours mesurés", measured !== null ? `${measured}/${points.length}` : `${inRange.length}/${PERIOD_DAYS[period]}`],
          ].map(([l, v]) => (
            <View key={l} style={{ flex: 1, gap: 2 }}>
              <Text style={[caps(9), { color: C.text3 }]}>{l}</Text>
              <Text style={{ color: C.text, fontSize: 16, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{v}</Text>
            </View>
          ))}
        </View>
        {period === "6M" && <Text style={{ color: C.text3, fontSize: 12 }}>Une barre par semaine : la moyenne de ses jours.</Text>}
      </Panel>

      {metric.levels && counts && total > 0 && (
        <Panel>
          <PanelTitle icon="chart.bar">{`Répartition · ${metric.label}`}</PanelTitle>
          <View style={{ flexDirection: "row", height: 10, borderRadius: 5, overflow: "hidden", gap: 2 }}>
            {metric.levels.list.map((l) =>
              counts[l.key] ? <View key={l.key} style={{ flex: counts[l.key], backgroundColor: l.color }} /> : null,
            )}
          </View>
          {metric.levels.list.map((l) => {
            const n = counts[l.key] ?? 0;
            return (
              <View key={l.key} style={{ flexDirection: "row", alignItems: "center", gap: S.sm }}>
                <View style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: l.color }} />
                <Text style={{ color: C.text, fontSize: 14, flex: 1 }}>{l.label}</Text>
                <Text style={{ color: C.text3, fontSize: 12, fontVariant: ["tabular-nums"], marginRight: S.sm }}>
                  {`${Math.round((n / total) * 100)} %`}
                </Text>
                <Text style={{ color: C.text, fontSize: 15, fontWeight: "700", fontVariant: ["tabular-nums"], minWidth: 36, textAlign: "right" }}>
                  {`${n} j`}
                </Text>
              </View>
            );
          })}
        </Panel>
      )}
    </Screen>
  );
}

function summary(metric: TrendMetric, avg: number | null, prev: number | null, period: TrendPeriod, offset: number): string {
  const when = offset === 0 ? PERIOD_WORD[period] : "sur cette période";
  if (avg === null) return `Pas encore de mesure ${when}.`;
  const head = `${metric.subject} ${when} : ${metric.format(avg)}`;
  if (prev === null) return `${head}.`;
  const diff = avg - prev;
  const before = offset === 0 ? PREVIOUS_WORD[period] : "la période d'avant";
  return Math.abs(diff) < Math.abs(prev) * 0.02
    ? `${head}, comme ${before}.`
    : `${head}, ${diff > 0 ? "en hausse" : "en baisse"} par rapport à ${before} (${metric.format(prev)}).`;
}
