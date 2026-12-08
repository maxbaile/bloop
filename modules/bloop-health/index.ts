import { requireOptionalNativeModule } from 'expo-modules-core';

export type HealthQuantity = 'heartRate' | 'restingHeartRate' | 'hrv' | 'respiratoryRate';
/** [startSec, endSec, value] */
export type Span = [number, number, number];

type BloopHealthNative = {
  isAvailable(): boolean;
  requestAuthorization(): Promise<boolean>;
  authorizedTypes(): string[];
  replaceQuantity(key: HealthQuantity, from: number, to: number, samples: Span[]): Promise<number>;
  /** stage: 0 in bed, 1 awake, 2 core, 3 deep, 4 REM */
  replaceSleep(from: number, to: number, segments: Span[]): Promise<number>;
  /** value: kcal */
  replaceWorkouts(from: number, to: number, workouts: Span[]): Promise<number>;
};

/** null in Expo Go and on builds without the native module. */
export const BloopHealth = requireOptionalNativeModule<BloopHealthNative>('BloopHealth');
