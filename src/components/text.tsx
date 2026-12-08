import { Text, type TextProps, type TextStyle } from 'react-native';

import { C, F } from '@/theme';

type P = TextProps & { color?: string; size?: number; style?: TextStyle | TextStyle[] };

/** Small uppercase spaced label: "RECOVERY", "FC AU REPOS". */
export function Label({ color = C.text2, size = 13, style, ...p }: P) {
  return (
    <Text
      {...p}
      style={[{ fontFamily: F.label, fontSize: size, letterSpacing: 1.4, color, textTransform: 'uppercase' }, style as TextStyle]}
    />
  );
}

/** Big condensed numeral. */
export function Num({ color = C.text, size = 32, style, ...p }: P) {
  return (
    <Text
      {...p}
      style={[{ fontFamily: F.num, fontSize: size, color, fontVariant: ['tabular-nums'], includeFontPadding: false }, style as TextStyle]}
    />
  );
}

export function Body({ color = C.text, size = 15, style, ...p }: P) {
  return <Text {...p} style={[{ fontSize: size, color, lineHeight: size * 1.4 }, style as TextStyle]} />;
}

export function Title({ color = C.text, size = 22, style, ...p }: P) {
  return (
    <Text
      {...p}
      style={[{ fontFamily: F.num, fontSize: size, color, letterSpacing: 0.6, textTransform: 'uppercase' }, style as TextStyle]}
    />
  );
}
