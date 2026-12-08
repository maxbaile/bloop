import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';

import { SplitBar } from '@/components/charts';
import { STRESS_COLOR, STRESS_LABEL, StressChart, stressNow } from '@/components/stress';
import { Body, Label, Num } from '@/components/text';
import { Ring } from '@/components/ring';
import { Button, Card, Screen, Section } from '@/components/ui';
import { useDay } from '@/hooks/use-day';
import { useLiveStress } from '@/hooks/use-live-stress';
import { stressLevel } from '@/lib/analytics/stress';
import { dayTitle, hm, todayKey } from '@/lib/dates';
import { C, S } from '@/theme';

export default function Stress() {
  const params = useLocalSearchParams<{ day?: string }>();
  const day = params.day ?? todayKey();
  const { data } = useDay(day);
  const { width } = useWindowDimensions();
  const stress = data?.metrics?.stress ?? null;
  const isToday = day === todayKey();
  const live = useLiveStress();
  const trace = useLiveTrace(isToday ? live.value : null);
  const isLive = isToday && live.value !== null;
  const value = isLive ? live.value : stressNow(stress, day);
  const level = value === null ? null : stressLevel(value);
  const color = level ? STRESS_COLOR[level] : C.text3;
  const chartW = width - S.lg * 4;

  return (
    <Screen header glow={`${color}22`}>
      <View style={{ alignItems: 'center', gap: S.md, paddingVertical: S.md }}>
        <Label size={14} color={C.text2}>
          Moniteur de stress · {dayTitle(day)}
        </Label>
        <Ring progress={(value ?? 0) / 3} color={color} size={190}>
          <View style={{ alignItems: 'center' }}>
            <Num size={64} color={color}>
              {value === null ? '—' : value.toFixed(1)}
            </Num>
            <Label size={13} color={color}>
              {level ? STRESS_LABEL[level] : 'Pas de mesure'}
            </Label>
          </View>
        </Ring>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {isLive && <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: C.red }} />}
          <Label size={12} color={C.text2}>
            {isLive
              ? `En direct · ${live.hr} bpm`
              : isToday && live.effort
                ? 'Effort en cours : le stress est mis en pause'
                : isToday && !live.baseline
                  ? 'Ta base de repos arrive après ta première nuit'
                  : isToday
                    ? 'Dernière mesure de la journée'
                    : 'Moyenne du jour'}
          </Label>
        </View>
      </View>

      {isToday && trace.length > 1 && (
        <Card style={{ gap: S.sm }}>
          <Label size={12}>Depuis l’ouverture</Label>
          <LiveTrace values={trace} width={chartW} />
        </Card>
      )}

      {isToday && (
        <Button title="Respiration guidée · 3 min" icon="wind" kind="secondary" onPress={() => router.push('/breathe')} />
      )}

      <Card style={{ gap: S.md }}>
        <Label color={C.text}>Au fil de la journée</Label>
        {stress ? <StressChart stress={stress} width={chartW} /> : <View style={{ height: 120 }} />}
        <View style={{ flexDirection: 'row', gap: S.lg, flexWrap: 'wrap' }}>
          {(['low', 'medium', 'high'] as const).map((l) => (
            <Legend key={l} color={STRESS_COLOR[l]} label={STRESS_LABEL[l]} />
          ))}
          <Legend color={C.strain} label="Activité" />
        </View>
      </Card>

      {stress && (
        <Section title="Temps passé">
          <Card style={{ gap: S.md }}>
            <SplitBar
              parts={[
                { value: stress.low, color: STRESS_COLOR.low },
                { value: stress.medium, color: STRESS_COLOR.medium },
                { value: stress.high, color: STRESS_COLOR.high },
              ]}
            />
            {(['low', 'medium', 'high'] as const).map((l) => (
              <View key={l} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Body color={C.text2}>Stress {STRESS_LABEL[l].toLowerCase()}</Body>
                <Num size={20}>{hm(stress[l])}</Num>
              </View>
            ))}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Body color={C.text2}>Activité physique (exclue)</Body>
              <Num size={20}>{hm(stress.active)}</Num>
            </View>
          </Card>
        </Section>
      )}

      <Section title="Comment c'est calculé">
        <Card>
          <Body size={14} color={C.text2}>
            De 0 à 3, ta fréquence cardiaque et ta VFC comparées à ta base au repos. Les moments où tu bouges ou fais du sport
            sont exclus : l’effort accélère le cœur pour une autre raison. Faible sous 1, moyen de 1 à 2, élevé au-delà.
          </Body>
        </Card>
      </Section>
    </Screen>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
      <Label size={12} color={C.text2}>
        {label}
      </Label>
    </View>
  );
}

/** Live stress sampled every 5 s while the screen is open (last 10 min). */
function useLiveTrace(value: number | null) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  }, [value]);
  const [trace, setTrace] = useState<number[]>([]);
  useEffect(() => {
    const id = setInterval(() => {
      const v = ref.current;
      if (v !== null) setTrace((t) => [...t.slice(-119), v]);
    }, 5000);
    return () => clearInterval(id);
  }, []);
  return trace;
}

function LiveTrace({ values, width, height = 56 }: { values: number[]; width: number; height?: number }) {
  const bw = width / 120;
  return (
    <Svg width={width} height={height}>
      {values.map((v, i) => {
        const h = Math.max(2, (v / 3) * height);
        return (
          <Rect key={i} x={i * bw} y={height - h} width={Math.max(1, bw - 1)} height={h} rx={1} fill={STRESS_COLOR[stressLevel(v)]} />
        );
      })}
    </Svg>
  );
}
