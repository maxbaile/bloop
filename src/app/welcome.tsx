import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { caps, PanelButton } from '@/components/panel';
import { Ring } from '@/components/ring';
import { strap } from '@/lib/ble/client';
import { setMode } from '@/lib/data/repo';
import { C, S } from '@/theme';

export default function Welcome() {
  const insets = useSafeAreaInsets();

  return (
    <View style={{ flex: 1, backgroundColor: C.page }}>
      <LinearGradient colors={['#0B2A1C', C.page]} style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 520 }} />
      <View style={{ flex: 1, paddingTop: insets.top + 60, paddingHorizontal: S.xl, alignItems: 'center' }}>
        <View style={{ flexDirection: 'row', marginBottom: S.xxl }}>
          <Ring progress={0.82} color={C.sleep} size={92} delay={100} />
          <View style={{ marginLeft: -14 }}>
            <Ring progress={0.71} color={C.green} size={92} delay={250} />
          </View>
          <View style={{ marginLeft: -14 }}>
            <Ring progress={0.58} color={C.strain} size={92} delay={400} />
          </View>
        </View>
        <Text style={[caps(44), { color: C.text, fontWeight: '800', letterSpacing: 8 }]}>Bloop</Text>
        <Text style={[caps(12), { color: C.text2, marginTop: S.sm, textAlign: 'center' }]}>Ton corps. Tes données. Ton téléphone.</Text>
        <Text style={{ color: C.text2, fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: S.xl }}>
          Recovery, Strain et Sommeil calculés directement depuis ton bracelet, sans compte, sans cloud, sans abonnement.
        </Text>
      </View>
      <View style={{ padding: S.xl, paddingBottom: insets.bottom + S.xl, gap: S.md }}>
        <PanelButton
          title="Connecter mon bracelet"
          icon="dot.radiowaves.left.and.right"
          onPress={async () => {
            await setMode('strap');
            await strap.start();
            router.push('/pair');
          }}
        />
        <PanelButton title="Explorer en mode démo" kind="secondary" onPress={() => setMode('demo')} />
        <Text style={{ color: C.text3, fontSize: 11, lineHeight: 15, textAlign: 'center', marginTop: S.sm }}>
          Projet indépendant, non affilié à WHOOP, Inc. Pas un dispositif médical.
        </Text>
      </View>
    </View>
  );
}
