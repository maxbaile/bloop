import type { SFSymbol } from "expo-symbols";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import type { ReactNode } from "react";
import { Pressable, Text, useWindowDimensions, View } from "react-native";

import {
  Heartbeat,
  LiveHrHeader,
  ZONE_COLORS,
  ZoneBar,
} from "@/components/live-hr";
import { caps } from "@/components/panel";
import { Ring } from "@/components/ring";
import { STRESS_COLOR, STRESS_LABEL } from "@/components/stress";
import { Button, Icon, Screen } from "@/components/ui";
import { useDay } from "@/hooks/use-day";
import { useLiveStress } from "@/hooks/use-live-stress";
import { strainTarget } from "@/lib/analytics/recovery";
import { effectiveMaxHr, zoneSeconds } from "@/lib/analytics/strain";
import { stressLevel } from "@/lib/analytics/stress";
import { hrvCaption } from "@/lib/analytics/hrv";
import { strap } from "@/lib/ble/client";
import { ago, todayKey } from "@/lib/dates";
import {
  activityStats,
  closeActivity,
  endActivity,
  hrZone,
  startActivity,
  togglePause,
  useLive,
  type Activity,
} from "@/lib/live";
import { useApp } from "@/lib/store";
import { C, S } from "@/theme";

const PAGE_TOP = "#212A31";
const PAGE = "#131719";
const TILE = "#292D30";

const clock = (sec: number) => {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
};
const num = (v: number, d = 1) => v.toFixed(d).replace(".", ",");

export default function LiveScreen() {
  const live = useLive();
  const profile = useApp((s) => s.profile);
  const { data } = useDay(todayKey());
  const maxHr = effectiveMaxHr(profile);
  const restingHr = data?.metrics?.restingHr ?? data?.avg30.restingHr ?? 60;
  const target = strainTarget(data?.metrics?.recovery ?? null);
  const { width } = useWindowDimensions();
  const contentW = width - S.lg * 2;

  return (
    <Screen glow={PAGE_TOP} bg={PAGE}>
      <TopBar />
      {live.activity ? (
        <ActivityView
          a={live.activity}
          now={live.now}
          hr={live.hr}
          maxHr={maxHr}
          restingHr={restingHr}
          target={target}
          dayStrain={data?.metrics?.strain ?? null}
          width={contentW}
        />
      ) : (
        <IdleView
          hr={live.hr}
          trace={live.trace}
          now={live.now}
          maxHr={maxHr}
          width={contentW}
        />
      )}
    </Screen>
  );
}

function TopBar() {
  const mode = useApp((s) => s.mode);
  const conn = useApp((s) => s.conn);
  const device = useApp((s) => s.device);
  const connected = mode === "demo" || conn === "connected";
  return (
    <View
      style={{ height: 34, alignItems: "center", justifyContent: "center" }}
    >
      <Text style={[caps(13), { color: C.text, letterSpacing: 1.6 }]}>
        Live
      </Text>
      <View
        style={{
          position: "absolute",
          right: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        }}
      >
        <View
          style={{
            width: 7,
            height: 7,
            borderRadius: 4,
            backgroundColor: connected ? C.green : C.text3,
          }}
        />
        <Text style={{ color: C.text2, fontSize: 12 }}>
          {mode === "demo"
            ? "Démo"
            : connected
              ? (device?.name ?? "Bracelet")
              : "Déconnecté"}
        </Text>
      </View>
    </View>
  );
}

function Tile({
  children,
  onPress,
  style,
}: {
  children: ReactNode;
  onPress?: () => void;
  style?: object;
}) {
  const base = {
    backgroundColor: TILE,
    borderRadius: 12,
    padding: S.md,
    gap: 6,
  };
  return onPress ? (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [base, style, { opacity: pressed ? 0.75 : 1 }]}
    >
      {children}
    </Pressable>
  ) : (
    <View style={[base, style]}>{children}</View>
  );
}

function TileHead({
  icon,
  label,
  chevron,
}: {
  icon: SFSymbol;
  label: string;
  chevron?: boolean;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Icon name={icon} size={13} color={C.text2} />
      <Text
        numberOfLines={1}
        style={[caps(10), { color: C.text2, letterSpacing: 1, flex: 1 }]}
      >
        {label}
      </Text>
      {chevron && <Icon name="chevron.right" size={11} color={C.text2} />}
    </View>
  );
}

function Big({
  value,
  unit,
  color = C.text,
}: {
  value: string;
  unit?: string;
  color?: string;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "baseline", gap: 4 }}>
      <Text
        style={{
          color,
          fontSize: 28,
          fontWeight: "700",
          fontVariant: ["tabular-nums"],
        }}
      >
        {value}
      </Text>
      {unit && value !== "—" ? (
        <Text style={{ color: C.text, fontSize: 13, fontWeight: "600" }}>
          {unit}
        </Text>
      ) : null}
    </View>
  );
}

function IdleView({
  hr,
  trace,
  now,
  maxHr,
  width,
}: {
  hr: number | null;
  trace: { ts: number; bpm: number }[];
  now: number;
  maxHr: number;
  width: number;
}) {
  const mode = useApp((s) => s.mode);
  const liveHrv = useApp((s) => s.liveHrv);
  const liveHrvAt = useApp((s) => s.liveHrvAt);
  const battery = useApp((s) => s.battery);
  const stress = useLiveStress();
  const level = stress.value === null ? null : stressLevel(stress.value);
  const tileW = (width - S.sm) / 2;
  return (
    <>
      <LiveHrHeader
        hr={hr}
        trace={trace}
        now={now}
        maxHr={maxHr}
        width={width}
        height={140}
      />
      <ZoneBar hr={hr} maxHr={maxHr} />

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: S.sm }}>
        <Tile style={{ width: tileW }}>
          <TileHead icon="waveform.path.ecg" label="VFC live" />
          <Big
            value={
              mode === "demo" ? "58" : liveHrv != null ? String(liveHrv) : "—"
            }
            unit="ms"
          />
          <Text style={{ color: C.text3, fontSize: 12 }}>
            {hrvCaption(mode === "demo" ? null : liveHrvAt, now)}
          </Text>
        </Tile>
        <Tile style={{ width: tileW }} onPress={() => router.push("/stress")}>
          <TileHead icon="gauge.with.needle" label="Stress" chevron />
          <Big
            value={stress.value === null ? "—" : num(stress.value)}
            color={level ? STRESS_COLOR[level] : C.text}
          />
          <Text
            style={[caps(10), { color: level ? STRESS_COLOR[level] : C.text3 }]}
          >
            {level
              ? STRESS_LABEL[level]
              : stress.effort
                ? "Effort en cours"
                : "Base en calcul"}
          </Text>
        </Tile>
        <Tile style={{ width: tileW }}>
          <TileHead icon="heart.text.square" label="FC max" />
          <Big value={String(maxHr)} unit="bpm" />
          <Text style={{ color: C.text3, fontSize: 12 }}>Repère des zones</Text>
        </Tile>
        <Tile style={{ width: tileW }}>
          <TileHead icon="battery.75percent" label="Batterie" />
          <Big
            value={
              mode === "demo" ? "82" : battery != null ? String(battery) : "—"
            }
            unit="%"
          />
          <Text style={{ color: C.text3, fontSize: 12 }}>Bracelet</Text>
        </Tile>
      </View>

      <Pressable
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          startActivity();
        }}
        accessibilityRole="button"
        style={({ pressed }) => ({
          height: 54,
          borderRadius: 27,
          backgroundColor: C.text,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: S.sm,
          opacity: pressed ? 0.85 : 1,
        })}
      >
        <Icon name="figure.run" size={18} color={PAGE} />
        <Text style={[caps(14), { color: PAGE, letterSpacing: 1.6 }]}>
          Démarrer une activité
        </Text>
      </Pressable>

      {mode === "strap" && <StrapCard />}
    </>
  );
}

function StrapCard() {
  const conn = useApp((s) => s.conn);
  const device = useApp((s) => s.device);
  const lastSync = useApp((s) => s.lastSync);
  const syncing = useApp((s) => s.syncing);
  const lastRecords = useApp((s) => s.lastSyncRecords);
  if (!device)
    return (
      <Button
        title="Associer mon bracelet"
        icon="plus"
        onPress={() => router.push("/pair")}
      />
    );
  return (
    <Tile style={{ gap: S.md, padding: S.lg }}>
      <TileHead icon="arrow.triangle.2.circlepath" label="Bracelet" />
      <Text style={{ color: C.text2, fontSize: 14 }}>
        {syncing
          ? `Synchronisation… ${syncing.records} enregistrements reçus`
          : lastSync
            ? `Dernière synchro ${ago(lastSync)}${lastRecords !== null ? ` · ${lastRecords} enregistrements` : ""}`
            : "Pas encore synchronisé"}
      </Text>
      <View style={{ flexDirection: "row", gap: S.sm }}>
        <View style={{ flex: 1 }}>
          <Button
            title="Synchroniser"
            icon="arrow.triangle.2.circlepath"
            kind="secondary"
            disabled={conn !== "connected" || !!syncing}
            onPress={() => strap.syncNow()}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            title="Faire vibrer"
            icon="waveform"
            kind="secondary"
            disabled={conn !== "connected"}
            onPress={() => strap.buzz(1)}
          />
        </View>
      </View>
    </Tile>
  );
}

/** WHOOP's activity in progress: timer, activity Strain dial, live HR and zone, then averages. */
function ActivityView({
  a,
  now,
  hr,
  maxHr,
  restingHr,
  target,
  dayStrain,
  width,
}: {
  a: Activity;
  now: number;
  hr: number | null;
  maxHr: number;
  restingHr: number;
  target: [number, number] | null;
  dayStrain: number | null;
  width: number;
}) {
  const profile = useApp((s) => s.profile);
  const st = activityStats(a, now, profile, restingHr, maxHr);
  const done = a.end !== null;
  const paused = a.pausedAt !== null;
  const zone = hrZone(hr, maxHr);
  const ring = Math.min(270, width * 0.74);

  return (
    <>
      <Pressable
        onPress={done ? undefined : togglePause}
        accessibilityLabel={
          done ? "Activité terminée" : paused ? "Reprendre" : "Pause"
        }
        style={{
          height: 52,
          borderRadius: 12,
          backgroundColor: done ? TILE : paused ? "#3A4045" : C.red,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: S.md,
        }}
      >
        <Icon
          name={done ? "flag.checkered" : paused ? "play.fill" : "pause.fill"}
          size={18}
          color={C.text}
        />
        <Text
          style={{
            color: C.text,
            fontSize: 26,
            fontWeight: "700",
            fontVariant: ["tabular-nums"],
          }}
        >
          {clock(st.seconds)}
        </Text>
        {paused && !done ? (
          <Text style={[caps(11), { color: C.text2 }]}>En pause</Text>
        ) : null}
      </Pressable>

      <View style={{ alignItems: "center", paddingVertical: S.sm }}>
        <Ring
          progress={st.strain / 21}
          color={st.strain < 0.05 ? "#2A3136" : C.strain}
          size={ring}
          stroke={ring * 0.06}
          track="#2A3136"
        >
          <View style={{ alignItems: "center", gap: 2 }}>
            <Text style={[caps(13), { color: C.text, letterSpacing: 2 }]}>
              Strain d’activité
            </Text>
            <Text
              style={{
                color: C.text,
                fontSize: ring * 0.26,
                fontWeight: "700",
                fontVariant: ["tabular-nums"],
              }}
            >
              {num(st.strain)}
            </Text>
            <Text style={[caps(11), { color: C.text2, letterSpacing: 1.6 }]}>
              {target ? `Objectif du jour ${target[0]}–${target[1]}` : "Sur 21"}
            </Text>
          </View>
        </Ring>
        {dayStrain !== null && (
          <Text style={{ color: C.text3, fontSize: 12, marginTop: S.sm }}>
            Strain du jour avant l’activité : {num(dayStrain)}
          </Text>
        )}
      </View>

      {done ? (
        <ZoneTimes a={a} maxHr={maxHr} />
      ) : (
        <View style={{ gap: S.md }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "flex-end",
              justifyContent: "space-between",
            }}
          >
            <View style={{ gap: 4 }}>
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
              >
                <Heartbeat
                  hr={done ? null : hr}
                  size={16}
                  color={zone ? ZONE_COLORS[zone - 1] : C.text2}
                />
                <Text
                  style={[caps(11), { color: C.text2, letterSpacing: 1.2 }]}
                >
                  Fréquence cardiaque
                </Text>
              </View>
              <View
                style={{ flexDirection: "row", alignItems: "baseline", gap: 4 }}
              >
                <Text
                  style={{
                    color: C.text,
                    fontSize: 52,
                    fontWeight: "700",
                    fontVariant: ["tabular-nums"],
                  }}
                >
                  {done ? "—" : (hr ?? "—")}
                </Text>
                {!done && hr ? (
                  <Text
                    style={{ color: C.text, fontSize: 16, fontWeight: "600" }}
                  >
                    bpm
                  </Text>
                ) : null}
              </View>
            </View>
            {!done && hr ? (
              <Text
                style={[
                  caps(12),
                  {
                    color: zone ? ZONE_COLORS[zone - 1] : C.text2,
                    marginBottom: 10,
                  },
                ]}
              >
                {zone ? `Zone ${zone}` : "Repos"}
              </Text>
            ) : null}
          </View>
          <ZoneBar hr={done ? null : hr} maxHr={maxHr} />
        </View>
      )}

      <View style={{ flexDirection: "row", paddingVertical: S.sm }}>
        <Stat
          icon="heart"
          label="FC moy."
          value={st.avgHr != null ? String(st.avgHr) : "—"}
        />
        <View style={{ width: 1, backgroundColor: "#30373C" }} />
        <Stat
          icon="arrow.up.heart"
          label="FC max"
          value={st.maxHr != null ? String(st.maxHr) : "—"}
        />
        <View style={{ width: 1, backgroundColor: "#30373C" }} />
        <Stat icon="flame" label="Calories" value={String(st.calories)} />
      </View>

      {done ? (
        <View style={{ gap: S.sm }}>
          <ActionButton label="Fermer" onPress={closeActivity} primary />
          <Text
            style={{
              color: C.text3,
              fontSize: 12,
              lineHeight: 17,
              textAlign: "center",
            }}
          >
            Cette session n’est gardée que sur cet écran. Les efforts de plus de
            10 minutes sont aussi détectés automatiquement à la synchro et
            rejoignent ton Strain du jour.
          </Text>
        </View>
      ) : (
        <View style={{ flexDirection: "row", gap: S.sm }}>
          <View style={{ flex: 1 }}>
            <ActionButton
              label={paused ? "Reprendre" : "Pause"}
              onPress={togglePause}
            />
          </View>
          <View style={{ flex: 1 }}>
            <ActionButton
              label="Terminer"
              primary
              onPress={() => {
                Haptics.notificationAsync(
                  Haptics.NotificationFeedbackType.Success,
                );
                endActivity();
              }}
            />
          </View>
        </View>
      )}
    </>
  );
}

/** After the session: time in each %HRmax zone, as WHOOP's activity details. */
function ZoneTimes({ a, maxHr }: { a: Activity; maxHr: number }) {
  const secs = zoneSeconds(a.samples, maxHr);
  const top = Math.max(1, ...secs);
  const ranges = ["50–60 %", "60–70 %", "70–80 %", "80–90 %", "90–100 %"];
  return (
    <View style={{ gap: S.sm }}>
      <Text style={[caps(11), { color: C.text2, letterSpacing: 1.2 }]}>
        Temps par zone
      </Text>
      {secs.map((t, i) => (
        <View
          key={i}
          style={{ flexDirection: "row", alignItems: "center", gap: S.sm }}
        >
          <Text
            numberOfLines={1}
            style={{
              width: 104,
              color: t ? ZONE_COLORS[i] : C.text3,
              fontSize: 12,
              fontWeight: "600",
            }}
          >
            {`Zone ${i + 1}`}
            <Text
              style={{ color: C.text3, fontWeight: "400" }}
            >{` ${ranges[i].replace(" %", "")}`}</Text>
          </Text>
          <View
            style={{
              flex: 1,
              height: 8,
              borderRadius: 4,
              backgroundColor: "#2A3136",
            }}
          >
            <View
              style={{
                width: `${(t / top) * 100}%`,
                height: 8,
                borderRadius: 4,
                backgroundColor: ZONE_COLORS[i],
              }}
            />
          </View>
          <Text
            style={{
              width: 44,
              textAlign: "right",
              color: t ? C.text : C.text3,
              fontSize: 13,
              fontWeight: "600",
              fontVariant: ["tabular-nums"],
            }}
          >
            {clock(Math.round(t))}
          </Text>
        </View>
      ))}
    </View>
  );
}

function Stat({
  icon,
  label,
  value,
}: {
  icon: SFSymbol;
  label: string;
  value: string;
}) {
  return (
    <View style={{ flex: 1, paddingHorizontal: S.md, gap: 4 }}>
      <Icon name={icon} size={16} color={C.text3} />
      <Text style={[caps(10), { color: C.text2, letterSpacing: 1.2 }]}>
        {label}
      </Text>
      <Text
        style={{
          color: C.text,
          fontSize: 30,
          fontWeight: "700",
          fontVariant: ["tabular-nums"],
        }}
      >
        {value}
      </Text>
    </View>
  );
}

function ActionButton({
  label,
  onPress,
  primary,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => ({
        height: 50,
        borderRadius: 25,
        backgroundColor: primary ? C.text : TILE,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Text
        style={[
          caps(13),
          { color: primary ? PAGE : C.text, letterSpacing: 1.4 },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}
