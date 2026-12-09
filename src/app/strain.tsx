import { LinearGradient } from "expo-linear-gradient";
import { router, Stack, useLocalSearchParams } from "expo-router";
import type { SFSymbol } from "expo-symbols";
import { Alert, Pressable, Text, useWindowDimensions, View } from "react-native";

import { WeekBars } from "@/components/charts";
import { HrDayChart } from "@/components/hr-day-chart";
import { caps, DetailHeader, DOWN, InfoButton, Insight, Panel, PanelTitle, Trend, UP } from "@/components/panel";
import { StrainRing } from "@/components/strain-ring";
import { Icon, Screen } from "@/components/ui";
import { useDay } from "@/hooks/use-day";
import { useStrainUsual } from "@/hooks/use-strain-usual";
import { strainTarget } from "@/lib/analytics/recovery";
import { strainInsight, zoneGroups } from "@/lib/analytics/strain-view";
import { addDays, clock, dayBounds, dayTitle, hhmm, todayKey, weekdayLetter } from "@/lib/dates";
import { C, S } from "@/theme";

const ZONES = [
  { label: "Zone 5", range: "90–100 %", color: "#FF5A3C" },
  { label: "Zone 4", range: "80–90 %", color: "#FF9F1C" },
  { label: "Zone 3", range: "70–80 %", color: C.strain },
  { label: "Zone 2", range: "60–70 %", color: "#5FB4E8" },
  { label: "Zone 1", range: "50–60 %", color: "#6F7B85" },
];

export default function StrainScreen() {
  const params = useLocalSearchParams<{ day?: string }>();
  const today = todayKey();
  const day = params.day ?? today;
  const isToday = day === today;
  const { data } = useDay(day, true);
  const usual = useStrainUsual(day);
  const { width } = useWindowDimensions();
  const contentW = width - S.lg * 2;
  const m = data?.metrics ?? null;
  const strain = m?.strain ?? null;
  const target = strainTarget(m?.recovery ?? null);
  const [from, to] = dayBounds(day);
  const z = zoneGroups(m?.zones ?? []);
  const go = (n: number) => router.setParams({ day: addDays(day, n) });

  const rows: { icon: SFSymbol; label: string; value: string | null; now: number | null; usual: number | null }[] = [
    { icon: "heart", label: "Zones de fréquence cardiaque 1 à 3", value: m ? hhmm(z.low / 60) : null, now: m ? z.low : null, usual: usual?.zLow ?? null },
    { icon: "heart", label: "Zones de fréquence cardiaque 4-5", value: m ? hhmm(z.high / 60) : null, now: m ? z.high : null, usual: usual?.zHigh ?? null },
    {
      icon: "flame",
      label: "Calories",
      value: m?.calories != null ? m.calories.toLocaleString("fr-FR") : null,
      now: m?.calories ?? null,
      usual: usual?.calories ?? null,
    },
    { icon: "bolt.heart", label: "FC max", value: m?.maxHr != null ? `${m.maxHr} bpm` : null, now: m?.maxHr ?? null, usual: usual?.maxHr ?? null },
  ];

  return (
    <Screen glow="#28313A">
      <Stack.Screen options={{ headerShown: false }} />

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
        right={<InfoButton onPress={() => Alert.alert("Le Strain", STRAIN_INFO)} />}
      />

      <StrainRing value={strain} target={target} width={contentW} label="Strain du jour" />

      <View>
        <Notch />
        <LinearGradient colors={["#2A2F33", "#1B1F22"]} style={{ borderRadius: 10, paddingHorizontal: S.lg, paddingTop: S.xs, paddingBottom: S.md }}>
          {rows.map((r, i) => (
            <View
              key={r.label}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: S.md,
                minHeight: 58,
                borderBottomWidth: i < rows.length - 1 ? 1 : 0,
                borderBottomColor: "rgba(255,255,255,0.06)",
              }}
            >
              <Icon name={r.icon} size={17} color={C.text2} />
              <Text style={[caps(11), { flex: 1, color: C.text, lineHeight: 15 }]}>{r.label}</Text>
              <Text style={{ color: r.value ? C.text : C.text3, fontSize: 17, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
                {r.value ?? "—"}
              </Text>
              <Trend now={r.now} usual={r.usual} />
            </View>
          ))}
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
            <Text style={{ fontSize: 8 }}>
              <Text style={{ color: UP }}>▲</Text>
              <Text style={{ color: DOWN }}>▼</Text>
            </Text>
            <Text style={{ color: C.text3, fontSize: 12 }}>
              <Text style={{ color: C.text, fontWeight: "600" }}>{isToday ? "Aujourd'hui" : dayTitle(day).charAt(0) + dayTitle(day).slice(1).toLowerCase()}</Text>
              {" par rapport aux 30 derniers jours"}
            </Text>
          </View>
        </LinearGradient>
      </View>

      {strain !== null && <Insight>{strainInsight(strain, target, !isToday)}</Insight>}

      <View style={{ gap: S.md, marginTop: S.sm }}>
        <Panel>
          <PanelTitle icon="waveform.path.ecg">Fréquence cardiaque</PanelTitle>
          {data && (
            <HrDayChart
              samples={data.hr}
              workouts={data.workouts}
              from={from}
              to={to}
              now={isToday && data.hr.length ? data.hr[data.hr.length - 1].ts : null}
              width={contentW - S.lg * 2}
            />
          )}
          <View style={{ flexDirection: "row" }}>
            <Stat value={m?.avgHr != null ? String(m.avgHr) : null} unit="bpm" label="Moyenne" />
            <Stat value={m?.maxHr != null ? String(m.maxHr) : null} unit="bpm" label="Maximum" />
            <Stat value={m?.calories != null ? m.calories.toLocaleString("fr-FR") : null} unit="kcal" label="Calories" />
          </View>
        </Panel>

        {(data?.workouts.length ?? 0) > 0 && (
          <Panel style={{ gap: 0 }}>
            <PanelTitle icon="figure.run">Activités</PanelTitle>
            {data!.workouts.map((w, i) => (
              <View
                key={w.start}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: S.md,
                  paddingVertical: S.md,
                  borderTopWidth: i ? 1 : 0,
                  borderTopColor: "rgba(255,255,255,0.06)",
                  marginTop: i ? 0 : S.sm,
                }}
              >
                <View style={{ width: 48, height: 40, borderRadius: 6, backgroundColor: C.strain, alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ color: C.text, fontSize: 17, fontWeight: "800", fontVariant: ["tabular-nums"] }}>
                    {w.strain.toFixed(1).replace(".", ",")}
                  </Text>
                </View>
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={[caps(11), { color: C.text }]}>Séance</Text>
                  <Text style={{ color: C.text2, fontSize: 12, fontVariant: ["tabular-nums"] }}>
                    {`${hhmm((w.end - w.start) / 60)} · moy. ${w.avgHr} bpm · ${w.calories} kcal`}
                  </Text>
                </View>
                <Text style={{ color: C.text2, fontSize: 12, fontVariant: ["tabular-nums"] }}>
                  {`${clock(w.start)}\n${clock(w.end)}`}
                </Text>
              </View>
            ))}
          </Panel>
        )}

        <Panel>
          <PanelTitle icon="heart">Temps par zone</PanelTitle>
          <ZoneBars zones={m?.zones ?? []} />
        </Panel>

        <Panel>
          <PanelTitle icon="calendar">7 derniers jours</PanelTitle>
          {data && (
            <WeekBars
              width={contentW - S.lg * 2}
              values={data.week.map((d) => d?.strain ?? null)}
              labels={data.weekKeys.map(weekdayLetter)}
              colors={C.strain}
              max={21}
              format={(v) => v.toFixed(1).replace(".", ",")}
              highlight={6}
            />
          )}
        </Panel>
      </View>
    </Screen>
  );
}

/** The little upward point joining the panel to the ring. */
function Notch() {
  return (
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
  );
}

function Stat({ value, unit, label }: { value: string | null; unit: string; label: string }) {
  return (
    <View style={{ flex: 1, gap: 4 }}>
      <Text style={{ color: value ? C.text : C.text3, fontSize: 19, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
        {value ?? "—"}
        {value ? <Text style={{ color: C.text3, fontSize: 12, fontWeight: "500" }}>{` ${unit}`}</Text> : null}
      </Text>
      <Text style={[caps(9), { color: C.text3 }]}>{label}</Text>
    </View>
  );
}

/** Zones 5 → 1, a thin bar each, scaled on the largest. */
function ZoneBars({ zones }: { zones: number[] }) {
  const secs = [4, 3, 2, 1, 0].map((i) => zones[i] ?? 0);
  const top = Math.max(1, ...secs);
  return (
    <View style={{ gap: S.md }}>
      {ZONES.map((zone, i) => (
        <View key={zone.label} style={{ flexDirection: "row", alignItems: "center", gap: S.md }}>
          <View style={{ width: 92 }}>
            <Text style={[caps(10), { color: C.text }]}>{zone.label}</Text>
            <Text style={{ color: C.text3, fontSize: 10, fontVariant: ["tabular-nums"] }}>{zone.range}</Text>
          </View>
          <View style={{ flex: 1, height: 8, backgroundColor: "rgba(255,255,255,0.05)" }}>
            <View style={{ width: `${(secs[i] / top) * 100}%`, height: 8, backgroundColor: zone.color }} />
          </View>
          <Text style={{ width: 44, textAlign: "right", color: C.text, fontSize: 14, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
            {hhmm(secs[i] / 60)}
          </Text>
        </View>
      ))}
    </View>
  );
}

const STRAIN_INFO =
  "Le Strain mesure la charge cardiovasculaire de la journée sur une échelle de 0 à 21, à partir du temps passé à chaque intensité de fréquence cardiaque. L'échelle n'est pas linéaire : plus on monte, plus il faut d'effort pour gagner un point. La partie claire de l'anneau est l'objectif du jour, calé sur ta Recovery du matin.";
