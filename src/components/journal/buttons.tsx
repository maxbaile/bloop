/**
 * Journal buttons in WHOOP's restrained style: large OUI / NON choices, a quiet capitals link,
 * an answer chip. Calls to action use the shared PanelButton.
 */
import * as Haptics from 'expo-haptics';
import type { SFSymbol } from 'expo-symbols';
import { Pressable, Text, View } from 'react-native';

import { caps } from '@/components/panel';
import { Icon } from '@/components/ui';
import { C, S } from '@/theme';

/** One of the two large answers of a journal question. */
export function ChoiceButton({
  label,
  icon,
  selected,
  onPress,
}: {
  label: string;
  icon: SFSymbol;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      style={({ pressed }) => ({
        flex: 1,
        height: 112,
        borderRadius: 14,
        backgroundColor: selected ? C.text : C.tile,
        borderWidth: 1,
        borderColor: selected ? C.text : C.divider,
        alignItems: 'center',
        justifyContent: 'center',
        gap: S.sm,
        opacity: pressed ? 0.8 : 1,
        transform: [{ scale: pressed ? 0.98 : 1 }],
      })}>
      <Icon name={icon} size={22} color={selected ? C.page : C.text2} />
      <Text style={[caps(16), { color: selected ? C.page : C.text }]}>{label}</Text>
    </Pressable>
  );
}

/** Small capitals link ("Passer", "Tout voir"). */
export function TextAction({ title, onPress, color = C.text2 }: { title: string; onPress: () => void; color?: string }) {
  return (
    <Pressable onPress={onPress} hitSlop={12} accessibilityRole="button">
      <Text style={[caps(11), { color }]}>{title}</Text>
    </Pressable>
  );
}

/** OUI / NON / — as a small chip. */
export function AnswerChip({ value }: { value: 0 | 1 | null }) {
  const text = value === 1 ? 'Oui' : value === 0 ? 'Non' : '—';
  return (
    <View
      style={{
        minWidth: 44,
        height: 24,
        borderRadius: 6,
        paddingHorizontal: 8,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: value === null ? 'transparent' : value === 1 ? C.text : C.tileFill,
        borderWidth: value === null ? 1 : 0,
        borderColor: C.divider,
      }}>
      <Text style={[caps(10), { color: value === 1 ? C.page : value === 0 ? C.text : C.text3 }]}>{text}</Text>
    </View>
  );
}
