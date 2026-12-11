import * as Haptics from 'expo-haptics';
import { router, Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { caps, DetailHeader, PanelButton } from '@/components/panel';
import { STRESS_COLOR } from '@/components/stress';
import { Screen, Tile } from '@/components/ui';
import { useLiveStress } from '@/hooks/use-live-stress';
import { stressLevel } from '@/lib/analytics/stress';
import { C, S } from '@/theme';

/** One decimal, French comma. */
const dec = (v: number) => v.toFixed(1).replace('.', ',');

/** 4 s in, 6 s out: 6 breaths/min, the slow "resonance" pace that raises HRV and calms the heart. */
const INHALE_MS = 4000;
const EXHALE_MS = 6000;
const DURATION_S = 180;

type Snapshot = { stress: number | null; hr: number | null };

export default function Breathe() {
  const live = useLiveStress();
  const [phase, setPhase] = useState<'idle' | 'in' | 'out' | 'done'>('idle');
  const [left, setLeft] = useState(DURATION_S);
  const [start, setStart] = useState<Snapshot | null>(null);
  const [end, setEnd] = useState<Snapshot | null>(null);
  const liveRef = useRef<Snapshot>({ stress: live.value, hr: live.hr });
  useEffect(() => {
    liveRef.current = { stress: live.value, hr: live.hr };
  }, [live.value, live.hr]);

  const scale = useSharedValue(0.55);
  const circle = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));

  useEffect(() => {
    if (phase !== 'in' && phase !== 'out') return;
    const inhale = phase === 'in';
    Haptics.impactAsync(inhale ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light);
    scale.set(
      withTiming(inhale ? 1 : 0.55, {
        duration: inhale ? INHALE_MS : EXHALE_MS,
        easing: Easing.inOut(Easing.sin),
      }),
    );
    const id = setTimeout(() => setPhase((p) => (p === 'done' ? p : inhale ? 'out' : 'in')), inhale ? INHALE_MS : EXHALE_MS);
    return () => clearTimeout(id);
  }, [phase, scale]);

  const running = phase === 'in' || phase === 'out';
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      setLeft((l) => {
        if (l <= 1) {
          clearInterval(id);
          setEnd(liveRef.current);
          setPhase('done');
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          return 0;
        }
        return l - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [running]);

  const begin = () => {
    setStart(liveRef.current);
    setEnd(null);
    setLeft(DURATION_S);
    setPhase('in');
  };

  const color = live.value === null ? C.sleep : STRESS_COLOR[stressLevel(live.value)];

  const bigNum = { fontSize: 30, fontWeight: '700' as const, fontVariant: ['tabular-nums' as const] };

  return (
    <Screen glow={C.pageTop} bg={C.page}>
      <Stack.Screen options={{ headerShown: false }} />
      <DetailHeader title="Respiration guidée" />
      <Text style={{ color: C.text2, fontSize: 14, lineHeight: 20, textAlign: 'center' }}>
        Inspire quand le cercle grandit, expire lentement quand il se resserre. Le téléphone vibre à chaque changement.
      </Text>

      <View style={{ height: 300, alignItems: 'center', justifyContent: 'center' }}>
        <Animated.View
          style={[
            { width: 260, height: 260, borderRadius: 130, backgroundColor: `${C.sleep}33`, borderWidth: 2, borderColor: C.sleep },
            circle,
          ]}
        />
        <View style={{ position: 'absolute', alignItems: 'center', gap: S.xs }}>
          <Text style={[caps(18), { color: C.text, letterSpacing: 2 }]}>
            {phase === 'in' ? 'Inspire' : phase === 'out' ? 'Expire' : phase === 'done' ? 'Terminé' : 'Prêt ?'}
          </Text>
          {(phase === 'in' || phase === 'out') && (
            <Text style={{ color: C.text2, fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
              {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
            </Text>
          )}
        </View>
      </View>

      <View style={{ flexDirection: 'row', gap: S.md }}>
        <Tile style={{ flex: 1, gap: 2 }}>
          <Text style={[caps(11), { color: C.text2 }]}>Stress</Text>
          <Text style={[bigNum, { color }]}>{live.value === null ? '—' : dec(live.value)}</Text>
        </Tile>
        <Tile style={{ flex: 1, gap: 2 }}>
          <Text style={[caps(11), { color: C.text2 }]}>FC</Text>
          <Text style={[bigNum, { color: C.text }]}>{live.hr ?? '—'}</Text>
        </Tile>
      </View>

      {phase === 'done' && start && end && (
        <Tile style={{ gap: S.sm }}>
          <Text style={[caps(12), { color: C.text }]}>Résultat</Text>
          <Text style={{ color: C.text2, fontSize: 15, lineHeight: 21 }}>
            Stress {start.stress == null ? '—' : dec(start.stress)} → {end.stress == null ? '—' : dec(end.stress)} · FC {start.hr ?? '—'} → {end.hr ?? '—'} bpm
          </Text>
        </Tile>
      )}

      {phase === 'idle' || phase === 'done' ? (
        <PanelButton title={phase === 'done' ? 'Recommencer' : 'Commencer · 3 min'} icon="wind" onPress={begin} />
      ) : (
        <PanelButton
          title="Arrêter"
          kind="secondary"
          onPress={() => {
            setEnd(liveRef.current);
            setPhase('done');
          }}
        />
      )}
      {phase === 'done' && <PanelButton title="Fermer" kind="secondary" onPress={() => router.back()} />}
    </Screen>
  );
}
