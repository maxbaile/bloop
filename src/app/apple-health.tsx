import type { SFSymbol } from 'expo-symbols';
import { useEffect, useState } from 'react';
import { AppState, Linking, Switch, View } from 'react-native';

import { Body, Label } from '@/components/text';
import { Button, Card, Icon, Screen, Section } from '@/components/ui';
import { saveSetting } from '@/lib/data/repo';
import { ago } from '@/lib/dates';
import { authorizedHealthTypes, connectHealth, exportToHealth, healthAvailable } from '@/lib/health';
import { setState, useApp } from '@/lib/store';
import { C, S } from '@/theme';

const TYPES: { key: string; icon: SFSymbol; title: string; sub: string }[] = [
  { key: 'heartRate', icon: 'heart.fill', title: 'Fréquence cardiaque', sub: 'Une valeur par minute' },
  { key: 'sleep', icon: 'bed.double.fill', title: 'Sommeil', sub: 'Au lit, éveil, léger, profond, paradoxal' },
  { key: 'workout', icon: 'figure.run', title: 'Séances', sub: 'Activités détectées, avec calories' },
  { key: 'restingHeartRate', icon: 'heart', title: 'FC au repos', sub: 'Une valeur par nuit' },
  { key: 'hrv', icon: 'waveform.path.ecg', title: 'Variabilité cardiaque', sub: 'RMSSD de la nuit (Santé l’affiche comme VRC)' },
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
      <Screen header>
        <Card>
          <Body color={C.text2}>Apple Santé n’est pas disponible sur cet appareil ou dans cette version de l’app.</Body>
        </Card>
      </Screen>
    );
  }

  return (
    <Screen header glow="#2A0E16">
      <View style={{ gap: S.xs }}>
        <Label size={14} color={C.text2}>
          Apple Santé
        </Label>
        <Body color={C.text2} size={14}>
          Bloop écrit les mesures de ton bracelet dans Santé, directement sur l’iPhone. Il ne lit rien de Santé.
        </Body>
      </View>

      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
        <Icon name="heart.text.square.fill" color={C.red} />
        <View style={{ flex: 1 }}>
          <Body>Envoyer vers Santé</Body>
          <Body size={12} color={C.text3}>
            {mode === 'demo'
              ? 'Désactivé en mode démo'
              : enabled && last
                ? `Dernier envoi ${ago(last)}`
                : 'Après chaque synchro du bracelet'}
          </Body>
        </View>
        <Switch value={enabled} onValueChange={toggle} disabled={busy} trackColor={{ true: C.green }} />
      </Card>

      {enabled && (
        <Section title="Données envoyées">
          <Card style={{ paddingVertical: 0 }}>
            {TYPES.map((t, i) => {
              const ok = allowed.includes(t.key);
              return (
                <View
                  key={t.key}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: S.md,
                    paddingVertical: 12,
                    borderBottomWidth: i === TYPES.length - 1 ? 0 : 1,
                    borderBottomColor: C.line,
                  }}>
                  <Icon name={t.icon} color={C.text2} size={16} />
                  <View style={{ flex: 1 }}>
                    <Body>{t.title}</Body>
                    <Body size={12} color={C.text3}>
                      {t.sub}
                    </Body>
                  </View>
                  <Icon
                    name={ok ? 'checkmark.circle.fill' : 'xmark.circle'}
                    color={ok ? C.green : C.text3}
                    size={16}
                  />
                </View>
              );
            })}
          </Card>
          {allowed.length < TYPES.length && (
            <Body size={12} color={C.text3}>
              Les types non cochés sont refusés. Pour les autoriser : app Santé → ton profil → Apps → Bloop.
            </Body>
          )}
        </Section>
      )}

      {enabled && (
        <Button title={busy ? 'Envoi…' : 'Envoyer maintenant'} kind="secondary" icon="arrow.up.heart.fill" disabled={busy} onPress={syncNow} />
      )}
      {enabled && allowed.length < TYPES.length && (
        <Button title="Ouvrir Santé" kind="secondary" onPress={() => Linking.openURL('x-apple-health://')} />
      )}

      <Body size={12} color={C.text3}>
        Le premier envoi reprend tes 30 derniers jours. Ensuite Bloop renvoie les 2 derniers jours après chaque analyse,
        en remplaçant ses propres valeurs : pas de doublons, et rien d’autre n’est modifié. iPhone verrouillé, Santé refuse
        l’écriture : l’envoi reprend au prochain déverrouillage.
      </Body>
    </Screen>
  );
}
