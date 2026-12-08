import Svg, { Line, Rect, Text as SvgText } from 'react-native-svg';

import { ACTIVITY, latestStress, STRESS_BUCKET_S, stressLevel, type StressDay } from '@/lib/analytics/stress';
import { dayBounds, todayKey } from '@/lib/dates';
import { C } from '@/theme';

export const STRESS_COLOR = { low: '#3FA7FF', medium: '#FFB23F', high: C.red } as const;
export const STRESS_LABEL = { low: 'Faible', medium: 'Moyen', high: 'Élevé' } as const;

export function stressNow(stress: StressDay | null | undefined, day: string): number | null {
  if (!stress) return null;
  const [from] = dayBounds(day);
  return day === todayKey() ? latestStress(stress, from, Date.now() / 1000) : stress.avg;
}

/** One bar per 5-min bucket, height = stress, color = level; activity as a low blue tick. */
export function StressChart({ stress, width, height = 120, axis = true }: { stress: StressDay; width: number; height?: number; axis?: boolean }) {
  const n = 86400 / STRESS_BUCKET_S;
  const bw = width / n;
  const plotH = axis ? height - 16 : height;
  return (
    <Svg width={width} height={height}>
      {[1, 2].map((g) => (
        <Line key={g} x1={0} x2={width} y1={plotH - (g / 3) * plotH} y2={plotH - (g / 3) * plotH} stroke={C.line} strokeDasharray="3 4" />
      ))}
      {stress.series.map((v, i) => {
        if (v === ACTIVITY) return <Rect key={i} x={i * bw} y={plotH - 4} width={Math.max(1, bw - 0.5)} height={4} fill={C.strain} />;
        if (v < 0) return null;
        const h = Math.max(2, (v / 3) * plotH);
        return <Rect key={i} x={i * bw} y={plotH - h} width={Math.max(1, bw - 0.5)} height={h} rx={0.5} fill={STRESS_COLOR[stressLevel(v)]} />;
      })}
      {axis &&
        [0, 6, 12, 18].map((h) => (
          <SvgText key={h} x={(h / 24) * width} y={height - 2} fill={C.text3} fontSize={10}>
            {`${h} h`}
          </SvgText>
        ))}
    </Svg>
  );
}
