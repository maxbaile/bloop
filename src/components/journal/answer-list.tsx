/** A day's answers, one row per behaviour, each opening its question to change it. */
import { View } from 'react-native';

import { Tile } from '@/components/ui';
import { timeLabel, type JournalAnswer } from '@/lib/analytics/journal';
import type { Behavior } from '@/lib/analytics/journal-catalog';
import { S } from '@/theme';

import { AnswerChip } from './buttons';
import { Group } from '@/components/ds-rows';

import { BehaviorRow } from './rows';

/** "2 verres · dernière à 15:30" from an answer's follow-ups. */
export function followUpText(b: Behavior, a: JournalAnswer | undefined): string | undefined {
  if (!a || a.value !== 1 || !b.followUp) return undefined;
  const parts: string[] = [];
  if (a.amount != null) {
    const [one, many] = b.followUp.amount.unit;
    parts.push(`${String(a.amount).replace('.', ',')} ${a.amount > 1 ? many : one}`);
  }
  if (a.time != null && b.followUp.time) parts.push(`dernière à ${timeLabel(a.time)}`);
  return parts.length ? parts.join(' · ') : undefined;
}

export function AnswerList({
  tracked,
  answers,
  behavior,
  onEdit,
}: {
  tracked: string[];
  answers: Map<string, JournalAnswer> | undefined;
  behavior: (key: string) => Behavior | null;
  onEdit: (key: string) => void;
}) {
  const rows = (keys: string[]) =>
    keys
      .map((k) => behavior(k))
      .filter((b): b is Behavior => b !== null)
      .map((b, i, all) => {
        const a = answers?.get(b.key);
        return (
          <BehaviorRow
            key={b.key}
            icon={b.icon}
            title={b.label}
            sub={followUpText(b, a)}
            onPress={() => onEdit(b.key)}
            right={<AnswerChip value={a?.value ?? null} />}
            last={i === all.length - 1}
          />
        );
      });
  // Answers about behaviours no longer tracked stay visible (and editable).
  const others = [...(answers?.keys() ?? [])].filter((k) => !tracked.includes(k) && behavior(k));
  return (
    <View style={{ gap: S.lg }}>
      {tracked.length > 0 && <Tile style={{ paddingVertical: 0 }}>{rows(tracked)}</Tile>}
      {others.length > 0 && (
        <Group title="Autres réponses">
          <Tile style={{ paddingVertical: 0 }}>{rows(others)}</Tile>
        </Group>
      )}
    </View>
  );
}
