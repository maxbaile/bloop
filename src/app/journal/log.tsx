/**
 * Daily journal entry: one behaviour per step with large OUI / NON answers, optional follow-ups
 * (how many, time of the last one), then a summary where any answer can be changed. Every answer
 * is saved as it is given, under the day whose Recovery it affects.
 */
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AnswerList } from '@/components/journal/answer-list';
import { ChoiceButton, TextAction } from '@/components/journal/buttons';
import { BehaviorIcon } from '@/components/journal/rows';
import { Stepper } from '@/components/journal/stepper';
import { caps, daySentence, PanelButton, UP } from '@/components/panel';
import { Icon, Tile } from '@/components/ui';
import { useJournal } from '@/hooks/use-journal';
import { completion, firstUnanswered, timeLabel, type JournalAnswer } from '@/lib/analytics/journal';
import { CATEGORIES, type Behavior } from '@/lib/analytics/journal-catalog';
import { dayTitle, todayKey } from '@/lib/dates';
import { answerJournal } from '@/lib/data/repo';
import { C, S } from '@/theme';

/** Pause after a tap before the next question, so the choice is seen. */
const ADVANCE_MS = 260;

export default function JournalLog() {
  const params = useLocalSearchParams<{ day?: string; key?: string }>();
  const day = params.day ?? todayKey();
  const data = useJournal();
  const insets = useSafeAreaInsets();
  // Answers given here show at once; the stored ones follow on reload.
  const [given, setGiven] = useState<Map<string, JournalAnswer | null>>(new Map());
  // The question list is frozen when the flow opens, so tracking changes can't reshuffle it.
  const [steps, setSteps] = useState<string[] | null>(null);
  const [step, setStep] = useState(0);
  /** Opened on one answer (from the summary or a past day): back to the summary after it. */
  const [editing, setEditing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stored = data?.byDay.get(day);
  const current = (key: string): JournalAnswer | undefined => {
    const g = given.get(key);
    return g === null ? undefined : (g ?? stored?.get(key));
  };

  // Set once, on the first render with data (adjusting state while rendering, not in an effect).
  if (data && !steps) {
    const list = params.key && !data.tracked.includes(params.key) ? [...data.tracked, params.key] : data.tracked;
    setSteps(list);
    if (params.key) {
      setStep(Math.max(0, list.indexOf(params.key)));
      setEditing(true);
    } else setStep(firstUnanswered(list, stored?.keys() ?? []));
  }

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  if (!data || !steps) return <View style={{ flex: 1, backgroundColor: C.page }} />;

  const answeredKeys = steps.filter((k) => current(k));
  const dayAnswers = new Map<string, JournalAnswer>();
  for (const k of new Set([...steps, ...(stored?.keys() ?? [])])) {
    const a = current(k);
    if (a) dayAnswers.set(k, a);
  }
  const summary = step >= steps.length;
  const behavior = summary ? null : data.behavior(steps[step]);

  const next = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setStep((s) => (editing ? steps.length : s + 1));
  };
  const back = () => {
    if (timer.current) clearTimeout(timer.current);
    if (summary || (step === 0 && !editing)) return router.back();
    // A changed answer returns to the summary; the flow steps back one question.
    setStep(editing ? steps.length : step - 1);
  };

  const save = (key: string, a: JournalAnswer | null) => {
    setGiven((m) => new Map(m).set(key, a));
    answerJournal(day, key, a?.value ?? null, a?.amount ?? null, a?.time ?? null);
  };
  const answer = (b: Behavior, value: 0 | 1) => {
    const prev = current(b.key);
    save(b.key, {
      day,
      key: b.key,
      value,
      amount: value === 1 ? (prev?.amount ?? null) : null,
      time: value === 1 ? (prev?.time ?? null) : null,
    });
    // A change of answer cancels the advance the previous one scheduled (Non → Oui shows the follow-ups).
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (value === 0 || !b.followUp) timer.current = setTimeout(next, ADVANCE_MS);
  };
  const follow = (b: Behavior, patch: Partial<JournalAnswer>) => {
    const a = current(b.key);
    if (a?.value === 1) save(b.key, { ...a, ...patch });
  };
  const edit = (key: string) => {
    setEditing(true);
    const i = steps.indexOf(key);
    if (i >= 0) return setStep(i);
    setSteps([...steps, key]);
    setStep(steps.length);
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.page, paddingTop: insets.top + S.sm }}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ paddingHorizontal: S.lg, gap: S.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', height: 32 }}>
          <Pressable onPress={back} hitSlop={14} style={{ width: 56 }} accessibilityLabel={summary || (step === 0 && !editing) ? 'Fermer' : 'Retour'}>
            <Icon name={summary || (step === 0 && !editing) ? 'xmark' : 'chevron.left'} size={18} color={C.text} />
          </Pressable>
          <Text style={[caps(12), { color: C.text, flex: 1, textAlign: 'center' }]}>{`Journal · ${dayTitle(day)}`}</Text>
          <View style={{ width: 56, alignItems: 'flex-end' }}>
            {!summary && <TextAction title="Passer" onPress={next} />}
          </View>
        </View>
        {!summary && <Progress steps={steps} step={step} answered={new Set(answeredKeys)} />}
      </View>

      {steps.length === 0 ? (
        <Empty />
      ) : summary ? (
        <Summary
          day={day}
          steps={steps}
          data={data}
          answers={dayAnswers}
          onEdit={edit}
          onResume={() => {
            setEditing(false);
            setStep(firstUnanswered(steps, answeredKeys));
          }}
          bottom={insets.bottom}
        />
      ) : behavior ? (
        <Question
          b={behavior}
          day={day}
          a={current(behavior.key)}
          onAnswer={(v) => answer(behavior, v)}
          onFollow={(p) => follow(behavior, p)}
          onNext={next}
          last={step === steps.length - 1 || editing}
          bottom={insets.bottom}
        />
      ) : (
        // A custom behaviour deleted meanwhile: nothing to ask.
        <Missing onNext={next} />
      )}
    </View>
  );
}

/** One segment per question: answered in white, the current one in grey. */
function Progress({ steps, step, answered }: { steps: string[]; step: number; answered: Set<string> }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
      <View style={{ flex: 1, flexDirection: 'row', gap: 3 }}>
        {steps.map((k, i) => (
          <View
            key={k}
            style={{
              flex: 1,
              height: 4,
              borderRadius: 2,
              backgroundColor: i === step ? C.text2 : answered.has(k) ? C.text : C.tileFill,
            }}
          />
        ))}
      </View>
      <Text style={{ color: C.text2, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
        {`${Math.min(step + 1, steps.length)} / ${steps.length}`}
      </Text>
    </View>
  );
}

function Question({
  b,
  day,
  a,
  onAnswer,
  onFollow,
  onNext,
  last,
  bottom,
}: {
  b: Behavior;
  day: string;
  a: JournalAnswer | undefined;
  onAnswer: (v: 0 | 1) => void;
  onFollow: (patch: Partial<JournalAnswer>) => void;
  onNext: () => void;
  last: boolean;
  bottom: number;
}) {
  const f = b.followUp;
  const showFollow = a?.value === 1 && f;
  const category = CATEGORIES.find((c) => c.key === b.category)?.label ?? '';
  return (
    <>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: S.lg, paddingTop: S.xxl, gap: S.xl }}>
        <View style={{ alignItems: 'center', gap: S.md }}>
          <BehaviorIcon icon={b.icon} size={64} />
          <Text style={[caps(11), { color: C.text2 }]}>{category}</Text>
          <Text style={{ color: C.text, fontSize: 26, fontWeight: '700', lineHeight: 32, textAlign: 'center' }}>{b.question}</Text>
          <Text style={{ color: C.text3, fontSize: 13, textAlign: 'center' }}>
            {day === todayKey() ? 'À propos d’hier et de ta soirée' : `À propos de la veille · ${daySentence(day)}`}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', gap: S.md }}>
          <ChoiceButton label="Non" icon="xmark" selected={a?.value === 0} onPress={() => onAnswer(0)} />
          <ChoiceButton label="Oui" icon="checkmark" selected={a?.value === 1} onPress={() => onAnswer(1)} />
        </View>
        {showFollow && (
          <Tile style={{ paddingVertical: S.xs }}>
            <Stepper
              label={f.amount.question}
              value={a.amount ?? null}
              text={(v) => `${v} ${v > 1 ? f.amount.unit[1] : f.amount.unit[0]}`}
              onChange={(amount) => onFollow({ amount })}
              initial={f.amount.initial}
              step={1}
              min={1}
              max={f.amount.max}
            />
            {f.time && (
              <View style={{ borderTopWidth: 1, borderTopColor: C.divider }}>
                <Stepper
                  label={f.time.question}
                  value={a.time ?? null}
                  text={timeLabel}
                  onChange={(time) => onFollow({ time })}
                  initial={f.time.initial}
                  step={15}
                  min={0}
                  max={24 * 60 - 15}
                  wrap
                />
              </View>
            )}
            <Text style={{ color: C.text3, fontSize: 12, paddingBottom: S.sm }}>Facultatif : touche la valeur pour l’effacer.</Text>
          </Tile>
        )}
      </ScrollView>
      {a && (
        <View style={{ paddingHorizontal: S.lg, paddingBottom: bottom + S.md }}>
          <PanelButton title={last ? 'Terminer' : 'Suivant'} onPress={onNext} />
        </View>
      )}
    </>
  );
}

function Summary({
  day,
  steps,
  data,
  answers,
  onEdit,
  onResume,
  bottom,
}: {
  day: string;
  steps: string[];
  data: NonNullable<ReturnType<typeof useJournal>>;
  answers: Map<string, JournalAnswer>;
  onEdit: (key: string) => void;
  onResume: () => void;
  bottom: number;
}) {
  const { done, total, complete } = completion(steps, answers.keys());
  return (
    <>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: S.lg, gap: S.lg }}>
        <View style={{ alignItems: 'center', gap: S.sm, paddingVertical: S.md }}>
          <View
            style={{
              width: 56,
              height: 56,
              borderRadius: 28,
              backgroundColor: complete ? `${UP}22` : C.tileFill,
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <Icon name={complete ? 'checkmark' : 'ellipsis'} size={22} color={complete ? UP : C.text2} />
          </View>
          <Text style={{ color: C.text, fontSize: 24, fontWeight: '700' }}>{complete ? 'C’est noté' : 'Presque fini'}</Text>
          <Text style={{ color: C.text2, fontSize: 14, textAlign: 'center' }}>
            {`${daySentence(day)} · ${done}/${total} réponses · enregistré automatiquement`}
          </Text>
        </View>
        {!complete && <PanelButton title="Reprendre les questions" icon="arrow.forward" kind="secondary" onPress={onResume} />}
        <AnswerList tracked={steps} answers={answers} behavior={data.behavior} onEdit={onEdit} />
        <Text style={{ color: C.text3, fontSize: 12, lineHeight: 17, textAlign: 'center' }}>
          Touche une réponse pour la modifier. Bloop compare ces réponses à ta Recovery et à ton sommeil.
        </Text>
      </ScrollView>
      <View style={{ paddingHorizontal: S.lg, paddingBottom: bottom + S.md, gap: S.sm }}>
        <PanelButton title="Terminé" onPress={() => router.back()} />
        <PanelButton title="Voir mes impacts" kind="secondary" onPress={() => router.replace('/journal/insights')} />
      </View>
    </>
  );
}

function Empty() {
  return (
    <View style={{ flex: 1, padding: S.lg, justifyContent: 'center', gap: S.lg }}>
      <Text style={{ color: C.text, fontSize: 20, fontWeight: '700', textAlign: 'center' }}>Aucun comportement suivi</Text>
      <Text style={{ color: C.text2, fontSize: 14, textAlign: 'center' }}>Choisis une dizaine de comportements à noter chaque matin.</Text>
      <PanelButton title="Personnaliser le journal" onPress={() => router.replace('/journal/customize')} />
    </View>
  );
}

function Missing({ onNext }: { onNext: () => void }) {
  return (
    <View style={{ flex: 1, padding: S.lg, justifyContent: 'center', gap: S.lg }}>
      <Text style={{ color: C.text2, fontSize: 14, textAlign: 'center' }}>Ce comportement n’existe plus.</Text>
      <PanelButton title="Suivant" onPress={onNext} />
    </View>
  );
}
