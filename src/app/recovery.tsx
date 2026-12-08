import { useLocalSearchParams } from 'expo-router';
import { useWindowDimensions, View } from 'react-native';

import { WeekBars } from '@/components/charts';
import { Ring } from '@/components/ring';
import { Body, Label, Num } from '@/components/text';
import { Card, Screen, Section, StatRow } from '@/components/ui';
import { useDay } from '@/hooks/use-day';
import { recoveryBand } from '@/lib/analytics/recovery';
import { dayTitle, hm, todayKey, weekdayLetter } from '@/lib/dates';
import { C, recoveryColor, S } from '@/theme';

const COPY = {
  green: { title: 'Prêt à performer', body: "Ton corps a bien récupéré. Bonne journée pour pousser l'intensité." },
  yellow: { title: 'Récupération correcte', body: 'Tu peux t’entraîner, mais écoute tes sensations et garde une marge.' },
  red: { title: 'Corps sous tension', body: 'Ta récupération est basse. Privilégie une journée légère et un bon sommeil ce soir.' },
} as const;

export default function RecoveryScreen() {
  const { day = todayKey() } = useLocalSearchParams<{ day?: string }>();
  const { data } = useDay(day);
  const { width } = useWindowDimensions();
  const m = data?.metrics ?? null;
  const rec = m?.recovery ?? null;
  const color = recoveryColor(rec);
  const copy = rec !== null ? COPY[recoveryBand(rec)] : null;

  const usual = (v: number | null | undefined, avg: number | undefined, fmt: (x: number) => string) =>
    v != null && avg ? { value: fmt(avg), delta: (v - avg) / avg } : null;

  return (
    <Screen header glow={rec !== null ? `${color}30` : C.bgTop}>
      <Label style={{ textAlign: 'center' }}>{dayTitle(day)}</Label>
      <View style={{ alignItems: 'center', paddingVertical: S.md }}>
        <Ring progress={(rec ?? 0) / 100} color={color} size={Math.min(240, width * 0.6)} stroke={16}>
          <Num size={64} color={rec !== null ? C.text : C.text3}>
            {rec !== null ? `${rec}%` : '—'}
          </Num>
          <Label color={color}>Recovery</Label>
        </Ring>
      </View>

      <Card style={{ gap: S.xs }}>
        <Label color={C.text}>{copy?.title ?? 'Pas encore de score'}</Label>
        <Body size={14} color={C.text2}>
          {copy?.body ??
            (m?.baselineStatus === 'calibrating'
              ? `Calibrage : ${Math.min(m.nightsOfData, 4)}/4 nuits. La Recovery compare chaque nuit à ta propre base.`
              : 'Porte ton bracelet cette nuit : la Recovery est calculée au réveil.')}
        </Body>
      </Card>

      <Section title="Contributeurs">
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
            icon="moon.fill"
            label="Performance sommeil"
            value={m?.sleepPerformance != null ? String(m.sleepPerformance) : null}
            unit="%"
            last
          />
        </Card>
        <Body size={12} color={C.text3} style={{ paddingHorizontal: 2 }}>
          La VFC pèse le plus (60 %), puis la FC au repos (20 %) et le sommeil (15 %), chacune comparée à ta moyenne
          personnelle. Estimation, pas un avis médical.
        </Body>
      </Section>

      <Section title="7 derniers jours">
        <Card>
          {data && (
            <WeekBars
              width={width - S.lg * 4}
              values={data.week.map((d) => d?.recovery ?? null)}
              labels={data.weekKeys.map(weekdayLetter)}
              colors={data.week.map((d) => recoveryColor(d?.recovery ?? null))}
              max={100}
              format={(v) => `${Math.round(v)}%`}
              highlight={6}
            />
          )}
        </Card>
      </Section>

      {m?.sleepMinutes != null && (
        <Body size={13} color={C.text3} style={{ textAlign: 'center' }}>
          Basé sur {hm(m.sleepMinutes)} de sommeil
        </Body>
      )}
    </Screen>
  );
}
