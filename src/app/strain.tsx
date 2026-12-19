import { Stack, useLocalSearchParams } from "expo-router";
import { Pressable, Text, useWindowDimensions, View } from "react-native";

import { WeekBars } from "@/components/charts";
import { HrDayChart } from "@/components/hr-day-chart";
import {
  caps,
  DayHeader,
  daySentence,
  Insight,
  MetricPanel,
  type MetricRow,
  openActivity,
  Panel,
  PanelTitle,
  Trend,
  VsUsual,
} from "@/components/panel";
import { ScoreRing } from "@/components/score-ring";
import { Icon, Screen } from "@/components/ui";
import { useDay } from "@/hooks/use-day";
import { useUsual } from "@/hooks/use-usual";
import { answerName, unconfirmed, workoutName } from "@/lib/analytics/activity-view";
import { strainTarget } from "@/lib/analytics/recovery";
import { strainInsight, zoneGroups } from "@/lib/analytics/strain-view";
import { clock, dayBounds, hhmm, todayKey, weekdayLetter } from "@/lib/dates";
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
  const usual = useUsual(day);
  const { width } = useWindowDimensions();
  const contentW = width - S.lg * 2;
  const m = data?.metrics ?? null;
  const strain = m?.strain ?? null;
  const target = strainTarget(m?.recovery ?? null);
  const [from, to] = dayBounds(day);
  const z = zoneGroups(m?.zones ?? []);
  const rows: MetricRow[] = [
    { icon: "heart", label: "Zones de fréquence cardiaque 1 à 3", value: m ? hhmm(z.low / 60) : null, after: <Trend now={m ? z.low : null} usual={usual?.zLow} /> },
    { icon: "heart", label: "Zones de fréquence cardiaque 4 et 5", value: m ? hhmm(z.high / 60) : null, after: <Trend now={m ? z.high : null} usual={usual?.zHigh} /> },
    {
      icon: "flame",
      label: "Calories",
      value: m?.calories != null ? m.calories.toLocaleString("fr-FR") : null,
      after: <Trend now={m?.calories ?? null} usual={usual?.calories} />,
      trend: "calories",
    },
    { icon: "bolt.heart", label: "FC max", value: m?.maxHr != null ? `${m.maxHr} bpm` : null, after: <Trend now={m?.maxHr ?? null} usual={usual?.maxHr} /> },
  ];

  return (
    <Screen glow="#28313A">
      <Stack.Screen options={{ headerShown: false }} />
      <DayHeader day={day} info={["Le Strain", STRAIN_INFO]} />

      <ScoreRing
        progress={strain !== null ? strain / 21 : null}
        value={strain !== null ? strain.toFixed(1).replace(".", ",") : "—"}
        label="Strain du jour"
        color={C.strain}
        band={target ? [target[0] / 21, target[1] / 21] : null}
        width={contentW}
      />

      <MetricPanel rows={rows} day={day} footer={<VsUsual day={daySentence(day)} />} />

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
              <Pressable
                key={w.start}
                onPress={() => openActivity(w)}
                accessibilityRole="button"
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: S.md,
                  paddingVertical: S.md,
                  borderTopWidth: i ? 1 : 0,
                  borderTopColor: "rgba(255,255,255,0.06)",
                  marginTop: i ? 0 : S.sm,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <View style={{ width: 48, height: 40, borderRadius: 6, backgroundColor: C.strain, alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ color: C.text, fontSize: 17, fontWeight: "800", fontVariant: ["tabular-nums"] }}>
                    {w.strain.toFixed(1).replace(".", ",")}
                  </Text>
                </View>
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={[caps(11), { color: C.text }]}>
                    {workoutName(w)}
                    {unconfirmed(w) ? <Text style={{ color: C.text2 }}>{" · À confirmer"}</Text> : null}
                  </Text>
                  <Text style={{ color: C.text2, fontSize: 12, fontVariant: ["tabular-nums"] }}>
                    {`${hhmm((w.end - w.start - (w.paused ?? 0)) / 60)} · moy. ${w.avgHr} bpm · ${w.calories} kcal`}
                  </Text>
                </View>
                <Text style={{ color: C.text2, fontSize: 12, fontVariant: ["tabular-nums"] }}>
                  {`${clock(w.start)}\n${clock(w.end)}`}
                </Text>
                <Icon name="chevron.right" size={11} color={C.text3} />
              </Pressable>
            ))}
          </Panel>
        )}

        {(data?.dismissed.length ?? 0) > 0 && (
          <Panel style={{ gap: 0 }}>
            <PanelTitle icon="xmark.circle">Pas des activités</PanelTitle>
            {data!.dismissed.map((w, i) => (
              <Pressable
                key={w.start}
                onPress={() => openActivity(w)}
                accessibilityRole="button"
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: S.md,
                  paddingVertical: S.md,
                  borderTopWidth: i ? 1 : 0,
                  borderTopColor: "rgba(255,255,255,0.06)",
                  marginTop: i ? 0 : S.sm,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={[caps(11), { color: C.text2 }]}>
                    {answerName({ kind: "not", type: w.dismissed! })}
                    {w.labelled === "auto" ? <Text style={{ color: C.text3 }}>{" · Classée automatiquement"}</Text> : null}
                  </Text>
                  <Text style={{ color: C.text3, fontSize: 12, fontVariant: ["tabular-nums"] }}>
                    {`${clock(w.start)} – ${clock(w.end)} · ${w.dismissed === "drive" ? "écartée du Strain" : "comptée dans la journée"}`}
                  </Text>
                </View>
                <Icon name="chevron.right" size={11} color={C.text3} />
              </Pressable>
            ))}
          </Panel>
        )}

        <Panel>
          <PanelTitle icon="heart">Temps par zone</PanelTitle>
          <ZoneBars zones={m?.zones ?? []} />
        </Panel>

        <Panel>
          <PanelTitle icon="calendar" trend="strain" day={day}>
            7 derniers jours
          </PanelTitle>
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
