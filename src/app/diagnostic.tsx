import { Stack } from 'expo-router';
import type { SFSymbol } from 'expo-symbols';
import { Text, useWindowDimensions, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

import { Group } from '@/components/ds-rows';
import { caps, DetailHeader } from '@/components/panel';
import { Icon, Screen, Tile } from '@/components/ui';
import { useDiagnostics } from '@/hooks/use-diagnostics';
import { useNow } from '@/hooks/use-now';
import type { MetricPoint } from '@/lib/db/database';
import { hrvCaption } from '@/lib/analytics/hrv';
import { ago, clock } from '@/lib/dates';
import { drainRate, hoursLeft, type Drain } from '@/lib/diagnostics/drain';
import { useApp } from '@/lib/store';
import { C, S } from '@/theme';

const last = (p: MetricPoint[]) => (p.length ? p[p.length - 1].value : null);
const since = (p: MetricPoint[], from: number) => p.filter((x) => x.ts >= from);
const num = (v: number, d = 1) => v.toFixed(d).replace('.', ',');

function autonomy(h: number | null) {
  if (h === null) return '—';
  return h >= 48 ? `${Math.round(h / 24)} j` : `${Math.round(h)} h`;
}

export default function DiagnosticScreen() {
  const d = useDiagnostics();
  const { width } = useWindowDimensions();
  const chartW = width - S.lg * 4;
  const conn = useApp((s) => s.conn);
  const strapBattery = useApp((s) => s.battery);
  const strapCharging = useApp((s) => s.charging);
  const liveHrv = useApp((s) => s.liveHrv);
  const liveHrvAt = useApp((s) => s.liveHrvAt);
  const now = useNow();
  const lastSync = useApp((s) => s.lastSync);
  const firmware = useApp((s) => s.firmware);

  const head = (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <DetailHeader title="Diagnostic technique" />
    </>
  );
  if (!d)
    return (
      <Screen glow={C.pageTop} bg={C.page}>
        {head}
      </Screen>
    );
  const day = d.now - 86_400;
  const strapDrain = drainRate(d.m.strap_batt, d.m.strap_chg, d.now, 48 * 3600);
  const phoneDrain = drainRate(d.m.phone_batt, d.m.phone_chg, d.now);
  const phoneLevel = last(d.m.phone_batt);
  const link24 = since(d.m.link, day);
  const bg24 = since(d.m.bg, day);
  const notif24 = since(d.m.notif_rate, day);
  const syncs24 = since(d.m.sync_records, day);
  const rrPerSec = d.counts24.hr ? d.counts24.rr / d.counts24.hr : 0;

  return (
    <Screen glow={C.pageTop} bg={C.page}>
      {head}
      <Text style={{ color: C.text2, fontSize: 14, lineHeight: 20 }}>
        Mesuré par Bloop toutes les 5 min quand il tourne, conservé 14 jours sur le téléphone.
      </Text>

      <Group title="Bracelet">
        <BatteryCard
          icon="applewatch"
          level={strapBattery}
          charging={strapCharging}
          drain={strapDrain}
          series={d.m.strap_batt}
          now={d.now}
          width={chartW}
          note={firmware ? `Firmware ${firmware}` : undefined}
        />
      </Group>

      <Group title="iPhone">
        <BatteryCard
          icon="iphone"
          level={phoneLevel}
          charging={last(d.m.phone_chg) === 1}
          drain={phoneDrain}
          series={d.m.phone_batt}
          now={d.now}
          width={chartW}
          note={
            (last(d.m.phone_lowpower) === 1 ? 'Mode économie d’énergie actif. ' : '') +
            'Conso de tout le téléphone pendant que Bloop tourne. La part de Bloop seule : Réglages → Batterie.'
          }
        />
      </Group>

      <Group title="Liaison Bluetooth">
        <Tile style={{ gap: S.sm }}>
          <Row label="État" value={conn === 'connected' ? 'Connecté' : conn === 'connecting' ? 'Recherche…' : 'Hors ligne'} />
          <Row label="Lien actif (24 h)" value={link24.length ? `${pct(link24)} % des relevés` : '—'} />
          <Row label="Connexions (24 h)" value={String(since(d.m.connect, day).length)} />
          <Row label="App en arrière-plan" value={bg24.length ? `${pct(bg24)} % des relevés` : '—'} />
          <Row
            label="Notifications BLE"
            value={notif24.length ? `${num(avg(notif24))}/min en moyenne` : '—'}
          />
        </Tile>
      </Group>

      <Group title="Synchronisation">
        <Tile style={{ gap: S.sm }}>
          <Row label="Dernière synchro" value={lastSync ? ago(lastSync, now) : '—'} />
          <Row label="Synchros (24 h)" value={`${syncs24.length} · ${sum(syncs24)} enregistrements`} />
          {syncs24.length > 0 && (
            <View style={{ gap: 4, marginTop: S.xs }}>
              <Text style={[caps(10), { color: C.text3 }]}>Heure · enregistrements · FC · R-R/s · durée</Text>
              {[...syncs24]
                .reverse()
                .slice(0, 8)
                .map((s) => (
                  <Text key={s.ts} style={{ color: C.text2, fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] }}>
                    {clock(s.ts)} · {s.value} · {at(d.m.sync_hr, s.ts) ?? '—'} % · {num(at(d.m.sync_rr, s.ts) ?? 0, 2)} ·{' '}
                    {at(d.m.sync_s, s.ts) ?? '—'} s
                  </Text>
                ))}
            </View>
          )}
        </Tile>
      </Group>

      <Group title="Intervalles R-R (VFC)">
        <Tile style={{ gap: S.sm }}>
          <Row label="Secondes avec FC (24 h)" value={d.counts24.hr.toLocaleString('fr-FR')} />
          <Row label="R-R enregistrés (24 h)" value={d.counts24.rr.toLocaleString('fr-FR')} />
          <Row
            label="R-R par seconde"
            value={num(rrPerSec, 2)}
            color={d.counts24.hr ? (rrPerSec >= 0.8 ? C.green : rrPerSec >= 0.3 ? C.yellow : C.red) : undefined}
          />
          <Row
            label="R-R en direct"
            value={
              last(d.m.live_rr_in) !== null
                ? `${num(last(d.m.live_rr_in)!)}/min · ${Math.round(((last(d.m.live_rr_kept) ?? 0) / Math.max(0.1, last(d.m.live_rr_in)!)) * 100)} % gardés`
                : 'aucun reçu'
            }
          />
          <Row label="VFC en direct" value={liveHrv ? `${liveHrv} ms${liveHrvAt ? ` · ${hrvCaption(liveHrvAt, d.now).slice(8)}` : ''}` : 'pas assez de R-R propres'} />
          <Text style={{ color: C.text3, fontSize: 12, lineHeight: 17 }}>
            Au repos, on attend environ 1 R-R par seconde. Le bracelet mesure les battements optiquement : en journée,
            le mouvement en fait rater ou en invente, donc Bloop ne garde que ceux qui collent à la FC du bracelet
            (±25 %). La nuit, immobile, doit être bien mieux couverte : c’est elle qui donne la VFC du matin.
          </Text>
        </Tile>
      </Group>
    </Screen>
  );
}

function BatteryCard({
  icon,
  level,
  charging,
  drain,
  series,
  now,
  width,
  note,
}: {
  icon: SFSymbol;
  level: number | null;
  charging: boolean;
  drain: Drain | null;
  series: MetricPoint[];
  now: number;
  width: number;
  note?: string;
}) {
  const color = level === null ? C.text3 : level <= 20 ? C.red : level <= 40 ? C.yellow : C.green;
  return (
    <Tile style={{ gap: S.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
        <Icon name={icon} color={C.text2} />
        <Text style={{ color, fontSize: 34, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
          {level === null ? '—' : `${level} %`}
        </Text>
        <View style={{ flex: 1 }} />
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={[caps(11), { color: C.text2 }]}>
            {charging ? 'En charge' : drain ? `${num(drain.perHour)} %/h` : 'Conso : mesure en cours'}
          </Text>
          <Text style={{ color: C.text3, fontSize: 12 }}>
            {charging ? '' : drain ? `sur ${num(drain.spanH)} h · reste ~${autonomy(hoursLeft(level, drain))}` : 'il faut ~1 h de relevés'}
          </Text>
        </View>
      </View>
      <BatteryChart series={series} now={now} width={width} />
      {note && <Text style={{ color: C.text3, fontSize: 12, lineHeight: 17 }}>{note}</Text>}
    </Tile>
  );
}

/** Battery level over the last 48 h (0–100 %), gaps where Bloop wasn't sampling. */
function BatteryChart({ series, now, width, height = 54 }: { series: MetricPoint[]; now: number; width: number; height?: number }) {
  const from = now - 48 * 3600;
  const x = (ts: number) => ((ts - from) / (now - from)) * width;
  const y = (v: number) => height - (v / 100) * height;
  let d = '';
  let prev: MetricPoint | null = null;
  for (const p of series) {
    if (p.ts < from) continue;
    const gap = !prev || p.ts - prev.ts > 20 * 60;
    d += `${gap ? 'M' : 'L'}${x(p.ts).toFixed(1)},${y(p.value).toFixed(1)}`;
    prev = p;
  }
  return (
    <Svg width={width} height={height}>
      <Rect x={0} y={0} width={width} height={height} rx={6} fill={C.tileFill} />
      <Rect x={x(now - 86_400)} y={0} width={1} height={height} fill={C.divider} />
      <Path d={d} stroke={C.text} strokeWidth={1.8} fill="none" strokeLinejoin="round" />
    </Svg>
  );
}

function Row({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: S.sm }}>
      <Text style={{ color: C.text2, fontSize: 14, flex: 1 }}>{label}</Text>
      <Text style={{ color: color ?? C.text, fontSize: 14, fontVariant: ['tabular-nums'] }}>{value}</Text>
    </View>
  );
}

const sum = (p: MetricPoint[]) => p.reduce((a, x) => a + x.value, 0);
const avg = (p: MetricPoint[]) => (p.length ? sum(p) / p.length : 0);
const pct = (p: MetricPoint[]) => Math.round(avg(p) * 100);
const at = (p: MetricPoint[], ts: number) => p.find((x) => x.ts === ts)?.value ?? null;

