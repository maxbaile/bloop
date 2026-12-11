import { router } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, View } from 'react-native';

import { caps, PanelButton } from '@/components/panel';
import { Icon, Tile } from '@/components/ui';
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
      <View style={{ flex: 1, backgroundColor: C.page, padding: S.lg }}>
        <Tile style={{ gap: S.sm }}>
          <Text style={[caps(12), { color: C.text }]}>Bluetooth indisponible ici</Text>
          <Text style={{ color: C.text2, fontSize: 14, lineHeight: 20 }}>
            Le Bluetooth nécessite un development build sur un vrai iPhone (pas Expo Go ni le simulateur). En attendant, le mode
            démo est disponible depuis l’onglet Plus.
          </Text>
        </Tile>
      </View>
    );
  }

  if (device) {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: C.page }} contentContainerStyle={{ padding: S.lg, gap: S.lg }}>
        <Tile style={{ alignItems: 'center', gap: S.sm, paddingVertical: S.xl }}>
          <Icon name="applewatch.radiowaves.left.and.right" size={44} color={conn === 'connected' ? C.green : C.text2} />
          <Text style={[caps(17), { color: C.text, letterSpacing: 1.6 }]}>{device.name}</Text>
          <Text style={{ color: C.text2, fontSize: 14 }}>
            {conn === 'connected' ? `Connecté · batterie ${battery ?? '—'} %` : conn === 'connecting' ? 'Recherche…' : 'Hors de portée'}
          </Text>
        </Tile>
        {conn !== 'connected' && <PanelButton title="Se reconnecter" kind="secondary" onPress={() => strap.connect()} />}
        <PanelButton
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
    <ScrollView style={{ flex: 1, backgroundColor: C.page }} contentContainerStyle={{ padding: S.lg, gap: S.lg }}>
      <View style={{ alignItems: 'center', gap: S.md, paddingVertical: S.lg }}>
        <ActivityIndicator color={C.text2} />
        <Text style={[caps(12), { color: C.text }]}>Recherche de ton bracelet…</Text>
        <Text style={{ color: C.text2, fontSize: 14, lineHeight: 20, textAlign: 'center' }}>
          Garde-le près du téléphone. Ferme l’app officielle et toute autre app connectée : le bracelet n’accepte qu’un seul
          téléphone à la fois.
        </Text>
      </View>
      {results.map((r) => (
        <Pressable key={r.id} onPress={() => strap.pair({ id: r.id, name: r.name }).then(() => router.back())}>
          {({ pressed }) => (
            <Tile style={{ flexDirection: 'row', alignItems: 'center', gap: S.md, opacity: pressed ? 0.7 : 1 }}>
              <Icon name="applewatch" size={22} color={C.text} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: C.text, fontSize: 15, fontWeight: '600' }}>{r.name}</Text>
                <Text style={{ color: C.text3, fontSize: 12 }}>
                  {r.rssi != null ? `Signal ${r.rssi} dBm` : 'Déjà connecté à iOS'}
                </Text>
              </View>
              <Text style={[caps(11), { color: C.green }]}>Associer</Text>
            </Tile>
          )}
        </Pressable>
      ))}
    </ScrollView>
  );
}
