import * as Haptics from "expo-haptics";
import { router, Stack, useLocalSearchParams } from "expo-router";
import type { SFSymbol } from "expo-symbols";
import { useState } from "react";
import { Alert, Pressable, Text, useWindowDimensions, View } from "react-native";

import { ActivityHrChart } from "@/components/activity-hr-chart";
import { ZoneTimes } from "@/components/live-hr";
import { caps, DetailHeader, Panel, PanelButton, PanelTitle } from "@/components/panel";
import { ScoreRing } from "@/components/score-ring";
import { Icon, Screen } from "@/components/ui";
import { CONTEXT_S, useActivity } from "@/hooks/use-activity";
import { withAnswer } from "@/lib/analytics/activity-learn";
import {
  ACTIVITY_TYPES,
  answerName,
  answerOf,
  NOT_TYPES,
  unconfirmed,
  workoutIcon,
  workoutName,
} from "@/lib/analytics/activity-view";
import type { LabelAnswer, Workout } from "@/lib/analytics/types";
import { clock, dayLabel, hm } from "@/lib/dates";
import { deleteManualActivity, labelWorkout } from "@/lib/data/repo";
import { C, S } from "@/theme";

const num = (v: number) => v.toFixed(1).replace(".", ",");

export default function ActivityScreen() {
  const params = useLocalSearchParams<{ day: string; start: string; end?: string }>();
  const start = Number(params.start);
  const end = Number(params.end ?? params.start);
  const { data, loading } = useActivity(params.day, start, end);
  // The answer given here shows at once; the stored row follows once the day is re-scored.
  const [given, setGiven] = useState<LabelAnswer | null>(null);
  const { width } = useWindowDimensions();
  const contentW = width - S.lg * 2;

  if (!data) {
    return (
      <Screen glow="#28313A">
        <Stack.Screen options={{ headerShown: false }} />
        <DetailHeader title="Activité" />
        {!loading && (
          <Text style={{ color: C.text2, fontSize: 14, textAlign: "center", marginTop: S.xl }}>
            Cette activité n’existe plus.
          </Text>
        )}
      </Screen>
    );
  }

  const stored = data.workout;
  const w = given ? withAnswer(stored, given, "user") : stored;
  const answer = (a: LabelAnswer) => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setGiven(a);
    labelWorkout(stored, a).catch((e) => Alert.alert("Réponse non enregistrée", (e as Error).message));
  };
  const remove = () =>
    Alert.alert("Supprimer la séance ?", "Elle disparaît de tes activités et de ton Strain du jour.", [
      { text: "Annuler", style: "cancel" },
      {
        text: "Supprimer",
        style: "destructive",
        onPress: () =>
          deleteManualActivity(stored)
            .then(() => router.back())
            .catch((e) => Alert.alert("Suppression impossible", (e as Error).message)),
      },
    ]);

  return (
    <Screen glow="#28313A">
      <Stack.Screen options={{ headerShown: false }} />
      <DetailHeader title="Activité" />

      <View style={{ flexDirection: "row", alignItems: "center", gap: S.md }}>
        <View
          style={{
            width: 52,
            height: 52,
            borderRadius: 26,
            backgroundColor: w.dismissed ? "#30373C" : C.strain,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name={workoutIcon(w)} size={24} color={C.text} />
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={[caps(17), { color: C.text, letterSpacing: 1.6 }]}>{workoutName(w)}</Text>
          <Text style={{ color: C.text2, fontSize: 13, fontVariant: ["tabular-nums"] }}>
            {`${dayLabel(stored.day)} · ${clock(w.start)} – ${clock(w.end)}`}
          </Text>
        </View>
      </View>

      {w.dismissed && (
        <Text style={{ color: C.text2, fontSize: 13, lineHeight: 19 }}>
          {w.dismissed === "drive"
            ? "Pas une activité : retirée de tes activités. Au volant, le poignet immobile fausse la fréquence cardiaque : elle est écartée de ton Strain et de tes calories du jour."
            : "Pas une activité : retirée de tes activités. Sa fréquence cardiaque, bien réelle, reste comptée dans ta journée."}
        </Text>
      )}

      <ScoreRing
        progress={w.strain / 21}
        value={num(w.strain)}
        label="Strain d’activité"
        color={w.dismissed ? C.text3 : C.strain}
        width={contentW}
      />

      <Panel style={{ flexDirection: "row", gap: 0 }}>
        <Stat label="Durée" value={hm((w.end - w.start - (w.paused ?? 0)) / 60)} />
        <Stat label="FC moy." value={String(w.avgHr)} unit="bpm" />
        <Stat label="FC max" value={String(w.maxHr)} unit="bpm" />
        <Stat label="Calories" value={w.calories.toLocaleString("fr-FR")} unit="kcal" />
      </Panel>

      <AnswerCard w={w} onAnswer={answer} />

      <Panel>
        <PanelTitle icon="waveform.path.ecg">Fréquence cardiaque</PanelTitle>
        <ActivityHrChart
          samples={data.hr}
          start={w.start}
          end={w.end}
          context={CONTEXT_S}
          maxHr={data.maxHr}
          width={contentW - S.lg * 2}
        />
      </Panel>

      <Panel>
        <PanelTitle icon="heart">Temps par zone</PanelTitle>
        <ZoneTimes zones={w.zones} title={false} />
      </Panel>

      {w.manual && <PanelButton title="Supprimer la séance" kind="danger" icon="trash" onPress={remove} />}
    </Screen>
  );
}

function Stat({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <View style={{ flex: 1, gap: 4 }}>
      <Text style={[caps(9), { color: C.text3 }]}>{label}</Text>
      <Text style={{ color: C.text, fontSize: 18, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
        {value}
        {unit ? <Text style={{ color: C.text3, fontSize: 11, fontWeight: "500" }}>{` ${unit}`}</Text> : null}
      </Text>
    </View>
  );
}

/**
 * "C'était quoi ?": the user's answer about a workout. A detected bout nobody classified asks it
 * (with the learned suggestion pre-selected, one tap to confirm); a classified one shows the answer
 * and lets it change; a timed session only takes a type.
 */
function AnswerCard({ w, onAnswer }: { w: Workout; onAnswer: (a: LabelAnswer) => void }) {
  const [editing, setEditing] = useState(false);
  const current = answerOf(w);
  const [kind, setKind] = useState<LabelAnswer["kind"]>(current?.kind ?? w.suggest?.kind ?? "activity");
  const choose = (a: LabelAnswer) => {
    setEditing(false);
    onAnswer(a);
  };
  const asking = editing || (w.manual ? !w.type : unconfirmed(w) && !w.suggest);

  if (!asking) {
    const suggestion = unconfirmed(w) ? w.suggest! : null;
    const shown = suggestion ?? current!;
    return (
      <Panel>
        <PanelTitle icon={w.manual ? "stopwatch" : "questionmark.circle"}>
          {w.manual ? "Type de séance" : suggestion ? "C’était quoi ?" : "Ce que c’était"}
        </PanelTitle>
        <View style={{ flexDirection: "row", alignItems: "center", gap: S.md }}>
          <Icon name={workoutIcon(withAnswer(w, shown, "user"))} size={18} color={C.text} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: C.text, fontSize: 15, fontWeight: "600" }}>
              {suggestion ? `Ça ressemble à : ${answerName(shown)}` : answerName(shown)}
            </Text>
            {w.labelled === "auto" && (
              <Text style={{ color: C.text3, fontSize: 12 }}>Classée automatiquement, d’après tes réponses</Text>
            )}
          </View>
          <Pressable onPress={() => setEditing(true)} hitSlop={10} accessibilityRole="button">
            <Text style={[caps(11), { color: C.strain }]}>Modifier</Text>
          </Pressable>
        </View>
        {(suggestion || w.labelled === "auto") && (
          <PanelButton title={suggestion ? "Oui, c’est ça" : "Confirmer"} onPress={() => onAnswer(shown)} />
        )}
      </Panel>
    );
  }

  const types = w.manual || kind === "activity" ? ACTIVITY_TYPES : NOT_TYPES;
  return (
    <Panel>
      <PanelTitle icon={w.manual ? "stopwatch" : "questionmark.circle"}>
        {w.manual ? "Type de séance" : "C’était quoi ?"}
      </PanelTitle>
      {!w.manual && (
        <Text style={{ color: C.text2, fontSize: 13, lineHeight: 19 }}>
          Détectée d’après ta fréquence cardiaque et les mouvements du poignet. Ta réponse affine la détection.
        </Text>
      )}
      {!w.manual && (
        <View style={{ flexDirection: "row", gap: S.sm }}>
          <Segment label="Une activité" on={kind === "activity"} onPress={() => setKind("activity")} />
          <Segment label="Pas une activité" on={kind === "not"} onPress={() => setKind("not")} />
        </View>
      )}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: S.sm }}>
        {types.map((t) => {
          const a = { kind: w.manual ? "activity" : kind, type: t.type } as LabelAnswer;
          const on = current?.kind === a.kind && current.type === a.type;
          return <Choice key={t.type} icon={t.icon} label={t.name} on={on} onPress={() => choose(a)} />;
        })}
      </View>
      {editing && (
        <Pressable onPress={() => setEditing(false)} hitSlop={8} style={{ alignSelf: "center" }}>
          <Text style={[caps(11), { color: C.text3 }]}>Annuler</Text>
        </Pressable>
      )}
    </Panel>
  );
}

function Segment({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={{
        flex: 1,
        height: 38,
        borderRadius: 19,
        backgroundColor: on ? C.text : "#262C31",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={[caps(11), { color: on ? C.bg : C.text }]}>{label}</Text>
    </Pressable>
  );
}

function Choice({ icon, label, on, onPress }: { icon: SFSymbol; label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={({ pressed }) => ({
        width: "48.5%",
        flexDirection: "row",
        alignItems: "center",
        gap: S.sm,
        paddingHorizontal: S.md,
        height: 46,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: on ? C.strain : "transparent",
        backgroundColor: "#262C31",
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Icon name={icon} size={16} color={on ? C.strain : C.text} />
      <Text numberOfLines={1} style={{ color: C.text, fontSize: 14, fontWeight: "600", flexShrink: 1 }}>
        {label}
      </Text>
    </Pressable>
  );
}
