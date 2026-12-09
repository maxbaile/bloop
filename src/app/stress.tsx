import { LinearGradient } from "expo-linear-gradient";
import { router, Stack, useLocalSearchParams } from "expo-router";
import type { SFSymbol } from "expo-symbols";
import { Alert, Pressable, Text, useWindowDimensions, View } from "react-native";

import { STRESS_COLOR, STRESS_LABEL } from "@/components/stress";
import { StressDayChart } from "@/components/stress-chart";
import { StressoMeter } from "@/components/stressometer";
import { Icon, Screen } from "@/components/ui";
import { useLiveStress } from "@/hooks/use-live-stress";
import { useStressView } from "@/hooks/use-stress-view";
import type { StressLevel } from "@/lib/analytics/stress";
import { change, type LevelMinutes, type Summary } from "@/lib/analytics/stress-view";
import { addDays, clock, dayLabel, dayTitle, hhmm, todayKey } from "@/lib/dates";
import { C, S } from "@/theme";

const LEVELS: StressLevel[] = ["low", "medium", "high"];
const CARD = "#171C20";
const CHIP = "#262C31";

const CARDS = [
  {
    key: "total",
    title: "Journée totale",
    icon: "gauge.with.dots.needle.33percent",
    text: "Le stress de toute la journée, sommeil compris. Les séances sont exclues : l'effort accélère le cœur pour une autre raison.",
  },
  {
    key: "nonActivity",
    title: "Hors activité",
    icon: "figure.stand",
    text: "Le stress en dehors du sommeil et des séances.",
  },
  {
    key: "sleep",
    title: "Sommeil",
    icon: "moon",
    text: "Le stress pendant ton sommeil.",
  },
] as const;

export default function Stress() {
  const params = useLocalSearchParams<{ day?: string }>();
  const today = todayKey();
  const day = params.day ?? today;
  const isToday = day === today;
  const { width } = useWindowDimensions();
  const view = useStressView(day);
  const live = useLiveStress();
  const contentW = width - S.lg * 2;

  // Gauge: the live value, else today's last measured bucket with its time, else a past day's
  // average.
  const last = view ? [...view.points].reverse().find((p) => p.v !== null) : undefined;
  const isLive = isToday && live.value !== null;
  const value = isLive ? live.value : isToday ? (last?.v ?? null) : (view?.stress?.avg ?? null);
  const caption = isLive
    ? `En direct · ${live.hr} bpm`
    : isToday
      ? last
        ? clock(last.ts + 300)
        : live.effort
          ? "Effort en cours : stress en pause"
          : null
      : value !== null
        ? "Moyenne du jour"
        : null;

  const go = (n: number) => router.setParams({ day: addDays(day, n) });

  return (
    <Screen glow="#28313A">
      <Stack.Screen options={{ headerShown: false }} />

      <View style={{ gap: S.md }}>
        <View style={{ flexDirection: "row", alignItems: "center", height: 32 }}>
          <Pressable onPress={() => router.back()} hitSlop={14} style={{ width: 40 }} accessibilityLabel="Fermer">
            <Icon name="xmark" size={18} color={C.text} />
          </Pressable>
          <Text style={[caps(12), { flex: 1, textAlign: "center", color: C.text }]}>Moniteur de stress</Text>
          <View style={{ width: 40 }} />
        </View>
        <View style={{ flexDirection: "row", justifyContent: "center", alignItems: "center", gap: S.lg }}>
          <Pressable onPress={() => go(-1)} hitSlop={14} accessibilityLabel="Jour précédent">
            <Icon name="chevron.left" size={13} color={C.text} />
          </Pressable>
          <Text style={[caps(11), { color: C.text, minWidth: 96, textAlign: "center" }]}>{dayTitle(day)}</Text>
          <Pressable onPress={() => go(1)} hitSlop={14} disabled={isToday} accessibilityLabel="Jour suivant">
            <Icon name="chevron.right" size={13} color={isToday ? C.text3 : C.text} />
          </Pressable>
        </View>
      </View>

      <StressoMeter
        value={value}
        width={contentW}
        caption={caption}
        onInfo={() => Alert.alert("Comment c'est calculé", STRESS_INFO)}
      />

      {view && (
        <StressDayChart
          points={view.points}
          bands={view.bands}
          from={view.from}
          to={view.to}
          width={contentW}
          zoomable={isToday}
        />
      )}

      {view?.summary && <SummaryCard summary={view.summary} isToday={isToday} />}

      {view?.breakdown && (
        <View style={{ gap: S.md, marginTop: S.sm }}>
          {CARDS.map((c) => (
            <BreakdownCard
              key={c.key}
              title={c.title}
              icon={c.icon}
              text={c.text}
              heading={dayLabel(day)}
              vs={view.typical ? view.typicalLabel : null}
              now={view.breakdown![c.key]}
              usual={view.typical?.[c.key] ?? null}
            />
          ))}
        </View>
      )}

      {isToday && (
        <Pressable
          onPress={() => router.push("/breathe")}
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: S.sm, paddingVertical: S.md }}
        >
          <Icon name="wind" size={14} color={C.text2} />
          <Text style={[caps(11), { color: C.text2 }]}>Respiration guidée · 3 min</Text>
        </Pressable>
      )}
    </Screen>
  );
}

/** Small spaced capitals, WHOOP's label style. */
function caps(size: number) {
  return { fontSize: size, fontWeight: "700" as const, letterSpacing: size * 0.12, textTransform: "uppercase" as const };
}

const duration = (min: number) =>
  min >= 60 ? `${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, "0")}` : `${Math.round(min)} minutes`;

function SummaryCard({ summary, isToday }: { summary: Summary; isToday: boolean }) {
  const zone = STRESS_LABEL[summary.level].toLowerCase();
  const high = summary.longestHigh
    ? ` Ta plus longue période de stress élevé a commencé à ${clock(summary.longestHigh.start)} et a duré ${duration(summary.longestHigh.minutes)}.`
    : ` Aucune période de stress élevé ${isToday ? "aujourd'hui" : "ce jour-là"}.`;
  return (
    <LinearGradient
      colors={["#3C5BFF", "#7A5CFF", "#5FB4D9"]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={{ borderRadius: 12, padding: 1 }}
    >
      <View style={{ backgroundColor: "#0B0F12", borderRadius: 11, padding: S.lg }}>
        <Text style={{ color: C.text, fontSize: 14, lineHeight: 20 }}>
          {`Tu as passé ${summary.pct} % de ton temps en stress ${zone}.${high}`}
        </Text>
      </View>
    </LinearGradient>
  );
}

function BreakdownCard({
  title,
  icon,
  text,
  heading,
  vs,
  now,
  usual,
}: {
  title: string;
  icon: SFSymbol;
  text: string;
  heading: string;
  vs: string | null;
  now: LevelMinutes;
  usual: LevelMinutes | null;
}) {
  return (
    <View style={{ backgroundColor: CARD, borderRadius: 6, padding: S.lg, gap: S.md }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: S.sm }}>
        <Icon name={icon} size={14} color={C.text2} />
        <Text style={[caps(11), { color: C.text }]}>{title}</Text>
      </View>
      <Text style={[caps(10), { color: C.text }]}>
        {`${heading} stress`}
        {vs ? <Text style={{ color: C.text3 }}>{` vs. ${vs}`}</Text> : null}
      </Text>

      <View style={{ gap: 5 }}>
        <Bar parts={now} height={10} />
        {usual && <Bar parts={usual} height={5} dim />}
      </View>

      <View style={{ flexDirection: "row" }}>
        {LEVELS.map((l) => {
          const d = usual ? change(now[l], usual[l]) : null;
          return (
            <View key={l} style={{ flex: 1, gap: 6, alignItems: "flex-start" }}>
              <Text style={{ color: C.text, fontSize: 19, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
                {hhmm(now[l])}
              </Text>
              {d !== null && (
                <View style={{ backgroundColor: CHIP, borderRadius: 3, paddingHorizontal: 5, paddingVertical: 2 }}>
                  <Text style={{ color: C.text2, fontSize: 11, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
                    {`${d >= 0 ? "▲" : "▼"} ${Math.abs(d)} %`}
                  </Text>
                </View>
              )}
              <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                <View style={{ width: 8, height: 8, backgroundColor: STRESS_COLOR[l] }} />
                <Text style={[caps(9), { color: C.text3 }]}>{STRESS_LABEL[l]}</Text>
              </View>
            </View>
          );
        })}
      </View>

      <Text style={{ color: C.text2, fontSize: 13, lineHeight: 18 }}>{text}</Text>
    </View>
  );
}

/** Proportions of the three levels side by side, hairline gaps between them. */
function Bar({ parts, height, dim }: { parts: LevelMinutes; height: number; dim?: boolean }) {
  const total = LEVELS.reduce((s, l) => s + parts[l], 0);
  if (total <= 0) return <View style={{ height, backgroundColor: CHIP }} />;
  return (
    <View style={{ flexDirection: "row", height, gap: 2 }}>
      {LEVELS.filter((l) => parts[l] > 0).map((l) => (
        <View key={l} style={{ flex: parts[l] / total, backgroundColor: STRESS_COLOR[l], opacity: dim ? 0.45 : 1 }} />
      ))}
    </View>
  );
}

const STRESS_INFO =
  "De 0 à 3, ta fréquence cardiaque et ta VFC comparées à ta base au repos. Les moments où tu bouges ou fais du sport sont exclus : l'effort accélère le cœur pour une autre raison. Faible sous 1, moyen de 1 à 2, élevé au-delà. La courbe s'interrompt quand le bracelet n'est pas porté.";
