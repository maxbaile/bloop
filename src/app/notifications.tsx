import type { SFSymbol } from 'expo-symbols';
import { useEffect, useState } from 'react';
import { AppState, Linking, Pressable, Switch, View } from 'react-native';

import { Body, Label } from '@/components/text';
import { Button, Card, Icon, Screen, Section } from '@/components/ui';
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
  { key: 'battery', icon: 'battery.25', title: 'Batterie faible', sub: 'Sous 20 %, une fois par recharge' },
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
    <Screen header glow="#2A1E0E">
      <View style={{ gap: S.xs }}>
        <Label size={14} color={C.text2}>
          Notifications
        </Label>
        <Body color={C.text2} size={14}>
          Générées par ton téléphone, sans serveur : rien ne quitte l’iPhone.
        </Body>
      </View>

      {status !== 'granted' && status !== null && (
        <Card style={{ gap: S.md, borderWidth: 1, borderColor: C.yellow }}>
          <Body size={14}>
            {status === 'denied'
              ? 'Les notifications de Bloop sont coupées dans les Réglages de l’iPhone.'
              : 'Autorise Bloop à t’envoyer des notifications.'}
          </Body>
          <Button
            title={status === 'denied' ? 'Ouvrir les Réglages' : 'Autoriser'}
            onPress={async () => {
              if (status === 'denied') Linking.openSettings();
              else setStatus((await requestPermission()) ? 'granted' : 'denied');
              refreshScheduled();
            }}
          />
        </Card>
      )}

      {mode === 'demo' && (
        <Card>
          <Body size={14} color={C.text2}>
            Mode démo : aucune notification n’est envoyée.
          </Body>
        </Card>
      )}

      <Card style={{ paddingVertical: 0 }}>
        {TOGGLES.map((t, i) => (
          <View
            key={t.key}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: S.md,
              paddingVertical: 12,
              borderBottomWidth: i === TOGGLES.length - 1 ? 0 : 1,
              borderBottomColor: C.line,
            }}>
            <Icon name={t.icon} color={C.text2} size={17} />
            <View style={{ flex: 1 }}>
              <Body>{t.title}</Body>
              <Body size={12} color={C.text3}>
                {t.key === 'bedtime' && !alarmOn ? 'Nécessite le réveil intelligent' : t.sub}
              </Body>
            </View>
            <Switch value={notif[t.key]} onValueChange={(v) => update({ [t.key]: v })} trackColor={{ true: C.green }} />
          </View>
        ))}
      </Card>

      {notif.journal && (
        <Section title="Heure du rappel du journal">
          <View style={{ flexDirection: 'row', gap: S.sm }}>
            {HOURS.map((h) => (
              <Pressable
                key={h}
                onPress={() => update({ journalHour: h })}
                style={{
                  flex: 1,
                  alignItems: 'center',
                  paddingVertical: 10,
                  borderRadius: 10,
                  backgroundColor: notif.journalHour === h ? C.text : C.cardHigh,
                }}>
                <Label size={14} color={notif.journalHour === h ? C.bg : C.text2}>
                  {h} h
                </Label>
              </Pressable>
            ))}
          </View>
        </Section>
      )}

      <Button title="Envoyer une notification de test" kind="secondary" icon="bell.fill" disabled={status !== 'granted'} onPress={sendTest} />
    </Screen>
  );
}
