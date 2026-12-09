import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { Body, Label, Num } from '@/components/text';
import { Card, Icon, Screen, Section } from '@/components/ui';
import { effectiveMaxHr } from '@/lib/analytics/strain';
import { formatAlarm } from '@/lib/alarm';
import { ago } from '@/lib/dates';
import { ensureDemoSeeded, recompute, setMode } from '@/lib/data/repo';
import { strap } from '@/lib/ble/client';
import { useApp } from '@/lib/store';
import { C, S } from '@/theme';

function Row({
  icon,
  title,
  value,
  onPress,
  color = C.text,
  last,
}: {
  icon: Parameters<typeof Icon>[0]['name'];
  title: string;
  value?: string;
  onPress?: () => void;
  color?: string;
  last?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: S.md,
        paddingVertical: 14,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: C.line,
        opacity: pressed ? 0.6 : 1,
      })}>
      <Icon name={icon} color={color === C.text ? C.text2 : color} size={17} />
      <Body style={{ flex: 1 }} color={color}>
        {title}
      </Body>
      {value && (
        <Body color={C.text2} size={14}>
          {value}
        </Body>
      )}
      {onPress && <Icon name="chevron.right" size={12} color={C.text3} />}
    </Pressable>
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
    <Screen>
      <Label size={16} color={C.text}>
        Plus
      </Label>

      <Card onPress={() => router.push('/profile')} style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
        <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: C.cardHigh, alignItems: 'center', justifyContent: 'center' }}>
          <Num size={24}>{(profile.name || 'B').slice(0, 1).toUpperCase()}</Num>
        </View>
        <View style={{ flex: 1 }}>
          <Label color={C.text} size={16}>
            {profile.name || 'Mon profil'}
          </Label>
          <Body size={13} color={C.text2}>
            {profile.age} ans · {profile.weightKg} kg · FC max {effectiveMaxHr(profile)}
          </Body>
        </View>
        <Icon name="chevron.right" size={12} color={C.text3} />
      </Card>

      <Section title="Outils">
        <Card style={{ paddingVertical: 0 }}>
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
        </Card>
      </Section>

      <Section title="Bracelet">
        <Card style={{ paddingVertical: 0 }}>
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
        </Card>
      </Section>

      <Section title="Mode">
        <Card style={{ paddingVertical: 0 }}>
          <Row
            icon={mode === 'demo' ? 'applewatch' : 'sparkles'}
            title={mode === 'demo' ? 'Utiliser mon vrai bracelet' : 'Passer en mode démo'}
            onPress={switchMode}
            last={mode !== 'demo'}
          />
          {mode === 'demo' && <Row icon="arrow.clockwise" title="Régénérer les données démo" onPress={() => ensureDemoSeeded(true)} last />}
        </Card>
      </Section>

      <Section title="Journal technique" right={<Pressable onPress={() => setShowLogs((v) => !v)}><Label size={12}>{showLogs ? 'Masquer' : 'Afficher'}</Label></Pressable>}>
        {showLogs && (
          <Card style={{ gap: 2 }}>
            {logs.length === 0 && <Body size={12} color={C.text3}>Aucun événement.</Body>}
            {[...logs].reverse().slice(0, 80).map((l, i) => (
              <Body key={i} size={11} color={C.text2} style={{ fontFamily: 'Menlo' }}>
                {l}
              </Body>
            ))}
          </Card>
        )}
      </Section>

      <Section title="À propos">
        <Card style={{ gap: S.sm }}>
          <Body size={13} color={C.text2}>
            Bloop est un compagnon indépendant et 100 % hors ligne pour ton bracelet. Tes données ne quittent jamais ton
            téléphone : pas de compte, pas de cloud, pas d’abonnement.
          </Body>
          <Body size={13} color={C.text2}>
            Non affilié à WHOOP, Inc. Le nom « WHOOP » sert uniquement à identifier le matériel compatible. Bloop n’est pas un
            dispositif médical : Recovery, Strain, sommeil et VFC sont des estimations.
          </Body>
          <Body size={12} color={C.text3}>
            Protocole Bluetooth documenté par la communauté open source (my-whoop, goose, NOOP).
          </Body>
        </Card>
      </Section>
    </Screen>
  );
}
