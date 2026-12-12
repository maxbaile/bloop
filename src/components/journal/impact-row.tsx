/** One behaviour in a list of impacts: its difference and bar when unlocked, its progress when not. */
import { View } from 'react-native';

import type { Impact, ImpactMetric } from '@/lib/analytics/journal';
import type { Behavior } from '@/lib/analytics/journal-catalog';
import { S } from '@/theme';

import { openBehavior } from './nav';
import { DeltaText, ImpactBar, lockedText, METRIC_LABEL, UnlockProgress } from './impact';
import { BehaviorRow } from './rows';

export function ImpactRow({
  imp,
  b,
  metric,
  last,
  untracked,
}: {
  imp: Impact;
  b: Behavior;
  metric: ImpactMetric;
  last?: boolean;
  untracked?: boolean;
}) {
  const v = imp[metric];
  const counts = `${imp.yes} oui · ${imp.no} non${untracked ? ' · plus suivi' : ''}`;
  const sub = !imp.unlocked
    ? `${lockedText(imp)} pour débloquer`
    : v === null
      ? `${counts} · ${METRIC_LABEL[metric]} pas encore assez mesurée`
      : counts;
  return (
    <BehaviorRow
      icon={b.icon}
      title={b.label}
      sub={sub}
      onPress={() => openBehavior(b.key)}
      right={imp.unlocked ? <DeltaText value={v} /> : undefined}
      last={last}>
      {v !== null ? (
        <View style={{ marginTop: S.xs }}>
          <ImpactBar value={v} />
        </View>
      ) : !imp.unlocked ? (
        <View style={{ marginTop: S.xs }}>
          <UnlockProgress imp={imp} />
        </View>
      ) : null}
    </BehaviorRow>
  );
}
