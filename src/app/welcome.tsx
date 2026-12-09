import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Ring } from '@/components/ring';
import { Body, Label, Num } from '@/components/text';
import { Button } from '@/components/ui';
import { strap } from '@/lib/ble/client';
import { setMode } from '@/lib/data/repo';
import { C, S } from '@/theme';

export default function Welcome() {
  const insets = useSafeAreaInsets();

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <LinearGradient colors={['#0B2A1C', C.bg]} style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 520 }} />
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
        <Num size={56}>BLOOP</Num>
        <Label style={{ marginTop: S.sm, textAlign: 'center' }}>Ton corps. Tes données. Ton téléphone.</Label>
        <Body color={C.text2} style={{ textAlign: 'center', marginTop: S.xl }}>
          Recovery, Strain et Sommeil calculés directement depuis ton bracelet, sans compte, sans cloud, sans abonnement.
        </Body>
      </View>
      <View style={{ padding: S.xl, paddingBottom: insets.bottom + S.xl, gap: S.md }}>
        <Button
          title="Connecter mon bracelet"
          icon="dot.radiowaves.left.and.right"
          onPress={async () => {
            await setMode('strap');
            await strap.start();
            router.push('/pair');
          }}
        />
        <Button title="Explorer en mode démo" kind="secondary" onPress={() => setMode('demo')} />
        <Body size={11} color={C.text3} style={{ textAlign: 'center', marginTop: S.sm }}>
          Projet indépendant, non affilié à WHOOP, Inc. Pas un dispositif médical.
        </Body>
      </View>
    </View>
  );
}
