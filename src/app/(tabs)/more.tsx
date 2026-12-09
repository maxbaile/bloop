import { router } from 'expo-router';
import type { SFSymbol } from 'expo-symbols';
import { useState, type ReactNode } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';

import { caps } from '@/components/panel';
import { Icon, Screen, Tile } from '@/components/ui';
import { effectiveMaxHr } from '@/lib/analytics/strain';
import { formatAlarm } from '@/lib/alarm';
import { ago } from '@/lib/dates';
import { ensureDemoSeeded, recompute, setMode } from '@/lib/data/repo';
import { strap } from '@/lib/ble/client';
import { useApp } from '@/lib/store';
import { C, S } from '@/theme';

/** One line of a settings tile: icon, title, optional value, a chevron when it opens something. */
function Row({
  icon,
  title,
  value,
  onPress,
  last,
}: {
  icon: SFSymbol;
  title: string;
  value?: string;
  onPress?: () => void;
  last?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: S.md,
        minHeight: 52,
        paddingVertical: S.md,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: C.divider,
        opacity: pressed ? 0.6 : 1,
      })}>
      <Icon name={icon} color={C.text2} size={16} />
      <Text numberOfLines={2} style={{ color: C.text, fontSize: 15, flex: 1 }}>
        {title}
      </Text>
      {value && (
        <Text numberOfLines={1} style={{ color: C.text2, fontSize: 14, fontVariant: ['tabular-nums'], maxWidth: '45%' }}>
          {value}
        </Text>
      )}
      {onPress && <Icon name="chevron.right" size={13} color={C.text2} />}
    </Pressable>
  );
}

/** Small capitals above a tile, with an optional action on the right. */
function Group({ title, right, children }: { title: string; right?: ReactNode; children?: ReactNode }) {
  return (
    <View style={{ gap: S.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 2 }}>
        <Text style={[caps(12), { color: C.text2, flex: 1 }]}>{title}</Text>
        {right}
      </View>
      {children}
    </View>
  );
}

export default function More() {
  const mode = useApp((s) => s.mode);
  const profile = useApp((s) => s.profile);
  const device = useApp((s) => s.device);
  const conn = useApp((s) => s.conn);
  const firmware = useApp((s) => s.firmware);
  const lastSync = useApp((s) => s.lastSync);
  const logs = useApp((s) => s.logs);
  const alarm = useApp((s) => s.alarm);
  const [showLogs, setShowLogs] = useState(false);

  const switchMode = () => {
    if (mode === 'demo') {
      // Alarm settings may have changed while exploring the demo: store them on the strap now.
      setMode('strap').then(() => strap.start()).then(() => strap.armAlarm());
    } else {
      Alert.alert('Passer en mode démo ?', 'Tes données réelles restent sur le téléphone, intactes.', [
        { text: 'Annuler', style: 'cancel' },
        { text: 'Mode démo', onPress: () => setMode('demo') },
      ]);
    }
  };

  return (
    <Screen glow={C.pageTop} bg={C.page}>
      <View style={{ height: 34, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={[caps(13), { color: C.text, letterSpacing: 1.6 }]}>Plus</Text>
      </View>

      <Tile onPress={() => router.push('/profile')} style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
        <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: C.avatar, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: C.text, fontSize: 22, fontWeight: '700' }}>{(profile.name || 'B').slice(0, 1).toUpperCase()}</Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text numberOfLines={1} style={{ color: C.text, fontSize: 17, fontWeight: '600' }}>
            {profile.name || 'Mon profil'}
          </Text>
          <Text numberOfLines={1} style={{ color: C.text2, fontSize: 14, fontVariant: ['tabular-nums'] }}>
            {profile.age} ans · {profile.weightKg} kg · FC max {effectiveMaxHr(profile)}
          </Text>
        </View>
        <Icon name="chevron.right" size={13} color={C.text2} />
      </Tile>

      <Group title="Outils">
        <Tile style={{ paddingVertical: 0 }}>
          <Row
            icon="alarm.fill"
            title="Réveil intelligent"
            value={alarm.enabled ? formatAlarm(alarm) : 'Désactivé'}
            onPress={() => router.push('/alarm')}
          />
          <Row icon="book.closed.fill" title="Journal" onPress={() => router.push('/journal')} />
          <Row icon="cross.case.fill" title="Moniteur de santé" onPress={() => router.push('/health')} />
          <Row icon="bolt.heart.fill" title="Moniteur de stress" onPress={() => router.push('/stress')} />
          <Row icon="wind" title="Respiration guidée" onPress={() => router.push('/breathe')} />
          <Row icon="heart.text.square.fill" title="Apple Santé" onPress={() => router.push('/apple-health')} />
          <Row icon="bell.fill" title="Notifications" onPress={() => router.push('/notifications')} last />
        </Tile>
      </Group>

      <Group title="Bracelet">
        <Tile style={{ paddingVertical: 0 }}>
          {mode === 'demo' ? (
            <Row icon="sparkles" title="Mode démo actif" value="Données simulées" last />
          ) : (
            <>
              <Row
                icon="dot.radiowaves.left.and.right"
                title={device ? device.name : 'Associer un bracelet'}
                value={device ? (conn === 'connected' ? 'Connecté' : 'Hors ligne') : undefined}
                onPress={() => router.push('/pair')}
              />
              <Row icon="clock.arrow.circlepath" title="Dernière synchro" value={lastSync ? ago(lastSync) : '—'} />
              <Row icon="cpu" title="Firmware" value={firmware ?? '—'} />
              <Row icon="function" title="Recalculer les 30 derniers jours" onPress={() => recompute()} />
              <Row icon="gauge.with.dots.needle.33percent" title="Diagnostic technique" onPress={() => router.push('/diagnostic')} last />
            </>
          )}
        </Tile>
      </Group>

      <Group title="Mode">
        <Tile style={{ paddingVertical: 0 }}>
          <Row
            icon={mode === 'demo' ? 'applewatch' : 'sparkles'}
            title={mode === 'demo' ? 'Utiliser mon vrai bracelet' : 'Passer en mode démo'}
            onPress={switchMode}
            last={mode !== 'demo'}
          />
          {mode === 'demo' && <Row icon="arrow.clockwise" title="Régénérer les données démo" onPress={() => ensureDemoSeeded(true)} last />}
        </Tile>
      </Group>

      <Group
        title="Journal technique"
        right={
          <Pressable onPress={() => setShowLogs((v) => !v)} hitSlop={12} accessibilityRole="button">
            <Text style={[caps(11), { color: C.text2 }]}>{showLogs ? 'Masquer' : 'Afficher'}</Text>
          </Pressable>
        }>
        {showLogs && (
          <Tile style={{ gap: 2 }}>
            {logs.length === 0 && <Text style={{ color: C.text3, fontSize: 12 }}>Aucun événement.</Text>}
            {[...logs].reverse().slice(0, 80).map((l, i) => (
              <Text key={i} style={{ color: C.text2, fontSize: 11, lineHeight: 15, fontFamily: 'Menlo' }}>
                {l}
              </Text>
            ))}
          </Tile>
        )}
      </Group>

      <Group title="À propos">
        <Tile style={{ gap: S.sm }}>
          <Text style={{ color: C.text2, fontSize: 13, lineHeight: 18 }}>
            Bloop est un compagnon indépendant et 100 % hors ligne pour ton bracelet. Tes données ne quittent jamais ton
            téléphone : pas de compte, pas de cloud, pas d’abonnement.
          </Text>
          <Text style={{ color: C.text2, fontSize: 13, lineHeight: 18 }}>
            Non affilié à WHOOP, Inc. Le nom « WHOOP » sert uniquement à identifier le matériel compatible. Bloop n’est pas un
            dispositif médical : Recovery, Strain, sommeil et VFC sont des estimations.
          </Text>
          <Text style={{ color: C.text3, fontSize: 12, lineHeight: 17 }}>
            Protocole Bluetooth documenté par la communauté open source (my-whoop, goose, NOOP).
          </Text>
        </Tile>
      </Group>
    </Screen>
  );
}
