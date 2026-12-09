import { useEffect, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { Easing, useAnimatedProps, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Line } from 'react-native-svg';

const ACircle = Animated.createAnimatedComponent(Circle);

type Props = {
  /** 0–1 */
  progress: number;
  color: string;
  size: number;
  stroke?: number;
  children?: ReactNode;
  /** Delay before the sweep animation, ms. */
  delay?: number;
  /** Track colour; a faint tint of `color` when absent. */
  track?: string;
  /** A target range on the track (0–1 each), drawn lighter with a white tick at its middle. */
  band?: [number, number] | null;
};

/** Circular dial: dim track + colored sweep from 12 o'clock, animated on value change. */
export function Ring({ progress, color, size, stroke = size * 0.085, children, delay = 0, track, band }: Props) {
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const p = useSharedValue(0);

  useEffect(() => {
    const target = Math.max(0, Math.min(1, progress));
    const t = setTimeout(() => {
      p.value = withTiming(target, { duration: 1100, easing: Easing.out(Easing.cubic) });
    }, delay);
    return () => clearTimeout(t);
  }, [progress, delay, p]);

  const animatedProps = useAnimatedProps(() => ({ strokeDashoffset: circ * (1 - p.value) }));

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={track ?? color}
          strokeOpacity={track ? 1 : 0.16}
          strokeWidth={stroke}
          fill="none"
        />
        {band && (
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            stroke="#5B6166"
            strokeWidth={stroke}
            fill="none"
            strokeDasharray={`${(band[1] - band[0]) * circ} ${circ}`}
            strokeDashoffset={-band[0] * circ}
          />
        )}
        <ACircle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={`${circ} ${circ}`}
          animatedProps={animatedProps}
        />
        {band && (
          <Line
            x1={size / 2 + (r - stroke * 0.6) * Math.cos(((band[0] + band[1]) / 2) * 2 * Math.PI)}
            y1={size / 2 + (r - stroke * 0.6) * Math.sin(((band[0] + band[1]) / 2) * 2 * Math.PI)}
            x2={size / 2 + (r + stroke * 0.6) * Math.cos(((band[0] + band[1]) / 2) * 2 * Math.PI)}
            y2={size / 2 + (r + stroke * 0.6) * Math.sin(((band[0] + band[1]) / 2) * 2 * Math.PI)}
            stroke="#FFFFFF"
            strokeWidth={2}
            strokeLinecap="round"
          />
        )}
      </Svg>
      {children}
    </View>
  );
}
