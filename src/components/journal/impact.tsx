/**
 * A behaviour's association with Recovery or sleep: a signed difference on a bar centred on zero
 * (green to the right when higher, yellow to the left when lower, as WHOOP's up / down), and
 * the progress of a locked one towards 5 "oui" and 5 "non".
 */
import { Text, View } from 'react-native';

import { DOWN, UP } from '@/components/panel';
import { UNLOCK_EACH, type Impact, type ImpactMetric } from '@/lib/analytics/journal';
import { C, S } from '@/theme';

/** Difference at which the bar is full. */
const FULL = 20;
/** Within this many points the difference is shown in grey. */
const FLAT = 2;

export const deltaColor = (v: number) => (Math.abs(v) <= FLAT ? C.text2 : v > 0 ? UP : DOWN);

/** "+8 %", "−3 %", "0 %" (points of a percentage score). */
export const formatDelta = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)} %`;

export const METRIC_LABEL: Record<ImpactMetric, string> = { recovery: 'Recovery', sleep: 'Performance du sommeil' };

export function ImpactBar({ value, height = 6 }: { value: number; height?: number }) {
  const color = deltaColor(value);
  const width = `${Math.max(4, Math.min(100, (Math.abs(value) / FULL) * 100))}%` as const;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', height: height + 6 }}>
      <View style={{ flex: 1, alignItems: 'flex-end' }}>
        {value < 0 && <View style={{ width, height, borderRadius: height / 2, backgroundColor: color }} />}
      </View>
      <View style={{ width: 2, height: height + 6, borderRadius: 1, backgroundColor: C.text3, marginHorizontal: 2 }} />
      <View style={{ flex: 1 }}>
        {value > 0 && <View style={{ width, height, borderRadius: height / 2, backgroundColor: color }} />}
      </View>
    </View>
  );
}

/** "encore 2 oui · 3 non" */
export function lockedText(imp: Pick<Impact, 'needYes' | 'needNo'>) {
  const parts = [imp.needYes ? `${imp.needYes} oui` : null, imp.needNo ? `${imp.needNo} non` : null].filter(Boolean);
  return `encore ${parts.join(' · ')}`;
}

/** Two small gauges: "oui" and "non" answers out of the 5 needed each. */
export function UnlockProgress({ imp }: { imp: Impact }) {
  return (
    <View style={{ flexDirection: 'row', gap: S.md }}>
      {(
        [
          ['Oui', imp.yes],
          ['Non', imp.no],
        ] as const
      ).map(([label, n]) => (
        <View key={label} style={{ flex: 1, gap: 4 }}>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            {Array.from({ length: UNLOCK_EACH }, (_, i) => (
              <View
                key={i}
                style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i < n ? C.text : C.tileFill }}
              />
            ))}
          </View>
          <Text style={{ color: C.text3, fontSize: 11, fontVariant: ['tabular-nums'] }}>
            {`${label} ${Math.min(n, UNLOCK_EACH)}/${UNLOCK_EACH}`}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** The value in its colour, large or small. */
export function DeltaText({ value, size = 17 }: { value: number | null; size?: number }) {
  return (
    <Text
      style={{
        color: value === null ? C.text3 : deltaColor(value),
        fontSize: size,
        fontWeight: '700',
        fontVariant: ['tabular-nums'],
        minWidth: 52,
        textAlign: 'right',
      }}>
      {value === null ? '—' : formatDelta(value)}
    </Text>
  );
}
