/**
 * Customise the journal: the catalogue by category, with search, a switch per behaviour, the
 * tracked ones first, and the user's own behaviours. WHOOP recommends about ten at a time (a
 * hint, not a cap).
 */
import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, Switch, Text, TextInput, View } from 'react-native';

import { Group } from '@/components/ds-rows';
import { BehaviorRow, Note } from '@/components/journal/rows';
import { DetailHeader, DOWN } from '@/components/panel';
import { Icon, Screen, Tile } from '@/components/ui';
import { useJournal } from '@/hooks/use-journal';
import {
  CATALOG,
  CATEGORIES,
  customToBehavior,
  matchesSearch,
  RECOMMENDED_TRACKED,
  type Behavior,
} from '@/lib/analytics/journal-catalog';
import { removeCustomBehavior, setBehaviorTracked } from '@/lib/data/repo';
import { C, S } from '@/theme';

export default function JournalCustomize() {
  const data = useJournal();
  const [query, setQuery] = useState('');
  // Switches flip at once; the stored set follows on reload.
  const [toggled, setToggled] = useState<Map<string, boolean>>(new Map());
  // The tracked group is the one found on opening, so a row doesn't jump away when switched off.
  const [first, setFirst] = useState<string[] | null>(null);
  if (data && !first) setFirst(data.tracked);

  if (!data || !first)
    return (
      <Screen glow={C.pageTop} bg={C.page}>
        <Stack.Screen options={{ headerShown: false }} />
        <DetailHeader title="Personnaliser" />
      </Screen>
    );

  const all: Behavior[] = [...CATALOG, ...data.custom.map(customToBehavior)];
  const isTracked = (k: string) => toggled.get(k) ?? data.tracked.includes(k);
  const count = all.filter((b) => isTracked(b.key)).length;
  const shown = all.filter((b) => matchesSearch(b, query));
  const trackedRows = first.map((k) => shown.find((b) => b.key === k)).filter((b): b is Behavior => !!b);
  const rest = shown.filter((b) => !first.includes(b.key));

  const toggle = (key: string, on: boolean) => {
    setToggled((m) => new Map(m).set(key, on));
    setBehaviorTracked(key, on);
  };
  const remove = (b: Behavior) =>
    Alert.alert(`Supprimer « ${b.label} » ?`, 'Ses réponses passées sont supprimées avec lui.', [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Supprimer', style: 'destructive', onPress: () => removeCustomBehavior(b.key) },
    ]);

  const rows = (items: Behavior[], custom = false) =>
    items.map((b, i) => (
      <BehaviorRow
        key={b.key}
        icon={b.icon}
        title={b.label}
        sub={b.question}
        last={i === items.length - 1 && !custom}
        right={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
            {b.custom && (
              <Pressable onPress={() => remove(b)} hitSlop={10} accessibilityLabel={`Supprimer ${b.label}`}>
                <Icon name="trash" size={15} color={C.text3} />
              </Pressable>
            )}
            <Switch
              value={isTracked(b.key)}
              onValueChange={(on) => toggle(b.key, on)}
              trackColor={{ true: C.green }}
              accessibilityLabel={`Suivre ${b.label}`}
            />
          </View>
        }
      />
    ));

  const customRest = rest.filter((b) => b.category === 'custom');
  const searching = query.trim().length > 0;

  return (
    <Screen glow={C.pageTop} bg={C.page} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      <Stack.Screen options={{ headerShown: false }} />
      <DetailHeader title="Personnaliser" />

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: S.sm,
          height: 44,
          borderRadius: 10,
          paddingHorizontal: S.md,
          backgroundColor: C.tile,
        }}>
        <Icon name="magnifyingglass" size={15} color={C.text2} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Rechercher un comportement"
          placeholderTextColor={C.text3}
          autoCorrect={false}
          returnKeyType="search"
          clearButtonMode="while-editing"
          accessibilityLabel="Rechercher un comportement"
          style={{ flex: 1, color: C.text, fontSize: 15 }}
        />
      </View>

      <Tile style={{ gap: S.xs }}>
        <Text style={{ color: count > RECOMMENDED_TRACKED ? DOWN : C.text, fontSize: 15, fontWeight: '600' }}>
          {`${count} comportement${count > 1 ? 's' : ''} suivi${count > 1 ? 's' : ''}`}
        </Text>
        <Note>
          {count > RECOMMENDED_TRACKED
            ? `WHOOP recommande d’en suivre une dizaine à la fois : au-delà, le journal est plus long à remplir et chaque impact met plus de temps à se dessiner.`
            : `WHOOP recommande d’en suivre une dizaine à la fois, pour des résultats clairs et un journal rempli en 30 secondes.`}
        </Note>
      </Tile>

      {trackedRows.length > 0 && (
        <Group title="Suivis">
          <Tile style={{ paddingVertical: 0 }}>{rows(trackedRows)}</Tile>
        </Group>
      )}

      <Group title="Mes comportements">
        <Tile style={{ paddingVertical: 0 }}>
          {rows(customRest, true)}
          <BehaviorRow
            icon="plus"
            title="Créer un comportement"
            sub="Un nom et une question oui / non"
            onPress={() => router.push({ pathname: '/journal/custom', params: searching ? { name: query.trim() } : {} })}
            last
          />
        </Tile>
      </Group>

      {CATEGORIES.filter((c) => c.key !== 'custom').map((c) => {
        const items = rest.filter((b) => b.category === c.key);
        if (!items.length) return null;
        return (
          <Group key={c.key} title={c.label}>
            <Tile style={{ paddingVertical: 0 }}>{rows(items)}</Tile>
          </Group>
        );
      })}

      {searching && shown.length === 0 && (
        <Text style={{ color: C.text2, fontSize: 14, textAlign: 'center' }}>
          Aucun comportement trouvé : crée le tien avec « Créer un comportement ».
        </Text>
      )}
    </Screen>
  );
}
