import { Stack } from 'expo-router';
import type { SFSymbol } from 'expo-symbols';
import { useEffect, useState } from 'react';
import { AppState, Linking, Text, View } from 'react-native';

import { ChoiceChip, Group, ToggleRow } from '@/components/ds-rows';
import { DetailHeader, PanelButton } from '@/components/panel';
import { Screen, Tile } from '@/components/ui';
import { saveSetting } from '@/lib/data/repo';
import { permissionStatus, refreshScheduled, requestPermission, sendTest } from '@/lib/notifications';
import type { NotifSettings } from '@/lib/notifications/messages';
import { getState, setState, useApp } from '@/lib/store';
import { C, S } from '@/theme';

type Toggle = { key: Exclude<keyof NotifSettings, 'journalHour'>; icon: SFSymbol; title: string; sub: string };

const TOGGLES: Toggle[] = [
  { key: 'morning', icon: 'sunrise.fill', title: 'Recovery du matin', sub: 'Dès que ta nuit est synchronisée et analysée' },
  { key: 'journal', icon: 'book.closed.fill', title: 'Rappel du journal', sub: 'Si tu n’as pas encore répondu' },
  { key: 'activity', icon: 'figure.run', title: 'Activité détectée', sub: 'Durée, Strain et FC d’une séance terminée' },
  { key: 'bedtime', icon: 'moon.zzz.fill', title: 'Heure du coucher', sub: '30 min avant, selon ton besoin et ton réveil' },
  { key: 'battery', icon: 'battery.25', title: 'Batterie faible', sub: 'Sous 20 %, ou le soir si elle ne tient pas la nuit' },
  { key: 'disconnected', icon: 'antenna.radiowaves.left.and.right.slash', title: 'Bracelet déconnecté', sub: 'Après 30 min sans lien' },
];

const HOURS = [8, 9, 10, 11, 12];

async function update(patch: Partial<NotifSettings>) {
  const notif = { ...getState().notif, ...patch };
  setState({ notif });
  await saveSetting('notif', notif);
  await refreshScheduled();
}

export default function NotificationsScreen() {
  const notif = useApp((s) => s.notif);
  const alarmOn = useApp((s) => s.alarm.enabled);
  const mode = useApp((s) => s.mode);
  const [status, setStatus] = useState<'granted' | 'denied' | 'undetermined' | null>(null);

  useEffect(() => {
    const check = () => permissionStatus().then(setStatus);
    check();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && check());
    return () => sub.remove();
  }, []);

  return (
    <Screen glow={C.pageTop} bg={C.page}>
      <Stack.Screen options={{ headerShown: false }} />
      <DetailHeader title="Notifications" />
      <Text style={{ color: C.text2, fontSize: 14, lineHeight: 20 }}>
        Générées par ton téléphone, sans serveur : rien ne quitte l’iPhone.
      </Text>

      {status !== 'granted' && status !== null && (
        <Tile style={{ gap: S.md, borderWidth: 1, borderColor: C.yellow }}>
          <Text style={{ color: C.text, fontSize: 14, lineHeight: 20 }}>
            {status === 'denied'
              ? 'Les notifications de Bloop sont coupées dans les Réglages de l’iPhone.'
              : 'Autorise Bloop à t’envoyer des notifications.'}
          </Text>
          <PanelButton
            title={status === 'denied' ? 'Ouvrir les Réglages' : 'Autoriser'}
            onPress={async () => {
              if (status === 'denied') Linking.openSettings();
              else setStatus((await requestPermission()) ? 'granted' : 'denied');
              refreshScheduled();
            }}
          />
        </Tile>
      )}

      {mode === 'demo' && (
        <Tile>
          <Text style={{ color: C.text2, fontSize: 14, lineHeight: 20 }}>Mode démo : aucune notification n’est envoyée.</Text>
        </Tile>
      )}

      <Tile style={{ paddingVertical: 0 }}>
        {TOGGLES.map((t, i) => (
          <ToggleRow
            key={t.key}
            icon={t.icon}
            title={t.title}
            sub={t.key === 'bedtime' && !alarmOn ? 'Nécessite le réveil intelligent' : t.sub}
            value={notif[t.key]}
            onChange={(v) => update({ [t.key]: v })}
            last={i === TOGGLES.length - 1}
          />
        ))}
      </Tile>

      {notif.journal && (
        <Group title="Heure du rappel du journal">
          <View style={{ flexDirection: 'row', gap: S.sm }}>
            {HOURS.map((h) => (
              <ChoiceChip key={h} label={`${h} h`} on={notif.journalHour === h} onPress={() => update({ journalHour: h })} />
            ))}
          </View>
        </Group>
      )}

      <PanelButton title="Envoyer une notification de test" kind="secondary" icon="bell.fill" disabled={status !== 'granted'} onPress={sendTest} />
    </Screen>
  );
}
