import * as Haptics from "expo-haptics";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";

import { caps, DetailHeader, Panel, PanelButton } from "@/components/panel";
import { Screen } from "@/components/ui";
import { useNow } from "@/hooks/use-now";
import { clampSpan, EDIT_LIMITS, editLimits, editOf, stepTime } from "@/lib/analytics/sleep-edits";
import type { SleepEdit, SleepSession } from "@/lib/analytics/types";
import { addDays, clock, dayBounds, dayKeyOfTs, dayLabel, hm } from "@/lib/dates";
import { addSleep, currentDb, editSleep } from "@/lib/data/repo";
import { loadSleepEdits, loadSleeps } from "@/lib/db/database";
import { C, S } from "@/theme";

type Span = { start: number; end: number };
type Shown = SleepSession & { day: string };

/** A new sleep's first guess on `day`: a nap at 14:00 or a night 23:00 → 07:00. */
function defaultSpan(day: string, nap: boolean): Span {
  const [d0] = dayBounds(day);
  return nap ? { start: d0 + 14 * 3600, end: d0 + 14.5 * 3600 } : { start: d0 - 3600, end: d0 + 7 * 3600 };
}

/**
 * WHOOP's sleep editor: move a sleep's start and end (5-min steps, within sensible bounds), delete a
 * false one, or add a sleep or nap detection missed. Saving re-scores the day(s) it touches.
 */
export default function SleepEditScreen() {
  const params = useLocalSearchParams<{ day: string; start?: string }>();
  const day = params.day;
  const adding = params.start === undefined;
  const now = Math.floor(useNow());
  const [sleep, setSleep] = useState<Shown | null>(null);
  const [others, setOthers] = useState<Shown[]>([]);
  const [edit, setEdit] = useState<SleepEdit | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [nap, setNap] = useState(true);
  const [span, setSpan] = useState<Span | null>(null);
  const [saving, setSaving] = useState(false);
  const bounds = dayBounds(day);

  useEffect(() => {
    let alive = true;
    (async () => {
      const db = await currentDb();
      const [sleeps, edits] = await Promise.all([loadSleeps(db, addDays(day, -1), addDays(day, 1)), loadSleepEdits(db)]);
      if (!alive) return;
      const found = adding ? null : (sleeps.find((x) => x.start === Number(params.start)) ?? null);
      setSleep(found);
      setOthers(sleeps.filter((x) => x !== found));
      setEdit(found?.edited ? editOf(found, edits) : null);
      const t = Math.floor(Date.now() / 1000);
      setSpan(found ? { start: found.start, end: found.end } : clampSpan(defaultSpan(day, true), null, dayBounds(day), t));
      setLoaded(true);
    })().catch(() => setLoaded(true));
    return () => {
      alive = false;
    };
  }, [day, adding, params.start]);

  const orig = sleep ? { start: sleep.start, end: sleep.end } : null;
  const title = adding ? "Ajouter un sommeil" : sleep?.isNap ? "Modifier la sieste" : "Modifier le sommeil";

  if (!loaded || !span || (!adding && !sleep)) {
    return (
      <Screen glow="#28313A">
        <Stack.Screen options={{ headerShown: false }} />
        <DetailHeader title={title} />
        {loaded && <Text style={{ color: C.text2, fontSize: 14, textAlign: "center", marginTop: S.xl }}>Ce sommeil n’existe plus.</Text>}
      </Screen>
    );
  }

  const limits = editLimits(orig, bounds, now, span.end);
  const move = (edge: "start" | "end", minutes: number) => {
    Haptics.selectionAsync();
    setSpan(clampSpan({ ...span, [edge]: stepTime(span[edge], minutes) }, orig, bounds, now));
  };
  const minutes = (span.end - span.start) / 60;
  const changed = !orig || orig.start !== span.start || orig.end !== span.end;
  const overlapping = others.filter((o) => o.start < span.end && o.end > span.start);

  const save = async () => {
    setSaving(true);
    try {
      if (sleep) await editSleep(sleep, span);
      else await addSleep(span, nap);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } catch (e) {
      setSaving(false);
      Alert.alert("Modification non enregistrée", (e as Error).message);
    }
  };
  const remove = () =>
    Alert.alert(
      sleep?.isNap ? "Supprimer la sieste ?" : "Supprimer ce sommeil ?",
      "À utiliser pour un sommeil détecté à tort : il disparaît, et la journée est recalculée sans lui.",
      [
        { text: "Annuler", style: "cancel" },
        {
          text: "Supprimer",
          style: "destructive",
          onPress: () =>
            editSleep(sleep!, null)
              .then(() => router.back())
              .catch((e) => Alert.alert("Suppression impossible", (e as Error).message)),
        },
      ],
    );

  return (
    <Screen glow="#28313A">
      <Stack.Screen options={{ headerShown: false }} />
      <DetailHeader title={title} />

      {adding && (
        <View style={{ flexDirection: "row", gap: S.sm }}>
          {([
            [false, "Sommeil"],
            [true, "Sieste"],
          ] as const).map(([v, label]) => (
            <Pressable
              key={label}
              onPress={() => {
                Haptics.selectionAsync();
                setNap(v);
                setSpan(clampSpan(defaultSpan(day, v), null, bounds, now));
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: nap === v }}
              style={{ flex: 1, height: 38, borderRadius: 19, backgroundColor: nap === v ? C.text : "#262C31", alignItems: "center", justifyContent: "center" }}
            >
              <Text style={[caps(11), { color: nap === v ? C.bg : C.text }]}>{label}</Text>
            </Pressable>
          ))}
        </View>
      )}

      <Text style={{ color: C.text2, fontSize: 14, lineHeight: 20 }}>
        {adding
          ? "Pour un sommeil que le bracelet n’a pas détecté. Ses phases, sa VFC et ta Recovery sont calculées à partir des données enregistrées sur ce créneau."
          : "Ajuste l’heure de coucher et de réveil si la détection s’est trompée. Tes horaires priment : phases, VFC, FC au repos et Recovery sont recalculées sur le nouveau créneau."}
      </Text>

      <Panel>
        <TimeRow
          label={adding || !sleep?.isNap ? "Coucher" : "Début"}
          ts={span.start}
          range={limits.start}
          onMove={(m) => move("start", m)}
        />
        <View style={{ height: 1, backgroundColor: "rgba(255,255,255,0.07)" }} />
        <TimeRow label={adding || !sleep?.isNap ? "Réveil" : "Fin"} ts={span.end} range={limits.end} onMove={(m) => move("end", m)} />
        <View style={{ height: 1, backgroundColor: "rgba(255,255,255,0.07)" }} />
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Text style={[caps(11), { color: C.text2, flex: 1 }]}>Durée au lit</Text>
          <Text style={{ color: C.text, fontSize: 18, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{hm(minutes)}</Text>
        </View>
      </Panel>

      {orig && (
        <Text style={{ color: C.text3, fontSize: 12, lineHeight: 17 }}>
          {edit?.detStart != null && edit.detEnd != null
            ? `Détecté à l’origine : ${clock(edit.detStart)} – ${clock(edit.detEnd)}. Tes corrections aident Bloop à mieux détecter ton sommeil.`
            : edit
              ? "Ajouté à la main."
              : `Détecté : ${clock(orig.start)} – ${clock(orig.end)}. Tes corrections aident Bloop à mieux détecter ton sommeil.`}
        </Text>
      )}
      {overlapping.length > 0 && (
        <Text style={{ color: C.yellow, fontSize: 12, lineHeight: 17 }}>
          {`Ce créneau chevauche ${overlapping.length > 1 ? "d’autres sommeils" : "un autre sommeil"} (${overlapping
            .map((o) => `${clock(o.start)} – ${clock(o.end)}`)
            .join(", ")}) : ton créneau le remplace.`}
        </Text>
      )}
      {dayKeyOfTs(span.end) !== (sleep?.day ?? day) && (
        <Text style={{ color: C.text3, fontSize: 12, lineHeight: 17 }}>
          {`Il se termine le ${dayLabel(dayKeyOfTs(span.end)).toLowerCase()} : il comptera pour cette journée.`}
        </Text>
      )}

      <PanelButton title="Enregistrer" icon="checkmark" disabled={saving || !changed} onPress={save} />
      {sleep && <PanelButton title="Supprimer" kind="danger" icon="trash" disabled={saving} onPress={remove} />}
      <Text style={{ color: C.text3, fontSize: 12, lineHeight: 17, textAlign: "center" }}>
        {`Par pas de ${EDIT_LIMITS.stepMin} min, entre ${EDIT_LIMITS.minMin} min et ${EDIT_LIMITS.maxMin / 60} h de sommeil${orig ? `, à ${EDIT_LIMITS.moveMin / 60} h au plus de la détection` : ""}.`}
      </Text>
    </Screen>
  );
}

/** A bound of the sleep: its day and time, moved by an hour or 5 minutes either way within `range`. */
function TimeRow({ label, ts, range, onMove }: { label: string; ts: number; range: [number, number]; onMove: (minutes: number) => void }) {
  const steps: [number, string][] = [
    [-60, "−1 h"],
    [-EDIT_LIMITS.stepMin, `−${EDIT_LIMITS.stepMin}`],
    [EDIT_LIMITS.stepMin, `+${EDIT_LIMITS.stepMin}`],
    [60, "+1 h"],
  ];
  return (
    <View style={{ gap: S.sm }}>
      <View style={{ flexDirection: "row", alignItems: "flex-end" }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[caps(11), { color: C.text }]}>{label}</Text>
          <Text style={{ color: C.text3, fontSize: 12 }}>{dayLabel(dayKeyOfTs(ts))}</Text>
        </View>
        <Text style={{ color: C.text, fontSize: 34, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{clock(ts)}</Text>
      </View>
      <View style={{ flexDirection: "row", gap: S.sm }}>
        {steps.map(([m, text]) => {
          const disabled = m < 0 ? ts <= range[0] : ts >= range[1];
          return (
            <Pressable
              key={text}
              onPress={() => onMove(m)}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityLabel={`${label} ${text.includes("H") || text.includes("h") ? text.toLowerCase() : `${text} minutes`}`}
              style={({ pressed }) => ({
                flex: 1,
                height: 36,
                borderRadius: 18,
                backgroundColor: "#262C31",
                alignItems: "center",
                justifyContent: "center",
                opacity: disabled ? 0.35 : pressed ? 0.7 : 1,
              })}
            >
              <Text style={[caps(11), { color: C.text }]}>{text}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
