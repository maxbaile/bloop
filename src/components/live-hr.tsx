/** Live heart-rate pieces shared by the Live tab and the health monitor (WHOOP's live HR header and zone bar). */
import { useEffect } from 'react';
import { Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';

import { caps } from '@/components/panel';
import { Icon } from '@/components/ui';
import type { HRSample } from '@/lib/analytics/types';
import { hrZone } from '@/lib/live';
import { C, S } from '@/theme';

export const HR_BLUE = '#3C8BFF';
export const ZONE_COLORS = ['#8A96A1', '#3C8BFF', '#16C79A', '#E8913A', '#F2554C'];
const ZONE_RANGES = ['50–60 %', '60–70 %', '70–80 %', '80–90 %', '90–100 %'];
const GRID = 'rgba(255,255,255,0.05)';

/** A heart that beats at the current rate. */
export function Heartbeat({ hr, size = 18, color = HR_BLUE }: { hr: number | null; size?: number; color?: string }) {
  const scale = useSharedValue(1);
  useEffect(() => {
    if (!hr) return;
    const id = setInterval(() => {
      scale.value = withSequence(withTiming(1.2, { duration: 110 }), withTiming(1, { duration: 260 }));
    }, 60000 / hr);
    return () => clearInterval(id);
  }, [hr, scale]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <Animated.View style={style}>
      <Icon name="heart.fill" size={size} color={hr ? color : C.text3} />
    </Animated.View>
  );
}

/** WHOOP health-monitor header: HR on the left, the last 5 minutes on a grid to the right. */
export function LiveHrHeader({
  hr,
  trace,
  now,
  maxHr,
  width,
  height = 116,
}: {
  hr: number | null;
  trace: HRSample[];
  now: number;
  maxHr: number;
  width: number;
  height?: number;
}) {
  const left = 86;
  const chartW = width - left;
  return (
    <View style={{ flexDirection: 'row', height }}>
      <Text style={[caps(11), { color: C.text, letterSpacing: 1, position: 'absolute', top: 0, left: 0, zIndex: 1 }]}>
        Fréquence cardiaque
      </Text>
      <View style={{ width: left, justifyContent: 'flex-end', gap: S.sm, paddingBottom: 2 }}>
        <View style={{ gap: 2 }}>
          <Heartbeat hr={hr} />
          <Text style={{ color: C.text, fontSize: 30, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{hr ?? '—'}</Text>
          <Text style={[caps(10), { color: C.text2 }]}>bpm</Text>
        </View>
        <Text style={{ color: C.text2, fontSize: 12 }}>Zone {hrZone(hr, maxHr)}</Text>
      </View>
      <HrTrace samples={trace} from={now - 300} to={now} width={chartW} height={height} />
    </View>
  );
}

function HrTrace({ samples, from, to, width, height }: { samples: HRSample[]; from: number; to: number; width: number; height: number }) {
  const cols = Math.floor(width / 14);
  const rows = Math.floor(height / 14);
  const pad = 10;
  let d = '';
  let last: [number, number] | null = null;
  if (samples.length > 1) {
    const bpm = samples.map((s) => s.bpm);
    const lo = Math.min(...bpm) - 12;
    const hi = Math.max(...bpm) + 12;
    const x = (ts: number) => ((ts - from) / (to - from)) * (width - pad);
    const y = (v: number) => height - ((v - lo) / (hi - lo)) * height;
    let prev = -Infinity;
    for (const s of samples) {
      const px = x(s.ts);
      d += `${s.ts - prev > 5 ? 'M' : 'L'}${px.toFixed(1)},${y(s.bpm).toFixed(1)}`;
      prev = s.ts;
      last = [px, y(s.bpm)];
    }
  }
  const area = last && d ? `${d}L${last[0]},${height}L${(((samples[0].ts - from) / (to - from)) * (width - pad)).toFixed(1)},${height}Z` : '';
  return (
    <Svg width={width} height={height}>
      <Defs>
        <LinearGradient id="hrFill" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={HR_BLUE} stopOpacity={0.28} />
          <Stop offset="1" stopColor={HR_BLUE} stopOpacity={0} />
        </LinearGradient>
      </Defs>
      {Array.from({ length: cols + 1 }, (_, i) => (
        <Line key={`c${i}`} x1={i * 14} x2={i * 14} y1={0} y2={height} stroke={GRID} strokeWidth={1} />
      ))}
      {Array.from({ length: rows + 1 }, (_, i) => (
        <Line key={`r${i}`} x1={0} x2={width} y1={i * 14} y2={i * 14} stroke={GRID} strokeWidth={1} />
      ))}
      {area ? <Path d={area} fill="url(#hrFill)" /> : null}
      {d ? <Path d={d} stroke={HR_BLUE} strokeWidth={1.8} fill="none" strokeLinejoin="round" /> : null}
      {last && (
        <>
          <Line x1={last[0]} x2={last[0]} y1={0} y2={height} stroke="rgba(255,255,255,0.55)" strokeWidth={1} strokeDasharray="2,3" />
          <Circle cx={last[0]} cy={last[1]} r={4.5} fill={C.text} />
        </>
      )}
    </Svg>
  );
}

/** Five %HRmax segments, lit up to the current zone, with a dot at the current rate. */
export function ZoneBar({ hr, maxHr }: { hr: number | null; maxHr: number }) {
  const zone = hrZone(hr, maxHr);
  const pct = hr ? hr / maxHr : 0;
  // 0.5 → start of segment 0, 1.0 → end of segment 4.
  const pos = Math.max(0, Math.min(1, (pct - 0.5) / 0.5));
  return (
    <View style={{ gap: 8 }}>
      <View style={{ height: 14, justifyContent: 'center' }}>
        <View style={{ flexDirection: 'row', gap: 3 }}>
          {ZONE_COLORS.map((c, i) => (
            <View key={i} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: i < zone ? c : '#3A4045' }} />
          ))}
        </View>
        {hr ? (
          <View
            style={{
              position: 'absolute',
              left: `${pos * 100}%`,
              marginLeft: -7,
              width: 14,
              height: 14,
              borderRadius: 7,
              backgroundColor: C.text,
              borderWidth: 2,
              borderColor: zone ? ZONE_COLORS[zone - 1] : '#3A4045',
            }}
          />
        ) : null}
      </View>
      <View style={{ flexDirection: 'row' }}>
        {ZONE_RANGES.map((r, i) => (
          <Text
            key={r}
            numberOfLines={1}
            adjustsFontSizeToFit
            style={{ flex: 1, textAlign: 'center', fontSize: 11, fontWeight: '600', color: i < zone ? ZONE_COLORS[i] : C.text3 }}>
            {r}
          </Text>
        ))}
      </View>
    </View>
  );
}

/** "05:12", "1:02:40": seconds as a stopwatch reads them. */
export function stopwatch(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
}

/** Time in each %HRmax zone (seconds, zone 1 first), as WHOOP's activity details. */
export function ZoneTimes({ zones, title = true }: { zones: number[]; title?: boolean }) {
  const top = Math.max(1, ...zones);
  return (
    <View style={{ gap: S.sm }}>
      {title && <Text style={[caps(11), { color: C.text2, letterSpacing: 1.2 }]}>Temps par zone</Text>}
      {zones.map((t, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: S.sm }}>
          <Text numberOfLines={1} style={{ width: 104, color: t ? ZONE_COLORS[i] : C.text3, fontSize: 12, fontWeight: '600' }}>
            {`Zone ${i + 1}`}
            <Text style={{ color: C.text3, fontWeight: '400' }}>{` ${ZONE_RANGES[i].replace(' %', '')}`}</Text>
          </Text>
          <View style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: '#2A3136' }}>
            <View style={{ width: `${(t / top) * 100}%`, height: 8, borderRadius: 4, backgroundColor: ZONE_COLORS[i] }} />
          </View>
          <Text
            style={{
              width: 52,
              textAlign: 'right',
              color: t ? C.text : C.text3,
              fontSize: 13,
              fontWeight: '600',
              fontVariant: ['tabular-nums'],
            }}>
            {stopwatch(Math.round(t))}
          </Text>
        </View>
      ))}
    </View>
  );
}
