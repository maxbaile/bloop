import type { SFSymbol } from 'expo-symbols';
import { useEffect, useState } from 'react';
import { Stack } from 'expo-router';
import { AppState, Linking, Text } from 'react-native';

import { Group, SettingsRow, ToggleRow } from '@/components/ds-rows';
import { DetailHeader, PanelButton } from '@/components/panel';
import { Icon, Screen, Tile } from '@/components/ui';
import { saveSetting } from '@/lib/data/repo';
import { ago } from '@/lib/dates';
import { authorizedHealthTypes, connectHealth, exportToHealth, healthAvailable } from '@/lib/health';
import { setState, useApp } from '@/lib/store';
import { C } from '@/theme';

const TYPES: { key: string; icon: SFSymbol; title: string; sub: string }[] = [
  { key: 'heartRate', icon: 'heart.fill', title: 'Fréquence cardiaque', sub: 'Une valeur par minute' },
  { key: 'sleep', icon: 'bed.double.fill', title: 'Sommeil', sub: 'Au lit, éveil, léger, profond, paradoxal' },
  { key: 'workout', icon: 'figure.run', title: 'Séances', sub: 'Activités détectées, avec calories' },
  { key: 'restingHeartRate', icon: 'heart', title: 'FC au repos', sub: 'Une valeur par nuit' },
  { key: 'respiratoryRate', icon: 'lungs.fill', title: 'Fréquence respiratoire', sub: 'Une valeur par nuit' },
];

export default function AppleHealthScreen() {
  const enabled = useApp((s) => s.health);
  const last = useApp((s) => s.healthLastExport);
  const mode = useApp((s) => s.mode);
  const [allowed, setAllowed] = useState<string[]>(() => authorizedHealthTypes());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => s === 'active' && setAllowed(authorizedHealthTypes()));
    return () => sub.remove();
  }, []);

  const toggle = async (on: boolean) => {
    setState({ health: on });
    await saveSetting('health', on);
    if (!on) return;
    setBusy(true);
    try {
      setAllowed(await connectHealth());
      await exportToHealth();
    } finally {
      setBusy(false);
    }
  };

  const syncNow = async () => {
    setBusy(true);
    try {
      await exportToHealth();
    } finally {
      setBusy(false);
    }
  };

  if (!healthAvailable) {
    return (
      <Screen glow={C.pageTop} bg={C.page}>
        <Stack.Screen options={{ headerShown: false }} />
        <DetailHeader title="Apple Santé" />
        <Tile>
          <Text style={{ color: C.text2, fontSize: 15, lineHeight: 21 }}>
            Apple Santé n’est pas disponible sur cet appareil ou dans cette version de l’app.
          </Text>
        </Tile>
      </Screen>
    );
  }

  return (
    <Screen glow={C.pageTop} bg={C.page}>
      <Stack.Screen options={{ headerShown: false }} />
      <DetailHeader title="Apple Santé" />
      <Text style={{ color: C.text2, fontSize: 14, lineHeight: 20 }}>
        Bloop écrit les mesures de ton bracelet dans Santé, directement sur l’iPhone. Il ne lit rien de Santé.
      </Text>

      <Tile style={{ paddingVertical: 0 }}>
        <ToggleRow
          icon="heart.text.square.fill"
          title="Envoyer vers Santé"
          sub={
            mode === 'demo'
              ? 'Désactivé en mode démo'
              : enabled && last
                ? `Dernier envoi ${ago(last)}`
                : 'Après chaque synchro du bracelet'
          }
          value={enabled}
          onChange={toggle}
          disabled={busy}
          last
        />
      </Tile>

      {enabled && (
        <Group title="Données envoyées">
          <Tile style={{ paddingVertical: 0 }}>
            {TYPES.map((t, i) => {
              const ok = allowed.includes(t.key);
              return (
                <SettingsRow
                  key={t.key}
                  icon={t.icon}
                  title={t.title}
                  sub={t.sub}
                  last={i === TYPES.length - 1}
                  right={<Icon name={ok ? 'checkmark.circle.fill' : 'xmark.circle'} color={ok ? C.green : C.text3} size={16} />}
                />
              );
            })}
          </Tile>
          {allowed.length < TYPES.length && (
            <Text style={{ color: C.text3, fontSize: 12, lineHeight: 17 }}>
              Les types non cochés sont refusés. Pour les autoriser : app Santé → ton profil → Apps → Bloop.
            </Text>
          )}
        </Group>
      )}

      {enabled && (
        <PanelButton title={busy ? 'Envoi…' : 'Envoyer maintenant'} kind="secondary" icon="arrow.up.heart.fill" disabled={busy} onPress={syncNow} />
      )}
      {enabled && allowed.length < TYPES.length && (
        <PanelButton title="Ouvrir Santé" kind="secondary" onPress={() => Linking.openURL('x-apple-health://')} />
      )}

      <Text style={{ color: C.text3, fontSize: 12, lineHeight: 17 }}>
        Le premier envoi reprend tes 30 derniers jours. Ensuite Bloop renvoie les 2 derniers jours après chaque analyse,
        en remplaçant ses propres valeurs : pas de doublons, et rien d’autre n’est modifié. iPhone verrouillé, Santé refuse
        l’écriture : l’envoi reprend au prochain déverrouillage.
      </Text>
    </Screen>
  );
}
