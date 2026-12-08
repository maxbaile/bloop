import { router } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, View } from 'react-native';

import { Body, Label } from '@/components/text';
import { Button, Card, Icon } from '@/components/ui';
import { isBleAvailable } from '@modules/whoop-ble';
import { strap } from '@/lib/ble/client';
import { useApp } from '@/lib/store';
import { C, S } from '@/theme';

export default function Pair() {
  const device = useApp((s) => s.device);
  const conn = useApp((s) => s.conn);
  const results = useApp((s) => s.scanResults);
  const battery = useApp((s) => s.battery);

  useEffect(() => {
    if (!device && isBleAvailable) {
      strap.start().then(() => strap.scan());
      return () => {
        strap.stopScan();
      };
    }
  }, [device]);

  if (!isBleAvailable) {
    return (
      <View style={{ flex: 1, backgroundColor: C.bg, padding: S.lg }}>
        <Card style={{ gap: S.sm }}>
          <Label color={C.text}>Bluetooth indisponible ici</Label>
          <Body size={14} color={C.text2}>
            Le Bluetooth nécessite un development build sur un vrai iPhone (pas Expo Go ni le simulateur). En attendant, le mode
            démo est disponible depuis l’onglet Plus.
          </Body>
        </Card>
      </View>
    );
  }

  if (device) {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: S.lg, gap: S.lg }}>
        <Card style={{ alignItems: 'center', gap: S.sm, paddingVertical: S.xl }}>
          <Icon name="applewatch.radiowaves.left.and.right" size={44} color={conn === 'connected' ? C.green : C.text2} />
          <Label color={C.text} size={18}>
            {device.name}
          </Label>
          <Body size={14} color={C.text2}>
            {conn === 'connected' ? `Connecté · batterie ${battery ?? '—'} %` : conn === 'connecting' ? 'Recherche…' : 'Hors de portée'}
          </Body>
        </Card>
        {conn !== 'connected' && <Button title="Se reconnecter" kind="secondary" onPress={() => strap.connect()} />}
        <Button
          title="Oublier ce bracelet"
          kind="danger"
          onPress={() =>
            Alert.alert('Oublier le bracelet ?', 'Tes données déjà synchronisées restent sur le téléphone.', [
              { text: 'Annuler', style: 'cancel' },
              { text: 'Oublier', style: 'destructive', onPress: () => strap.forget() },
            ])
          }
        />
      </ScrollView>
    );
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: S.lg, gap: S.lg }}>
      <View style={{ alignItems: 'center', gap: S.md, paddingVertical: S.lg }}>
        <ActivityIndicator color={C.text2} />
        <Label color={C.text}>Recherche de ton bracelet…</Label>
        <Body size={14} color={C.text2} style={{ textAlign: 'center' }}>
          Garde-le près du téléphone. Ferme l’app officielle et toute autre app connectée : le bracelet n’accepte qu’un seul
          téléphone à la fois.
        </Body>
      </View>
      {results.map((r) => (
        <Pressable key={r.id} onPress={() => strap.pair({ id: r.id, name: r.name }).then(() => router.back())}>
          {({ pressed }) => (
            <Card style={{ flexDirection: 'row', alignItems: 'center', gap: S.md, opacity: pressed ? 0.7 : 1 }}>
              <Icon name="applewatch" size={22} color={C.text} />
              <View style={{ flex: 1 }}>
                <Label color={C.text}>{r.name}</Label>
                <Body size={12} color={C.text3}>
                  {r.rssi != null ? `Signal ${r.rssi} dBm` : 'Déjà connecté à iOS'}
                </Body>
              </View>
              <Label color={C.green}>Associer</Label>
            </Card>
          )}
        </Pressable>
      ))}
    </ScrollView>
  );
}
