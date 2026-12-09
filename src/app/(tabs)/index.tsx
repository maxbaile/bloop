import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';

import { Ring } from '@/components/ring';
import { STRESS_COLOR, STRESS_LABEL, StressChart, stressNow, stressShown } from '@/components/stress';
import { Body, Label, Num } from '@/components/text';
import { Card, Empty, Icon, Pill, Screen, Section, StatRow } from '@/components/ui';
import { useDay } from '@/hooks/use-day';
import { useHealth } from '@/hooks/use-health';
import { formatAlarm } from '@/lib/alarm';
import { JOURNAL_QUESTIONS } from '@/lib/analytics/journal';
import { stressLevel } from '@/lib/analytics/stress';
import { addDays, ago, clock, dayTitle, hm, todayKey } from '@/lib/dates';
import { useApp } from '@/lib/store';
import { C, recoveryColor, S } from '@/theme';

export default function Home() {
  const [day, setDay] = useState(todayKey());
  const { data } = useDay(day);
  const { width } = useWindowDimensions();
  const m = data?.metrics ?? null;
  const isToday = day === todayKey();

  const go = (delta: number) => {
    const next = addDays(day, delta);
    if (next > todayKey()) return;
    Haptics.selectionAsync();
    setDay(next);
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

  const dial = Math.min(118, (width - S.lg * 2 - S.lg * 2) / 3);
  const open = (path: '/sleep' | '/recovery' | '/strain' | '/stress' | '/journal' | '/health') =>
    router.push({ pathname: path, params: { day } });

  const usual = (v: number | null | undefined, avg: number | undefined, fmt: (x: number) => string) =>
    v != null && avg ? { value: fmt(avg), delta: (v - avg) / avg } : null;

  return (
    <Screen glow={m?.recovery != null ? `${recoveryColor(m.recovery)}22` : C.bgTop}>
      <Header day={day} onPrev={() => go(-1)} onNext={isToday ? undefined : () => go(1)} />

      <GestureDetector gesture={swipe}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: S.md }}>
          <Dial
            label="Sommeil"
            size={dial}
            color={C.sleep}
            progress={(m?.sleepPerformance ?? 0) / 100}
            value={m?.sleepPerformance != null ? `${m.sleepPerformance}%` : '—'}
            onPress={() => open('/sleep')}
          />
          <Dial
            label="Recovery"
            size={dial}
            color={recoveryColor(m?.recovery ?? null)}
            progress={(m?.recovery ?? 0) / 100}
            value={m?.recovery != null ? `${m.recovery}%` : '—'}
            onPress={() => open('/recovery')}
            delay={120}
          />
          <Dial
            label="Strain"
            size={dial}
            color={C.strain}
            progress={(m?.strain ?? 0) / 21}
            value={m?.strain != null ? m.strain.toFixed(1) : '—'}
            onPress={() => open('/strain')}
            delay={240}
          />
        </View>
      </GestureDetector>

      {m && m.baselineStatus === 'calibrating' && (
        <Card style={{ flexDirection: 'row', gap: S.md, alignItems: 'center' }}>
          <Icon name="hourglass" color={C.yellow} />
          <View style={{ flex: 1 }}>
            <Label color={C.text}>Calibrage en cours · {Math.min(m.nightsOfData, 4)}/4 nuits</Label>
            <Body size={13} color={C.text2}>
              Ta Recovery apparaîtra après 4 nuits : elle se compare à ta propre base, pas à une moyenne.
            </Body>
          </View>
        </Card>
      )}

      {isToday && <StrapStatus />}

      <StressCard day={day} stress={m?.stress} width={width} onPress={() => open('/stress')} />

      <HealthCard day={day} onPress={() => open('/health')} />

      <View style={{ flexDirection: 'row', gap: S.md }}>
        <MiniCard
          icon="book.closed.fill"
          color={C.green}
          title="Journal"
          value={data?.journal ? `${data.journal}/${JOURNAL_QUESTIONS.length}` : 'À remplir'}
          sub={data?.journal ? 'réponses' : '30 secondes'}
          onPress={() => open('/journal')}
        />
        <AlarmCard />
      </View>

      <Section title="Activités du jour">
        {!data?.sleep && (data?.workouts.length ?? 0) === 0 && (
          <Empty title="Rien pour l'instant" body="Ton sommeil et tes séances apparaîtront ici après la synchro du bracelet." />
        )}
        {data?.sleep && (
          <ActivityRow
            color={C.sleep}
            icon="moon.fill"
            title="Sommeil"
            value={hm(data.sleep.asleep)}
            sub={`${clock(data.sleep.start)} – ${clock(data.sleep.end)}`}
            onPress={() => open('/sleep')}
          />
        )}
        {data?.naps.map((n) => (
          <ActivityRow key={n.start} color={C.sleep} icon="moon.zzz.fill" title="Sieste" value={hm(n.asleep)} sub={`${clock(n.start)} – ${clock(n.end)}`} />
        ))}
        {data?.workouts.map((w) => (
          <ActivityRow
            key={w.start}
            color={C.strain}
            icon="figure.run"
            title="Activité"
            value={w.strain.toFixed(1)}
            sub={`${clock(w.start)} – ${clock(w.end)} · ${Math.round((w.end - w.start) / 60)} min · ${w.avgHr} bpm`}
            onPress={() => open('/strain')}
          />
        ))}
      </Section>

      <Section title="Statistiques clés">
        <Card style={{ paddingVertical: S.xs }}>
          <StatRow
            icon="waveform.path.ecg"
            label="VFC (HRV)"
            value={m?.hrv != null ? String(m.hrv) : null}
            unit="ms"
            usual={usual(m?.hrv, data?.avg30.hrv, (x) => `${Math.round(x)} ms`)}
          />
          <StatRow
            icon="heart.fill"
            label="FC au repos"
            value={m?.restingHr != null ? String(m.restingHr) : null}
            unit="bpm"
            higherIsBetter={false}
            usual={usual(m?.restingHr, data?.avg30.restingHr, (x) => `${Math.round(x)} bpm`)}
          />
          <StatRow
            icon="bed.double.fill"
            label="Heures de sommeil"
            value={m?.sleepMinutes != null ? hm(m.sleepMinutes) : null}
            usual={usual(m?.sleepMinutes, data?.avg30.sleepMinutes, hm)}
          />
          <StatRow
            icon="flame.fill"
            label="Calories"
            value={m?.calories != null ? m.calories.toLocaleString('fr-FR') : null}
            unit="kcal"
            usual={usual(m?.calories, data?.avg30.calories, (x) => `${Math.round(x).toLocaleString('fr-FR')}`)}
            last
          />
        </Card>
      </Section>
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
      <Pressable onPress={() => router.push('/profile')} hitSlop={10}>
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: C.cardHigh, alignItems: 'center', justifyContent: 'center' }}>
          <Num size={17}>{initials}</Num>
        </View>
      </Pressable>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
        <Pressable onPress={onPrev} hitSlop={14}>
          <Icon name="chevron.left" size={14} color={C.text2} />
        </Pressable>
        <Label size={16} color={C.text} style={{ minWidth: 130, textAlign: 'center' }}>
          {dayTitle(day)}
        </Label>
        <Pressable onPress={onNext} hitSlop={14} disabled={!onNext}>
          <Icon name="chevron.right" size={14} color={onNext ? C.text2 : 'transparent'} />
        </Pressable>
      </View>
      {mode === 'demo' ? (
        <Pill>
          <Label size={11} color={C.yellow}>
            Démo
          </Label>
        </Pill>
      ) : (
        <Pill>
          <Icon name={charging ? 'battery.100.bolt' : 'battery.75'} size={14} color={battery != null && battery < 20 ? C.red : C.text2} />
          <Label size={12} color={C.text2}>
            {battery != null ? `${battery}%` : '—'}
          </Label>
        </Pill>
      )}
    </View>
  );
}

function Dial(p: {
  label: string;
  size: number;
  color: string;
  progress: number;
  value: string;
  onPress: () => void;
  delay?: number;
}) {
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        p.onPress();
      }}
      style={({ pressed }) => ({ alignItems: 'center', gap: S.sm, transform: [{ scale: pressed ? 0.96 : 1 }] })}>
      <Ring progress={p.progress} color={p.color} size={p.size} delay={p.delay}>
        <Num size={p.size * 0.27}>{p.value}</Num>
      </Ring>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
        <Label size={13} color={C.text}>
          {p.label}
        </Label>
        <Icon name="chevron.right" size={9} color={C.text3} />
      </View>
    </Pressable>
  );
}

function ActivityRow(p: { color: string; icon: Parameters<typeof Icon>[0]['name']; title: string; value: string; sub: string; onPress?: () => void }) {
  return (
    <Card onPress={p.onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: S.md, padding: S.md }}>
      <View style={{ width: 54, height: 54, borderRadius: 10, backgroundColor: `${p.color}26`, alignItems: 'center', justifyContent: 'center' }}>
        <Num size={18} color={p.color}>
          {p.value}
        </Num>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon name={p.icon} size={13} color={p.color} />
          <Label color={C.text}>{p.title}</Label>
        </View>
        <Body size={13} color={C.text2}>
          {p.sub}
        </Body>
      </View>
      {p.onPress && <Icon name="chevron.right" size={12} color={C.text3} />}
    </Card>
  );
}

function StrapStatus() {
  const mode = useApp((s) => s.mode);
  const conn = useApp((s) => s.conn);
  const hr = useApp((s) => s.hr);
  const syncing = useApp((s) => s.syncing);
  const lastSync = useApp((s) => s.lastSync);
  const lastRecords = useApp((s) => s.lastSyncRecords);
  const recompute = useApp((s) => s.recompute);
  const device = useApp((s) => s.device);
  const pairingLost = useApp((s) => s.pairingLost);
  if (mode !== 'strap') return null;

  if (pairingLost) {
    return (
      <Card style={{ gap: S.xs, borderWidth: 1, borderColor: `${C.red}55` }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.sm }}>
          <Icon name="exclamationmark.triangle.fill" size={14} color={C.red} />
          <Label color={C.text}>Association à refaire</Label>
        </View>
        <Body size={14} color={C.text2}>
          Ton bracelet a été associé à un autre appareil. Va dans Réglages → Bluetooth, touche ⓘ à côté de « {device?.name ?? 'WHOOP'} » puis
          « Oublier cet appareil ». Bloop se reconnectera tout seul.
        </Body>
      </Card>
    );
  }

  let status: string;
  if (!device) status = 'Aucun bracelet associé';
  else if (syncing) status = `Synchronisation… ${syncing.records} enregistrements`;
  else if (recompute) status = `Analyse… ${recompute.done}/${recompute.total} jours`;
  else if (conn === 'connected')
    status = lastSync
      ? `Synchronisé ${ago(lastSync)}${lastRecords !== null ? ` · ${lastRecords} enreg.` : ''}`
      : 'Connecté';
  else if (conn === 'connecting') status = 'Recherche du bracelet…';
  else if (conn === 'bluetoothOff') status = 'Bluetooth désactivé';
  else if (conn === 'unavailable') status = 'Bluetooth indisponible (build de dev requis)';
  else status = lastSync ? `Hors ligne · synchro ${ago(lastSync)}` : 'Hors ligne';

  return (
    <Card onPress={() => router.push(device ? '/live' : '/pair')} style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
      <View
        style={{
          width: 10,
          height: 10,
          borderRadius: 5,
          backgroundColor: conn === 'connected' ? C.green : conn === 'connecting' ? C.yellow : C.text3,
        }}
      />
      <Body size={14} color={C.text2} style={{ flex: 1 }}>
        {status}
      </Body>
      {conn === 'connected' && hr != null && (
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
          <Icon name="heart.fill" size={12} color={C.red} />
          <Num size={22}>{hr}</Num>
          <Label size={11} color={C.text2}>
            bpm
          </Label>
        </View>
      )}
    </Card>
  );
}

function StressCard({
  day,
  stress,
  width,
  onPress,
}: {
  day: string;
  stress: Parameters<typeof stressNow>[0];
  width: number;
  onPress: () => void;
}) {
  const value = stressShown(stress, day);
  const level = value === null ? null : stressLevel(value);
  const color = level ? STRESS_COLOR[level] : C.text3;
  return (
    <Card onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: S.lg }}>
      <View style={{ gap: 2, minWidth: 92 }}>
        <Label size={12} color={C.text2}>
          Stress
        </Label>
        <Num size={34} color={color}>
          {value === null ? '—' : value.toFixed(1)}
        </Num>
        <Label size={12} color={color}>
          {level ? STRESS_LABEL[level] : 'Pas de mesure'}
        </Label>
      </View>
      <View style={{ flex: 1 }}>
        {stress ? <StressChart stress={stress} width={width - S.lg * 4 - 92 - S.lg} height={56} axis={false} /> : null}
      </View>
      <Icon name="chevron.right" size={12} color={C.text3} />
    </Card>
  );
}

function MiniCard({
  icon,
  color,
  title,
  value,
  sub,
  onPress,
}: {
  icon: Parameters<typeof Icon>[0]['name'];
  color: string;
  title: string;
  value: string;
  sub: string;
  onPress: () => void;
}) {
  return (
    <View style={{ flex: 1 }}>
      <Card onPress={onPress} style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon name={icon} color={color} size={14} />
          <Label size={12} color={C.text2}>
            {title}
          </Label>
        </View>
        <Num size={26}>{value}</Num>
        <Label size={11} color={C.text3}>
          {sub}
        </Label>
      </Card>
    </View>
  );
}

function AlarmCard() {
  const alarm = useApp((s) => s.alarm);
  return (
    <MiniCard
      icon="alarm.fill"
      color={C.rem}
      title="Réveil"
      value={alarm.enabled ? formatAlarm(alarm) : 'Off'}
      sub={alarm.enabled ? (alarm.window ? `fenêtre ${alarm.window} min` : 'heure exacte') : 'réveil intelligent'}
      onPress={() => router.push('/alarm')}
    />
  );
}

function HealthCard({ day, onPress }: { day: string; onPress: () => void }) {
  const h = useHealth(day);
  const out = h ? h.measured - h.inRange : 0;
  const color = !h || h.measured === 0 ? C.text3 : out === 0 ? C.green : out === 1 ? C.yellow : C.red;
  return (
    <Card onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
      <Icon name="cross.case.fill" color={color} />
      <View style={{ flex: 1, gap: 2 }}>
        <Label size={12} color={C.text2}>
          Moniteur de santé
        </Label>
        <Body size={14} color={h?.measured ? C.text : C.text2}>
          {!h || !h.hasNight
            ? 'Après ta prochaine nuit'
            : h.measured === 0
              ? 'Calibrage : ta norme arrive après 4 nuits'
              : out === 0
                ? `${h.inRange}/${h.measured} dans ta norme`
                : `${out} mesure${out > 1 ? 's' : ''} hors norme · ${h.inRange}/${h.measured}`}
        </Body>
      </View>
      <Icon name="chevron.right" size={12} color={C.text3} />
    </Card>
  );
}
