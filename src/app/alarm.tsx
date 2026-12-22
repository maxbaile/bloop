import * as Haptics from 'expo-haptics';
import { Stack } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import { ChoiceChip, Group, ToggleRow } from '@/components/ds-rows';
import { DetailHeader, PanelButton } from '@/components/panel';
import { Icon, Screen, Tile } from '@/components/ui';
import { ALARM_WINDOWS, alarmMode, formatAlarm, nextWake, type AlarmMode, type AlarmSettings } from '@/lib/alarm';
import { SLEEP_GOAL_LABEL, SLEEP_GOALS, type SleepGoal } from '@/lib/analytics/sleep-score';
import { strap } from '@/lib/ble/client';
import { saveSetting } from '@/lib/data/repo';
import { refreshBedtime } from '@/lib/notifications';
import { addDays, clock, dayKeyOfTs, todayKey, weekdayName } from '@/lib/dates';
import { getState, setState, useApp } from '@/lib/store';
import { C, S } from '@/theme';

const WEEK = [1, 2, 3, 4, 5, 6, 0];
const DAY_LETTER = ['D', 'L', 'M', 'M', 'J', 'V', 'S'];
const MODES: { mode: AlarmMode; label: string }[] = [
  { mode: 'exact', label: 'Exact' },
  { mode: 'smart', label: 'Léger' },
  { mode: 'goal', label: 'Objectif' },
];
const GOALS: SleepGoal[] = ['peak', 'perform', 'getby'];

/** Switching mode keeps the window when the new mode offers it, else its middle choice. */
function modePatch(mode: AlarmMode, window: number): Partial<AlarmSettings> {
  const choices = ALARM_WINDOWS[mode];
  if (mode === 'exact') return { mode, window: 0 };
  return { mode, window: choices.includes(window) ? window : choices[1] };
}

async function update(patch: Partial<AlarmSettings>) {
  const alarm = { ...getState().alarm, ...patch };
  setState({ alarm });
  await saveSetting('alarm', alarm);
  await strap.armAlarm();
  await refreshBedtime();
}

function when(ts: number): string {
  const day = dayKeyOfTs(ts);
  const label = day === todayKey() ? "aujourd'hui" : day === addDays(todayKey(), 1) ? 'demain' : weekdayName(day);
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
      <Text style={{ color: C.text, fontSize: 64, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{String(value).padStart(2, '0')}</Text>
      <Pressable onPress={() => move(-1)} hitSlop={12} style={{ padding: S.sm }}>
        <Icon name="chevron.down" color={C.text2} size={18} />
      </Pressable>
    </View>
  );
}

export default function Alarm() {
  const alarm = useApp((s) => s.alarm);
  const armed = useApp((s) => s.alarmArmed);
  const conn = useApp((s) => s.conn);
  const mode = useApp((s) => s.mode);
  const connected = conn === 'connected';
  const planned = nextWake(alarm);
  const how = alarmMode(alarm);

  return (
    <Screen glow={C.pageTop} bg={C.page}>
      <Stack.Screen options={{ headerShown: false }} />
      <DetailHeader title="Réveil intelligent" />
      <Text style={{ color: C.text2, fontSize: 14, lineHeight: 20 }}>
        Le bracelet vibre au poignet, en silence. À l’heure exacte, au premier moment de sommeil léger de la fenêtre, ou
        dès ton objectif de sommeil atteint ; l’alarme du bracelet reste programmée en secours, même si le téléphone est
        loin.
      </Text>

      <Tile style={{ paddingVertical: 0 }}>
        <ToggleRow
          title="Réveil"
          sub={alarm.enabled ? (planned ? `Prochain : ${when(planned)}` : 'Aucun jour actif') : 'Désactivé'}
          value={alarm.enabled}
          onChange={(enabled) => update({ enabled })}
          last
        />
      </Tile>

      <Tile style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: S.lg, opacity: alarm.enabled ? 1 : 0.5 }}>
        <Stepper value={alarm.hour} step={1} max={24} onChange={(hour) => update({ hour })} />
        <Text style={{ color: C.text2, fontSize: 56, fontWeight: '700' }}>:</Text>
        <Stepper value={alarm.minute} step={5} max={60} onChange={(minute) => update({ minute })} />
      </Tile>

      <Group title="Mode de réveil">
        <View style={{ flexDirection: 'row', gap: S.sm }}>
          {MODES.map((m) => (
            <ChoiceChip key={m.mode} label={m.label} on={how === m.mode} onPress={() => update(modePatch(m.mode, alarm.window))} />
          ))}
        </View>
        <Text style={{ color: C.text3, fontSize: 13, lineHeight: 18 }}>
          {how === 'exact'
            ? `À ${formatAlarm(alarm)} précises.`
            : how === 'smart'
              ? `Entre ${formatAlarm(shift(alarm, -alarm.window))} et ${formatAlarm(alarm)}, au premier moment de sommeil léger.`
              : `Dès que ton objectif de sommeil est atteint, entre ${formatAlarm(shift(alarm, -alarm.window))} et ${formatAlarm(alarm)} au plus tard, de préférence en sommeil léger. Le téléphone doit rester près du bracelet ; sinon, l’alarme sonne à ${formatAlarm(alarm)}.`}
        </Text>
      </Group>

      {how !== 'exact' && (
        <Group title={how === 'goal' ? 'Au plus tôt' : 'Fenêtre de réveil'}>
          <View style={{ flexDirection: 'row', gap: S.sm }}>
            {ALARM_WINDOWS[how].map((w) => (
              <ChoiceChip key={w} label={w >= 60 ? `${w / 60} h${w % 60 ? ` ${w % 60}` : ''}` : `${w} min`} on={alarm.window === w} onPress={() => update({ window: w })} />
            ))}
          </View>
        </Group>
      )}

      {how === 'goal' && (
        <Group title="Objectif de sommeil">
          <View style={{ flexDirection: 'row', gap: S.sm }}>
            {GOALS.map((g) => (
              <ChoiceChip
                key={g}
                label={`${Math.round(SLEEP_GOALS[g] * 100)} %`}
                on={(alarm.goal ?? 'peak') === g}
                onPress={() => update({ goal: g })}
              />
            ))}
          </View>
          <Text style={{ color: C.text3, fontSize: 13, lineHeight: 18 }}>
            {`${SLEEP_GOAL_LABEL[alarm.goal ?? 'peak']} : ${Math.round(SLEEP_GOALS[alarm.goal ?? 'peak'] * 100)} % de ton besoin de sommeil de la nuit à dormir avant d’être réveillé. Le même objectif règle l’heure de coucher conseillée.`}
          </Text>
        </Group>
      )}

      <Group title="Jours">
        <View style={{ flexDirection: 'row', gap: S.xs }}>
          {WEEK.map((d) => (
            <ChoiceChip
              key={d}
              label={DAY_LETTER[d]}
              on={alarm.days[d]}
              onPress={() => update({ days: alarm.days.map((v, i) => (i === d ? !v : v)) })}
            />
          ))}
        </View>
      </Group>

      <Group title="Bracelet">
        <Tile style={{ gap: S.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.sm }}>
            <Icon name={armed ? 'checkmark.circle.fill' : 'exclamationmark.circle'} color={armed ? C.green : C.text3} />
            <Text style={{ color: C.text2, fontSize: 14, lineHeight: 20, flex: 1 }}>
              {mode === 'demo'
                ? 'Mode démo : rien n’est envoyé au bracelet.'
                : armed
                  ? `Programmé sur le bracelet : ${when(armed)}`
                  : alarm.enabled
                    ? 'Sera programmé à la prochaine connexion du bracelet.'
                    : 'Aucune alarme sur le bracelet.'}
            </Text>
          </View>
          <PanelButton title="Tester : vibration dans 1 min" kind="secondary" icon="alarm" disabled={!connected} onPress={() => strap.testAlarm(60)} />
          <PanelButton title="Vibrer maintenant" kind="secondary" icon="waveform" disabled={!connected} onPress={() => strap.buzz(2)} />
        </Tile>
      </Group>
    </Screen>
  );
}

function shift(a: AlarmSettings, minutes: number) {
  const t = (a.hour * 60 + a.minute + minutes + 1440) % 1440;
  return { hour: Math.floor(t / 60), minute: t % 60 };
}
