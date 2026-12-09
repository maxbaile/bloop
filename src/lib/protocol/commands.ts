/**
 * The SAFE subset of WHOOP 4.0 commands Bloop is allowed to send.
 *
 * Destructive opcodes (FORCE_TRIM 25, REBOOT 29, POWER_CYCLE 32, firmware 36–38, DFU 45,
 * RESET_FUEL_GAUGE 99) are intentionally absent: there is no way to build them from here.
 */
import { buildFrame } from './framing';
import { u32leBytes } from './bytes';

export const PacketType = {
  COMMAND: 35,
  COMMAND_RESPONSE: 36,
  REALTIME_DATA: 40,
  REALTIME_RAW_DATA: 43,
  HISTORICAL_DATA: 47,
  EVENT: 48,
  METADATA: 49,
  CONSOLE_LOGS: 50,
} as const;

export const Cmd = {
  LINK_VALID: 1,
  TOGGLE_REALTIME_HR: 3,
  REPORT_VERSION_INFO: 7,
  SET_CLOCK: 10,
  GET_CLOCK: 11,
  SEND_HISTORICAL_DATA: 22,
  HISTORICAL_DATA_RESULT: 23,
  GET_BATTERY_LEVEL: 26,
  GET_DATA_RANGE: 34,
  GET_HELLO_HARVARD: 35,
  SEND_R10_R11_REALTIME: 63,
  SET_ALARM_TIME: 66,
  GET_ALARM_TIME: 67,
  RUN_ALARM: 68,
  DISABLE_ALARM: 69,
  GET_ADVERTISING_NAME_HARVARD: 76,
  RUN_HAPTICS_PATTERN: 79,
  EXIT_HIGH_FREQ_SYNC: 97,
  STOP_HAPTICS: 122,
} as const;

export type CmdName = keyof typeof Cmd;
export type CmdCode = (typeof Cmd)[CmdName];

const SAFE = new Set<number>(Object.values(Cmd));

export function commandFrame(cmd: CmdCode, seq: number, payload: number[] = [0x00]): Uint8Array {
  if (!SAFE.has(cmd)) throw new Error(`Refusing to build non-whitelisted command ${cmd}`);
  return buildFrame([PacketType.COMMAND, seq & 0xff, cmd, ...payload]);
}

/** SET_CLOCK payload for WHOOP 4.0: [unix seconds u32 LE][5 × 0x00] (9 bytes). */
export function setClockPayload(nowSec = Math.floor(Date.now() / 1000)): number[] {
  // WHOOP 4.0 firmware 41.17.x latches its RTC only with the 9-byte body [u32 LE][5 × 0x00]; the
  // 8-byte form (newer firmware) is silently ignored, the clock stays reset, and an un-clocked strap
  // stores nothing to flash. Verified on a real strap (41.17.4.0) and documented by NOOP (41.17.6.0).
  return [...u32leBytes(nowSec), 0, 0, 0, 0, 0];
}

/**
 * SET_ALARM_TIME payload for WHOOP 4.0: [0x01][epoch u32 LE][subseconds u16 = 0][0x00, 0x00].
 * The working request observed on 41.17.x carries 9 bytes: the 7-byte body plus two zero bytes
 * the firmware does not evaluate (documented by NOOP). The strap rejects a time in the past.
 */
export function setAlarmPayload(epochSec: number): number[] {
  return [0x01, ...u32leBytes(epochSec), 0x00, 0x00, 0x00, 0x00];
}

/** RUN_HAPTICS_PATTERN payload: [patternId, loops, 0, 0, 0]. */
export function hapticsPayload(patternId: number, loops: number): number[] {
  return [patternId & 0xff, loops & 0xff, 0, 0, 0];
}

const CMD_NAMES: Record<number, string> = Object.fromEntries(
  Object.entries(Cmd).map(([k, v]) => [v, k]),
);
export const cmdName = (code: number) => CMD_NAMES[code] ?? `CMD_${code}`;
