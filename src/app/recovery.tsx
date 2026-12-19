import { Stack, useLocalSearchParams } from "expo-router";
import { Text, useWindowDimensions, View } from "react-native";

import { WeekBars } from "@/components/charts";
import { DayHeader, daySentence, Insight, MetricPanel, type MetricRow, Panel, PanelTitle, Trend, VsUsual } from "@/components/panel";
import { ScoreRing } from "@/components/score-ring";
import { Screen } from "@/components/ui";
import { useDay } from "@/hooks/use-day";
import { useUsual } from "@/hooks/use-usual";
import { recoveryBand } from "@/lib/analytics/recovery";
import { deviation, recoveryInsight } from "@/lib/analytics/recovery-view";
import { hm, todayKey, weekdayLetter } from "@/lib/dates";
import { C, recoveryColor, S } from "@/theme";

export default function RecoveryScreen() {
  const params = useLocalSearchParams<{ day?: string }>();
  const day = params.day ?? todayKey();
  const { data } = useDay(day);
  const usual = useUsual(day);
  const { width } = useWindowDimensions();
  const contentW = width - S.lg * 2;
  const m = data?.metrics ?? null;
  const rec = m?.recovery ?? null;
  const resp = m?.respRate ?? null;

  // Within these of the 30-day mean counts as usual (grey dot).
  const tol = {
    hrv: (usual?.hrv ?? 0) * 0.05,
    restingHr: 1,
    respRate: 0.3,
    sleepPerformance: 3,
  };
  const contribs = [
    {
      icon: "waveform.path.ecg",
      label: "Variabilité de la fréquence cardiaque",
      name: "ta VFC",
      now: m?.hrv ?? null,
      usual: usual?.hrv,
      tol: tol.hrv,
      good: "up",
      value: m?.hrv != null ? String(m.hrv) : null,
      trend: "hrv",
    },
    {
      icon: "heart",
      label: "Fréquence cardiaque au repos",
      name: "ta FCR",
      now: m?.restingHr ?? null,
      usual: usual?.restingHr,
      tol: tol.restingHr,
      good: "down",
      value: m?.restingHr != null ? String(m.restingHr) : null,
      trend: "restingHr",
    },
    {
      icon: "lungs",
      label: "Fréquence respiratoire",
      name: "ta fréquence respiratoire",
      now: resp,
      usual: usual?.respRate,
      tol: tol.respRate,
      good: null,
      value: resp !== null ? resp.toFixed(1).replace(".", ",") : null,
      trend: "respRate",
    },
    {
      icon: "moon.zzz",
      label: "Performance sommeil",
      name: "ta performance de sommeil",
      now: m?.sleepPerformance ?? null,
      usual: usual?.sleepPerformance,
      tol: tol.sleepPerformance,
      good: "up",
      value: m?.sleepPerformance != null ? `${m.sleepPerformance} %` : null,
      trend: "sleepPerformance",
    },
  ] as const;
  const rows: MetricRow[] = contribs.map((c) => ({
    icon: c.icon,
    label: c.label,
    value: c.value,
    trend: c.trend,
    after: <Trend now={c.now} usual={c.usual} good={c.good} tol={c.tol} />,
  }));

  const insight =
    rec !== null
      ? recoveryInsight(
          contribs.map((c) => ({ name: c.name, dev: deviation(c.now, c.usual, c.tol), good: c.good })),
          recoveryBand(rec),
        )
      : m?.baselineStatus === "calibrating"
        ? `Calibrage : ${Math.min(m.nightsOfData, 4)}/4 nuits. La Recovery compare chaque nuit à ta propre base.`
        : "Porte ton bracelet cette nuit : la Recovery est calculée au réveil.";

  return (
    <Screen glow="#28313A">
      <Stack.Screen options={{ headerShown: false }} />
      <DayHeader day={day} info={["La Recovery", RECOVERY_INFO]} />

      <ScoreRing
        progress={rec !== null ? rec / 100 : null}
        value={rec !== null ? String(rec) : "—"}
        unit="%"
        label="Recovery"
        color={recoveryColor(rec)}
        width={contentW}
      />

      <MetricPanel rows={rows} day={day} footer={<VsUsual day={daySentence(day)} />} />

      <Insight>{insight}</Insight>

      <View style={{ gap: S.md, marginTop: S.sm }}>
        <Panel>
          <PanelTitle icon="calendar" trend="recovery" day={day}>
            7 derniers jours
          </PanelTitle>
          {data && (
            <WeekBars
              width={contentW - S.lg * 2}
              values={data.week.map((d) => d?.recovery ?? null)}
              labels={data.weekKeys.map(weekdayLetter)}
              colors={data.week.map((d) => recoveryColor(d?.recovery ?? null))}
              max={100}
              format={(v) => `${Math.round(v)} %`}
              highlight={6}
            />
          )}
        </Panel>

        <Panel>
          <PanelTitle icon="info.circle">{"Comment c'est calculé"}</PanelTitle>
          <Text style={{ color: C.text2, fontSize: 13, lineHeight: 18 }}>{RECOVERY_INFO}</Text>
          {m?.sleepMinutes != null && (
            <Text style={{ color: C.text3, fontSize: 12 }}>{`Basé sur ${hm(m.sleepMinutes)} de sommeil.`}</Text>
          )}
        </Panel>
      </View>
    </Screen>
  );
}

const RECOVERY_INFO =
  "La VFC pèse le plus (60 %), puis la FC au repos (20 %) et le sommeil (15 %), chacune comparée à ta moyenne personnelle. La fréquence respiratoire est donnée pour information : un écart inhabituel peut annoncer une maladie. Estimation, pas un avis médical.";
