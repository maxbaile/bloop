import { requireOptionalNativeModule, type EventSubscription } from 'expo-modules-core';

export type BleState = 'poweredOn' | 'poweredOff' | 'unauthorized' | 'unsupported' | 'resetting' | 'unknown';
export type Channel = 'cmd' | 'event' | 'data' | 'hr' | 'battery';

type Events = {
  onState: (e: { state: BleState }) => void;
  onDiscover: (e: { id: string; name: string; rssi: number | null }) => void;
  onReady: (e: { id: string; name: string }) => void;
  /** `at`: when the phone received it (unix ms); JS may handle it seconds later. */
  onNotify: (e: { channel: Channel; value: string; at: number }) => void;
  onDisconnected: (e: { id: string; error: string | null }) => void;
  onLog: (e: { message: string }) => void;
};

type WhoopBleNative = {
  initialize(restore: boolean): void;
  state(): BleState;
  startScan(): Promise<void>;
  stopScan(): Promise<void>;
  connect(id: string): Promise<void>;
  disconnect(): Promise<void>;
  write(base64: string, withResponse: boolean): Promise<void>;
  addListener<K extends keyof Events>(name: K, listener: Events[K]): EventSubscription;
};

/** null in Expo Go / simulator builds without the native module (demo mode still works). */
export const WhoopBle = requireOptionalNativeModule<WhoopBleNative>('WhoopBle');
export const isBleAvailable = WhoopBle !== null;
