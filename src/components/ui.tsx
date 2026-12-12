import { LinearGradient } from 'expo-linear-gradient';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, View, type ScrollViewProps, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { C, S } from '@/theme';

/** Full-screen scroll container with the signature top glow. */
export function Screen({
  children,
  glow = C.bgTop,
  bg = C.bg,
  header = false,
  overlay,
  ...p
}: ScrollViewProps & {
  children: ReactNode;
  glow?: string;
  /** Page colour under the glow. */
  bg?: string;
  header?: boolean;
  /** Drawn above the scroll view, e.g. a floating button. */
  overlay?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: bg }}>
      <LinearGradient colors={[glow, bg]} style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 420 }} />
      <ScrollView
        {...p}
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{
          paddingTop: insets.top + (header ? 44 : S.sm),
          paddingBottom: insets.bottom + 100,
          paddingHorizontal: S.lg,
          gap: S.lg,
        }}>
        {children}
      </ScrollView>
      {overlay}
    </View>
  );
}

/** A flat WHOOP tile on the page colour (home, live, more); pressable when given `onPress`. */
export function Tile({
  children,
  onPress,
  style,
  compact,
}: {
  children: ReactNode;
  onPress?: () => void;
  style?: ViewStyle;
  /** Tighter padding and a small gap between children (the grids of live and home). */
  compact?: boolean;
}) {
  const base = { backgroundColor: C.tile, borderRadius: 12, padding: compact ? S.md : S.lg, gap: compact ? 6 : undefined };
  return onPress ? (
    <Pressable onPress={onPress} style={({ pressed }) => [base, style, { opacity: pressed ? 0.75 : 1 }]}>
      {children}
    </Pressable>
  ) : (
    <View style={[base, style]}>{children}</View>
  );
}

export function Icon({ name, color = C.text, size = 18 }: { name: SFSymbol; color?: string; size?: number }) {
  return <SymbolView name={name} tintColor={color} size={size} style={{ width: size, height: size }} />;
}
