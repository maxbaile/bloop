import * as Haptics from 'expo-haptics';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Body, Label, Num } from '@/components/text';
import { Card, Icon, Screen, Section } from '@/components/ui';
import { JOURNAL_QUESTIONS, journalImpacts, MIN_EACH, type Impact } from '@/lib/analytics/journal';
import { addDays, dayTitle, todayKey } from '@/lib/dates';
import { currentDb } from '@/lib/data/repo';
import { allJournal, journalFor, loadDays, setJournal } from '@/lib/db/database';
import { refreshJournalReminder } from '@/lib/notifications';
import { bumpData, useApp } from '@/lib/store';
import { C, S } from '@/theme';

type Answers = Record<string, 0 | 1>;

export default function Journal() {
  const params = useLocalSearchParams<{ day?: string }>();
  const day = params.day ?? todayKey();
  const version = useApp((s) => s.dataVersion);
  const mode = useApp((s) => s.mode);
  const [answers, setAnswers] = useState<Answers>({});
  const [impacts, setImpacts] = useState<Impact[]>([]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const db = await currentDb();
      const [mine, all, days] = await Promise.all([
        journalFor(db, day),
        allJournal(db),
        loadDays(db, addDays(todayKey(), -120), todayKey()),
      ]);
      if (!alive) return;
      setAnswers(mine);
      setImpacts(journalImpacts(all, days));
    })();
    return () => {
      alive = false;
    };
  }, [day, version, mode]);

  const answer = async (key: string, value: 0 | 1) => {
    Haptics.selectionAsync();
    const next = answers[key] === value ? null : value;
    setAnswers((a) => {
      const copy = { ...a };
      if (next === null) delete copy[key];
      else copy[key] = next;
      return copy;
    });
    await setJournal(await currentDb(), day, key, next);
    bumpData();
    refreshJournalReminder();
  };

  const done = Object.keys(answers).length;
  const ranked = [...impacts].sort((a, b) => Math.abs(b.recovery ?? -1) - Math.abs(a.recovery ?? -1));

  return (
    <Screen header glow="#13261C">
      <View style={{ gap: S.xs }}>
        <Label size={14} color={C.text2}>
          Journal · {dayTitle(day)}
        </Label>
        <Body color={C.text2} size={14}>
          Hier, avant de dormir… Réponds chaque matin : Bloop mesure ce qui change vraiment ta Recovery.
        </Body>
      </View>

      <Card style={{ paddingVertical: S.xs }}>
        {JOURNAL_QUESTIONS.map((q, i) => (
          <View
            key={q.key}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: S.md,
              paddingVertical: 12,
              borderBottomWidth: i === JOURNAL_QUESTIONS.length - 1 ? 0 : 1,
              borderBottomColor: C.line,
            }}>
            <Icon name={q.icon} color={C.text2} size={16} />
            <Body size={15} style={{ flex: 1 }}>
              {q.label}
            </Body>
            <Choice label="Non" on={answers[q.key] === 0} onPress={() => answer(q.key, 0)} />
            <Choice label="Oui" on={answers[q.key] === 1} onPress={() => answer(q.key, 1)} />
          </View>
        ))}
      </Card>
      <Body size={13} color={C.text3} style={{ textAlign: 'center' }}>
        {done}/{JOURNAL_QUESTIONS.length} réponses · enregistré automatiquement
      </Body>

      <Section title="Impact sur ta Recovery">
        <Card style={{ gap: S.md }}>
          {ranked.map((imp) => {
            const q = JOURNAL_QUESTIONS.find((x) => x.key === imp.key)!;
            return <ImpactRow key={imp.key} label={q.label} imp={imp} />;
          })}
          <Body size={12} color={C.text3}>
            Écart moyen de Recovery les jours « oui » par rapport aux jours « non ». Il faut au moins {MIN_EACH} réponses de
            chaque côté. Une corrélation, pas une preuve.
          </Body>
        </Card>
      </Section>
    </Screen>
  );
}

function Choice({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      style={{ paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999, backgroundColor: on ? C.text : C.cardHigh }}>
      <Label size={13} color={on ? C.bg : C.text2}>
        {label}
      </Label>
    </Pressable>
  );
}

function ImpactRow({ label, imp }: { label: string; imp: Impact }) {
  const v = imp.recovery;
  if (v === null) {
    const missing = Math.max(0, MIN_EACH - imp.yes) + Math.max(0, MIN_EACH - imp.no);
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.sm }}>
        <Body size={14} color={C.text2} style={{ flex: 1 }}>
          {label}
        </Body>
        <Label size={12} color={C.text3}>
          encore {missing} réponse{missing > 1 ? 's' : ''}
        </Label>
      </View>
    );
  }
  const color = Math.abs(v) < 3 ? C.text3 : v > 0 ? C.green : C.red;
  const width = Math.min(100, Math.abs(v) * 3);
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: S.sm }}>
        <Body size={14} style={{ flex: 1 }}>
          {label}
        </Body>
        <Num size={20} color={color}>
          {v > 0 ? '+' : ''}
          {v} %
        </Num>
      </View>
      <View style={{ flexDirection: 'row', height: 6 }}>
        <View style={{ flex: 1, alignItems: 'flex-end' }}>
          {v < 0 && <View style={{ width: `${width}%`, height: 6, borderRadius: 3, backgroundColor: color }} />}
        </View>
        <View style={{ width: 2, backgroundColor: C.line }} />
        <View style={{ flex: 1 }}>
          {v > 0 && <View style={{ width: `${width}%`, height: 6, borderRadius: 3, backgroundColor: color }} />}
        </View>
      </View>
      <Label size={11} color={C.text3}>
        {imp.yes} oui · {imp.no} non
      </Label>
    </View>
  );
}
