/** Month calendar of the journal: each day ringed by how complete its answers are. */
import { Pressable, Text, View } from 'react-native';

import { caps, UP } from '@/components/panel';
import { Icon } from '@/components/ui';
import { addDays, dayKey, parseDayKey } from '@/lib/dates';
import { C, S } from '@/theme';

export type DayStatus = 'complete' | 'partial' | 'none';

const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
const WEEK = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

/** First day key of the month `offset` months from `day`'s. */
export function monthStart(day: string, offset = 0): string {
  const d = parseDayKey(day);
  return dayKey(new Date(d.getFullYear(), d.getMonth() + offset, 1));
}

export function JournalCalendar({
  month,
  today,
  minDay,
  status,
  onPick,
  onMonth,
}: {
  /** First day of the month shown. */
  month: string;
  today: string;
  /** Oldest day that can be opened. */
  minDay: string;
  status: (day: string) => DayStatus;
  onPick: (day: string) => void;
  onMonth: (offset: 1 | -1) => void;
}) {
  const first = parseDayKey(month);
  const lead = (first.getDay() + 6) % 7; // Monday first
  const length = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const cells: (string | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length }, (_, i) => addDays(month, i)),
  ];
  while (cells.length % 7) cells.push(null);
  const canPrev = month > minDay;
  const canNext = monthStart(month, 1) <= today;

  return (
    <View style={{ gap: S.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Pressable onPress={() => onMonth(-1)} disabled={!canPrev} hitSlop={12} accessibilityLabel="Mois précédent">
          <Icon name="chevron.left" size={13} color={canPrev ? C.text : C.text3} />
        </Pressable>
        <Text style={[caps(12), { color: C.text, flex: 1, textAlign: 'center' }]}>
          {`${MONTHS[first.getMonth()]} ${first.getFullYear()}`}
        </Text>
        <Pressable onPress={() => onMonth(1)} disabled={!canNext} hitSlop={12} accessibilityLabel="Mois suivant">
          <Icon name="chevron.right" size={13} color={canNext ? C.text : C.text3} />
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row' }}>
        {WEEK.map((w, i) => (
          <Text key={i} style={[caps(10), { flex: 1, textAlign: 'center', color: C.text3 }]}>
            {w}
          </Text>
        ))}
      </View>
      {Array.from({ length: cells.length / 7 }, (_, row) => (
        <View key={row} style={{ flexDirection: 'row' }}>
          {cells.slice(row * 7, row * 7 + 7).map((day, i) => {
            if (!day) return <View key={i} style={{ flex: 1 }} />;
            const open = day <= today && day >= minDay;
            const s = open ? status(day) : 'none';
            return (
              <View key={day} style={{ flex: 1, alignItems: 'center' }}>
                <Pressable
                  onPress={() => onPick(day)}
                  disabled={!open}
                  accessibilityRole="button"
                  accessibilityLabel={`${parseDayKey(day).getDate()} ${MONTHS[first.getMonth()]}${
                    s === 'complete' ? ', journal complet' : s === 'partial' ? ', journal partiel' : ''
                  }`}
                  style={({ pressed }) => ({
                    width: 36,
                    height: 36,
                    borderRadius: 18,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderWidth: s === 'none' ? 0 : 1.5,
                    borderColor: s === 'complete' ? UP : C.text3,
                    backgroundColor: s === 'complete' ? `${UP}22` : day === today ? C.tileFill : 'transparent',
                    opacity: pressed ? 0.6 : 1,
                  })}>
                  <Text
                    style={{
                      color: !open ? C.text3 : s === 'none' ? C.text2 : C.text,
                      fontSize: 14,
                      fontWeight: day === today ? '700' : '500',
                      fontVariant: ['tabular-nums'],
                      opacity: open ? 1 : 0.5,
                    }}>
                    {parseDayKey(day).getDate()}
                  </Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      ))}
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: S.lg }}>
        <Legend color={UP} fill={`${UP}22`} label="Complet" />
        <Legend color={C.text3} label="Partiel" />
      </View>
    </View>
  );
}

function Legend({ color, fill, label }: { color: string; fill?: string; label: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 10, height: 10, borderRadius: 5, borderWidth: 1.5, borderColor: color, backgroundColor: fill }} />
      <Text style={{ color: C.text3, fontSize: 12 }}>{label}</Text>
    </View>
  );
}
