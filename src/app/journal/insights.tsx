/**
 * Journal impacts: per behaviour, how Recovery (or sleep performance) differs on "oui" days from
 * "non" days over the last 90 days, once it has 5 of each (WHOOP's rule). An association on the
 * user's own days, not a cause.
 */
import { Stack } from 'expo-router';
import { useState } from 'react';
import { Alert, Text, View } from 'react-native';

import { ImpactRow } from '@/components/journal/impact-row';
import { ChoiceChip, Group } from '@/components/ds-rows';
import { Note } from '@/components/journal/rows';
import { DetailHeader, InfoButton } from '@/components/panel';
import { Screen, Tile } from '@/components/ui';
import { useJournal } from '@/hooks/use-journal';
import {
  insightKeys,
  journalImpacts,
  MIN_MEASURED,
  rankImpacts,
  UNLOCK_EACH,
  WINDOW_DAYS,
  type Impact,
  type ImpactMetric,
} from '@/lib/analytics/journal';
import { todayKey } from '@/lib/dates';
import { C, S } from '@/theme';

const INFO: [string, string] = [
  'Impacts',
  `Pour chaque comportement, l’écart entre ta moyenne les jours « oui » et les jours « non », sur les ${WINDOW_DAYS} derniers jours. ` +
    `Il se débloque après ${UNLOCK_EACH} « oui » et ${UNLOCK_EACH} « non », et s’affiche dès ${MIN_MEASURED} jours mesurés de chaque côté. ` +
    'Une réponse du matin compte pour la Recovery et le sommeil de ce matin-là. C’est une association sur tes propres jours, pas une preuve de cause : d’autres facteurs peuvent jouer.',
];

export default function JournalInsights() {
  const data = useJournal();
  const today = todayKey();
  const [picked, setPicked] = useState<ImpactMetric | null>(null);

  const impacts = data ? journalImpacts(insightKeys(data.tracked, data.answers, today), data.answers, [...data.outcomes.values()], today) : [];
  // Recovery by default; sleep performance while Recovery is still calibrating.
  const metric = picked ?? (impacts.some((i) => i.recovery !== null) || !impacts.some((i) => i.sleep !== null) ? 'recovery' : 'sleep');
  const known = impacts.filter((i) => data?.behavior(i.key));
  const unlocked = rankImpacts(known.filter((i) => i.unlocked), metric);
  const locked = rankImpacts(known.filter((i) => !i.unlocked), metric);

  const list = (items: Impact[]) => (
    <Tile style={{ paddingVertical: 0 }}>
      {items.map((imp, i) => (
        <ImpactRow
          key={imp.key}
          imp={imp}
          b={data!.behavior(imp.key)!}
          metric={metric}
          untracked={!data!.tracked.includes(imp.key)}
          last={i === items.length - 1}
        />
      ))}
    </Tile>
  );

  return (
    <Screen glow={C.pageTop} bg={C.page}>
      <Stack.Screen options={{ headerShown: false }} />
      <DetailHeader title="Impacts" right={<InfoButton onPress={() => Alert.alert(INFO[0], INFO[1])} />} />

      <View style={{ flexDirection: 'row', gap: S.sm }}>
        <ChoiceChip label="Recovery" on={metric === 'recovery'} onPress={() => setPicked('recovery')} />
        <ChoiceChip label="Sommeil" on={metric === 'sleep'} onPress={() => setPicked('sleep')} />
      </View>

      <Text style={{ color: C.text2, fontSize: 14, lineHeight: 20 }}>
        {metric === 'recovery'
          ? `Écart moyen de Recovery les jours « oui » par rapport aux jours « non », sur les ${WINDOW_DAYS} derniers jours.`
          : `Écart moyen de performance de sommeil les jours « oui » par rapport aux jours « non », sur les ${WINDOW_DAYS} derniers jours.`}
      </Text>

      {data && (
        <>
          <Group title={`Débloqués · ${unlocked.length}`}>
            {unlocked.length ? (
              list(unlocked)
            ) : (
              <Tile>
                <Text style={{ color: C.text2, fontSize: 14, lineHeight: 20 }}>
                  {`Aucun pour l’instant. Un comportement se débloque après ${UNLOCK_EACH} « oui » et ${UNLOCK_EACH} « non » sur les ${WINDOW_DAYS} derniers jours.`}
                </Text>
              </Tile>
            )}
          </Group>
          {locked.length > 0 && <Group title={`En cours · ${locked.length}`}>{list(locked)}</Group>}
          <Note>
            Une association sur tes propres jours, pas une preuve de cause : un comportement peut aller de pair avec autre chose
            (un week-end, une semaine chargée).
          </Note>
        </>
      )}
    </Screen>
  );
}
