import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { STRESS_COLOR } from '@/components/stress';
import { Body, Label, Num } from '@/components/text';
import { Button, Card, Screen } from '@/components/ui';
import { useLiveStress } from '@/hooks/use-live-stress';
import { stressLevel } from '@/lib/analytics/stress';
import { C, S } from '@/theme';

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

  return (
    <Screen header glow="#0E2230">
      <View style={{ alignItems: 'center', gap: S.xs }}>
        <Label size={14} color={C.text2}>
          Respiration guidée
        </Label>
        <Body size={14} color={C.text2} style={{ textAlign: 'center' }}>
          Inspire quand le cercle grandit, expire lentement quand il se resserre. Le téléphone vibre à chaque changement.
        </Body>
      </View>

      <View style={{ height: 300, alignItems: 'center', justifyContent: 'center' }}>
        <Animated.View
          style={[
            { width: 260, height: 260, borderRadius: 130, backgroundColor: `${C.sleep}33`, borderWidth: 2, borderColor: C.sleep },
            circle,
          ]}
        />
        <View style={{ position: 'absolute', alignItems: 'center' }}>
          <Num size={34}>
            {phase === 'in' ? 'Inspire' : phase === 'out' ? 'Expire' : phase === 'done' ? 'Terminé' : 'Prêt ?'}
          </Num>
          {(phase === 'in' || phase === 'out') && (
            <Label size={14} color={C.text2}>
              {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
            </Label>
          )}
        </View>
      </View>

      <View style={{ flexDirection: 'row', gap: S.md }}>
        <Card style={{ flex: 1, gap: 2 }}>
          <Label size={12}>Stress</Label>
          <Num size={30} color={color}>
            {live.value === null ? '—' : live.value.toFixed(1)}
          </Num>
        </Card>
        <Card style={{ flex: 1, gap: 2 }}>
          <Label size={12}>FC</Label>
          <Num size={30}>{live.hr ?? '—'}</Num>
        </Card>
      </View>

      {phase === 'done' && start && end && (
        <Card style={{ gap: S.sm }}>
          <Label color={C.text}>Résultat</Label>
          <Body color={C.text2}>
            Stress {start.stress?.toFixed(1) ?? '—'} → {end.stress?.toFixed(1) ?? '—'} · FC {start.hr ?? '—'} → {end.hr ?? '—'} bpm
          </Body>
        </Card>
      )}

      {phase === 'idle' || phase === 'done' ? (
        <Button title={phase === 'done' ? 'Recommencer' : 'Commencer · 3 min'} icon="wind" onPress={begin} />
      ) : (
        <Button
          title="Arrêter"
          kind="secondary"
          onPress={() => {
            setEnd(liveRef.current);
            setPhase('done');
          }}
        />
      )}
      {phase === 'done' && <Button title="Fermer" kind="secondary" onPress={() => router.back()} />}
    </Screen>
  );
}
