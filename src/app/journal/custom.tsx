/**
 * A behaviour of the user's own: a name, its daily yes/no question (suggested from the name, to
 * review before adding, as WHOOP) and a symbol. Added to the tracked behaviours at once.
 */
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, Text, TextInput, View } from 'react-native';

import { Group } from '@/components/ds-rows';
import { BehaviorIcon, Note } from '@/components/journal/rows';
import { DetailHeader, PanelButton } from '@/components/panel';
import { Icon, Screen, Tile } from '@/components/ui';
import { CUSTOM_ICONS, suggestQuestion } from '@/lib/analytics/journal-catalog';
import { createCustomBehavior } from '@/lib/data/repo';
import { C, S } from '@/theme';

const MAX_NAME = 40;
const MAX_QUESTION = 90;

export default function JournalCustom() {
  const params = useLocalSearchParams<{ name?: string }>();
  const [name, setName] = useState(params.name ?? '');
  const [question, setQuestion] = useState<string | null>(null);
  const [icon, setIcon] = useState(CUSTOM_ICONS[0]);
  const [saving, setSaving] = useState(false);
  const q = (question ?? suggestQuestion(name)).trim();
  const ready = name.trim().length > 0 && q.length > 0;

  const add = async () => {
    setSaving(true);
    try {
      await createCustomBehavior({ label: name.trim(), question: q, icon });
      router.back();
    } catch (e) {
      setSaving(false);
      Alert.alert('Comportement non enregistré', (e as Error).message);
    }
  };

  const field = { color: C.text, fontSize: 16, minHeight: 44, paddingVertical: S.sm } as const;

  return (
    <Screen glow={C.pageTop} bg={C.page} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ headerShown: false }} />
      <DetailHeader title="Nouveau comportement" />

      <Group title="Nom">
        <Tile style={{ paddingVertical: S.xs }}>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Ex. Marche après le dîner"
            placeholderTextColor={C.text3}
            maxLength={MAX_NAME}
            autoFocus={!params.name}
            accessibilityLabel="Nom du comportement"
            style={field}
          />
        </Tile>
      </Group>

      <Group title="Question du matin">
        <Tile style={{ paddingVertical: S.xs }}>
          <TextInput
            value={question ?? suggestQuestion(name)}
            onChangeText={setQuestion}
            placeholder="Hier : … ?"
            placeholderTextColor={C.text3}
            maxLength={MAX_QUESTION}
            multiline
            accessibilityLabel="Question du matin"
            style={field}
          />
        </Tile>
        <Note>Une question à laquelle on répond par oui ou par non, à propos de la veille.</Note>
      </Group>

      <Group title="Symbole">
        <Tile style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.sm }}>
          {CUSTOM_ICONS.map((s) => (
            <Pressable
              key={s}
              onPress={() => setIcon(s)}
              accessibilityRole="button"
              accessibilityState={{ selected: icon === s }}
              style={{
                width: 44,
                height: 44,
                borderRadius: 10,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: icon === s ? C.text : C.tileFill,
              }}>
              <Icon name={s} size={18} color={icon === s ? C.page : C.text2} />
            </Pressable>
          ))}
        </Tile>
      </Group>

      {ready && (
        <Group title="Aperçu">
          <Tile style={{ alignItems: 'center', gap: S.md, paddingVertical: S.xl }}>
            <BehaviorIcon icon={icon} size={52} />
            <Text style={{ color: C.text, fontSize: 20, fontWeight: '700', textAlign: 'center' }}>{q}</Text>
          </Tile>
        </Group>
      )}

      <View style={{ gap: S.sm }}>
        <PanelButton title="Ajouter au journal" icon="plus" disabled={!ready || saving} onPress={add} />
        <Note>Il rejoint tes questions du matin ; son impact se débloque comme les autres.</Note>
      </View>
    </Screen>
  );
}
