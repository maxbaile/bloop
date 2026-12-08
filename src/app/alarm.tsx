import * as Haptics from 'expo-haptics';
import { Pressable, Switch, View } from 'react-native';

import { Body, Label, Num } from '@/components/text';
import { Button, Card, Icon, Screen, Section } from '@/components/ui';
import { formatAlarm, nextWake, type AlarmSettings } from '@/lib/alarm';
import { strap } from '@/lib/ble/client';
import { saveSetting } from '@/lib/data/repo';
import { refreshBedtime } from '@/lib/notifications';
import { addDays, clock, dayKeyOfTs, todayKey } from '@/lib/dates';
import { getState, setState, useApp } from '@/lib/store';
import { C, S } from '@/theme';

const WEEK = [1, 2, 3, 4, 5, 6, 0];
const DAY_LETTER = ['D', 'L', 'M', 'M', 'J', 'V', 'S'];
const WINDOWS = [0, 15, 30, 45];

async function update(patch: Partial<AlarmSettings>) {
  const alarm = { ...getState().alarm, ...patch };
  setState({ alarm });
  await saveSetting('alarm', alarm);
  await strap.armAlarm();
  await refreshBedtime();
}

function when(ts: number): string {
  const day = dayKeyOfTs(ts);
  const label = day === todayKey() ? "aujourd'hui" : day === addDays(todayKey(), 1) ? 'demain' : day;
  return `${label} à ${clock(ts)}`;
}

function Stepper({ value, onChange, step, max }: { value: number; onChange: (v: number) => void; step: number; max: number }) {
  const move = (d: number) => {
    Haptics.selectionAsync();
    onChange((value + d * step + max) % max);
  };
  return (
    <View style={{ alignItems: 'center', gap: S.xs }}>
      <Pressable onPress={() => move(1)} hitSlop={12} style={{ padding: S.sm }}>
        <Icon name="chevron.up" color={C.text2} size={18} />
      </Pressable>
      <Num size={64}>{String(value).padStart(2, '0')}</Num>
      <Pressable onPress={() => move(-1)} hitSlop={12} style={{ padding: S.sm }}>
        <Icon name="chevron.down" color={C.text2} size={18} />
      </Pressable>
    </View>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      style={{
        flex: 1,
        alignItems: 'center',
        paddingVertical: 10,
        borderRadius: 10,
        backgroundColor: on ? C.text : C.cardHigh,
      }}>
      <Label size={14} color={on ? C.bg : C.text2}>
        {label}
      </Label>
    </Pressable>
  );
}

export default function Alarm() {
  const alarm = useApp((s) => s.alarm);
  const armed = useApp((s) => s.alarmArmed);
  const conn = useApp((s) => s.conn);
  const mode = useApp((s) => s.mode);
  const connected = conn === 'connected';
  const planned = nextWake(alarm);

  return (
    <Screen header glow="#1A1530">
      <View style={{ gap: S.xs }}>
        <Label size={14} color={C.text2}>
          Réveil intelligent
        </Label>
        <Body color={C.text2} size={14}>
          Le bracelet vibre au poignet, en silence. Dans la fenêtre choisie, Bloop te réveille au premier moment de sommeil
          léger ; l’alarme du bracelet reste programmée en secours, même si le téléphone est loin.
        </Body>
      </View>

      <Card style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ gap: 2 }}>
          <Label color={C.text}>Réveil</Label>
          <Body size={13} color={C.text2}>
            {alarm.enabled ? (planned ? `Prochain : ${when(planned)}` : 'Aucun jour actif') : 'Désactivé'}
          </Body>
        </View>
        <Switch value={alarm.enabled} onValueChange={(enabled) => update({ enabled })} trackColor={{ true: C.rem }} />
      </Card>

      <Card style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: S.lg, opacity: alarm.enabled ? 1 : 0.5 }}>
        <Stepper value={alarm.hour} step={1} max={24} onChange={(hour) => update({ hour })} />
        <Num size={56} color={C.text2}>
          :
        </Num>
        <Stepper value={alarm.minute} step={5} max={60} onChange={(minute) => update({ minute })} />
      </Card>

      <Section title="Fenêtre de réveil">
        <View style={{ flexDirection: 'row', gap: S.sm }}>
          {WINDOWS.map((w) => (
            <Chip key={w} label={w === 0 ? 'Exact' : `${w} min`} on={alarm.window === w} onPress={() => update({ window: w })} />
          ))}
        </View>
        <Body size={13} color={C.text3}>
          {alarm.window
            ? `Entre ${formatAlarm(shift(alarm, -alarm.window))} et ${formatAlarm(alarm)}, selon ton sommeil.`
            : `À ${formatAlarm(alarm)} précises.`}
        </Body>
      </Section>

      <Section title="Jours">
        <View style={{ flexDirection: 'row', gap: S.xs }}>
          {WEEK.map((d) => (
            <Chip
              key={d}
              label={DAY_LETTER[d]}
              on={alarm.days[d]}
              onPress={() => update({ days: alarm.days.map((v, i) => (i === d ? !v : v)) })}
            />
          ))}
        </View>
      </Section>

      <Section title="Bracelet">
        <Card style={{ gap: S.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.sm }}>
            <Icon name={armed ? 'checkmark.circle.fill' : 'exclamationmark.circle'} color={armed ? C.green : C.text3} />
            <Body size={14} color={C.text2} style={{ flex: 1 }}>
              {mode === 'demo'
                ? 'Mode démo : rien n’est envoyé au bracelet.'
                : armed
                  ? `Programmé sur le bracelet : ${when(armed)}`
                  : alarm.enabled
                    ? 'Sera programmé à la prochaine connexion du bracelet.'
                    : 'Aucune alarme sur le bracelet.'}
            </Body>
          </View>
          <Button title="Tester : vibration dans 1 min" kind="secondary" icon="alarm" disabled={!connected} onPress={() => strap.testAlarm(60)} />
          <Button title="Vibrer maintenant" kind="secondary" icon="waveform" disabled={!connected} onPress={() => strap.buzz(2)} />
        </Card>
      </Section>
    </Screen>
  );
}

function shift(a: AlarmSettings, minutes: number) {
  const t = (a.hour * 60 + a.minute + minutes + 1440) % 1440;
  return { hour: Math.floor(t / 60), minute: t % 60 };
}
