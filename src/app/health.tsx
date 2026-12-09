import type { SFSymbol } from 'expo-symbols';
import { Stack, useLocalSearchParams } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, Share, Text, useWindowDimensions, View } from 'react-native';

import { LiveHrHeader } from '@/components/live-hr';
import { caps, openTrend } from '@/components/panel';
import { Icon, Screen } from '@/components/ui';
import { useHealth, type Health } from '@/hooks/use-health';
import { effectiveMaxHr } from '@/lib/analytics/strain';
import type { VitalKey, VitalStatus } from '@/lib/analytics/vitals';
import { dayTitle, todayKey } from '@/lib/dates';
import { useLive } from '@/lib/live';
import { useApp } from '@/lib/store';
import { C, S } from '@/theme';

const PAGE_TOP = '#212A31';
const PAGE = '#131719';
const TILE = '#292D30';
const OK = '#16E08E';
const OUT = '#F2C14E';

const META: Record<VitalKey, { label: string; unit: string; icon: SFSymbol; digits: number; signed?: boolean; trend?: string }> = {
  respRate: { label: 'Fréquence respiratoire', unit: 'rpm', icon: 'lungs', digits: 1, trend: 'respRate' },
  restingHr: { label: 'FC au repos', unit: 'bpm', icon: 'heart', digits: 0, trend: 'restingHr' },
  hrv: { label: 'VFC', unit: 'ms', icon: 'waveform.path.ecg', digits: 0, trend: 'hrv' },
  skinTemp: { label: 'Temp. cutanée (écart à ta base)', unit: '°C', icon: 'thermometer.medium', digits: 1, signed: true },
};

const fmt = (v: number, digits: number, signed?: boolean) =>
  `${signed && v > 0 ? '+' : ''}${v.toFixed(digits).replace('.', ',').replace('-', '−')}`;

export default function HealthScreen() {
  const params = useLocalSearchParams<{ day?: string }>();
  const day = params.day ?? todayKey();
  const health = useHealth(day);
  const profile = useApp((s) => s.profile);
  const live = useLive();
  const { width } = useWindowDimensions();
  const contentW = width - S.lg * 2;
  const tileW = (contentW - S.sm) / 2;
  const isToday = day === todayKey();
  const v = (k: VitalKey) => health?.vitals.find((x) => x.key === k);

  return (
    <Screen header glow={PAGE_TOP} bg={PAGE}>
      <Stack.Screen
        options={{
          headerTitle: () => (
            <Text style={[caps(13), { color: C.text, letterSpacing: 1.6 }]}>
              {isToday ? 'Moniteur de santé' : `Santé · ${dayTitle(day)}`}
            </Text>
          ),
        }}
      />

      {isToday && (
        <View style={{ marginTop: S.sm }}>
          <LiveHrHeader hr={live.hr} trace={live.trace} now={live.now} maxHr={effectiveMaxHr(profile)} width={contentW} />
        </View>
      )}

      <Summary health={health} />

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.sm }}>
        <VitalTile status={v('respRate')} k="respRate" width={tileW} day={day} />
        <SpO2Tile width={tileW} />
        <VitalTile status={v('restingHr')} k="restingHr" width={tileW} day={day} />
        <VitalTile status={v('hrv')} k="hrv" width={tileW} day={day} />
        <SkinTile width={tileW} />
      </View>

      <View style={{ gap: S.sm }}>
        <Pressable
          onPress={() => Share.share({ message: report(day, health) })}
          style={({ pressed }) => ({
            backgroundColor: TILE,
            borderRadius: 12,
            padding: S.lg,
            flexDirection: 'row',
            alignItems: 'center',
            gap: S.md,
            opacity: pressed ? 0.75 : 1,
          })}>
          <Icon name="square.and.arrow.up" size={16} color={C.text} />
          <Text style={[caps(12), { color: C.text, flex: 1, letterSpacing: 1.2 }]}>Partager ton rapport santé</Text>
          <Icon name="chevron.right" size={14} color={C.text} />
        </Pressable>
        <Text style={{ color: C.text2, fontSize: 13, lineHeight: 18 }}>
          Un résumé de tes mesures à envoyer à ton médecin, ton coach ou qui tu veux.
        </Text>
      </View>

      <Text style={{ color: C.text3, fontSize: 12, lineHeight: 17 }}>
        Ta norme : tes 30 nuits précédentes. Une mesure isolée hors norme arrive souvent (alcool, repas tardif, chaleur) ;
        plusieurs à la fois, surtout FC au repos ↑, VFC ↓ et température ↑, peuvent annoncer une maladie ou du surmenage.
        Bloop n’est pas un dispositif médical.
      </Text>
    </Screen>
  );
}

function Summary({ health }: { health: Health | null }) {
  const out = health ? health.measured - health.inRange : 0;
  const text = !health || !health.hasNight
    ? 'Pas de nuit mesurée'
    : health.measured === 0
      ? 'Calibrage : 4 nuits pour connaître ta norme'
      : out === 0
        ? `${health.inRange}/${health.measured} mesures dans ta norme`
        : `${out} mesure${out > 1 ? 's' : ''} hors de ta norme`;
  const color = !health || health.measured === 0 ? C.text2 : out === 0 ? OK : OUT;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.sm }}>
      <Icon name={!health || health.measured === 0 ? 'hourglass' : out === 0 ? 'checkmark.circle.fill' : 'exclamationmark.circle.fill'} size={15} color={color} />
      <Text style={{ color, fontSize: 14, fontWeight: '600' }}>{text}</Text>
    </View>
  );
}

function TileHead({ icon, label }: { icon: SFSymbol; label: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 6, alignItems: 'flex-start', minHeight: 28 }}>
      <Icon name={icon} size={14} color={C.text2} />
      <Text numberOfLines={2} style={[caps(10), { color: C.text2, letterSpacing: 1, flex: 1, lineHeight: 14 }]}>
        {label}
      </Text>
    </View>
  );
}

function Chip({ kind, children }: { kind: 'ok' | 'out' | 'none'; children: string }) {
  const color = kind === 'ok' ? OK : kind === 'out' ? OUT : C.text2;
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        backgroundColor: kind === 'none' ? 'rgba(255,255,255,0.07)' : `${color}1F`,
        borderRadius: 4,
        paddingHorizontal: 6,
        paddingVertical: 3,
        maxWidth: '100%',
      }}>
      {kind !== 'none' && <Icon name={kind === 'ok' ? 'checkmark' : 'exclamationmark'} size={9} color={color} />}
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ color, fontSize: 11, fontWeight: '600', flexShrink: 1 }}>
        {children}
      </Text>
    </View>
  );
}

function TileBox({ width, onPress, children }: { width: number; onPress?: () => void; children: ReactNode }) {
  const base = { width, backgroundColor: TILE, borderRadius: 12, padding: S.md, gap: S.md };
  return onPress ? (
    <Pressable onPress={onPress} style={({ pressed }) => [base, { opacity: pressed ? 0.75 : 1 }]}>
      {children}
    </Pressable>
  ) : (
    <View style={base}>{children}</View>
  );
}

function Value({ text, unit, color = C.text }: { text: string; unit: string; color?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
      <Text style={{ color, fontSize: 30, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{text}</Text>
      {text !== '—' && <Text style={{ color: C.text, fontSize: 14, fontWeight: '600' }}>{unit}</Text>}
    </View>
  );
}

function VitalTile({ status, k, width, day }: { status: VitalStatus | undefined; k: VitalKey; width: number; day: string }) {
  const meta = META[k];
  const value = status?.value ?? null;
  const range = status?.range ?? null;
  const f = (x: number) => fmt(x, meta.digits, meta.signed);
  const kind = status?.inRange == null ? 'none' : status.inRange ? 'ok' : 'out';
  const chip = !range
    ? 'Norme après 4 nuits'
    : value === null
      ? `norme ${f(range[0])} – ${f(range[1])}`
      : status!.inRange
        ? `dans ${f(range[0])} – ${f(range[1])} ${meta.unit}`
        : value > range[1]
          ? `au-dessus de ${f(range[1])} ${meta.unit}`
          : `sous ${f(range[0])} ${meta.unit}`;
  return (
    <TileBox width={width} onPress={meta.trend ? () => openTrend(meta.trend!, day) : undefined}>
      <TileHead icon={meta.icon} label={meta.label} />
      <Value text={value === null ? '—' : f(value)} unit={meta.unit} color={kind === 'out' ? OUT : C.text} />
      <Chip kind={value === null ? 'none' : kind}>{chip}</Chip>
    </TileBox>
  );
}

/** The skin sensor's raw value switches between two levels at night: no trustworthy °C yet. */
function SkinTile({ width }: { width: number }) {
  return (
    <TileBox width={width}>
      <TileHead icon="thermometer.medium" label="Temp. cutanée" />
      <Value text="—" unit="°C" />
      <Chip kind="none">Capteur pas encore calibré</Chip>
    </TileBox>
  );
}

/** The strap only gives raw optical counts; their conversion to % is unknown, so no number. */
function SpO2Tile({ width }: { width: number }) {
  return (
    <TileBox width={width}>
      <TileHead icon="drop" label="Oxygène sanguin" />
      <Value text="—" unit="%" />
      <Chip kind="none">Pas encore mesuré</Chip>
    </TileBox>
  );
}

function report(day: string, h: Health | null): string {
  const lines = [`Rapport santé Bloop · ${dayTitle(day)}`, ''];
  for (const v of h?.vitals ?? []) {
    const m = META[v.key];
    const f = (x: number) => fmt(x, m.digits, m.signed);
    const val = v.value === null ? '—' : `${f(v.value)} ${m.unit}`;
    const norm = v.range ? ` (norme ${f(v.range[0])} – ${f(v.range[1])} ${m.unit}${v.inRange === false ? ', HORS NORME' : ''})` : '';
    lines.push(`${m.label} : ${val}${norm}`);
  }
  lines.push('', 'Norme = moyenne ± 1,5 écart-type de mes 30 nuits précédentes. Mesures d’un bracelet, pas d’un dispositif médical.');
  return lines.join('\n');
}
