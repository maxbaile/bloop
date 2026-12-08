import { useLocalSearchParams } from 'expo-router';
import { useWindowDimensions, View } from 'react-native';

import { SplitBar } from '@/components/charts';
import { STRESS_COLOR, STRESS_LABEL, StressChart, stressNow } from '@/components/stress';
import { Body, Label, Num } from '@/components/text';
import { Card, Screen, Section } from '@/components/ui';
import { useDay } from '@/hooks/use-day';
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
  const value = stressNow(stress, day);
  const level = value === null ? null : stressLevel(value);
  const color = level ? STRESS_COLOR[level] : C.text3;
  const chartW = width - S.lg * 4;

  return (
    <Screen header glow={`${color}22`}>
      <View style={{ alignItems: 'center', gap: S.xs, paddingVertical: S.lg }}>
        <Label size={14} color={C.text2}>
          Stress · {dayTitle(day)}
        </Label>
        <Num size={84} color={color}>
          {value === null ? '—' : value.toFixed(1)}
        </Num>
        <Label size={15} color={color}>
          {level ? `${STRESS_LABEL[level]} · ${isToday ? 'maintenant' : 'moyenne du jour'}` : 'Pas encore de mesure'}
        </Label>
      </View>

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
