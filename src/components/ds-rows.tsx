/**
 * Settings-style pieces of the WHOOP pages: a caption above a tile, the rows inside it (value,
 * chevron or switch on the right) and the white / translucent choice chips.
 */
import * as Haptics from 'expo-haptics';
import type { SFSymbol } from 'expo-symbols';
import type { ReactNode } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import { caps } from '@/components/panel';
import { Icon } from '@/components/ui';
import { C, R, S } from '@/theme';

/** Small capitals above a tile, with an optional action on the right. */
export function Group({ title, right, children }: { title: string; right?: ReactNode; children?: ReactNode }) {
  return (
    <View style={{ gap: S.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 2 }}>
        <Text style={[caps(12), { color: C.text2, flex: 1 }]}>{title}</Text>
        {right}
      </View>
      {children}
    </View>
  );
}

/** One line of a settings tile: optional icon, title (and a grey line under it), value, chevron or custom end. */
export function SettingsRow({
  icon,
  title,
  sub,
  value,
  right,
  onPress,
  last,
}: {
  icon?: SFSymbol;
  title: string;
  sub?: string;
  value?: string;
  /** Replaces the value and the chevron (a switch, a check…). */
  right?: ReactNode;
  onPress?: () => void;
  last?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: S.md,
        minHeight: 52,
        paddingVertical: S.md,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: C.divider,
        opacity: pressed ? 0.6 : 1,
      })}>
      {icon && <Icon name={icon} color={C.text2} size={16} />}
      <View style={{ flex: 1, gap: 2 }}>
        <Text numberOfLines={2} style={{ color: C.text, fontSize: 15 }}>
          {title}
        </Text>
        {sub ? <Text style={{ color: C.text3, fontSize: 12, lineHeight: 16 }}>{sub}</Text> : null}
      </View>
      {right ?? (
        <>
          {value && (
            <Text numberOfLines={1} style={{ color: C.text2, fontSize: 14, fontVariant: ['tabular-nums'], maxWidth: '45%' }}>
              {value}
            </Text>
          )}
          {onPress && <Icon name="chevron.right" size={13} color={C.text2} />}
        </>
      )}
    </Pressable>
  );
}

/** A settings row ending in a native switch with WHOOP's green track. */
export function ToggleRow({
  value,
  onChange,
  disabled,
  ...row
}: {
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  icon?: SFSymbol;
  title: string;
  sub?: string;
  last?: boolean;
}) {
  return (
    <SettingsRow
      {...row}
      right={<Switch value={value} onValueChange={onChange} disabled={disabled} trackColor={{ true: C.green }} />}
    />
  );
}

/** A choice among a few (alarm window, weekdays, hours): white when on, translucent when off. */
export function ChoiceChip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={{
        flex: 1,
        alignItems: 'center',
        paddingVertical: 11,
        borderRadius: R.pill,
        backgroundColor: on ? C.text : C.tileFill,
      }}>
      <Text style={[caps(12), { color: on ? C.page : C.text2 }]}>{label}</Text>
    </Pressable>
  );
}
