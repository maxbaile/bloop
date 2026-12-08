import { useLocalSearchParams } from 'expo-router';
import { useWindowDimensions, View } from 'react-native';

import { Hypnogram, SplitBar, STAGE_COLOR, WeekBars } from '@/components/charts';
import { Ring } from '@/components/ring';
import { Body, Label, Num } from '@/components/text';
import { Card, Empty, Screen, Section, StatRow } from '@/components/ui';
import { useDay } from '@/hooks/use-day';
import { clock, dayTitle, hm, todayKey, weekdayLetter } from '@/lib/dates';
import { C, S } from '@/theme';

const STAGES = [
  { key: 'awake', label: 'Éveil', color: STAGE_COLOR.wake },
  { key: 'light', label: 'Léger', color: STAGE_COLOR.light },
  { key: 'deep', label: 'Profond', color: STAGE_COLOR.deep },
  { key: 'rem', label: 'Paradoxal', color: STAGE_COLOR.rem },
] as const;

export default function SleepScreen() {
  const { day = todayKey() } = useLocalSearchParams<{ day?: string }>();
  const { data } = useDay(day);
  const { width } = useWindowDimensions();
  const m = data?.metrics ?? null;
  const s = data?.sleep ?? null;
  const perf = m?.sleepPerformance ?? null;
  const chartW = width - S.lg * 4;

  return (
    <Screen header glow={`${C.sleep}26`}>
      <Label style={{ textAlign: 'center' }}>{dayTitle(day)}</Label>
      <View style={{ alignItems: 'center', paddingVertical: S.md }}>
        <Ring progress={(perf ?? 0) / 100} color={C.sleep} size={Math.min(240, width * 0.6)} stroke={16}>
          <Num size={64}>{perf !== null ? `${perf}%` : '—'}</Num>
          <Label color={C.sleep}>Performance</Label>
        </Ring>
      </View>

      {!s ? (
        <Empty title="Pas de sommeil détecté" body="Garde ton bracelet la nuit : le sommeil est détecté automatiquement au réveil." />
      ) : (
        <>
          <View style={{ flexDirection: 'row', gap: S.md }}>
            <Card style={{ flex: 1, gap: 2 }}>
              <Label size={12}>Sommeil</Label>
              <Num size={30}>{hm(m?.sleepMinutes ?? s.asleep)}</Num>
            </Card>
            <Card style={{ flex: 1, gap: 2 }}>
              <Label size={12}>Besoin</Label>
              <Num size={30} color={C.text2}>
                {m?.sleepNeed != null ? hm(m.sleepNeed) : '—'}
              </Num>
            </Card>
          </View>

          <Section title={`${clock(s.start)} → ${clock(s.end)}`}>
            <Card style={{ gap: S.md }}>
              <View style={{ flexDirection: 'row', gap: S.sm }}>
                <View style={{ justifyContent: 'space-around', height: 150 }}>
                  {['Éveil', 'Parad.', 'Léger', 'Prof.'].map((l) => (
                    <Label key={l} size={10} color={C.text3}>
                      {l}
                    </Label>
                  ))}
                </View>
                <Hypnogram stages={s.stages} width={chartW - 46} />
              </View>
              <SplitBar parts={STAGES.map((st) => ({ value: s[st.key], color: st.color }))} />
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                {STAGES.map((st) => (
                  <View key={st.key} style={{ gap: 2 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: st.color }} />
                      <Label size={11}>{st.label}</Label>
                    </View>
                    <Num size={18}>{hm(s[st.key])}</Num>
                    <Label size={11} color={C.text3}>
                      {Math.round((s[st.key] / s.inBed) * 100)} %
                    </Label>
                  </View>
                ))}
              </View>
            </Card>
          </Section>

          <Section title="Détails">
            <Card style={{ paddingVertical: S.xs }}>
              <StatRow icon="bed.double.fill" label="Temps au lit" value={hm(s.inBed)} />
              <StatRow icon="chart.bar.fill" label="Efficacité" value={String(Math.round(s.efficiency * 100))} unit="%" />
              <StatRow icon="exclamationmark.triangle" label="Réveils" value={String(s.disturbances)} />
              <StatRow icon="heart.fill" label="FC au repos" value={s.restingHr != null ? String(s.restingHr) : null} unit="bpm" />
              <StatRow icon="waveform.path.ecg" label="VFC nocturne" value={s.hrv != null ? String(s.hrv) : null} unit="ms" last />
            </Card>
            <Body size={12} color={C.text3} style={{ paddingHorizontal: 2 }}>
              Phases estimées à partir des mouvements, de la FC et de la VFC (sans EEG) : à lire comme une tendance.
            </Body>
          </Section>
        </>
      )}

      <Section title="7 derniers jours">
        <Card>
          {data && (
            <WeekBars
              width={chartW}
              values={data.week.map((d) => (d?.sleepMinutes != null ? d.sleepMinutes / 60 : null))}
              labels={data.weekKeys.map(weekdayLetter)}
              colors={C.sleep}
              max={10}
              format={(v) => hm(v * 60).replace(' h ', ':')}
              highlight={6}
            />
          )}
        </Card>
      </Section>
    </Screen>
  );
}
