/**
 * One behaviour's impact and the numbers behind it: days with and without, mean Recovery and
 * sleep performance on each side, and the days that count.
 */
import { Stack, useLocalSearchParams } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import { followUpText } from '@/components/journal/answer-list';
import { AnswerChip } from '@/components/journal/buttons';
import { DeltaText, deltaColor, ImpactBar, lockedText, UnlockProgress } from '@/components/journal/impact';
import { openJournalDay } from '@/components/journal/nav';
import { Group, ToggleRow } from '@/components/ds-rows';
import { BehaviorIcon, Note } from '@/components/journal/rows';
import { caps, DetailHeader, Insight, PanelTitle } from '@/components/panel';
import { Screen, Tile } from '@/components/ui';
import { useJournal } from '@/hooks/use-journal';
import { journalImpact, MIN_MEASURED, UNLOCK_EACH, WINDOW_DAYS, type Impact, type ImpactMetric } from '@/lib/analytics/journal';
import { CATEGORIES, type Behavior } from '@/lib/analytics/journal-catalog';
import { dayLabel, todayKey } from '@/lib/dates';
import { setBehaviorTracked } from '@/lib/data/repo';
import { C, recoveryColor, S } from '@/theme';

/** Widths of the day table's columns. */
const COL = { answer: 60, value: 68 };

const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v)} %`);

/** The sentence of an unlocked behaviour, on Recovery or else sleep. */
function sentence(imp: Impact): string | null {
  const metric: ImpactMetric | null = imp.recovery !== null ? 'recovery' : imp.sleep !== null ? 'sleep' : null;
  if (!metric) return null;
  const v = imp[metric]!;
  const what = metric === 'recovery' ? 'ta Recovery' : 'ta performance du sommeil';
  const how =
    Math.abs(v) <= 2
      ? `${what} est à peu près la même que les jours « non »`
      : `${what} est en moyenne ${Math.abs(v)} points plus ${v > 0 ? 'haute' : 'basse'} que les jours « non »`;
  return `Les jours « oui », ${how}. Une association sur tes propres jours, pas une preuve de cause.`;
}

export default function BehaviorScreen() {
  const { key } = useLocalSearchParams<{ key: string }>();
  const data = useJournal();
  const today = todayKey();
  const b = data?.behavior(key) ?? null;

  if (!data || !b)
    return (
      <Screen glow={C.pageTop} bg={C.page}>
        <Stack.Screen options={{ headerShown: false }} />
        <DetailHeader title="Impact" />
        {data && <Text style={{ color: C.text2, fontSize: 14, textAlign: 'center' }}>Ce comportement n’existe plus.</Text>}
      </Screen>
    );

  const imp = journalImpact(key, data.answers, [...data.outcomes.values()], today);
  const tracked = data.tracked.includes(key);
  const text = imp.unlocked ? sentence(imp) : null;
  const category = CATEGORIES.find((c) => c.key === b.category)?.label ?? '';

  return (
    <Screen glow={C.pageTop} bg={C.page}>
      <Stack.Screen options={{ headerShown: false }} />
      <DetailHeader title="Impact" />

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
        <BehaviorIcon icon={b.icon} size={52} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={[caps(10), { color: C.text3 }]}>{category}</Text>
          <Text style={{ color: C.text, fontSize: 19, fontWeight: '700' }}>{b.label}</Text>
          <Text style={{ color: C.text2, fontSize: 13 }}>{b.question}</Text>
        </View>
      </View>

      {imp.unlocked ? (
        text ? (
          <Insight>{text}</Insight>
        ) : (
          <Tile>
            <Text style={{ color: C.text2, fontSize: 14, lineHeight: 20 }}>
              {`Débloqué, mais il faut encore ${MIN_MEASURED} jours mesurés (Recovery ou sommeil) de chaque côté.`}
            </Text>
          </Tile>
        )
      ) : (
        <Tile style={{ gap: S.md }}>
          <Text style={{ color: C.text, fontSize: 15, fontWeight: '600' }}>{`${lockedText(imp).replace(/^e/, 'E')} pour débloquer`}</Text>
          <UnlockProgress imp={imp} />
          <Note>{`Il faut au moins ${UNLOCK_EACH} « oui » et ${UNLOCK_EACH} « non » sur les ${WINDOW_DAYS} derniers jours.`}</Note>
        </Tile>
      )}

      <Comparison title="Recovery" icon="heart.circle" imp={imp} metric="recovery" />
      <Comparison title="Performance du sommeil" icon="moon.fill" imp={imp} metric="sleep" />

      {b.followUp && imp.withIt.amount !== null && (
        <Tile>
          <Text style={{ color: C.text2, fontSize: 14 }}>
            {`En moyenne ${imp.withIt.amount.toFixed(1).replace('.', ',')} ${b.followUp.amount.unit[1]} les jours « oui ».`}
          </Text>
        </Tile>
      )}

      <Tile style={{ paddingVertical: 0 }}>
        <ToggleRow title="Suivre dans le journal" value={tracked} onChange={(on) => setBehaviorTracked(key, on)} last />
      </Tile>

      <Group title={`Jours pris en compte · ${imp.days.length}`}>
        {imp.days.length ? (
          <Tile style={{ paddingVertical: 0 }}>
            <DaysHeader />
            {imp.days.map((d, i) => (
              <DayLine key={d.day} d={d} b={b} last={i === imp.days.length - 1} />
            ))}
          </Tile>
        ) : (
          <Note>{`Aucune réponse sur les ${WINDOW_DAYS} derniers jours.`}</Note>
        )}
      </Group>
    </Screen>
  );
}

function Comparison({ title, icon, imp, metric }: { title: string; icon: 'heart.circle' | 'moon.fill'; imp: Impact; metric: ImpactMetric }) {
  const v = imp[metric];
  const side = (label: string, s: Impact['withIt']) => {
    const mean = metric === 'recovery' ? s.recovery : s.sleep;
    const n = metric === 'recovery' ? s.recoveryDays : s.sleepDays;
    return (
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={[caps(9), { color: C.text3 }]}>{label}</Text>
        <Text
          style={{
            color: mean === null ? C.text3 : metric === 'recovery' ? recoveryColor(mean) : C.text,
            fontSize: 24,
            fontWeight: '700',
            fontVariant: ['tabular-nums'],
          }}>
          {pct(mean)}
        </Text>
        <Text style={{ color: C.text3, fontSize: 12 }}>{`${n} jour${n > 1 ? 's' : ''} mesuré${n > 1 ? 's' : ''} sur ${s.days}`}</Text>
      </View>
    );
  };
  return (
    <Tile style={{ gap: S.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <PanelTitle icon={icon}>{title}</PanelTitle>
        </View>
        <DeltaText value={v} size={20} />
      </View>
      <View style={{ flexDirection: 'row', gap: S.md }}>
        {side('Jours « oui »', imp.withIt)}
        {side('Jours « non »', imp.without)}
      </View>
      {v !== null && <ImpactBar value={v} height={8} />}
      {v !== null ? (
        <Text style={{ color: deltaColor(v), fontSize: 12 }}>{`${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)} points les jours « oui »`}</Text>
      ) : (
        <Note>
          {imp.unlocked
            ? `Il faut ${MIN_MEASURED} jours mesurés de chaque côté.`
            : 'L’écart s’affichera une fois le comportement débloqué.'}
        </Note>
      )}
    </Tile>
  );
}

function DaysHeader() {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md, paddingTop: S.md, paddingBottom: S.sm }}>
      <Text style={[caps(9), { color: C.text3, flex: 1 }]}>Jour</Text>
      <Text numberOfLines={1} style={[caps(9), { color: C.text3, width: COL.answer, textAlign: 'center' }]}>Réponse</Text>
      <Text numberOfLines={1} style={[caps(9), { color: C.text3, width: COL.value, textAlign: 'right' }]}>Recovery</Text>
      <Text numberOfLines={1} style={[caps(9), { color: C.text3, width: COL.value, textAlign: 'right' }]}>Sommeil</Text>
    </View>
  );
}

function DayLine({ d, b, last }: { d: Impact['days'][number]; b: Behavior; last: boolean }) {
  const extra = followUpText(b, { ...d, key: b.key });
  return (
    <Pressable
      onPress={() => openJournalDay(d.day)}
      accessibilityRole="button"
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: S.md,
        minHeight: 48,
        paddingVertical: S.sm,
        borderTopWidth: 1,
        borderTopColor: C.divider,
        opacity: pressed ? 0.6 : 1,
        marginBottom: last ? S.xs : 0,
      })}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: C.text, fontSize: 14, fontVariant: ['tabular-nums'] }}>{dayLabel(d.day)}</Text>
        {extra && <Text style={{ color: C.text3, fontSize: 11 }}>{extra}</Text>}
      </View>
      <View style={{ width: COL.answer, alignItems: 'center' }}>
        <AnswerChip value={d.value} />
      </View>
      <Text style={{ width: COL.value, textAlign: 'right', color: d.recovery === null ? C.text3 : recoveryColor(d.recovery), fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
        {pct(d.recovery)}
      </Text>
      <Text style={{ width: COL.value, textAlign: 'right', color: d.sleep === null ? C.text3 : C.text, fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
        {pct(d.sleep)}
      </Text>
    </Pressable>
  );
}
