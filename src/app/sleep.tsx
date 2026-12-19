import * as Haptics from "expo-haptics";
import { router, Stack, useLocalSearchParams } from "expo-router";
import type { SFSymbol } from "expo-symbols";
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
  openSleepEditor,
  openTrend,
  Panel,
  PanelButton,
  PanelTitle,
  Trend,
  UP,
} from "@/components/panel";
import { ScoreRing } from "@/components/score-ring";
import { HatchBar, NightHrChart, RegularityChart, WakeBands, WeekLines } from "@/components/sleep-charts";
import { STRESS_COLOR, STRESS_LABEL } from "@/components/stress";
import { StressDayChart } from "@/components/stress-chart";
import { Icon, Screen } from "@/components/ui";
import { useDay } from "@/hooks/use-day";
import { useNow } from "@/hooks/use-now";
import { useSleepView, type Night } from "@/hooks/use-sleep-view";
import { useSleepHabits } from "@/hooks/use-tonight";
import { alarmMode } from "@/lib/alarm";
import { clockMinutes, clockOf, tonight } from "@/lib/analytics/home-view";
import { needTotal } from "@/lib/analytics/sleep-need";
import {
  PERFORMANCE_WEIGHTS,
  SLEEP_GOAL_LABEL,
  SLEEP_GOALS,
  type SleepGoal,
  STAGE_TARGETS,
  stageShare,
} from "@/lib/analytics/sleep-score";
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
import type { NeedParts } from "@/lib/analytics/types";
import { clock, hhmm, shortDay, todayKey, weekdayLetter } from "@/lib/dates";
import { setSleepGoal } from "@/lib/data/repo";
import { useApp } from "@/lib/store";
import { C, S } from "@/theme";

const LEVEL_COLOR: Record<SleepLevel, string> = { low: DOWN, ok: "#9AA0A4", optimal: UP };
const NEED_COLOR = "#2FD9A3";
const HOURS_COLOR = "#8FA9BF";
/** Stage bars run from 0 to this share (%), so the targets read at a useful size. */
const STAGE_SCALE = 60;

const STAGES = [
  { key: "awake", label: "Éveil", color: C.wake, of: "du temps au lit" },
  { key: "light", label: "Léger", color: C.light, of: "du sommeil" },
  { key: "deep", label: "Profond", color: C.deep, of: "du sommeil" },
  { key: "rem", label: "Paradoxal", color: C.rem, of: "du sommeil" },
] as const;

const GOALS: SleepGoal[] = ["peak", "perform", "getby"];

const pct = (v: number | null | undefined) => (v != null ? `${Math.round(v)} %` : null);
const fr1 = (v: number) => v.toFixed(1).replace(".", ",");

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
      label: "Heures vs besoin",
      v: f?.hours ?? null,
      level: f?.hours != null ? levelOf(f.hours, THRESHOLDS.hours) : null,
      better: "dormir plus longtemps",
      trend: "sleepHoursVsNeed",
    },
    {
      icon: "clock.arrow.circlepath",
      label: "Régularité du sommeil",
      v: f?.consistency ?? null,
      level: f?.consistency != null ? levelOf(f.consistency, THRESHOLDS.consistency) : null,
      better: "une meilleure régularité du sommeil",
      trend: "sleepConsistency",
    },
    {
      icon: "bed.double",
      label: "Efficacité du sommeil",
      v: f?.efficiency ?? null,
      level: f ? levelOf(f.efficiency, THRESHOLDS.efficiency) : null,
      better: "une meilleure efficacité du sommeil",
      trend: "sleepEfficiency",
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
      <DayHeader day={day} info={["La performance de sommeil", SLEEP_INFO]} />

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

      <View style={{ marginTop: S.lg, flexDirection: "row", alignItems: "flex-end" }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: C.text, fontSize: 24, fontWeight: "600" }}>Dernière nuit</Text>
          <Text style={{ color: C.text3, fontSize: 14 }}>
            <Text style={{ color: C.text }}>{daySentence(day)}</Text>
            {" vs. 30 nuits précédentes"}
          </Text>
        </View>
        {s && <EditLink onPress={() => openSleepEditor(day, s)} />}
      </View>

      {!s || !f ? (
        <Panel>
          <Text style={{ color: C.text2, fontSize: 14, lineHeight: 20 }}>
            Pas de sommeil détecté. Garde ton bracelet la nuit : le sommeil est détecté automatiquement au réveil. Une nuit
            manquée ? Ajoute-la à la main.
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
              info="Le temps passé endormi pendant la nuit, siestes non comprises. En dessous : ta moyenne des 30 nuits précédentes."
              right={
                <Text style={{ color: C.text2, fontSize: 13, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
                  {`${clock(s.start)} – ${clock(s.end)}`}
                </Text>
              }
            />
            {view?.edit && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Icon name="pencil" size={12} color={C.text3} />
                <Text style={{ color: C.text3, fontSize: 12, flex: 1 }}>
                  {view.edit.detStart !== null && view.edit.detEnd !== null
                    ? `Horaires corrigés à la main (détecté : ${clock(view.edit.detStart)} – ${clock(view.edit.detEnd)})`
                    : "Ajouté à la main"}
                </Text>
              </View>
            )}
            {data && <NightHrChart samples={data.hr} start={s.start} end={s.end} width={innerW} />}
            <Divider />
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <View style={{ width: 12, height: 14, borderWidth: 1, borderStyle: "dashed", borderColor: C.text2, backgroundColor: "rgba(255,255,255,0.1)", marginRight: S.sm }} />
              <Text style={[caps(10), { color: C.text2, flex: 1 }]}>Cible</Text>
              <Text style={[caps(10), { color: C.text2 }]}>Au lit </Text>
              <Text style={{ color: C.text, fontSize: 16, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{hhmm(s.inBed)}</Text>
            </View>
            {STAGES.map((st) => {
              const share = stageShare(s, st.key);
              const [lo, hi] = STAGE_TARGETS[st.key];
              const r = view?.stageRange[st.key];
              return (
                <View key={st.key} style={{ gap: 4 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: S.sm }}>
                    <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: C.text }} />
                    <Text style={[caps(11), { color: C.text }]}>{st.label}</Text>
                    <Text style={{ color: st.key === "awake" ? C.text2 : st.color, fontSize: 12, fontWeight: "600", flex: 1 }}>
                      {`${share} %`}
                    </Text>
                    <Text style={{ color: C.text, fontSize: 17, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{hhmm(s[st.key])}</Text>
                  </View>
                  <HatchBar value={share / STAGE_SCALE} color={st.color} width={innerW} range={[lo / STAGE_SCALE, hi / STAGE_SCALE]} />
                  <Text style={{ color: C.text3, fontSize: 11 }}>
                    {`Cible : ${lo === 0 ? `moins de ${hi}` : `${lo} à ${hi}`} % ${st.of}`}
                    {r ? ` · d'habitude ${hhmm(r[0])} à ${hhmm(r[1])}` : ""}
                  </Text>
                </View>
              );
            })}
            <Divider />
            <View style={{ flexDirection: "row", alignItems: "center", gap: S.sm }}>
              <View style={{ width: 14, height: 14, borderRadius: 2, overflow: "hidden", flexDirection: "row" }}>
                <View style={{ flex: 1, backgroundColor: C.deep }} />
                <View style={{ flex: 1, backgroundColor: C.rem }} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[caps(11), { color: C.text }]}>Sommeil réparateur</Text>
                {f.restorativePct != null && (
                  <Text style={{ color: C.text3, fontSize: 12 }}>{`${f.restorativePct} % du sommeil · cible : 35 à 50 %`}</Text>
                )}
              </View>
              <View style={{ alignItems: "flex-end" }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <Text style={{ color: C.text, fontSize: 20, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{hhmm(f.restorative)}</Text>
                  <Trend now={f.restorative} usual={u?.restorative} tol={5} />
                </View>
                {u?.restorative != null && <Text style={{ color: C.text3, fontSize: 12, fontWeight: "600" }}>{hhmm(u.restorative)}</Text>}
              </View>
            </View>
            <Text style={{ color: C.text3, fontSize: 12, lineHeight: 17 }}>
              Profond et paradoxal. Phases estimées à partir des mouvements et de la FC (sans EEG) : à lire comme une tendance.
            </Text>
          </Panel>

          <Panel>
            <PanelTitle icon="list.bullet">Détails de la nuit</PanelTitle>
            <StatRow icon="hourglass" label="Latence d'endormissement" value={f.latency === null ? "—" : `${Math.round(f.latency)} min`} now={f.latency} usual={u?.latency} good="down" tol={3} />
            <StatRow icon="eye" label="Temps éveillé" value={hhmm(f.awake)} now={f.awake} usual={u?.awake} good="down" tol={5} />
            <StatRow icon="exclamationmark.circle" label="Éveils, même brefs" value={String(s.disturbances)} now={s.disturbances} usual={u?.disturbances} good="down" tol={4} />
            <StatRow
              icon="lungs"
              label="Fréquence respiratoire"
              value={m?.respRate != null ? `${fr1(m.respRate)} /min` : "—"}
              now={m?.respRate ?? null}
              usual={null}
              good={null}
              last
              onPress={() => openTrend("respRate", day)}
            />
            <Text style={{ color: C.text3, fontSize: 12, lineHeight: 17, marginTop: S.sm }}>
              On s’éveille en moyenne une quinzaine de fois par nuit, le plus souvent sans s’en souvenir.
            </Text>
          </Panel>
        </View>
      )}

      {view && view.naps.length > 0 && (
        <Panel>
          <PanelTitle icon="moon.zzz">Siestes</PanelTitle>
          {view.naps.map((n) => (
            <NapRow key={n.start} nap={n} onEdit={() => openSleepEditor(day, n)} />
          ))}
          <Text style={{ color: C.text3, fontSize: 12, lineHeight: 17 }}>
            Une sieste réduit le besoin de sommeil de la nuit suivante ; elle ne compte pas dans la performance de la nuit.
          </Text>
        </Panel>
      )}

      <PanelButton title="Ajouter un sommeil / une sieste" kind="secondary" icon="plus" onPress={() => openSleepEditor(day)} />

      {f && view?.need && m?.sleepNeed != null && (
        <Panel>
          <PanelTitle icon="chart.bar">Besoin de sommeil</PanelTitle>
          <NeedBars asleep={f.asleep} need={m.sleepNeed} width={innerW} />
          <NeedBreakdown parts={view.need} />
        </Panel>
      )}

      {s && f && (
        <View style={{ gap: S.md }}>
          <Panel>
            <Headline
              title="Régularité du sommeil"
              value={pct(f.consistency) ?? "—"}
              trend={<Trend now={f.consistency} usual={u?.consistency} tol={3} />}
              usual={pct(u?.consistency)}
              info="La probabilité d'être dans le même état (endormi ou éveillé) à la même heure sur les 4 derniers jours, siestes comprises. Optimal à partir de 90 %."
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
          </Panel>

          {view?.stress && (
            <Panel>
              <Headline
                title="Stress pendant le sommeil"
                value={pct(f.highStress) ?? "—"}
                trend={<Trend now={f.highStress} usual={u?.highStress} good="down" tol={2} />}
                usual={pct(u?.highStress)}
                info="La part de la nuit en stress élevé (2 sur 3 et plus) : la FC au-dessus de ta FC de repos éveillé et la VFC sous ta référence, mesurées sur la nuit elle-même."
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

      {day === todayKey() && data && <Planner today={data.metrics} naps={view?.naps ?? []} night={s} />}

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
                { values: data.week.map((d) => d?.mainSleep ?? d?.sleepMinutes ?? null), color: HOURS_COLOR },
              ]}
              labels={data.weekKeys.map((k) => shortDay(k))}
              format={hhmm}
              width={innerW}
            />
          </Panel>
          <Panel>
            <PanelTitle trend="sleepPerformance" day={day}>
              Performance sommeil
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
          <Panel style={{ gap: 0 }}>
            <PanelTitle icon="chart.line.uptrend.xyaxis">Tendances (semaine, mois)</PanelTitle>
            {(
              [
                ["sleepPerformance", "Performance sommeil", "moon"],
                ["sleepHoursVsNeed", "Heures vs besoin", "moon.zzz"],
                ["sleepConsistency", "Régularité", "clock.arrow.circlepath"],
                ["sleepEfficiency", "Efficacité", "bed.double"],
                ["restorative", "Sommeil réparateur", "sparkles"],
              ] as const
            ).map(([key, label, icon], i, all) => (
              <Pressable
                key={key}
                onPress={() => openTrend(key, day)}
                accessibilityRole="button"
                accessibilityHint="Ouvre les tendances"
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: S.md,
                  minHeight: 48,
                  opacity: pressed ? 0.6 : 1,
                  borderBottomWidth: i < all.length - 1 ? 1 : 0,
                  borderBottomColor: "rgba(255,255,255,0.06)",
                })}
              >
                <Icon name={icon} size={15} color={C.text2} />
                <Text style={{ color: C.text, fontSize: 15, flex: 1 }}>{label}</Text>
                <Icon name="chevron.right" size={12} color={C.text3} />
              </Pressable>
            ))}
          </Panel>
        </View>
      )}
    </Screen>
  );
}

function Divider() {
  return <View style={{ height: 1, backgroundColor: "rgba(255,255,255,0.07)" }} />;
}

function EditLink({ onPress }: { onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={10} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingBottom: 3 }}>
      <Icon name="pencil" size={13} color={C.sleep} />
      <Text style={[caps(11), { color: C.sleep }]}>Modifier</Text>
    </Pressable>
  );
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

/** One line of the night's details: icon, label, value and its arrow against the usual. */
function StatRow({
  icon,
  label,
  value,
  now,
  usual,
  good,
  tol,
  last,
  onPress,
}: {
  icon: SFSymbol;
  label: string;
  value: string;
  now: number | null;
  usual: number | null | undefined;
  good: "up" | "down" | null;
  tol?: number;
  last?: boolean;
  onPress?: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: S.md,
        minHeight: 40,
        opacity: pressed ? 0.6 : 1,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: "rgba(255,255,255,0.06)",
      })}
    >
      <Icon name={icon} size={15} color={C.text2} />
      <Text style={{ color: C.text, fontSize: 14, flex: 1 }}>{label}</Text>
      <Text style={{ color: C.text, fontSize: 16, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{value}</Text>
      <Trend now={now} usual={usual} good={good} tol={tol} />
      {onPress && <Icon name="chevron.right" size={11} color={C.text3} />}
    </Pressable>
  );
}

function NapRow({ nap, onEdit }: { nap: Night; onEdit: () => void }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: S.md }}>
      <Icon name="moon.zzz.fill" size={15} color={C.sleep} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: C.text, fontSize: 15, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
          {`${clock(nap.start)} – ${clock(nap.end)}`}
        </Text>
        <Text style={{ color: C.text3, fontSize: 12 }}>{`${hhmm(nap.asleep)} endormi${nap.edited ? " · ajoutée ou corrigée à la main" : ""}`}</Text>
      </View>
      <EditLink onPress={onEdit} />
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

/** The need by source, as WHOOP: baseline + strain + debt − naps = need. */
function NeedBreakdown({ parts }: { parts: NeedParts }) {
  const lines: [string, string, string][] = [
    [parts.learned ? "Besoin de base (appris)" : "Besoin de base (profil)", hhmm(parts.base), "#6B7176"],
    ["Effort de la veille", `+${hhmm(parts.strain)}`, C.strain],
    ["Dette de sommeil", `+${hhmm(parts.debt)}`, "#E6E8EA"],
    ["Siestes", `−${hhmm(parts.naps)}`, C.sleep],
  ];
  return (
    <View style={{ backgroundColor: "rgba(0,0,0,0.3)", borderRadius: 8, padding: S.md, gap: S.sm }}>
      {lines.map(([l, v, c]) => (
        <View key={l} style={{ flexDirection: "row", alignItems: "center", gap: S.sm }}>
          <View style={{ width: 12, height: 12, borderRadius: 2, backgroundColor: c }} />
          <Text style={{ color: C.text, fontSize: 14, flex: 1 }}>{l}</Text>
          <Text style={{ color: C.text, fontSize: 14, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{v}</Text>
        </View>
      ))}
      <View style={{ height: 1, backgroundColor: "rgba(255,255,255,0.1)" }} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: S.sm }}>
        <Text style={[caps(11), { color: C.text, flex: 1 }]}>Besoin de la nuit</Text>
        <Text style={{ color: C.text, fontSize: 15, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{hhmm(needTotal(parts))}</Text>
      </View>
      {parts.learned && (
        <Text style={{ color: C.text3, fontSize: 12, lineHeight: 17 }}>
          La base mêle ton profil et ce que tu dors sans réveil, appris sur tes nuits.
        </Text>
      )}
    </View>
  );
}

/**
 * WHOOP's Sleep Planner: the goal (Peak, Perform, Get By), the bedtime it asks for before the wake
 * time (alarm or usual), and the alarm that goes with it.
 */
function Planner({ today, naps, night }: { today: Parameters<typeof tonight>[1]; naps: Night[]; night: Night | null }) {
  const profile = useApp((st) => st.profile);
  const alarm = useApp((st) => st.alarm);
  const habits = useSleepHabits(todayKey());
  const now = useNow();
  const goal = alarm.goal ?? "peak";
  const wake = alarm.enabled ? alarm.hour * 60 + alarm.minute : (habits?.wake ?? 7 * 60);
  const napsSince = naps.filter((n) => !night || n.end > night.end).reduce((t, n) => t + n.asleep, 0);
  const plan = tonight(profile, today, wake, habits?.efficiency ?? null, clockMinutes(now), goal, napsSince);
  const how = alarmMode(alarm);
  return (
    <Panel>
      <PanelTitle icon="calendar.badge.clock">Planificateur de sommeil</PanelTitle>
      <View style={{ flexDirection: "row", gap: S.sm }}>
        {GOALS.map((g) => (
          <Pressable
            key={g}
            onPress={() => {
              Haptics.selectionAsync();
              setSleepGoal(g);
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: g === goal }}
            style={{ flex: 1, alignItems: "center", paddingVertical: 9, borderRadius: 19, backgroundColor: g === goal ? C.text : "#262C31" }}
          >
            <Text style={[caps(11), { color: g === goal ? C.bg : C.text }]}>{SLEEP_GOAL_LABEL[g]}</Text>
            <Text style={{ color: g === goal ? C.bg : C.text3, fontSize: 11, fontWeight: "600" }}>{`${Math.round(SLEEP_GOALS[g] * 100)} %`}</Text>
          </Pressable>
        ))}
      </View>
      <View style={{ flexDirection: "row", alignItems: "flex-start" }}>
        <View style={{ flex: 1, alignItems: "center", gap: 4 }}>
          <Text style={{ color: C.text, fontSize: 26, fontWeight: "700", fontVariant: ["tabular-nums"] }}>
            {plan.now ? "Maintenant" : clockOf(plan.bedtime)}
          </Text>
          <Text style={[caps(10), { color: C.text2 }]}>Coucher recommandé</Text>
        </View>
        <View style={{ width: 30, marginTop: 16, borderTopWidth: 1, borderStyle: "dashed", borderColor: C.text3 }} />
        <View style={{ flex: 1, alignItems: "center", gap: 4 }}>
          <Text style={{ color: C.text, fontSize: 26, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{clockOf(plan.wake)}</Text>
          <Text style={[caps(10), { color: C.text2 }]}>{alarm.enabled ? "Réveil" : "Lever habituel"}</Text>
        </View>
      </View>
      <Text style={{ color: C.text3, fontSize: 12, lineHeight: 17, textAlign: "center" }}>
        {`Pour dormir ${hhmm(plan.sleep)}, ${Math.round(SLEEP_GOALS[goal] * 100)} % de ton besoin de cette nuit (${hhmm(plan.need)}).`}
      </Text>
      <PanelButton
        title={
          alarm.enabled
            ? how === "goal"
              ? "Réveil : objectif atteint"
              : how === "smart"
                ? `Réveil : fenêtre ${alarm.window} min`
                : "Réveil : heure exacte"
            : "Régler le réveil"
        }
        kind="secondary"
        icon="alarm"
        onPress={() => router.push("/alarm")}
      />
    </Panel>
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

/** Under the ring's label: the night's band among the three, in greys, and its name. */
function RingLevel({ level }: { level: SleepLevel }) {
  return (
    <View style={{ alignItems: "center", gap: 6, marginTop: S.md }}>
      <View style={{ flexDirection: "row", gap: 3 }}>
        {SLEEP_LEVELS.map((l) => (
          <View key={l} style={{ width: 16, height: 3, borderRadius: 1.5, backgroundColor: l === level ? "#9AA0A4" : "#3A4045" }} />
        ))}
      </View>
      <Text style={[caps(10), { color: LEVEL_COLOR[level] }]}>{SLEEP_LEVEL_LABEL[level]}</Text>
    </View>
  );
}

const W = PERFORMANCE_WEIGHTS;
const SLEEP_INFO =
  "La performance de sommeil combine, comme WHOOP, quatre composantes : heures vs besoin (le sommeil de la nuit face à ton besoin : base, effort de la veille, dette, moins les siestes), régularité, efficacité et stress pendant le sommeil. " +
  `Pondérations choisies par Bloop (WHOOP ne les publie pas) : ${W.hours * 100} %, ${W.consistency * 100} %, ${W.efficiency * 100} % et ${W.stress * 100} %.\n\n` +
  "Optimal à partir de 85 %, suffisant de 70 à 84 %, insuffisant en dessous (seuils courants, non confirmés par WHOOP).\n\n" +
  "Régularité : même état (endormi ou éveillé) aux mêmes heures sur les 4 derniers jours. Efficacité : part du temps au lit passée endormi. Stress élevé : part de la nuit à 2 sur 3 et plus.";
