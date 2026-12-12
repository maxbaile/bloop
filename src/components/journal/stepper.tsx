/**
 * Optional follow-up values: − value +. Empty ("—") until touched, so a skipped follow-up stays
 * unanswered; the first tap sets the suggested value.
 */
import * as Haptics from 'expo-haptics';
import type { SFSymbol } from 'expo-symbols';
import { Pressable, Text, View } from 'react-native';

import { Icon } from '@/components/ui';
import { C, S } from '@/theme';

function Round({ icon, onPress, disabled, label }: { icon: SFSymbol; onPress: () => void; disabled?: boolean; label: string }) {
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: C.tileFill,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.3 : pressed ? 0.6 : 1,
      })}>
      <Icon name={icon} size={15} color={C.text} />
    </Pressable>
  );
}

export function Stepper({
  label,
  value,
  text,
  onChange,
  initial,
  step,
  min,
  max,
  wrap,
}: {
  label: string;
  value: number | null;
  /** How the value reads ("2 verres", "15:30"). */
  text: (v: number) => string;
  onChange: (v: number | null) => void;
  initial: number;
  step: number;
  min: number;
  max: number;
  /** Wraps around (a time of day). */
  wrap?: boolean;
}) {
  const move = (dir: 1 | -1) => {
    if (value === null) return onChange(initial);
    let next = value + dir * step;
    if (wrap) next = ((next % (max + step)) + max + step) % (max + step);
    onChange(Math.max(min, Math.min(max, next)));
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md, minHeight: 56 }}>
      <Text style={{ color: C.text, fontSize: 15, flex: 1 }}>{label}</Text>
      <Round icon="minus" label={`${label} : moins`} onPress={() => move(-1)} disabled={!wrap && value !== null && value <= min} />
      <Pressable
        onPress={value === null ? () => onChange(initial) : () => onChange(null)}
        accessibilityRole="button"
        accessibilityHint={value === null ? 'Renseigne la valeur' : 'Efface la valeur'}
        style={{ minWidth: 92, alignItems: 'center' }}>
        <Text style={{ color: value === null ? C.text3 : C.text, fontSize: 18, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
          {value === null ? '—' : text(value)}
        </Text>
      </Pressable>
      <Round icon="plus" label={`${label} : plus`} onPress={() => move(1)} disabled={!wrap && value !== null && value >= max} />
    </View>
  );
}
