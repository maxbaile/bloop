/**
 * Journal home: today's entry, the strongest impacts, the history calendar and the behaviours
 * tracked. Reached from the Plus tab (the daily entry opens straight from Home and the reminder).
 */
import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { TextAction } from '@/components/journal/buttons';
import { JournalCalendar, monthStart, type DayStatus } from '@/components/journal/calendar';
import { ImpactRow } from '@/components/journal/impact-row';
import { UnlockProgress } from '@/components/journal/impact';
import { openJournalDay, openJournalEntry } from '@/components/journal/nav';
import { Group, SettingsRow } from '@/components/ds-rows';
import { BehaviorIcon, Note } from '@/components/journal/rows';
import { caps, DetailHeader, PanelButton, UP } from '@/components/panel';
import { Icon, Screen, Tile } from '@/components/ui';
import { useJournal } from '@/hooks/use-journal';
import {
  completion,
  insightKeys,
  journalImpacts,
  rankImpacts,
  UNLOCK_EACH,
  WINDOW_DAYS,
  windowStart,
} from '@/lib/analytics/journal';
import { todayKey } from '@/lib/dates';
import { C, S } from '@/theme';

export default function JournalHome() {
  const data = useJournal();
  const today = todayKey();
  const [month, setMonth] = useState(() => monthStart(today));

  const header = (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <DetailHeader
        title="Journal"
        right={
          <Pressable onPress={() => router.push('/journal/customize')} hitSlop={12} accessibilityLabel="Personnaliser le journal">
            <Icon name="slider.horizontal.3" size={17} color={C.text} />
          </Pressable>
        }
      />
    </>
  );
  if (!data) return <Screen glow={C.pageTop} bg={C.page}>{header}</Screen>;

  const todays = data.byDay.get(today);
  const { done, total, complete } = completion(data.tracked, todays?.keys() ?? []);
  const keys = insightKeys(data.tracked, data.answers, today);
  const outcomes = [...data.outcomes.values()];
  const impacts = journalImpacts(keys, data.answers, outcomes, today);
  // Recovery first; sleep performance while Recovery is still calibrating.
  const metric = impacts.some((i) => i.recovery !== null) ? 'recovery' : 'sleep';
  const top = rankImpacts(impacts, metric).filter((i) => i[metric] !== null).slice(0, 3);
  const nearest = rankImpacts(impacts.filter((i) => !i.unlocked), metric)[0];
  const minDay = [windowStart(today), data.answers[0]?.day ?? today].sort()[0];
  const status = (day: string): DayStatus => {
    const m = data.byDay.get(day);
    if (!m?.size) return 'none';
    return m.size >= data.tracked.length || completion(data.tracked, m.keys()).complete ? 'complete' : 'partial';
  };

  return (
    <Screen glow={C.pageTop} bg={C.page}>
      {header}

      <Tile style={{ gap: S.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
          {complete ? (
            <View style={{ width: 40, height: 40, borderRadius: 10, backgroundColor: `${UP}22`, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="checkmark" size={17} color={UP} />
            </View>
          ) : (
            <BehaviorIcon icon="book.closed.fill" size={40} color={C.text2} />
          )}
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[caps(12), { color: C.text }]}>Aujourd’hui</Text>
            <Text style={{ color: C.text2, fontSize: 14 }}>
              {complete
                ? `${done}/${total} réponses : c’est noté`
                : done
                  ? `${done}/${total} réponses, encore ${total - done}`
                  : `${total} questions sur ta soirée d’hier`}
            </Text>
          </View>
        </View>
        <PanelButton
          title={complete ? 'Voir mes réponses' : done ? 'Continuer' : 'Remplir le journal'}
          kind={complete ? 'secondary' : 'primary'}
          onPress={() => openJournalEntry()}
        />
      </Tile>

      <Group title="Impacts" right={<TextAction title="Tout voir" onPress={() => router.push('/journal/insights')} />}>
        <Tile style={{ paddingVertical: top.length ? 0 : S.lg, gap: S.md }}>
          {top.length ? (
            top.map((imp, i) => (
              <ImpactRow key={imp.key} imp={imp} b={data.behavior(imp.key)!} metric={metric} last={i === top.length - 1} />
            ))
          ) : (
            <>
              <Text style={{ color: C.text, fontSize: 15, lineHeight: 21 }}>
                {`Un impact se débloque après ${UNLOCK_EACH} « oui » et ${UNLOCK_EACH} « non » pour un même comportement, sur les ${WINDOW_DAYS} derniers jours.`}
              </Text>
              {nearest && data.behavior(nearest.key) && (
                <View style={{ gap: S.sm }}>
                  <Note>{`Le plus proche : ${data.behavior(nearest.key)!.label}`}</Note>
                  <UnlockProgress imp={nearest} />
                </View>
              )}
            </>
          )}
        </Tile>
        {top.length > 0 && metric === 'sleep' && <Note>Recovery en calibrage : écarts de performance de sommeil.</Note>}
      </Group>

      <Group title="Historique">
        <Tile>
          <JournalCalendar
            month={month}
            today={today}
            minDay={minDay}
            status={status}
            onPick={openJournalDay}
            onMonth={(n) => setMonth((m) => monthStart(m, n))}
          />
        </Tile>
      </Group>

      <Group title="Réglages">
        <Tile style={{ paddingVertical: 0 }}>
          <SettingsRow
            icon="list.bullet"
            title="Comportements suivis"
            value={String(data.tracked.length)}
            onPress={() => router.push('/journal/customize')}
          />
          <SettingsRow icon="bell.fill" title="Rappel du matin" onPress={() => router.push('/notifications')} last />
        </Tile>
      </Group>
    </Screen>
  );
}
