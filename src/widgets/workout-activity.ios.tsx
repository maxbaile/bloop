/**
 * Lock Screen / Dynamic Island Live Activity of a session timed in Live: HR in its zone colour,
 * the elapsed time (a SwiftUI timer the system renders by itself), the session's Strain and calories.
 *
 * The 'widget' function runs in the widget extension's own runtime: no hooks, no imports, nothing
 * from module scope. Every value comes through props (prepared by src/lib/live-activity-model.ts)
 * and the Bloop theme colours are copied in (C.page, C.text, C.text2, C.text3, C.strain).
 */
import { HStack, Image, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import {
  activityBackgroundTint,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  monospacedDigit,
  multilineTextAlignment,
  padding,
} from '@expo/ui/swift-ui/modifiers';
import { createLiveActivity, type LiveActivityEnvironment } from 'expo-widgets';

import type { WorkoutActivityProps } from '@/lib/live-activity-model';

// `stale`: iOS marks the content stale once the app stopped refreshing it (killed, stream stopped).
// No comments inside: the function is shipped to the extension as source text.
const WorkoutActivity = (props: WorkoutActivityProps, environment: LiveActivityEnvironment) => {
  'widget';
  const page = '#131719';
  const text = '#FFFFFF';
  const text2 = '#9BA6B0';
  const text3 = '#5E6974';
  const strainBlue = '#0093E7';

  const stale = environment.isStale === true && props.status === '';
  const hrColor = stale ? text3 : props.color;

  const timer = (size: number, align: 'leading' | 'trailing') => (
    <Text
      timerInterval={{ lower: new Date(props.timerFrom), upper: new Date(props.timerTo) }}
      pauseTime={props.frozenAt !== null ? new Date(props.frozenAt) : undefined}
      countsDown={false}
      modifiers={[
        font({ size, weight: 'bold', design: 'rounded' }),
        monospacedDigit(),
        foregroundStyle(props.frozenAt !== null ? text2 : text),
        multilineTextAlignment(align),
        lineLimit(1),
      ]}
    />
  );

  const caption = (value: string, color: string) => (
    <Text modifiers={[font({ size: 12, weight: 'semibold' }), foregroundStyle(color), lineLimit(1)]}>{value}</Text>
  );

  const metric = (value: string, unit: string, color: string) => (
    <HStack spacing={3} alignment="firstTextBaseline">
      <Text modifiers={[font({ size: 17, weight: 'bold', design: 'rounded' }), monospacedDigit(), foregroundStyle(color)]}>
        {value}
      </Text>
      <Text modifiers={[font({ size: 11, weight: 'semibold' }), foregroundStyle(text2)]}>{unit}</Text>
    </HStack>
  );

  const hrLine = (size: number) => (
    <HStack spacing={4} alignment="firstTextBaseline">
      <Text modifiers={[font({ size, weight: 'bold', design: 'rounded' }), monospacedDigit(), foregroundStyle(hrColor)]}>
        {props.hr}
      </Text>
      <Text modifiers={[font({ size: Math.round(size * 0.32), weight: 'semibold' }), foregroundStyle(text2)]}>bpm</Text>
    </HStack>
  );

  const hrNote = stale ? 'Pas de mise à jour' : [props.hrCaption, props.zone].filter((s) => s !== '').join(' · ');

  return {
    banner: (
      <VStack
        alignment="leading"
        spacing={8}
        modifiers={[padding({ all: 16 }), activityBackgroundTint(page)]}
      >
        <HStack spacing={6}>
          <Image systemName={props.icon} size={13} color={text2} />
          <Text modifiers={[font({ size: 12, weight: 'semibold' }), foregroundStyle(text2), lineLimit(1)]}>
            {props.label.toUpperCase()}
          </Text>
          <Spacer />
          {caption(props.status.toUpperCase(), text2)}
        </HStack>
        <HStack alignment="lastTextBaseline">
          {hrLine(46)}
          <Spacer />
          <VStack alignment="trailing" spacing={0}>
            {timer(30, 'trailing')}
          </VStack>
        </HStack>
        <HStack spacing={14}>
          {caption(hrNote, stale ? text3 : hrColor)}
          <Spacer />
          {metric(props.strain, 'STRAIN', strainBlue)}
          {metric(props.calories, 'KCAL', text)}
        </HStack>
      </VStack>
    ),
    compactLeading: (
      <HStack spacing={3}>
        <Image systemName="heart.fill" size={12} color={hrColor} />
        <Text modifiers={[font({ size: 14, weight: 'bold', design: 'rounded' }), monospacedDigit(), foregroundStyle(hrColor)]}>
          {props.hr}
        </Text>
      </HStack>
    ),
    compactTrailing: (
      <VStack modifiers={[frame({ width: 56 })]}>{timer(14, 'trailing')}</VStack>
    ),
    minimal: (
      <Text modifiers={[font({ size: 13, weight: 'bold', design: 'rounded' }), monospacedDigit(), foregroundStyle(hrColor)]}>
        {props.hr}
      </Text>
    ),
    expandedLeading: (
      <VStack alignment="leading" spacing={2} modifiers={[padding({ leading: 6 })]}>
        {hrLine(34)}
        {caption(hrNote, stale ? text3 : hrColor)}
      </VStack>
    ),
    expandedTrailing: (
      <VStack alignment="trailing" spacing={2} modifiers={[padding({ trailing: 6 })]}>
        {timer(26, 'trailing')}
        {caption(props.status !== '' ? props.status.toUpperCase() : props.label, text2)}
      </VStack>
    ),
    expandedBottom: (
      <HStack spacing={14} modifiers={[padding({ horizontal: 6 })]}>
        <Image systemName={props.icon} size={13} color={text2} />
        <Spacer />
        {metric(props.strain, 'STRAIN', strainBlue)}
        {metric(props.calories, 'KCAL', text)}
      </HStack>
    ),
  };
};

export default createLiveActivity('WorkoutActivity', WorkoutActivity);
