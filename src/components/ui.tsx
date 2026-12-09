import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, View, type ScrollViewProps, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { C, R, S } from '@/theme';

import { Body, Label, Num } from './text';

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

export function Card({ children, style, onPress }: { children: ReactNode; style?: ViewStyle; onPress?: () => void }) {
  const body = <View style={[{ backgroundColor: C.card, borderRadius: R.card, padding: S.lg }, style]}>{children}</View>;
  if (!onPress) return body;
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1, transform: [{ scale: pressed ? 0.985 : 1 }] })}>
      {body}
    </Pressable>
  );
}

/** A flat WHOOP tile on the page colour (home, live, more); pressable when given `onPress`. */
export function Tile({ children, onPress, style }: { children: ReactNode; onPress?: () => void; style?: ViewStyle }) {
  const base = { backgroundColor: C.tile, borderRadius: 12, padding: S.lg };
  return onPress ? (
    <Pressable onPress={onPress} style={({ pressed }) => [base, style, { opacity: pressed ? 0.75 : 1 }]}>
      {children}
    </Pressable>
  ) : (
    <View style={[base, style]}>{children}</View>
  );
}

export function Section({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <View style={{ gap: S.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 2 }}>
        <Label size={14} color={C.text}>
          {title}
        </Label>
        {right}
      </View>
      {children}
    </View>
  );
}

export function Icon({ name, color = C.text, size = 18 }: { name: SFSymbol; color?: string; size?: number }) {
  return <SymbolView name={name} tintColor={color} size={size} style={{ width: size, height: size }} />;
}

/** "Key statistic" row: icon, label, value, and the 30-day comparison. */
export function StatRow({
  icon,
  label,
  value,
  unit,
  usual,
  higherIsBetter = true,
  last,
}: {
  icon: SFSymbol;
  label: string;
  value: string | null;
  unit?: string;
  usual?: { value: string; delta: number } | null;
  higherIsBetter?: boolean;
  last?: boolean;
}) {
  const good = usual ? (usual.delta >= 0) === higherIsBetter : true;
  const trendColor = !usual || Math.abs(usual.delta) < 0.03 ? C.text3 : good ? C.green : C.red;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: S.md,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: C.line,
        gap: S.md,
      }}>
      <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: C.cardHigh, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} color={C.text2} size={16} />
      </View>
      <Label color={C.text2} style={{ flex: 1 }}>
        {label}
      </Label>
      <View style={{ alignItems: 'flex-end' }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 3 }}>
          {usual && Math.abs(usual.delta) >= 0.03 && (
            <Icon name={usual.delta > 0 ? 'arrowtriangle.up.fill' : 'arrowtriangle.down.fill'} color={trendColor} size={9} />
          )}
          <Num size={22}>{value ?? '—'}</Num>
          {unit && value && (
            <Label size={12} color={C.text2}>
              {unit}
            </Label>
          )}
        </View>
        {usual && (
          <Label size={11} color={C.text3}>
            moy. 30 j : {usual.value}
          </Label>
        )}
      </View>
    </View>
  );
}

export function Pill({ children, color = C.cardHigh }: { children: ReactNode; color?: string }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        backgroundColor: color,
        borderRadius: R.pill,
        paddingHorizontal: 10,
        paddingVertical: 5,
      }}>
      {children}
    </View>
  );
}

export function Button({
  title,
  onPress,
  kind = 'primary',
  icon,
  disabled,
}: {
  title: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'danger';
  icon?: SFSymbol;
  disabled?: boolean;
}) {
  const bg = kind === 'primary' ? C.text : kind === 'danger' ? 'rgba(255,59,78,0.12)' : C.cardHigh;
  const fg = kind === 'primary' ? C.bg : kind === 'danger' ? C.red : C.text;
  return (
    <Pressable
      disabled={disabled}
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPress();
      }}
      style={({ pressed }) => ({
        backgroundColor: bg,
        opacity: disabled ? 0.4 : pressed ? 0.8 : 1,
        borderRadius: R.pill,
        paddingVertical: 15,
        paddingHorizontal: S.xl,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: S.sm,
      })}>
      {icon && <Icon name={icon} color={fg} size={16} />}
      <Label size={15} color={fg}>
        {title}
      </Label>
    </Pressable>
  );
}

export function Empty({ title, body }: { title: string; body: string }) {
  return (
    <Card style={{ alignItems: 'center', paddingVertical: S.xl, gap: S.sm }}>
      <Label color={C.text}>{title}</Label>
      <Body color={C.text2} size={14} style={{ textAlign: 'center' }}>
        {body}
      </Body>
    </Card>
  );
}
