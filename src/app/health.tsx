import type { SFSymbol } from 'expo-symbols';
import { useLocalSearchParams } from 'expo-router';
import { useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { Body, Label, Num } from '@/components/text';
import { Card, Icon, Screen, Section } from '@/components/ui';
import { useHealth } from '@/hooks/use-health';
import { SKIN_C_PER_RAW, type VitalKey, type VitalStatus } from '@/lib/analytics/vitals';
import { dayTitle, todayKey } from '@/lib/dates';
import { C, S } from '@/theme';

const META: Record<VitalKey, { label: string; unit: string; icon: SFSymbol; digits: number; signed?: boolean }> = {
  restingHr: { label: 'FC au repos', unit: 'bpm', icon: 'heart.fill', digits: 0 },
  hrv: { label: 'VFC', unit: 'ms', icon: 'waveform.path.ecg', digits: 0 },
  respRate: { label: 'Fréquence respiratoire', unit: '/min', icon: 'lungs.fill', digits: 1 },
  skinTemp: { label: 'Température cutanée', unit: '°C', icon: 'thermometer.medium', digits: 1, signed: true },
};

const fmt = (v: number, digits: number, signed?: boolean) =>
  `${signed && v > 0 ? '+' : ''}${v.toFixed(digits).replace('.', ',')}`;

export default function HealthScreen() {
  const params = useLocalSearchParams<{ day?: string }>();
  const day = params.day ?? todayKey();
  const health = useHealth(day);
  const { width } = useWindowDimensions();
  const sparkW = width - S.lg * 4;

  const out = health ? health.measured - health.inRange : 0;
  const color = !health || health.measured === 0 ? C.text3 : out === 0 ? C.green : out === 1 ? C.yellow : C.red;

  return (
    <Screen header glow={`${color}22`}>
      <View style={{ alignItems: 'center', gap: S.xs, paddingVertical: S.lg }}>
        <Label size={14} color={C.text2}>
          Moniteur de santé · {dayTitle(day)}
        </Label>
        <Num size={72} color={color}>
          {health && health.measured ? `${health.inRange}/${health.measured}` : '—'}
        </Num>
        <Label size={15} color={color}>
          {!health || !health.hasNight
            ? 'Pas de nuit mesurée'
            : health.measured === 0
              ? 'Calibrage : 4 nuits pour connaître ta norme'
              : out === 0
                ? 'Tout est dans ta norme'
                : `${out} mesure${out > 1 ? 's' : ''} hors de ta norme`}
        </Label>
      </View>

      <View style={{ gap: S.md }}>
        {health?.vitals.map((v) => <VitalCard key={v.key} v={v} trend={health.trend[v.key]} width={sparkW} />)}
        <Card style={{ flexDirection: 'row', gap: S.md, alignItems: 'center', opacity: 0.7 }}>
          <Icon name="drop.fill" color={C.text3} />
          <View style={{ flex: 1, gap: 2 }}>
            <Label color={C.text2}>Oxygène sanguin (SpO₂)</Label>
            <Body size={13} color={C.text3}>
              Pas encore disponible : le bracelet ne livre que des mesures optiques brutes, et leur conversion en % n’est pas
              connue. Bloop ne l’inventera pas.
            </Body>
          </View>
        </Card>
      </View>

      <Section title="Comment lire">
        <Card>
          <Body size={14} color={C.text2}>
            Chaque nuit est comparée à tes 30 nuits précédentes. Une mesure isolée hors norme arrive souvent (alcool,
            repas tardif, chaleur). Plusieurs à la fois, surtout FC au repos ↑, VFC ↓ et température ↑, peuvent annoncer
            une maladie ou du surmenage : lève le pied. Bloop n’est pas un dispositif médical. La température est un écart
            à ta base, estimé à partir du capteur brut.
          </Body>
        </Card>
      </Section>
    </Screen>
  );
}

function VitalCard({ v, trend, width }: { v: VitalStatus; trend: (number | null)[]; width: number }) {
  const meta = META[v.key];
  const status = v.inRange === null ? C.text3 : v.inRange ? C.green : C.yellow;
  // Skin temperature trend as a deviation from the window's mean, like its value.
  const known = trend.filter((x): x is number => x !== null);
  const center = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 0;
  const series = v.key === 'skinTemp' ? trend.map((x) => (x === null ? null : (x - center) * SKIN_C_PER_RAW)) : trend;
  return (
    <Card style={{ gap: S.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.sm }}>
        <Icon name={meta.icon} color={C.text2} size={16} />
        <Label color={C.text} style={{ flex: 1 }}>
          {meta.label}
        </Label>
        <Icon
          name={v.inRange === null ? 'hourglass' : v.inRange ? 'checkmark.circle.fill' : 'exclamationmark.triangle.fill'}
          color={status}
          size={16}
        />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
        <Num size={34} color={v.inRange === false ? C.yellow : C.text}>
          {v.value === null ? '—' : fmt(v.value, meta.digits, meta.signed)}
        </Num>
        <Label size={13} color={C.text2}>
          {meta.unit}
        </Label>
        <View style={{ flex: 1 }} />
        <Label size={12} color={C.text3}>
          {v.range
            ? `norme ${fmt(v.range[0], meta.digits, meta.signed)} à ${fmt(v.range[1], meta.digits, meta.signed)}`
            : 'norme après 4 nuits'}
        </Label>
      </View>
      <Sparkline values={series} range={v.range} width={width} color={status === C.text3 ? C.text2 : status} />
    </Card>
  );
}

/** 14 nights, personal normal band shaded behind the line. */
function Sparkline({
  values,
  range,
  width,
  color,
  height = 40,
}: {
  values: (number | null)[];
  range: [number, number] | null;
  width: number;
  color: string;
  height?: number;
}) {
  const known = values.filter((x): x is number => x !== null);
  if (known.length < 2) return <View style={{ height }} />;
  const lo = Math.min(...known, range?.[0] ?? Infinity);
  const hi = Math.max(...known, range?.[1] ?? -Infinity);
  const pad = (hi - lo) * 0.15 || 1;
  const y = (v: number) => height - ((v - (lo - pad)) / (hi - lo + 2 * pad)) * height;
  const x = (i: number) => (i / (values.length - 1)) * (width - 6) + 3;
  let d = '';
  values.forEach((v, i) => {
    if (v === null) return;
    d += `${d && values[i - 1] !== null ? 'L' : 'M'}${x(i)},${y(v)}`;
  });
  const lastI = values.length - 1 - [...values].reverse().findIndex((v) => v !== null);
  return (
    <Svg width={width} height={height}>
      {range && <Rect x={0} y={y(range[1])} width={width} height={y(range[0]) - y(range[1])} fill={C.cardHigh} rx={4} />}
      <Path d={d} stroke={color} strokeWidth={1.8} fill="none" strokeLinejoin="round" />
      <Circle cx={x(lastI)} cy={y(values[lastI]!)} r={3.5} fill={color} />
    </Svg>
  );
}
