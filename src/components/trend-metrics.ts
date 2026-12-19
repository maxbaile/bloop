/** The metrics the trend view can show: how to read them from a day, format and colour them. */
import type { SFSymbol } from "expo-symbols";

import { DOWN, UP } from "@/components/panel";
import { STRESS_COLOR, STRESS_LABEL } from "@/components/stress";
import { recoveryBand } from "@/lib/analytics/recovery";
import { levelOf, THRESHOLDS } from "@/lib/analytics/sleep-view";
import { CONSISTENCY } from "@/lib/analytics/sleep-score";
import { stressLevel } from "@/lib/analytics/stress";
import { STRAIN_BANDS, strainBand } from "@/lib/analytics/strain-view";
import type { DayMetrics } from "@/lib/analytics/types";
import { hhmm } from "@/lib/dates";
import { C, recoveryColor } from "@/theme";

export type TrendLevel = { key: string; label: string; color: string };

export type TrendMetric = {
  key: TrendMetricKey;
  label: string;
  /** "Ta Recovery moyenne", to start the summary sentence. */
  subject: string;
  icon: SFSymbol;
  get: (d: DayMetrics) => number | null;
  format: (v: number) => string;
  /** Axis labels: shorter, no unit. */
  axis: (v: number) => string;
  color: (v: number) => string;
  kind: "bars" | "line";
  /** Fixed scale and its labelled ticks; auto-fitted when absent. */
  scale?: { min: number; max: number; ticks: number[]; tickColor?: (v: number) => string };
  /** Levels the breakdown counts days in, best first. */
  levels?: { list: TrendLevel[]; of: (v: number) => string };
};

export type TrendMetricKey =
  | "recovery"
  | "strain"
  | "sleepPerformance"
  | "sleepHoursVsNeed"
  | "sleepConsistency"
  | "sleepEfficiency"
  | "restorative"
  | "sleepHours"
  | "hrv"
  | "restingHr"
  | "respRate"
  | "stress"
  | "calories";

/** The three sleep levels of a component, best first, from its `[ok, optimal]` thresholds. */
function sleepLevels([ok, optimal]: readonly [number, number]) {
  return {
    list: [
      { key: "optimal", label: `Optimal (${optimal} % et plus)`, color: UP },
      { key: "ok", label: `Suffisant (${ok}–${optimal - 1} %)`, color: "#9AA0A4" },
      { key: "low", label: `Insuffisant (moins de ${ok} %)`, color: DOWN },
    ],
    of: (v: number) => levelOf(v, [ok, optimal]),
  };
}

const STRAIN_SHADES = ["#6F7B85", "#5FB4E8", C.strain, "#FF9F1C"];
const fr1 = (v: number) => v.toFixed(1).replace(".", ",");

export const TREND_METRICS: TrendMetric[] = [
  {
    key: "recovery",
    label: "Recovery",
    subject: "Ta Recovery moyenne",
    icon: "bolt.heart",
    get: (d) => d.recovery,
    format: (v) => `${Math.round(v)}\u00a0%`,
    axis: (v) => `${v} %`,
    color: recoveryColor,
    kind: "bars",
    scale: { min: 0, max: 100, ticks: [0, 33, 66, 100], tickColor: (v) => (v === 0 ? C.text3 : recoveryColor(v)) },
    levels: {
      list: [
        { key: "green", label: "Vert (67–99 %)", color: C.green },
        { key: "yellow", label: "Jaune (34–66 %)", color: C.yellow },
        { key: "red", label: "Rouge (1–33 %)", color: C.red },
      ],
      of: (v) => recoveryBand(v),
    },
  },
  {
    key: "strain",
    label: "Strain",
    subject: "Ton Strain moyen",
    icon: "flame",
    get: (d) => d.strain,
    format: fr1,
    axis: (v) => String(v),
    color: () => C.strain,
    kind: "bars",
    scale: { min: 0, max: 21, ticks: [0, 7, 14, 21] },
    levels: {
      list: [...STRAIN_BANDS]
        .map((b, i) => ({ key: b.name, label: `${b.name.charAt(0).toUpperCase()}${b.name.slice(1)} (${fr1(b.from)}–${fr1(b.to)})`, color: STRAIN_SHADES[i] }))
        .reverse(),
      of: (v) => strainBand(v).name,
    },
  },
  {
    key: "sleepPerformance",
    label: "Performance sommeil",
    subject: "Ta performance de sommeil moyenne",
    icon: "moon",
    get: (d) => d.sleepPerformance,
    format: (v) => `${Math.round(v)}\u00a0%`,
    axis: (v) => `${v} %`,
    color: () => C.sleep,
    kind: "bars",
    scale: { min: 0, max: 100, ticks: [0, 50, 70, 85, 100] },
    levels: {
      list: [
        { key: "optimal", label: "Optimal (85 % et plus)", color: UP },
        { key: "ok", label: "Suffisant (70–84 %)", color: "#9AA0A4" },
        { key: "low", label: "Insuffisant (moins de 70 %)", color: DOWN },
      ],
      of: (v) => levelOf(v, THRESHOLDS.performance),
    },
  },
  {
    key: "sleepHoursVsNeed",
    label: "Heures vs besoin",
    subject: "Ton sommeil par rapport à ton besoin, en moyenne",
    icon: "moon.zzz",
    get: (d) => d.sleepScore?.hours ?? null,
    format: (v) => `${Math.round(v)}\u00a0%`,
    axis: (v) => `${v} %`,
    color: () => C.sleep,
    kind: "bars",
    scale: { min: 0, max: 100, ticks: [0, 50, 70, 85, 100] },
    levels: sleepLevels(THRESHOLDS.hours),
  },
  {
    key: "sleepConsistency",
    label: "Régularité",
    subject: "Ta régularité du sommeil moyenne",
    icon: "clock.arrow.circlepath",
    get: (d) => d.sleepScore?.consistency ?? null,
    format: (v) => `${Math.round(v)}\u00a0%`,
    axis: (v) => `${v} %`,
    color: () => C.sleep,
    kind: "bars",
    scale: { min: 0, max: 100, ticks: [0, 50, 70, CONSISTENCY.optimal, 100] },
    levels: sleepLevels(THRESHOLDS.consistency),
  },
  {
    key: "sleepEfficiency",
    label: "Efficacité",
    subject: "Ton efficacité du sommeil moyenne",
    icon: "bed.double",
    get: (d) => d.sleepScore?.efficiency ?? null,
    format: (v) => `${Math.round(v)}\u00a0%`,
    axis: (v) => `${v} %`,
    color: () => C.sleep,
    kind: "line",
    levels: sleepLevels(THRESHOLDS.efficiency),
  },
  {
    key: "restorative",
    label: "Sommeil réparateur",
    subject: "Ton sommeil réparateur moyen",
    icon: "sparkles",
    get: (d) => d.restorative ?? null,
    format: hhmm,
    axis: (v) => hhmm(v),
    color: () => C.rem,
    kind: "bars",
  },
  {
    key: "sleepHours",
    label: "Heures de sommeil",
    subject: "Ton temps de sommeil moyen",
    icon: "bed.double",
    get: (d) => d.sleepMinutes,
    format: hhmm,
    axis: (v) => `${Math.round(v / 60)} h`,
    color: () => C.sleep,
    kind: "bars",
    scale: { min: 0, max: 600, ticks: [0, 180, 360, 540] },
  },
  {
    key: "hrv",
    label: "VFC",
    subject: "Ta VFC moyenne",
    icon: "waveform.path.ecg",
    get: (d) => d.hrv,
    format: (v) => `${Math.round(v)}\u00a0ms`,
    axis: (v) => String(Math.round(v)),
    color: () => "#6FA8DC",
    kind: "line",
  },
  {
    key: "restingHr",
    label: "FC au repos",
    subject: "Ta FC au repos moyenne",
    icon: "heart",
    get: (d) => d.restingHr,
    format: (v) => `${Math.round(v)}\u00a0bpm`,
    axis: (v) => String(Math.round(v)),
    color: () => "#6FA8DC",
    kind: "line",
  },
  {
    key: "respRate",
    label: "Fréquence respiratoire",
    subject: "Ta fréquence respiratoire moyenne",
    icon: "lungs",
    get: (d) => d.respRate ?? null,
    format: (v) => `${fr1(v)}\u00a0/min`,
    axis: (v) => fr1(v),
    color: () => "#6FA8DC",
    kind: "line",
  },
  {
    key: "stress",
    label: "Stress",
    subject: "Ton stress moyen",
    icon: "waveform.path",
    get: (d) => d.stress?.avg ?? null,
    format: fr1,
    axis: (v) => fr1(v),
    color: (v) => STRESS_COLOR[stressLevel(v)],
    kind: "bars",
    scale: { min: 0, max: 3, ticks: [0, 1, 2, 3] },
    levels: {
      list: (["high", "medium", "low"] as const).map((l) => ({
        key: l,
        label: `${STRESS_LABEL[l]} (${{ high: "2,0–3,0", medium: "1,0–1,9", low: "0,0–0,9" }[l]})`,
        color: STRESS_COLOR[l],
      })),
      of: stressLevel,
    },
  },
  {
    key: "calories",
    label: "Calories",
    subject: "Tes calories moyennes",
    icon: "flame.fill",
    get: (d) => d.calories,
    format: (v) => `${Math.round(v).toLocaleString("fr-FR")}\u00a0kcal`,
    axis: (v) => Math.round(v).toLocaleString("fr-FR"),
    color: () => "#FF8A3D",
    kind: "bars",
  },
];

export const trendMetric = (key: string | undefined) => TREND_METRICS.find((m) => m.key === key) ?? TREND_METRICS[0];
