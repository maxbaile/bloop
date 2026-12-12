/** One day of the journal: its Recovery and sleep, and its answers, each one editable. */
import { Stack, useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';

import { AnswerList } from '@/components/journal/answer-list';
import { openJournalEntry } from '@/components/journal/nav';
import { caps, DayHeader, PanelButton } from '@/components/panel';
import { Screen, Tile } from '@/components/ui';
import { useJournal } from '@/hooks/use-journal';
import { completion } from '@/lib/analytics/journal';
import { todayKey } from '@/lib/dates';
import { C, recoveryColor } from '@/theme';

const INFO: [string, string] = [
  'Journal',
  'Les réponses d’un jour décrivent la veille et la soirée avant ta nuit : elles sont comparées à la Recovery et au sommeil de ce matin-là.',
];

export default function JournalDay() {
  const params = useLocalSearchParams<{ day?: string }>();
  const day = params.day ?? todayKey();
  const data = useJournal();
  const answers = data?.byDay.get(day);
  const outcome = data?.outcomes.get(day);
  const c = completion(data?.tracked ?? [], answers?.keys() ?? []);

  return (
    <Screen glow={C.pageTop} bg={C.page}>
      <Stack.Screen options={{ headerShown: false }} />
      <DayHeader day={day} info={INFO} />

      <Tile style={{ flexDirection: 'row' }}>
        <Stat label="Recovery" value={outcome?.recovery ?? null} color={recoveryColor(outcome?.recovery ?? null)} />
        <Stat label="Performance du sommeil" value={outcome?.sleepPerformance ?? null} color={C.sleep} />
      </Tile>

      {data && (
        <>
          <View style={{ gap: 4 }}>
            <Text style={{ color: C.text, fontSize: 17, fontWeight: '600' }}>
              {answers?.size ? `${c.done}/${c.total} réponses` : 'Pas de réponse ce jour-là'}
            </Text>
            <Text style={{ color: C.text3, fontSize: 13 }}>{day === todayKey() ? 'Ta journée et ta soirée d’hier' : 'La journée et la soirée de la veille'}</Text>
          </View>
          <AnswerList tracked={data.tracked} answers={answers} behavior={data.behavior} onEdit={(key) => openJournalEntry(day, key)} />
          <PanelButton
            title={c.complete ? 'Revoir les questions' : answers?.size ? 'Compléter' : 'Répondre'}
            kind={c.complete ? 'secondary' : 'primary'}
            onPress={() => openJournalEntry(day)}
          />
        </>
      )}
    </Screen>
  );
}

function Stat({ label, value, color }: { label: string; value: number | null; color: string }) {
  return (
    <View style={{ flex: 1, gap: 4 }}>
      <Text style={[caps(9), { color: C.text3 }]}>{label}</Text>
      <Text style={{ color: value === null ? C.text3 : color, fontSize: 22, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
        {value === null ? '—' : `${Math.round(value)} %`}
      </Text>
    </View>
  );
}
