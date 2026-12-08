import { useLocalSearchParams } from 'expo-router';
import { useWindowDimensions, View } from 'react-native';

import { HrLine, WeekBars } from '@/components/charts';
import { Ring } from '@/components/ring';
import { Body, Label, Num } from '@/components/text';
import { Card, Icon, Screen, Section, StatRow } from '@/components/ui';
import { useDay } from '@/hooks/use-day';
import { recoveryBand } from '@/lib/analytics/recovery';
import { clock, dayBounds, dayTitle, todayKey, weekdayLetter } from '@/lib/dates';
import { C, recoveryColor, S } from '@/theme';

const ZONE_COLORS = ['#5B6B78', '#3FA7FF', '#1F8FFF', '#FF9F1C', '#FF3B4E'];
const ZONE_LABELS = ['Zone 1 · 50–60 %', 'Zone 2 · 60–70 %', 'Zone 3 · 70–80 %', 'Zone 4 · 80–90 %', 'Zone 5 · 90–100 %'];

/** Suggested day strain range from the morning's recovery. */
function target(recovery: number | null): [number, number] | null {
  if (recovery === null) return null;
  const band = recoveryBand(recovery);
  return band === 'green' ? [14, 18] : band === 'yellow' ? [10, 14] : [4, 10];
}

const mins = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, '0')}` : `${Math.round(s / 60)} min`);

export default function StrainScreen() {
  const { day = todayKey() } = useLocalSearchParams<{ day?: string }>();
  const { data } = useDay(day, true);
  const { width } = useWindowDimensions();
  const m = data?.metrics ?? null;
  const strain = m?.strain ?? null;
  const t = target(m?.recovery ?? null);
  const [from, to] = dayBounds(day);
  const chartW = width - S.lg * 4;
  const zoneTotal = (m?.zones ?? []).reduce((a, b) => a + b, 0);

  return (
    <Screen header glow={`${C.strain}26`}>
      <Label style={{ textAlign: 'center' }}>{dayTitle(day)}</Label>
      <View style={{ alignItems: 'center', paddingVertical: S.md }}>
        <Ring progress={(strain ?? 0) / 21} color={C.strain} size={Math.min(240, width * 0.6)} stroke={16}>
          <Num size={64}>{strain !== null ? strain.toFixed(1) : '—'}</Num>
          <Label color={C.strain}>Strain</Label>
        </Ring>
      </View>

      {t && (
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
          <Icon name="target" color={recoveryColor(m?.recovery ?? null)} size={22} />
          <View style={{ flex: 1 }}>
            <Label color={C.text}>
              Objectif du jour · {t[0]}–{t[1]}
            </Label>
            <Body size={13} color={C.text2}>
              {strain !== null && strain >= t[1]
                ? 'Objectif dépassé : pense à récupérer.'
                : strain !== null && strain >= t[0]
                  ? 'Tu es dans la zone optimale.'
                  : 'Calé sur ta Recovery du matin.'}
            </Body>
          </View>
        </Card>
      )}

      <Section title="Fréquence cardiaque">
        <Card style={{ gap: S.sm }}>
          <HrLine samples={(data?.hr ?? []).filter((s) => s.ts >= from)} from={from} to={to} width={chartW} />
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            {['00:00', '06:00', '12:00', '18:00', '24:00'].map((l) => (
              <Label key={l} size={10} color={C.text3}>
                {l}
              </Label>
            ))}
          </View>
        </Card>
        <Card style={{ paddingVertical: S.xs }}>
          <StatRow icon="heart" label="FC moyenne" value={m?.avgHr != null ? String(m.avgHr) : null} unit="bpm" />
          <StatRow icon="bolt.heart.fill" label="FC max" value={m?.maxHr != null ? String(m.maxHr) : null} unit="bpm" />
          <StatRow icon="flame.fill" label="Calories" value={m?.calories != null ? m.calories.toLocaleString('fr-FR') : null} unit="kcal" last />
        </Card>
      </Section>

      <Section title="Temps par zone">
        <Card style={{ gap: S.md }}>
          {ZONE_LABELS.map((label, i) => {
            const s = m?.zones[i] ?? 0;
            return (
              <View key={label} style={{ gap: 6 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Label size={12} color={C.text2}>
                    {label}
                  </Label>
                  <Label size={12} color={C.text}>
                    {mins(s)}
                  </Label>
                </View>
                <View style={{ height: 6, borderRadius: 3, backgroundColor: C.line }}>
                  <View
                    style={{
                      height: 6,
                      borderRadius: 3,
                      width: `${zoneTotal ? Math.max(1, (s / zoneTotal) * 100) : 0}%`,
                      backgroundColor: ZONE_COLORS[i],
                    }}
                  />
                </View>
              </View>
            );
          })}
        </Card>
      </Section>

      {(data?.workouts.length ?? 0) > 0 && (
        <Section title="Activités">
          {data!.workouts.map((w) => (
            <Card key={w.start} style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
              <View style={{ width: 54, height: 54, borderRadius: 10, backgroundColor: `${C.strain}26`, alignItems: 'center', justifyContent: 'center' }}>
                <Num size={20} color={C.strain}>
                  {w.strain.toFixed(1)}
                </Num>
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Label color={C.text}>
                  {clock(w.start)} – {clock(w.end)}
                </Label>
                <Body size={13} color={C.text2}>
                  {Math.round((w.end - w.start) / 60)} min · moy. {w.avgHr} bpm · max {w.maxHr} · {w.calories} kcal
                </Body>
              </View>
            </Card>
          ))}
        </Section>
      )}

      <Section title="7 derniers jours">
        <Card>
          {data && (
            <WeekBars
              width={chartW}
              values={data.week.map((d) => d?.strain ?? null)}
              labels={data.weekKeys.map(weekdayLetter)}
              colors={C.strain}
              max={21}
              format={(v) => v.toFixed(1)}
              highlight={6}
            />
          )}
        </Card>
      </Section>
    </Screen>
  );
}
