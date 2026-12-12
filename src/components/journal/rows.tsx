/** Journal lists: a behaviour per line, its symbol in a rounded square (captions: ds-rows Group). */
import type { SFSymbol } from 'expo-symbols';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Icon } from '@/components/ui';
import { C, S } from '@/theme';

/** A behaviour's symbol in a soft rounded square. */
export function BehaviorIcon({ icon, size = 34, color = C.text }: { icon: SFSymbol; size?: number; color?: string }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.26,
        backgroundColor: C.tileFill,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      <Icon name={icon} size={size * 0.46} color={color} />
    </View>
  );
}

/** One line of a tile: icon, title and subtitle, then whatever sits on the right (a chevron when it opens something). */
export function BehaviorRow({
  icon,
  title,
  sub,
  right,
  onPress,
  onLongPress,
  last,
  children,
}: {
  icon?: SFSymbol;
  title: string;
  sub?: string;
  right?: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  last?: boolean;
  /** Drawn under the title (an impact bar). */
  children?: ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={!onPress && !onLongPress}
      accessibilityRole={onPress ? 'button' : undefined}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: S.md,
        minHeight: 56,
        paddingVertical: S.md,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: C.divider,
        opacity: pressed ? 0.6 : 1,
      })}>
      {icon && <BehaviorIcon icon={icon} size={30} color={C.text2} />}
      <View style={{ flex: 1, gap: 3 }}>
        <Text numberOfLines={2} style={{ color: C.text, fontSize: 15 }}>
          {title}
        </Text>
        {sub ? (
          <Text numberOfLines={2} style={{ color: C.text3, fontSize: 12, lineHeight: 16 }}>
            {sub}
          </Text>
        ) : null}
        {children}
      </View>
      {right}
      {onPress && !right && <Icon name="chevron.right" size={13} color={C.text2} />}
    </Pressable>
  );
}

/** "3 oui · 2 non" style note in grey. */
export function Note({ children }: { children: string }) {
  return <Text style={{ color: C.text3, fontSize: 12, lineHeight: 17 }}>{children}</Text>;
}
