import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import type { SFSymbol } from 'expo-symbols';
import { useEffect, useState } from 'react';
import { ActionSheetIOS, Alert, Platform, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { caps, openActivity, openSleepEditor, openTrend, Trend } from '@/components/panel';
import { Ring } from '@/components/ring';
import { StrainRecoveryChart } from '@/components/strain-recovery-chart';
import { STRESS_COLOR, STRESS_LABEL } from '@/components/stress';
import { Icon, Screen, Tile } from '@/components/ui';
import { useDay } from '@/hooks/use-day';
import { useHealth } from '@/hooks/use-health';
import { useLiveStress } from '@/hooks/use-live-stress';
import { useNow, useToday } from '@/hooks/use-now';
import { useSleepHabits } from '@/hooks/use-tonight';
import { useUsual } from '@/hooks/use-usual';
import { unconfirmed, workoutIcon, workoutName } from '@/lib/analytics/activity-view';
import { clockMinutes, clockOf, lastStress, outlook, tonight, type Tonight } from '@/lib/analytics/home-view';
import { strainTarget } from '@/lib/analytics/recovery';
import { SLEEP_GOALS } from '@/lib/analytics/sleep-score';
import { STRESS_BUCKET_S, stressLevel } from '@/lib/analytics/stress';
import { addDays, ago, clock, dayBounds, dayTitle, hhmm, shortDay, todayKey } from '@/lib/dates';
import { alarmMode } from '@/lib/alarm';
import { strap } from '@/lib/ble/client';
import { useApp } from '@/lib/store';
import { C, R, recoveryColor, S } from '@/theme';

// Sampled from WHOOP's 2025 home: a slate page, lighter flat cards.
const TRACK = '#30373C';

export default function Home() {
  const today = useToday();
  // The day picked with the arrows; null follows today, including across midnight.
  const [picked, setPicked] = useState<{ day: string; on: string } | null>(null);
  const day = picked && picked.on === today ? picked.day : today;
  const { data } = useDay(day);
  const usual = useUsual(day);
  const habits = useSleepHabits(day);
  const profile = useApp((s) => s.profile);
  const alarm = useApp((s) => s.alarm);
  const now = useNow();
  const { width } = useWindowDimensions();
  const m = data?.metrics ?? null;
  const isToday = day === today;
  const contentW = width - S.lg * 2;

  const go = (delta: number) => {
    const next = addDays(day, delta);
    if (next > today) return;
    Haptics.selectionAsync();
    setPicked(next === today ? null : { day: next, on: today });
  };
  const swipe = usePanGesture({
    activeOffsetX: [-30, 30],
    failOffsetY: [-15, 15],
    runOnJS: true,
    onDeactivate: (e) => {
      if (e.translationX > 60) go(-1);
      else if (e.translationX < -60) go(1);
    },
  });

  const dial = Math.min(100, (contentW - S.xl * 2) / 3);
  const open = (path: '/sleep' | '/recovery' | '/strain' | '/stress' | '/journal/log' | '/health') =>
    router.push({ pathname: path, params: { day } });

  const target = strainTarget(m?.recovery ?? null);
  const nowMin = clockMinutes(now);
  const wake = alarm.enabled ? alarm.hour * 60 + alarm.minute : (habits?.wake ?? 7 * 60);
  // Naps since this morning's sleep lower tonight's need.
  const napsSince = (data?.naps ?? []).filter((n) => !data?.sleep || n.end > data.sleep.end).reduce((t, n) => t + n.asleep, 0);
  const plan: Tonight | null = isToday
    ? tonight(profile, m, wake, habits?.efficiency ?? null, nowMin, alarm.goal ?? 'peak', napsSince)
    : null;
  const how = alarmMode(alarm);
  const evening = !isToday || nowMin >= 18 * 60;

  return (
    <Screen glow={C.pageTop} bg={C.page} overlay={<AddButton day={day} />}>
      <Header day={day} onPrev={() => go(-1)} onNext={isToday ? undefined : () => go(1)} />

      <GestureDetector gesture={swipe}>
        <View style={{ gap: S.md }}>
          <Text style={{ color: C.text, fontSize: 16, fontWeight: '300', letterSpacing: 4, textAlign: 'center' }}>BLOOP</Text>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: S.md }}>
            <Dial
              label="Sommeil"
              size={dial}
              color={C.sleep}
              progress={(m?.sleepPerformance ?? 0) / 100}
              value={m?.sleepPerformance != null ? String(m.sleepPerformance) : '--'}
              unit="%"
              onPress={() => open('/sleep')}
            />
            <Dial
              label="Recovery"
              size={dial}
              color={recoveryColor(m?.recovery ?? null)}
              progress={(m?.recovery ?? 0) / 100}
              value={m?.recovery != null ? String(m.recovery) : '--'}
              unit="%"
              onPress={() => open('/recovery')}
              delay={120}
            />
            <Dial
              label="Strain"
              size={dial}
              color={C.strain}
              progress={(m?.strain ?? 0) / 21}
              value={m?.strain != null ? m.strain.toFixed(1).replace('.', ',') : '--'}
              band={target ? [target[0] / 21, target[1] / 21] : null}
              onPress={() => open('/strain')}
              delay={240}
            />
          </View>
        </View>
      </GestureDetector>

      {m && m.baselineStatus === 'calibrating' && <CalibrationTile nights={Math.min(m.nightsOfData, 4)} />}

      {isToday && <PairingLost />}

      <View style={{ flexDirection: 'row', gap: S.md }}>
        <HealthTile day={day} onPress={() => open('/health')} />
        <StressTile day={day} stress={m?.stress} onPress={() => open('/stress')} />
      </View>

      <Text style={{ color: C.text, fontSize: 21, fontWeight: '600', marginTop: S.md }}>Ma journée</Text>

      <OutlookRow evening={evening} text={outlook({ recovery: m?.recovery ?? null, strain: m?.strain ?? null, evening, tonight: plan })} />

      <Activities data={data} onSleep={() => open('/sleep')} />

      {plan && (
        <TonightTile
          plan={plan}
          alarm={alarm.enabled ? (how === 'goal' ? 'Objectif atteint' : how === 'smart' ? `Fenêtre ${alarm.window} min` : 'Heure exacte') : null}
        />
      )}

      <JournalTile answered={data?.journal ?? 0} total={data?.journalTotal ?? 0} onPress={() => open('/journal/log')} />

      <View style={{ flexDirection: 'row', alignItems: 'baseline', marginTop: S.lg }}>
        <Text style={[caps(13), { color: C.text, flex: 1 }]}>Statistiques clés</Text>
        <Text style={[caps(10), { color: C.text3 }]}>vs. 30 jours précédents</Text>
      </View>
      <View style={{ gap: S.sm }}>
        <StatTile
          icon="waveform.path.ecg"
          label="VFC"
          value={m?.hrv != null ? `${m.hrv}` : null}
          unit="ms"
          now={m?.hrv ?? null}
          usual={usual?.hrv}
          usualText={usual?.hrv != null ? `${Math.round(usual.hrv)}` : null}
          tol={3}
          onPress={() => openTrend('hrv', day)}
        />
        <StatTile
          icon="heart"
          label="FC au repos"
          value={m?.restingHr != null ? `${m.restingHr}` : null}
          unit="bpm"
          now={m?.restingHr ?? null}
          usual={usual?.restingHr}
          usualText={usual?.restingHr != null ? `${Math.round(usual.restingHr)}` : null}
          good="down"
          tol={1}
          onPress={() => openTrend('restingHr', day)}
        />
        <StatTile
          icon="moon"
          label="Performance sommeil"
          value={m?.sleepPerformance != null ? `${m.sleepPerformance}` : null}
          unit="%"
          now={m?.sleepPerformance ?? null}
          usual={usual?.sleepPerformance}
          usualText={usual?.sleepPerformance != null ? `${Math.round(usual.sleepPerformance)} %` : null}
          tol={3}
          onPress={() => openTrend('sleepPerformance', day)}
        />
        <StatTile
          icon="bed.double"
          label="Heures de sommeil"
          value={m?.sleepMinutes != null ? hhmm(m.sleepMinutes) : null}
          now={m?.sleepMinutes ?? null}
          usual={data?.avg30.sleepMinutes}
          usualText={data?.avg30.sleepMinutes != null ? hhmm(data.avg30.sleepMinutes) : null}
          tol={10}
          onPress={() => openTrend('sleepHours', day)}
        />
        <StatTile
          icon="flame"
          label="Calories"
          value={m?.calories != null ? m.calories.toLocaleString('fr-FR') : null}
          now={m?.calories ?? null}
          usual={usual?.calories}
          usualText={usual?.calories != null ? Math.round(usual.calories).toLocaleString('fr-FR') : null}
          onPress={() => openTrend('calories', day)}
        />
      </View>

      {data && (
        <Tile onPress={() => openTrend('recovery', day)} style={{ gap: S.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.sm }}>
            <Icon name="figure.strengthtraining.traditional" size={16} color={C.text2} />
            <Text style={[caps(12), { color: C.text, flex: 1 }]}>Strain & Recovery</Text>
            <Icon name="chevron.right" size={13} color={C.text2} />
          </View>
          <StrainRecoveryChart
            strain={data.week.map((d) => d?.strain ?? null)}
            recovery={data.week.map((d) => d?.recovery ?? null)}
            labels={data.weekKeys.map((k) => shortDay(k, '\n'))}
            width={contentW - S.lg * 2}
          />
        </Tile>
      )}
    </Screen>
  );
}

function Header({ day, onPrev, onNext }: { day: string; onPrev: () => void; onNext?: () => void }) {
  const name = useApp((s) => s.profile.name);
  const battery = useApp((s) => s.battery);
  const charging = useApp((s) => s.charging);
  const mode = useApp((s) => s.mode);
  const initials = (name || 'B').slice(0, 1).toUpperCase();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <Pressable onPress={() => router.push('/profile')} hitSlop={10} accessibilityLabel="Profil">
        <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: C.avatar, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: C.text, fontSize: 15, fontWeight: '700' }}>{initials}</Text>
        </View>
      </Pressable>
      <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#2A3034', borderRadius: 10, height: 32 }}>
        <Pressable onPress={onPrev} hitSlop={10} style={{ paddingHorizontal: 10 }} accessibilityLabel="Jour précédent">
          <Icon name="chevron.left" size={12} color={C.text} />
        </Pressable>
        <View style={{ backgroundColor: '#404548', borderRadius: 8, height: 28, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={[caps(11), { color: C.text }]}>{dayTitle(day)}</Text>
        </View>
        <Pressable onPress={onNext} hitSlop={10} disabled={!onNext} style={{ paddingHorizontal: 10 }} accessibilityLabel="Jour suivant">
          <Icon name="chevron.right" size={12} color={onNext ? C.text : C.text3} />
        </Pressable>
      </View>
      {mode === 'demo' ? (
        <View style={{ backgroundColor: C.tileFill, borderRadius: R.pill, paddingHorizontal: 10, paddingVertical: 5 }}>
          <Text style={[caps(11), { color: C.yellow }]}>Démo</Text>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <SyncButton />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <Text style={{ color: battery != null && battery < 20 ? C.red : C.text2, fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
              {battery != null ? `${battery}%` : '—'}
            </Text>
            <Icon name={charging ? 'battery.100.bolt' : 'battery.75'} size={16} color={C.text2} />
          </View>
        </View>
      )}
    </View>
  );
}

/** Top-bar sync status: static when synced, spinning while syncing, warning tint when the strap is unreachable. Tap to sync. */
/** The one strap state a reconnect can't fix: the user has to act in iOS Settings. */
function PairingLost() {
  const mode = useApp((s) => s.mode);
  const pairingLost = useApp((s) => s.pairingLost);
  const device = useApp((s) => s.device);
  if (mode !== 'strap' || !pairingLost) return null;
  return (
    <Tile style={{ gap: S.xs, borderWidth: 1, borderColor: `${C.red}55` }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.sm }}>
        <Icon name="exclamationmark.triangle.fill" size={14} color={C.red} />
        <Text style={[caps(13), { color: C.text }]}>Association à refaire</Text>
      </View>
      <Text style={{ color: C.text2, fontSize: 14, lineHeight: 20 }}>
        Ton bracelet a été associé à un autre appareil. Va dans Réglages → Bluetooth, touche ⓘ à côté de « {device?.name ?? 'WHOOP'} » puis
        « Oublier cet appareil ». Bloop se reconnectera tout seul.
      </Text>
    </Tile>
  );
}

function SyncButton() {
  const mode = useApp((s) => s.mode);
  const conn = useApp((s) => s.conn);
  const syncing = useApp((s) => s.syncing);
  const lastSync = useApp((s) => s.lastSync);
  const device = useApp((s) => s.device);
  const pairingLost = useApp((s) => s.pairingLost);
  const busy = !!syncing;
  const rotation = useSharedValue(0);
  useEffect(() => {
    if (busy) {
      rotation.value = 0;
      rotation.value = withRepeat(withTiming(360, { duration: 1000, easing: Easing.linear }), -1, false);
    } else {
      cancelAnimation(rotation);
      rotation.value = 0;
    }
  }, [busy, rotation]);
  const spin = useAnimatedStyle(() => ({ transform: [{ rotate: `${rotation.value}deg` }] }));
  if (mode !== 'strap') return null;

  const bad = pairingLost || !device || (conn !== 'connected' && conn !== 'connecting');
  const color = busy ? C.text : pairingLost ? C.red : bad ? C.yellow : C.text2;
  let label: string;
  if (pairingLost) label = 'Association à refaire';
  else if (!device) label = 'Aucun bracelet associé';
  else if (busy) label = 'Synchronisation en cours';
  else if (conn === 'connected') label = lastSync ? `Synchronisé ${ago(lastSync)}` : 'Connecté, pas encore synchronisé';
  else if (conn === 'connecting') label = 'Recherche du bracelet';
  else label = lastSync ? `Hors ligne, dernière synchro ${ago(lastSync)}` : 'Hors ligne';

  const press = () => {
    Haptics.selectionAsync();
    if (!device) router.push('/pair');
    else if (conn === 'connected' && !busy) strap.syncNow();
    else if (!busy) router.push('/live');
  };
  return (
    <Pressable onPress={press} hitSlop={10} accessibilityRole="button" accessibilityLabel={label}>
      <Animated.View style={spin}>
        <Icon name={bad ? 'exclamationmark.arrow.triangle.2.circlepath' : 'arrow.triangle.2.circlepath'} size={16} color={color} />
      </Animated.View>
    </Pressable>
  );
}

function Dial(p: {
  label: string;
  size: number;
  color: string;
  progress: number;
  value: string;
  unit?: string;
  band?: [number, number] | null;
  onPress: () => void;
  delay?: number;
}) {
  const empty = p.value === '--';
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        p.onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={`${p.label} ${empty ? 'pas encore de score' : `${p.value}${p.unit ?? ''}`}`}
      style={({ pressed }) => ({ alignItems: 'center', gap: S.sm, transform: [{ scale: pressed ? 0.96 : 1 }] })}
    >
      <Ring progress={p.progress} color={p.color} size={p.size} stroke={p.size * 0.085} track={TRACK} band={p.band} delay={p.delay}>
        <Text style={{ color: empty ? C.text3 : C.text, fontVariant: ['tabular-nums'] }}>
          <Text style={{ fontSize: p.size * 0.27, fontWeight: '700', letterSpacing: -0.5 }}>{p.value}</Text>
          {p.unit && <Text style={{ fontSize: p.size * 0.17, fontWeight: '700' }}>{p.unit}</Text>}
        </Text>
      </Ring>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Text style={[caps(11), { color: C.text }]}>{p.label}</Text>
        <Icon name="chevron.right" size={8} color={C.text2} />
      </View>
    </Pressable>
  );
}

function TileTitle({ children }: { children: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85} style={[caps(11), { color: C.text, letterSpacing: 1 }]}>
        {children}
      </Text>
      <Icon name="chevron.right" size={11} color={C.text2} />
    </View>
  );
}

function HealthTile({ day, onPress }: { day: string; onPress: () => void }) {
  const h = useHealth(day);
  const ready = !!h && h.hasNight && h.measured > 0;
  const out = h ? h.measured - h.inRange : 0;
  const color = !ready ? C.text3 : out === 0 ? C.green : C.yellow;
  return (
    <View style={{ flex: 1 }}>
      <Tile onPress={onPress} style={{ gap: S.md, flex: 1, padding: S.md + 2 }}>
        <TileTitle>Moniteur de santé</TileTitle>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.sm }}>
          <View style={{ width: 24, height: 24, borderRadius: 5, backgroundColor: ready ? `${color}22` : 'rgba(255,255,255,0.1)', alignItems: 'center', justifyContent: 'center' }}>
            {ready ? (
              <Icon name={out === 0 ? 'checkmark' : 'exclamationmark'} size={13} color={color} />
            ) : (
              <Text style={{ color: C.text3, fontWeight: '700' }}>–</Text>
            )}
          </View>
          <View style={{ flex: 1 }}>
            {ready ? (
              <>
                <Text style={[caps(10), { color, lineHeight: 14 }]}>{out === 0 ? 'Dans la norme' : 'Hors norme'}</Text>
                <Text style={{ color: C.text2, fontSize: 12 }}>{`${h!.inRange}/${h!.measured} mesures`}</Text>
              </>
            ) : (
              <Text style={{ color: C.text2, fontSize: 12 }}>{!h || !h.hasNight ? 'En attente' : 'Calibrage'}</Text>
            )}
          </View>
        </View>
      </Tile>
    </View>
  );
}

function StressTile({ day, stress, onPress }: { day: string; stress: Parameters<typeof lastStress>[0]; onPress: () => void }) {
  const isToday = day === todayKey();
  // Same source as the stress screen: the live value when the strap streams, else the last stored point.
  const live = useLiveStress();
  const last = lastStress(stress, dayBounds(day)[0]);
  const shown: { value: number; label: string } | null =
    isToday && live.value !== null
      ? { value: live.value, label: 'En direct' }
      : isToday
        ? last
          ? { value: last.value, label: clock(last.ts + STRESS_BUCKET_S) }
          : null
        : stress?.avg != null
          ? { value: stress.avg, label: 'Moyenne' }
          : null;
  const level = shown ? stressLevel(shown.value) : null;
  const color = level ? STRESS_COLOR[level] : C.text3;
  return (
    <View style={{ flex: 1 }}>
      <Tile onPress={onPress} style={{ gap: S.md, flex: 1, padding: S.md + 2 }}>
        <TileTitle>Moniteur de stress</TileTitle>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.sm }}>
          <View style={{ minWidth: 30, height: 24, borderRadius: 5, paddingHorizontal: 4, backgroundColor: shown ? `${color}22` : 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color, fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
              {shown ? shown.value.toFixed(1).replace('.', ',') : '–'}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[caps(10), { color, lineHeight: 14 }]}>{level ? STRESS_LABEL[level] : 'Pas de mesure'}</Text>
            <Text style={{ color: C.text2, fontSize: 12 }}>{shown ? shown.label : 'Porte le bracelet'}</Text>
          </View>
        </View>
      </Tile>
    </View>
  );
}

function AddButton({ day }: { day: string }) {
  const insets = useSafeAreaInsets();
  const actions: { label: string; run: () => void }[] = [
    { label: 'Remplir le journal', run: () => router.push('/journal/log') },
    { label: 'Ajouter un sommeil / une sieste', run: () => openSleepEditor(day) },
    { label: 'Régler le réveil', run: () => router.push('/alarm') },
    { label: 'Respiration guidée', run: () => router.push('/breathe') },
    { label: 'Fréquence cardiaque en direct', run: () => router.push('/live') },
  ];
  const show = () => {
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { options: [...actions.map((a) => a.label), 'Annuler'], cancelButtonIndex: actions.length },
        (i) => actions[i]?.run(),
      );
    } else {
      Alert.alert('Ajouter', undefined, [...actions.map((a) => ({ text: a.label, onPress: a.run })), { text: 'Annuler', style: 'cancel' as const }]);
    }
  };
  return (
    <Pressable
      onPress={show}
      accessibilityLabel="Ajouter"
      style={({ pressed }) => ({
        position: 'absolute',
        right: S.lg,
        // The tab bar floats over the content: clear it on every iPhone (its inset already counts the bar).
        bottom: Math.max(insets.bottom, 96) + S.sm,
        width: 54,
        height: 54,
        borderRadius: 27,
        backgroundColor: C.text,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.85 : 1,
        shadowColor: '#000',
        shadowOpacity: 0.4,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 4 },
      })}
    >
      <Icon name="plus" size={24} color={C.bg} />
    </Pressable>
  );
}

/** WHOOP's assistant line under "My Day": a neutral row with the logo that opens onto the day's reading. */
function OutlookRow({ evening, text }: { evening: boolean; text: string }) {
  const [openText, setOpen] = useState(false);
  return (
    <Tile onPress={() => setOpen((o) => !o)} style={{ gap: S.md, paddingVertical: S.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
        <View style={{ width: 26, height: 26, borderRadius: 13, borderWidth: 1.5, borderColor: '#7C8CFF', alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: C.text, fontSize: 12, fontWeight: '700' }}>B</Text>
        </View>
        <Text style={{ color: C.text, fontSize: 16, flex: 1 }}>{evening ? 'Ton bilan de la journée' : 'Ton aperçu du jour'}</Text>
        <Icon name={openText ? 'chevron.down' : 'chevron.right'} size={13} color={C.text2} />
      </View>
      {openText && <Text style={{ color: C.text2, fontSize: 15, lineHeight: 21 }}>{text}</Text>}
    </Tile>
  );
}

function Activities({ data, onSleep }: { data: ReturnType<typeof useDay>['data']; onSleep: () => void }) {
  const rows: {
    key: string;
    chip: string;
    color: string;
    icon: SFSymbol;
    value: string;
    title: string;
    /** Under the title: a detected activity not classified yet. */
    hint?: string;
    start: number;
    end: number;
    onPress?: () => void;
    /** Long press: WHOOP's "Modifier" on a sleep. */
    onLongPress?: () => void;
  }[] = [];
  const day = data?.day ?? '';
  // A sleep opens its screen; holding it offers to edit it there or here. A nap opens its editor.
  const sleepMenu = (s: { start: number }) => () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const actions: { label: string; run: () => void }[] = [
      { label: 'Voir le sommeil', run: onSleep },
      { label: 'Modifier les horaires', run: () => openSleepEditor(day, s) },
    ];
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { options: [...actions.map((a) => a.label), 'Annuler'], cancelButtonIndex: actions.length },
        (i) => actions[i]?.run(),
      );
    } else {
      Alert.alert('Sommeil', undefined, [...actions.map((a) => ({ text: a.label, onPress: a.run })), { text: 'Annuler', style: 'cancel' as const }]);
    }
  };
  if (data?.sleep)
    rows.push({
      key: 's',
      chip: '#6C8DAA',
      color: C.sleep,
      icon: 'moon.fill',
      value: hhmm(data.sleep.asleep),
      title: 'Sommeil',
      hint: data.sleep.edited ? 'Modifié' : undefined,
      start: data.sleep.start,
      end: data.sleep.end,
      onPress: onSleep,
      onLongPress: sleepMenu(data.sleep),
    });
  data?.naps.forEach((n) =>
    rows.push({
      key: `n${n.start}`,
      chip: '#6C8DAA',
      color: C.sleep,
      icon: 'moon.zzz.fill',
      value: hhmm(n.asleep),
      title: 'Sieste',
      hint: n.edited ? 'Modifiée' : undefined,
      start: n.start,
      end: n.end,
      onPress: () => openSleepEditor(day, n),
    }),
  );
  data?.workouts.forEach((w) =>
    rows.push({
      key: `w${w.start}`,
      chip: C.strain,
      color: C.strain,
      icon: workoutIcon(w),
      value: w.strain.toFixed(1).replace('.', ','),
      title: workoutName(w),
      hint: unconfirmed(w) ? 'À confirmer' : undefined,
      start: w.start,
      end: w.end,
      onPress: () => openActivity(w),
    }),
  );
  return (
    <Tile style={{ gap: S.md }}>
      <Text style={[caps(12), { color: C.text }]}>Activités du jour</Text>
      {rows.length === 0 && (
        <Text style={{ color: C.text2, fontSize: 14, lineHeight: 20 }}>
          Ton sommeil et tes séances apparaîtront ici après la synchro du bracelet.
        </Text>
      )}
      {rows.map((r) => (
        <Pressable
          key={r.key}
          onPress={r.onPress}
          onLongPress={r.onLongPress}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: S.md,
            backgroundColor: 'rgba(255,255,255,0.05)',
            borderRadius: 10,
            padding: S.sm,
            opacity: pressed && r.onPress ? 0.7 : 1,
          })}
        >
          <View style={{ width: 96, height: 44, borderRadius: 8, backgroundColor: r.chip, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <Icon name={r.icon} size={15} color={C.text} />
            <Text style={{ color: C.text, fontSize: 19, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{r.value}</Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text numberOfLines={1} style={[caps(13), { color: C.text }]}>
              {r.title}
            </Text>
            {r.hint && <Text style={{ color: C.text2, fontSize: 11 }}>{r.hint}</Text>}
          </View>
          <View style={{ alignItems: 'flex-end', gap: 2 }}>
            <Text style={{ color: C.text2, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{clock(r.start)}</Text>
            <Text style={{ color: C.text2, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{clock(r.end)}</Text>
          </View>
          <View style={{ width: 2, height: 30, borderRadius: 1, backgroundColor: r.color, marginRight: S.xs }} />
        </Pressable>
      ))}
    </Tile>
  );
}

/** WHOOP's "Tonight's Sleep": recommended bedtime – – – wake time, and the alarm. */
function TonightTile({ plan, alarm }: { plan: Tonight; alarm: string | null }) {
  return (
    <Tile onPress={() => router.push('/alarm')} style={{ gap: S.lg }}>
      <TileTitle>Sommeil de ce soir</TileTitle>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
        <View style={{ flex: 1, alignItems: 'center', gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="sunset" size={16} color={C.text2} />
            <Text style={{ color: C.text, fontSize: 28, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
              {plan.now ? 'Maintenant' : clockOf(plan.bedtime)}
            </Text>
          </View>
          <Text style={[caps(10), { color: C.text2, textAlign: 'center' }]}>Coucher recommandé</Text>
        </View>
        <View style={{ width: 36, marginTop: 18, borderTopWidth: 1, borderStyle: 'dashed', borderColor: C.text3 }} />
        <View style={{ flex: 1, alignItems: 'center', gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="sunrise" size={16} color={C.text2} />
            <Text style={{ color: C.text, fontSize: 28, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{clockOf(plan.wake)}</Text>
          </View>
          {alarm ? (
            <View style={{ alignItems: 'center' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: C.green }} />
                <Text style={[caps(10), { color: C.green }]}>Réveil activé</Text>
              </View>
              <Text style={[caps(10), { color: C.text2 }]}>{alarm}</Text>
            </View>
          ) : (
            <Text style={[caps(10), { color: '#FFA624' }]}>Réveil désactivé</Text>
          )}
        </View>
      </View>
      <Text style={{ color: C.text3, fontSize: 12, textAlign: 'center' }}>
        {plan.goal === 'peak'
          ? `Pour dormir ${hhmm(plan.sleep)}, ton besoin de cette nuit.`
          : `Pour dormir ${hhmm(plan.sleep)}, ${Math.round(SLEEP_GOALS[plan.goal] * 100)} % de ton besoin de cette nuit (${hhmm(plan.need)}).`}
      </Text>
      <View style={{ height: 44, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.08)', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: S.sm }}>
        <Icon name={alarm ? 'pencil' : 'alarm'} size={15} color={C.text} />
        <Text style={[caps(12), { color: C.text }]}>{alarm ? 'Modifier le réveil' : 'Régler le réveil'}</Text>
      </View>
    </Tile>
  );
}

function JournalTile({ answered, total, onPress }: { answered: number; total: number; onPress: () => void }) {
  const done = total > 0 && answered >= total;
  return (
    <Tile onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
      <View style={{ width: 34, height: 34, borderRadius: 8, backgroundColor: done ? `${C.green}22` : 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={done ? 'checkmark' : 'book.closed'} size={15} color={done ? C.green : C.text2} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[caps(12), { color: C.text }]}>Journal</Text>
        <Text style={{ color: C.text2, fontSize: 14 }}>
          {answered ? `${answered}/${total} réponses` : '30 secondes pour relier tes habitudes à ta Recovery'}
        </Text>
      </View>
      <Icon name="chevron.right" size={13} color={C.text2} />
    </Tile>
  );
}

function StatTile(p: {
  icon: SFSymbol;
  label: string;
  value: string | null;
  unit?: string;
  now: number | null;
  usual: number | null | undefined;
  usualText: string | null;
  good?: 'up' | 'down';
  tol?: number;
  onPress: () => void;
}) {
  return (
    <Tile onPress={p.onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: S.md, paddingVertical: S.md }}>
      <Icon name={p.icon} size={18} color={C.text2} />
      <Text style={[caps(12), { color: C.text, flex: 1 }]}>{p.label}</Text>
      <View style={{ alignItems: 'flex-end' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Text style={{ color: p.value ? C.text : C.text3, fontVariant: ['tabular-nums'] }}>
            <Text style={{ fontSize: 26, fontWeight: '700' }}>{p.value ?? '—'}</Text>
            {p.value && p.unit ? <Text style={{ fontSize: 13, fontWeight: '600', color: C.text2 }}>{` ${p.unit}`}</Text> : null}
          </Text>
          <Trend now={p.now} usual={p.usual} good={p.good ?? 'up'} tol={p.tol ?? 0} />
        </View>
        {p.usualText && <Text style={{ color: C.text3, fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'], marginRight: 14 }}>{p.usualText}</Text>}
      </View>
    </Tile>
  );
}

/** WHOOP's "You're Almost There!": the nights left before the Recovery, with a count chip. */
function CalibrationTile({ nights }: { nights: number }) {
  const left = 4 - nights;
  return (
    <Tile style={{ flexDirection: 'row', gap: S.md }}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ color: C.text, fontSize: 16, fontWeight: '600' }}>{left <= 1 ? 'Presque prêt !' : 'Calibrage en cours'}</Text>
        <Text style={{ color: C.text2, fontSize: 14, lineHeight: 19 }}>
          {left <= 1
            ? 'Encore une nuit avant ta première Recovery. Reviens demain matin au réveil.'
            : `Encore ${left} nuits avant ta première Recovery : elle se compare à ta propre base, pas à une moyenne.`}
        </Text>
      </View>
      <View style={{ width: 28, height: 52, borderRadius: 6, backgroundColor: '#3A4045', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
        <Icon name="checkmark" size={12} color={C.text} />
        <Text style={{ color: C.text2, fontSize: 12, fontWeight: '700' }}>{nights}</Text>
      </View>
    </Tile>
  );
}
