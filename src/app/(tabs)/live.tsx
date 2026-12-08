import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';

import { HrLine } from '@/components/charts';
import { Body, Label, Num } from '@/components/text';
import { Button, Card, Icon, Screen, Section } from '@/components/ui';
import { STRESS_COLOR, STRESS_LABEL } from '@/components/stress';
import { useDay } from '@/hooks/use-day';
import { stressLevel, stressValue } from '@/lib/analytics/stress';
import { effectiveMaxHr } from '@/lib/analytics/strain';
import type { HRSample } from '@/lib/analytics/types';
import { strap } from '@/lib/ble/client';
import { ago, todayKey } from '@/lib/dates';
import { useApp } from '@/lib/store';
import { C, S } from '@/theme';

const ZONE = [
  { name: 'Repos', color: C.text3 },
  { name: 'Zone 1', color: '#5B6B78' },
  { name: 'Zone 2', color: '#3FA7FF' },
  { name: 'Zone 3', color: C.strain },
  { name: 'Zone 4', color: '#FF9F1C' },
  { name: 'Zone 5', color: C.red },
];

/** Demo: a believable resting HR that breathes (respiratory sinus arrhythmia) with noise. */
function useDemoHr(enabled: boolean) {
  const [hr, setHr] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let t = 0;
    const id = setInterval(() => {
      t += 1;
      setHr(Math.round(62 + 3 * Math.sin(t / 2.5) + 2 * Math.sin(t / 37) + (Math.random() - 0.5) * 2));
    }, 1000);
    return () => clearInterval(id);
  }, [enabled]);
  return hr;
}

export default function Live() {
  const mode = useApp((s) => s.mode);
  const conn = useApp((s) => s.conn);
  const device = useApp((s) => s.device);
  const liveHr = useApp((s) => s.hr);
  const liveHrv = useApp((s) => s.liveHrv);
  const profile = useApp((s) => s.profile);
  const lastSync = useApp((s) => s.lastSync);
  const syncing = useApp((s) => s.syncing);
  const battery = useApp((s) => s.battery);
  const demoHr = useDemoHr(mode === 'demo');
  const hr = mode === 'demo' ? demoHr : liveHr;
  const { width } = useWindowDimensions();

  const maxHr = effectiveMaxHr(profile);
  const pct = hr ? hr / maxHr : 0;
  const zone = pct >= 0.9 ? 5 : pct >= 0.8 ? 4 : pct >= 0.7 ? 3 : pct >= 0.6 ? 2 : pct >= 0.5 ? 1 : 0;

  // Rolling 5-min trace kept in memory; `now` travels with it so render stays pure.
  const [trace, setTrace] = useState<{ now: number; samples: HRSample[] }>({ now: 0, samples: [] });
  const hrRef = useRef(hr);
  useEffect(() => {
    hrRef.current = hr;
  }, [hr]);
  useEffect(() => {
    const id = setInterval(() => {
      const v = hrRef.current;
      if (v == null) return;
      const now = Math.floor(Date.now() / 1000);
      setTrace((t) => ({ now, samples: [...t.samples.filter((s) => s.ts > now - 300), { ts: now, bpm: v }] }));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  // Heartbeat pulse at the current rate.
  const scale = useSharedValue(1);
  useEffect(() => {
    if (!hr) return;
    const id = setInterval(() => {
      scale.value = withSequence(withTiming(1.18, { duration: 110 }), withTiming(1, { duration: 260 }));
    }, 60000 / hr);
    return () => clearInterval(id);
  }, [hr, scale]);
  const pulse = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  // Instant stress vs the user's resting baseline (30-day means, else today's night).
  const { data: today } = useDay(todayKey());
  const rhr = today?.avg30.restingHr ?? today?.metrics?.restingHr ?? null;
  const hrvBase = today?.avg30.hrv ?? today?.metrics?.hrv ?? null;
  const hrv = mode === 'demo' ? 58 : liveHrv;
  const stress = hr && rhr && zone < 3 ? stressValue(hr, hrv, rhr, hrvBase) : null;
  const stressColor = stress === null ? C.text3 : STRESS_COLOR[stressLevel(stress)];

  const now = trace.now;
  const connected = mode === 'demo' || conn === 'connected';

  return (
    <Screen glow={`${ZONE[zone].color}33`}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Label size={16} color={C.text}>
          Live
        </Label>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: connected ? C.green : C.text3 }} />
          <Label size={12}>{mode === 'demo' ? 'Démo' : connected ? device?.name ?? 'Bracelet' : 'Déconnecté'}</Label>
        </View>
      </View>

      <View style={{ alignItems: 'center', paddingVertical: S.xxl, gap: S.sm }}>
        <Animated.View style={pulse}>
          <Icon name="heart.fill" color={hr ? C.red : C.text3} size={44} />
        </Animated.View>
        <Num size={120} style={{ lineHeight: 124 }}>
          {hr ?? '—'}
        </Num>
        <Label size={15}>bpm</Label>
        <View
          style={{
            marginTop: S.sm,
            paddingHorizontal: 14,
            paddingVertical: 6,
            borderRadius: 999,
            backgroundColor: `${ZONE[zone].color}33`,
          }}>
          <Label color={ZONE[zone].color === C.text3 ? C.text2 : ZONE[zone].color}>
            {ZONE[zone].name} · {Math.round(pct * 100)} % FC max
          </Label>
        </View>
      </View>

      <Card style={{ gap: S.sm }}>
        <Label size={12}>5 dernières minutes</Label>
        <HrLine samples={trace.samples} from={now - 300} to={now} width={width - S.lg * 4} height={90} color={C.red} />
      </Card>

      <View style={{ flexDirection: 'row', gap: S.md }}>
        <Card style={{ flex: 1, gap: 2 }}>
          <Label size={12}>VFC live</Label>
          <Num size={30}>{mode === 'demo' ? 58 : liveHrv ?? '—'}</Num>
          <Label size={11} color={C.text3}>
            RMSSD · ms
          </Label>
        </Card>
        <View style={{ flex: 1 }}>
          <Card style={{ gap: 2 }} onPress={() => router.push('/stress')}>
            <Label size={12}>Stress</Label>
            <Num size={30} color={stressColor}>
              {stress === null ? '—' : stress.toFixed(1)}
            </Num>
            <Label size={11} color={stress === null ? C.text3 : stressColor}>
              {stress === null ? (zone >= 3 ? 'Effort en cours' : 'Base en calcul') : STRESS_LABEL[stressLevel(stress)]}
            </Label>
          </Card>
        </View>
        <Card style={{ flex: 1, gap: 2 }}>
          <Label size={12}>Batterie</Label>
          <Num size={30}>{mode === 'demo' ? '82%' : battery != null ? `${battery}%` : '—'}</Num>
          <Label size={11} color={C.text3}>
            Bracelet
          </Label>
        </Card>
      </View>

      {mode === 'strap' && (
        <Section title="Bracelet">
          {!device ? (
            <Button title="Associer mon bracelet" icon="plus" onPress={() => router.push('/pair')} />
          ) : (
            <Card style={{ gap: S.md }}>
              <Body size={14} color={C.text2}>
                {syncing
                  ? `Synchronisation… ${syncing.records} enregistrements reçus`
                  : lastSync
                    ? `Dernière synchro ${ago(lastSync)}`
                    : 'Pas encore synchronisé'}
              </Body>
              <View style={{ flexDirection: 'row', gap: S.sm }}>
                <View style={{ flex: 1 }}>
                  <Button
                    title="Synchroniser"
                    icon="arrow.triangle.2.circlepath"
                    kind="secondary"
                    disabled={conn !== 'connected' || !!syncing}
                    onPress={() => strap.syncNow()}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Button title="Faire vibrer" icon="waveform" kind="secondary" disabled={conn !== 'connected'} onPress={() => strap.buzz(1)} />
                </View>
              </View>
            </Card>
          )}
        </Section>
      )}
    </Screen>
  );
}
