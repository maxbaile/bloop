import { Stack, useLocalSearchParams } from "expo-router";
import type { ReactNode } from "react";
import { Alert, Pressable, Text, useWindowDimensions, View } from "react-native";

import { WeekBars } from "@/components/charts";
import {
  caps,
  DayHeader,
  daySentence,
  DOWN,
  Insight,
  MetricPanel,
  type MetricRow,
  Panel,
  PanelTitle,
  Trend,
  UP,
} from "@/components/panel";
import { ScoreRing } from "@/components/score-ring";
import { HatchBar, NightHrChart, RegularityChart, WakeBands, WeekLines } from "@/components/sleep-charts";
import { STRESS_COLOR, STRESS_LABEL } from "@/components/stress";
import { StressDayChart } from "@/components/stress-chart";
import { Screen } from "@/components/ui";
import { useDay } from "@/hooks/use-day";
import { useSleepView } from "@/hooks/use-sleep-view";
import {
  eveningMinutes,
  levelOf,
  SLEEP_LEVEL_LABEL,
  SLEEP_LEVELS,
  sleepInsight,
  type SleepLevel,
  THRESHOLDS,
  wakeSpans,
} from "@/lib/analytics/sleep-view";
import { median } from "@/lib/analytics/stats";
import { stressLevel, type StressLevel } from "@/lib/analytics/stress";
import { hhmm, todayKey, weekdayLetter, weekdayName } from "@/lib/dates";
import { C, S } from "@/theme";

const LEVEL_COLOR: Record<SleepLevel, string> = { low: DOWN, ok: "#9AA0A4", optimal: UP };
const NEED_COLOR = "#2FD9A3";
const HOURS_COLOR = "#8FA9BF";

const STAGES = [
  { key: "awake", label: "Éveil", color: C.wake },
  { key: "light", label: "Léger", color: C.light },
  { key: "deep", label: "Profond", color: C.deep },
  { key: "rem", label: "Paradoxal", color: C.rem },
] as const;

const pct = (v: number | null | undefined) => (v != null ? `${Math.round(v)} %` : null);

export default function SleepScreen() {
  const params = useLocalSearchParams<{ day?: string }>();
  const day = params.day ?? todayKey();
  const { data } = useDay(day, true);
  const view = useSleepView(day);
  const { width } = useWindowDimensions();
  const contentW = width - S.lg * 2;
  const innerW = contentW - S.lg * 2;
  const m = data?.metrics ?? null;
  const s = view?.night ?? null;
  const f = view?.facts ?? null;
  const u = view?.usual;
  const perf = m?.sleepPerformance ?? null;
  const level = perf !== null ? levelOf(perf, THRESHOLDS.performance) : null;

  const factors = [
    {
      icon: "moon.zzz",
      label: "Heures vs besoins",
      v: perf,
      level: perf !== null ? levelOf(perf, THRESHOLDS.hours) : null,
      better: "dormir plus longtemps",
      trend: "sleepPerformance",
    },
    {
      icon: "clock.arrow.circlepath",
      label: "Régularité du sommeil",
      v: f?.consistency ?? null,
      level: f?.consistency != null ? levelOf(f.consistency, THRESHOLDS.consistency) : null,
      better: "une meilleure régularité du sommeil",
    },
    {
      icon: "bed.double",
      label: "Efficacité du sommeil",
      v: f?.efficiency ?? null,
      level: f ? levelOf(f.efficiency, THRESHOLDS.efficiency) : null,
      better: "une meilleure efficacité du sommeil",
    },
    {
      icon: "waveform.path",
      label: "Stress élevé pendant le sommeil",
      v: f?.highStress ?? null,
      level: f?.highStress != null ? levelOf(f.highStress, THRESHOLDS.highStress, true) : null,
      better: "moins de stress pendant la nuit",
    },
  ] as const;
  const rows: MetricRow[] = factors.map((x) => ({
    icon: x.icon,
    label: x.label,
    value: pct(x.v),
    before: <LevelBars level={x.level} />,
    trend: "trend" in x ? x.trend : undefined,
  }));

  return (
    <Screen glow="#28313A">
      <Stack.Screen options={{ headerShown: false }} />
      <DayHeader day={day} info={["La performance sommeil", SLEEP_INFO]} />

      <ScoreRing
        progress={perf !== null ? perf / 100 : null}
        value={perf !== null ? String(perf) : "—"}
        unit="%"
        label="Performance sommeil"
        color={C.sleep}
        width={contentW}
        footer={level && <RingLevel level={level} />}
      />

      <MetricPanel
        rows={rows}
        day={day}
        footer={SLEEP_LEVELS.map((l) => (
          <View key={l} style={{ flexDirection: "row", alignItems: "center", gap: 6, marginRight: S.md }}>
            <View style={{ width: 9, height: 3, borderRadius: 1.5, backgroundColor: LEVEL_COLOR[l] }} />
            <Text style={{ color: C.text3, fontSize: 12 }}>{SLEEP_LEVEL_LABEL[l]}</Text>
          </View>
        ))}
      />

      {level && <Insight>{sleepInsight(level, factors.map((x) => ({ level: x.level, better: x.better })))}</Insight>}

      <View style={{ marginTop: S.lg, gap: 2 }}>
        <Text style={{ color: C.text, fontSize: 24, fontWeight: "600" }}>Dernière nuit</Text>
        <Text style={{ color: C.text3, fontSize: 14 }}>
          <Text style={{ color: C.text }}>{daySentence(day)}</Text>
          {" vs. 30 nuits précédentes"}
        </Text>
      </View>

      {!s || !f ? (
        <Panel>
          <Text style={{ color: C.text2, fontSize: 14, lineHeight: 20 }}>
            Pas de sommeil détecté. Garde ton bracelet la nuit : le sommeil est détecté automatiquement au réveil.
          </Text>
        </Panel>
      ) : (
        <View style={{ gap: S.md }}>
          <Panel>
            <Headline
              title="Heures de sommeil"
              value={hhmm(f.asleep)}
              trend={<Trend now={f.asleep} usual={u?.asleep} tol={10} />}
              usual={u?.asleep != null ? hhmm(u.asleep) : null}
              info="Le temps passé endormi, siestes non comprises. En dessous : ta moyenne des 30 nuits précédentes."
            />
            {data && <NightHrChart samples={data.hr} start={s.start} end={s.end} width={innerW} />}
            <Divider />
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <View style={{ width: 12, height: 14, borderWidth: 1, borderStyle: "dashed", borderColor: C.text2, backgroundColor: "rgba(255,255,255,0.1)", marginRight: S.sm }} />
              <Text style={[caps(10), { color: C.text2, flex: 1 }]}>Plage habituelle</Text>
              <Text style={[caps(10), { color: C.text2 }]}>Durée </Text>
              <Text style={{ color: C.text, fontSize: 16, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{hhmm(s.inBed)}</Text>
            </View>
            {STAGES.map((st) => {
              const r = view?.stageRange[st.key];
              return (
                <View key={st.key} style={{ gap: 4 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: S.sm }}>
                    <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: C.text }} />
                    <Text style={[caps(11), { color: C.text }]}>{st.label}</Text>
                    <Text style={{ color: st.key === "awake" ? C.text2 : st.color, fontSize: 12, fontWeight: "600", flex: 1 }}>
                      {`${Math.round((s[st.key] / s.inBed) * 100)} %`}
                    </Text>
                    <Text style={{ color: C.text, fontSize: 17, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{hhmm(s[st.key])}</Text>
                  </View>
                  <HatchBar
                    value={s[st.key] / s.inBed}
                    color={st.color}
                    width={innerW}
                    range={r ? [r[0] / s.inBed, r[1] / s.inBed] : null}
                  />
                </View>
              );
            })}
            <Divider />
            <View style={{ flexDirection: "row", alignItems: "center", gap: S.sm }}>
              <View style={{ width: 14, height: 14, borderRadius: 2, overflow: "hidden", flexDirection: "row" }}>
                <View style={{ flex: 1, backgroundColor: C.deep }} />
                <View style={{ flex: 1, backgroundColor: C.rem }} />
              </View>
              <Text style={[caps(11), { color: C.text, flex: 1 }]}>Sommeil réparateur</Text>
              <View style={{ alignItems: "flex-end" }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <Text style={{ color: C.text, fontSize: 20, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{hhmm(f.restorative)}</Text>
                  <Trend now={f.restorative} usual={u?.restorative} tol={5} />
                </View>
                {u?.restorative != null && <Text style={{ color: C.text3, fontSize: 12, fontWeight: "600" }}>{hhmm(u.restorative)}</Text>}
              </View>
            </View>
            <Text style={{ color: C.text3, fontSize: 12, lineHeight: 17 }}>
              Profond et paradoxal. Phases estimées à partir des mouvements, de la FC et de la VFC (sans EEG) : à lire comme une tendance.
            </Text>
          </Panel>

          {view?.need && m?.sleepNeed != null && (
            <Panel>
              <NeedBars asleep={f.asleep} need={m.sleepNeed} width={innerW} />
              <View style={{ backgroundColor: "rgba(0,0,0,0.3)", borderRadius: 8, padding: S.md, gap: S.sm }}>
                {[
                  ["Besoin de base", hhmm(view.need.base), "#6B7176"],
                  ["Effort récent", `+${hhmm(view.need.strain)}`, C.strain],
                  ["Dette de sommeil", `+${hhmm(view.need.debt)}`, "#E6E8EA"],
                ].map(([l, v, c]) => (
                  <View key={l} style={{ flexDirection: "row", alignItems: "center", gap: S.sm }}>
                    <View style={{ width: 12, height: 12, borderRadius: 2, backgroundColor: c }} />
                    <Text style={{ color: C.text, fontSize: 14, flex: 1 }}>{l}</Text>
                    <Text style={{ color: C.text, fontSize: 14, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{v}</Text>
                  </View>
                ))}
              </View>
            </Panel>
          )}

          <Panel>
            <Headline
              title="Régularité du sommeil"
              value={pct(f.consistency) ?? "—"}
              trend={<Trend now={f.consistency} usual={u?.consistency} tol={3} />}
              usual={pct(u?.consistency)}
              info="À quel point tes heures de coucher et de lever se ressemblent sur les 4 dernières nuits."
              right={
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-end" }}>
                  <View style={{ width: 16, borderTopWidth: 1.5, borderStyle: "dashed", borderColor: C.text2 }} />
                  <Text style={{ color: C.text2, fontSize: 12 }}>Heures idéales</Text>
                </View>
              }
            />
            {view && view.week.length > 0 && (
              <RegularityChart
                nights={view.week.map((n) => ({ bed: eveningMinutes(n.start), wake: eveningMinutes(n.end) }))}
                ideal={
                  view.week.length >= 2
                    ? {
                        bed: median(view.week.map((n) => eveningMinutes(n.start)))!,
                        wake: median(view.week.map((n) => eveningMinutes(n.end)))!,
                      }
                    : null
                }
                labels={view.week.map((n) => shortDay(n.day))}
                width={innerW}
              />
            )}
          </Panel>

          <Panel>
            <Headline
              title="Efficacité du sommeil"
              value={`${f.efficiency} %`}
              trend={<Trend now={f.efficiency} usual={u?.efficiency} tol={2} />}
              usual={pct(u?.efficiency)}
              info="La part du temps au lit passée endormi."
            />
            <View style={{ gap: S.sm }}>
              <Split left="Endormi" right={hhmm(s.asleep)} />
              <WakeBands spans={wakeSpans(s.stages)} start={s.start} end={s.end} width={innerW} />
              <Split left="Éveillé" right={hhmm(s.awake)} />
            </View>
            <Divider />
            <View style={{ flexDirection: "row", alignItems: "center", gap: S.sm }}>
              <View style={{ width: 12, height: 12, borderRadius: 2, backgroundColor: C.wake }} />
              <Text style={[caps(11), { color: C.text, flex: 1 }]}>Réveils</Text>
              <Text style={{ color: C.text, fontSize: 18, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{s.disturbances}</Text>
              <Trend now={s.disturbances} usual={u?.disturbances} good="down" tol={1} />
            </View>
          </Panel>

          {view?.stress && (
            <Panel>
              <Headline
                title="Stress pendant le sommeil"
                value={pct(f.highStress) ?? "—"}
                trend={<Trend now={f.highStress} usual={u?.highStress} good="down" tol={2} />}
                usual={pct(u?.highStress)}
                info="La part de la nuit en stress élevé (au-dessus de 2 sur 3)."
              />
              <StressDayChart
                points={view.stress.points}
                bands={[{ kind: "sleep", start: s.start, end: s.end }]}
                from={view.stress.from}
                to={view.stress.to}
                width={innerW}
                hourTicks
              />
              <NightLevels points={view.stress.points} start={s.start} end={s.end} />
            </Panel>
          )}
        </View>
      )}

      {data && (
        <View style={{ gap: S.md, marginTop: S.sm }}>
          <Panel>
            <PanelTitle trend="sleepHours" day={day}>
              Heures vs besoin (heures)
            </PanelTitle>
            <View style={{ flexDirection: "row", justifyContent: "center", gap: S.lg }}>
              {[
                ["Heures de sommeil", HOURS_COLOR],
                ["Besoin de sommeil", NEED_COLOR],
              ].map(([l, c]) => (
                <View key={l} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <View style={{ width: 9, height: 9, borderRadius: 5, borderWidth: 1.6, borderColor: c }} />
                  <Text style={[caps(9), { color: C.text }]}>{l}</Text>
                </View>
              ))}
            </View>
            <WeekLines
              series={[
                { values: data.week.map((d) => d?.sleepNeed ?? null), color: NEED_COLOR },
                { values: data.week.map((d) => d?.sleepMinutes ?? null), color: HOURS_COLOR },
              ]}
              labels={data.weekKeys.map(shortDay)}
              format={hhmm}
              width={innerW}
            />
          </Panel>
          <Panel>
            <PanelTitle trend="sleepPerformance" day={day}>
              Heures vs besoin (%)
            </PanelTitle>
            <WeekBars
              width={innerW}
              values={data.week.map((d) => d?.sleepPerformance ?? null)}
              labels={data.weekKeys.map(weekdayLetter)}
              colors={C.sleep}
              max={100}
              format={(v) => `${Math.round(v)} %`}
              highlight={6}
            />
          </Panel>
        </View>
      )}
    </Screen>
  );
}

const shortDay = (key: string) => {
  const w = weekdayName(key);
  return `${w.charAt(0).toUpperCase()}${w.slice(1, 3)}. ${Number(key.slice(8))}`;
};

function Divider() {
  return <View style={{ height: 1, backgroundColor: "rgba(255,255,255,0.07)" }} />;
}

/** Card heading as WHOOP: title and "i", the value with its arrow, the usual value under it. */
function Headline({
  title,
  value,
  trend,
  usual,
  info,
  right,
}: {
  title: string;
  value: string;
  trend: ReactNode;
  usual: string | null;
  info: string;
  right?: ReactNode;
}) {
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Text style={[caps(11), { color: C.text, flex: 1 }]}>{title}</Text>
        <Pressable
          onPress={() => Alert.alert(title, info)}
          hitSlop={10}
          accessibilityLabel={`${title} : explication`}
          style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 1, borderColor: C.text3, alignItems: "center", justifyContent: "center" }}
        >
          <Text style={{ color: C.text3, fontSize: 11, fontWeight: "700" }}>i</Text>
        </Pressable>
      </View>
      <View style={{ flexDirection: "row", alignItems: "flex-end" }}>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Text style={{ color: C.text, fontSize: 30, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{value}</Text>
            {trend}
          </View>
          {usual && <Text style={{ color: C.text3, fontSize: 13, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{usual}</Text>}
        </View>
        {right}
      </View>
    </View>
  );
}

function Split({ left, right }: { left: string; right: string }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
      <Text style={[caps(10), { color: C.text2 }]}>{left}</Text>
      <Text style={{ color: C.text, fontSize: 16, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{right}</Text>
    </View>
  );
}

/** Hours asleep against the need: two bars on one scale, the need marked where sleep stopped. */
function NeedBars({ asleep, need, width }: { asleep: number; need: number; width: number }) {
  const top = Math.max(asleep, need);
  return (
    <View style={{ gap: S.sm }}>
      <Split left="Heures de sommeil" right={hhmm(asleep)} />
      <View style={{ height: 14, width: (asleep / top) * width, borderRadius: 3, backgroundColor: HOURS_COLOR }} />
      <View style={{ height: 14, width, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.08)", marginTop: S.xs }}>
        <View style={{ height: 14, width: (need / top) * width, borderRadius: 3, backgroundColor: "#C9CDD0" }} />
        <View
          style={{
            position: "absolute",
            left: Math.min(width - 3, (asleep / top) * width) - 1.5,
            top: -2,
            width: 3,
            height: 18,
            borderRadius: 1.5,
            backgroundColor: C.strain,
          }}
        />
      </View>
      <Split left="Besoin de sommeil" right={hhmm(need)} />
    </View>
  );
}

/** Time in low / medium / high stress during the sleep itself. */
function NightLevels({ points, start, end }: { points: { ts: number; v: number | null }[]; start: number; end: number }) {
  const min: Record<StressLevel, number> = { low: 0, medium: 0, high: 0 };
  for (const p of points) {
    if (p.v === null || p.ts + 150 < start || p.ts + 150 >= end) continue;
    min[stressLevel(p.v)] += 5;
  }
  const total = min.low + min.medium + min.high;
  return (
    <View style={{ flexDirection: "row" }}>
      {(["low", "medium", "high"] as const).map((l) => (
        <View key={l} style={{ flex: 1, gap: 4 }}>
          <Text style={{ color: C.text, fontSize: 17, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{hhmm(min[l])}</Text>
          <Text style={{ color: C.text3, fontSize: 11 }}>{total ? `${Math.round((min[l] / total) * 100)} %` : "—"}</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <View style={{ width: 8, height: 8, backgroundColor: STRESS_COLOR[l] }} />
            <Text style={[caps(9), { color: C.text3 }]}>{STRESS_LABEL[l]}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

/** Three short dashes, the one of the level lit in its colour. */
function LevelBars({ level }: { level: SleepLevel | null }) {
  return (
    <View style={{ flexDirection: "row", gap: 3 }}>
      {SLEEP_LEVELS.map((l) => (
        <View
          key={l}
          style={{ width: 13, height: 3, borderRadius: 1.5, backgroundColor: l === level ? LEVEL_COLOR[l] : "rgba(255,255,255,0.1)" }}
        />
      ))}
    </View>
  );
}

/** Under the ring's label: the night's level among the three, in greys. */
function RingLevel({ level }: { level: SleepLevel }) {
  return (
    <View style={{ flexDirection: "row", gap: 3, marginTop: S.md }}>
      {SLEEP_LEVELS.map((l) => (
        <View key={l} style={{ width: 16, height: 3, borderRadius: 1.5, backgroundColor: l === level ? "#9AA0A4" : "#3A4045" }} />
      ))}
    </View>
  );
}

const SLEEP_INFO =
  "La performance sommeil compare le temps passé endormi à ton besoin de la nuit (base personnelle, plus l'effort de la veille et la dette de sommeil). Optimal à partir de 85 %, suffisant de 70 à 84 %.\n\nRégularité : écart de tes heures de coucher et de lever sur les 4 dernières nuits. Efficacité : part du temps au lit passée endormi. Stress élevé : part de la nuit au-dessus de 2 sur 3.";
