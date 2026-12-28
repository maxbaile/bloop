/**
 * WHOOP 4.0 connection lifecycle (JS side of the native transport).
 *
 *   connect → ready (characteristics subscribed)
 *     → BOND: one confirmed write (GET_BATTERY_LEVEL) triggers iOS just-works bonding
 *     → handshake ONCE per connection: hello, GET_CLOCK [0] (before setting it), SET_CLOCK (9-byte form),
 *       stop the type-43 raw flood, GET_DATA_RANGE, firmware version
 *     → +1.5 s: first historical offload; then every 15 min; keep-alive every 30 s.
 *
 * The handshake guard is load-bearing: re-sending hello/SET_CLOCK mid-offload makes the strap
 * stop serving history.
 */
import { AppState as RNAppState } from 'react-native';

import { WhoopBle, type Channel } from '@modules/whoop-ble';
import { alarmInStrap, alarmMode, formatAlarm, goalWake, goodMomentToWake, wakeToArm } from '@/lib/alarm';
import { nightSoFar } from '@/lib/alarm-goal';
import { anchorLive, RECENT_MAX_AGE_S, RECENT_WINDOW_S, recentHrv } from '@/lib/analytics/hrv';
import { median } from '@/lib/analytics/stats';
import type { HRSample, RRSample } from '@/lib/analytics/types';
import { clock as clockText, dayKeyOfTs } from '@/lib/dates';
import { insertStreams, kvGet, kvSet, openDb, recentRrHr } from '@/lib/db/database';
import { recompute, saveSetting } from '@/lib/data/repo';
import { countLiveRr, countNotification, recordConnect, recordSync, sampleDevices } from '@/lib/diagnostics';
import { noteHrStored } from '@/lib/health';
import { onStrapConnected, onStrapDisconnected } from '@/lib/notifications';
import { fromBase64, toBase64 } from '@/lib/protocol/bytes';
import {
  Cmd,
  cmdName,
  commandFrame,
  hapticsPayload,
  setAlarmPayload,
  setClockPayload,
  type CmdCode,
} from '@/lib/protocol/commands';
import { Reassembler } from '@/lib/protocol/framing';
import { parseStandardHR } from '@/lib/protocol/heart-rate';
import { EventNum, isOffloadFrame, parseFrame, type Parsed } from '@/lib/protocol/parse';
import { getState, log, setState } from '@/lib/store';

import { Backfiller, MIN_PLAUSIBLE_TS } from './backfiller';

const PERIODIC_SYNC_S = 900;
const EVENT_SYNC_FLOOR_S = 90;
const KEEPALIVE_MS = 30_000;
const BACKFILL_IDLE_MS = 60_000;
const STALL_S = 120;
const LIVE_FLUSH_MS = 60_000;

type SyncTrigger = 'connect' | 'periodic' | 'strap' | 'foreground' | 'manual';

const COMMAND_GAP_MS = 250;
const SMART_WAKE_CHECK_MS = 30_000;
/** Time the strap has to confirm a stored alarm (it answers within a second or two), and how often it is sent. */
const ALARM_CONFIRM_MS = 5000;
const ALARM_ATTEMPTS = 5;
const NIGHT_HR_S = 70 * 60;
/** Goal alarm: how often the night so far is read back from the synced streams (s). */
const GOAL_CHECK_S = 300;

class StrapClient {
  private started = false;
  private seq = 0;
  private bonded = false;
  private handshakeDone = false;
  private intentional = false;
  private lastDataAt = 0;
  private lastSyncAttempt = 0;
  private keepAlive: ReturnType<typeof setInterval> | null = null;
  private periodic: ReturnType<typeof setInterval> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private liveFlushTimer: ReturnType<typeof setInterval> | null = null;
  private writeChain: Promise<unknown> = Promise.resolve();
  /** Bumped on every disconnect: a command queued in one connection never reaches the next. */
  private generation = 0;

  private hrWindow: { t: number; v: number }[] = [];
  /** The last live packet ended on a rejected interval (diagnostic counts only). */
  private liveGap = false;
  private liveHr: HRSample[] = [];
  private liveRr: RRSample[] = [];
  /** Live HR of the last ~70 min, for the smart-alarm wake window. */
  private nightHr: HRSample[] = [];
  /** Last smart-wake check (ms); checks are driven by incoming beats, see ingestHr. */
  private lastSmartCheck = 0;
  /** Firmware alarm moved to "now" by a smart wake (unix s), until it has rung. */
  private earlyAlarmAt: number | null = null;
  /** Wake time sent to the strap that it has not confirmed yet (see storeAlarm). */
  private pendingAlarm: { at: number } | null = null;
  /** Planned wake time the user is already up for: armAlarm moves on to the next one. */
  private dismissedFor = 0;
  /** Deferred actions, also run from incoming BLE traffic (see `later`). */
  private due: { at: number; run: () => void }[] = [];
  /** Wake instant already handled by a smart (early) wake; the next arming skips past it. */
  private smartWokeFor = 0;
  /** Goal alarm: the night so far (banked sleep, need), when it was read, and when the goal was met. */
  private goalNight: { banked: number | null; need: number | null; for: number } | null = null;
  private goalReadAt = 0;
  private goalReading = false;
  private goalMet: { at: number; for: number } | null = null;

  private backfill = new Backfiller({
    persist: async (batch) => {
      const db = await openDb('bloop.db');
      await insertStreams(db, batch);
      // Before the ack: if the app dies right after, the export still knows to go back.
      if (batch.hr?.length) await noteHrStored(db, batch.hr.reduce((m, s) => Math.min(m, s.ts), Infinity));
    },
    ack: (endData) => this.send(Cmd.HISTORICAL_DATA_RESULT, [0x01, ...endData], true),
  });
  /** Offload frames to ingest in order; 'lost' = data dropped at that point (corrupt frame). */
  private drain: (Parsed | 'lost')[] = [];
  private draining = false;

  /**
   * Live R-R: the standard 0x2A37 heart-rate profile of the WHOOP 4.0 never carries R-R (flags 0x00
   * in every capture), so HRV needs the strap's own realtime stream (type 40), switched on with
   * TOGGLE_REALTIME_HR. On only while the app is in the foreground (it costs strap battery).
   */
  /** null = unknown: the strap keeps realtime on across sessions, so each connection sets it. */
  private realtimeOn: boolean | null = null;
  private realtimeSamples: string[] = [];
  private wantRealtime = false;
  private realtimeAt = 0;
  private realtimeLogged = false;
  private syncStartedAt = 0;
  /** First raw historical frames of the current sync (hex), kept for offline layout checks. */
  private histSamples: string[] = [];

  /** Idempotent. Hooks native events; reconnects to the paired strap if any. */
  async start() {
    if (this.started) return;
    if (!WhoopBle) {
      setState({ conn: 'unavailable' });
      return;
    }
    this.started = true;
    const ble = WhoopBle;
    this.lastSyncAttempt = (await kvGet<number>(await openDb('bloop.db'), 'lastSyncAttempt')) ?? 0;
    this.refreshHistoryHrv();

    ble.addListener('onState', ({ state }) => {
      log(`Bluetooth: ${state}`);
      if (state === 'poweredOn') {
        setState({ conn: 'idle' });
        if (getState().device) this.connect();
      } else setState({ conn: state === 'poweredOff' ? 'bluetoothOff' : 'unavailable' });
    });
    ble.addListener('onDiscover', (d) => {
      setState((s) => ({
        scanResults: s.scanResults.some((r) => r.id === d.id) ? s.scanResults : [...s.scanResults, d],
      }));
    });
    ble.addListener('onReady', () => this.onReady());
    ble.addListener('onNotify', ({ channel, value, at }) => this.onNotify(channel, fromBase64(value), at));
    ble.addListener('onDisconnected', ({ error }) => this.onDisconnected(error));
    ble.addListener('onLog', ({ message }) => log(message));

    RNAppState.addEventListener('change', (s) => {
      this.setRealtime(s === 'active');
      if (s !== 'active') return;
      this.requestSync('foreground');
      this.onAwake();
      sampleDevices(true);
    });

    ble.initialize(true);
  }

  // ── Public API ──────────────────────────────────────────────────────────────

  async scan() {
    setState({ scanResults: [], conn: 'scanning' });
    await WhoopBle?.startScan();
  }

  async stopScan() {
    await WhoopBle?.stopScan();
    if (getState().conn === 'scanning') setState({ conn: 'idle' });
  }

  async pair(device: { id: string; name: string }) {
    await this.stopScan();
    setState({ device });
    await saveSetting('device', device);
    await this.connect();
  }

  async connect() {
    const device = getState().device;
    if (!WhoopBle || !device) return;
    this.intentional = false;
    setState({ conn: 'connecting' });
    try {
      await WhoopBle.connect(device.id);
    } catch (e) {
      log(`Connexion impossible: ${(e as Error).message}`);
      setState({ conn: 'idle' });
    }
  }

  async forget() {
    this.intentional = true;
    await WhoopBle?.disconnect();
    this.reset();
    setState({ device: null, conn: 'idle', battery: null, hr: null, worn: null });
    await saveSetting('device', null);
  }

  syncNow() {
    this.requestSync('manual');
  }

  /**
   * Buzz the strap now. NOOP's proven WHOOP 4.0 path: preset pattern 2 (RUN_HAPTICS_PATTERN), then
   * RUN_ALARM [1], both acknowledged. RUN_ALARM may consume the stored alarm, so re-arm after.
   */
  async buzz(loops = 3) {
    if (!this.bonded) return;
    await this.send(Cmd.RUN_HAPTICS_PATTERN, hapticsPayload(2, loops), true);
    await this.send(Cmd.RUN_ALARM, [0x01], true);
    this.later(3000, () => this.armAlarm());
  }

  /**
   * setTimeout that also runs from incoming BLE notifications. In the background iOS can hold JS
   * timers back for a long time (a 3 s timer after a smart wake ran 42 min later, at 09:12 for a
   * 09:00 backup alarm), while the strap's notifications keep waking the app every second.
   */
  private later(ms: number, fn: () => void) {
    let done = false;
    const job = {
      at: Date.now() + ms,
      run: () => {
        if (done) return;
        done = true;
        this.due = this.due.filter((j) => j !== job);
        fn();
      },
    };
    this.due.push(job);
    setTimeout(job.run, ms);
  }

  private wait(ms: number) {
    return new Promise<void>((r) => this.later(ms, r));
  }

  private runDue() {
    if (this.due.length === 0) return;
    const now = Date.now();
    for (const j of [...this.due]) if (j.at <= now) j.run();
  }

  // ── Smart alarm ────────────────────────────────────────────────────────────

  /**
   * Arm (or clear) the strap's firmware alarm for the next wake time. One slot, one shot: re-armed
   * on every connection, after it fires, after a smart wake and whenever the settings change.
   */
  async armAlarm(attempt = 1) {
    // Demo mode only shows the screens: the real strap's alarm is never touched from there.
    if (!this.bonded || !this.handshakeDone || getState().mode !== 'strap') return;
    const { alarm, alarmArmed } = getState();
    const wake = wakeToArm(alarm, Date.now() / 1000, alarmArmed, this.dismissedFor);
    const db = await openDb('bloop.db');
    try {
      if (wake === null) {
        this.pendingAlarm = null;
        if (alarmArmed === null) return;
        await this.send(Cmd.DISABLE_ALARM, [0x01], true);
        this.restartOffload();
        log('Réveil désactivé sur le bracelet');
      } else {
        await this.storeAlarm(wake, attempt, (n) => this.armAlarm(n));
        log(`Réveil programmé sur le bracelet : ${dayKeyOfTs(wake)} ${clockText(wake)}`);
      }
      setState({ alarmArmed: wake });
      await kvSet(db, 'alarmArmed', wake);
    } catch (e) {
      log(`Réveil non programmé : ${(e as Error).message}`);
    }
  }

  /** Test: a firmware alarm in `seconds`, then the regular one again. */
  async testAlarm(seconds = 60) {
    if (!this.bonded || getState().mode !== 'strap') return;
    const at = Math.floor(Date.now() / 1000) + seconds;
    await this.storeAlarm(at);
    log(`Test du réveil : le bracelet doit vibrer à ${clockText(at)}`);
    this.later((seconds + 45) * 1000, () => this.armAlarm());
  }

  /**
   * In the wake window, at the first light-sleep moment, move the strap's own alarm to 20 s from
   * now: the full firmware alarm wakes far better than a short haptic pattern. Once it has rung
   * (event 100), the planned wake time is stored again as a backup. Everything here is driven by
   * the beat stream and strap events, never by a bare JS timer.
   */
  private smartWakeTick() {
    const { alarm, alarmArmed, mode } = getState();
    const how = alarmMode(alarm);
    if (mode !== 'strap' || !alarm.enabled || how === 'exact' || alarm.window <= 0 || alarmArmed === null || this.smartWokeFor === alarmArmed) return;
    const now = Math.floor(Date.now() / 1000);
    if (now < alarmArmed - alarm.window * 60 || now >= alarmArmed - 120) return;
    const goodMoment = goodMomentToWake(this.nightHr, now);
    let why = 'sommeil léger';
    if (how === 'goal') {
      // The night so far comes from the synced streams: read again every 5 min, off the beat stream.
      if (now - this.goalReadAt >= GOAL_CHECK_S && !this.goalReading) {
        this.goalReading = true;
        this.goalReadAt = now;
        openDb('bloop.db')
          .then((db) => nightSoFar(db, getState().profile, alarmArmed, now))
          .then((n) => (this.goalNight = { ...n, for: alarmArmed }))
          .catch((e) => log(`Réveil objectif : nuit illisible (${(e as Error).message})`))
          .finally(() => (this.goalReading = false));
      }
      const night = this.goalNight?.for === alarmArmed ? this.goalNight : null;
      const d = goalWake({
        banked: night?.banked ?? null,
        need: night?.need ?? null,
        goal: alarm.goal ?? 'peak',
        goodMoment,
        metSince: this.goalMet?.for === alarmArmed ? this.goalMet.at : null,
        now,
      });
      if (d.met && this.goalMet?.for !== alarmArmed) {
        this.goalMet = { at: now, for: alarmArmed };
        log(`Réveil objectif : objectif de sommeil atteint à ${clockText(now)}`);
      }
      if (!d.wake) return;
      why = 'objectif de sommeil atteint';
    } else if (!goodMoment) return;
    this.smartWokeFor = alarmArmed;
    const at = now + 20;
    this.earlyAlarmAt = at;
    log(`Réveil intelligent à ${clockText(now)} (${why}), alarme de ${formatAlarm(alarm)} en secours`);
    this.storeEarly(at).catch((e) => log(`Réveil intelligent non programmé : ${(e as Error).message}`));
    // If the early alarm never reports back, the backup must not stay lost.
    this.later(120_000, () => {
      if (this.earlyAlarmAt === at) this.restoreBackup('sans confirmation du bracelet');
    });
  }

  /** The early alarm rings in seconds: sent again only while it is still ahead (the strap rejects the past). */
  private storeEarly(at: number, attempt = 1): Promise<void> {
    return this.storeAlarm(at, attempt, async (n) => {
      if (at > Date.now() / 1000 + 3) await this.storeEarly(at, n);
    });
  }

  /**
   * Write a wake time in the strap's single alarm slot and read it back. An acknowledged write is not
   * a stored alarm: a backup once stayed lost after a smart wake. When the strap has not read back
   * the same time (confirmAlarm) ALARM_CONFIRM_MS after the send, `retry` runs with the number of the
   * next attempt. A later store, a disabled alarm or a disconnect (the next connection arms again)
   * cancels it.
   */
  private async storeAlarm(at: number, attempt = 1, retry?: (attempt: number) => Promise<void>) {
    const pending = { at };
    this.pendingAlarm = pending;
    try {
      await this.send(Cmd.SET_ALARM_TIME, setAlarmPayload(at), true);
      await this.send(Cmd.GET_ALARM_TIME, [0x01]);
    } finally {
      // Counted from here: after a connection the commands can wait several seconds in the queue.
      if (retry) this.later(ALARM_CONFIRM_MS, () => this.checkAlarm(pending, attempt, retry));
    }
  }

  private checkAlarm(pending: { at: number }, attempt: number, retry: (attempt: number) => Promise<void>) {
    if (this.pendingAlarm !== pending) return;
    log(`Alarme de ${clockText(pending.at)} non confirmée par le bracelet (essai ${attempt}/${ALARM_ATTEMPTS})`);
    if (attempt < ALARM_ATTEMPTS) retry(attempt + 1).catch((e) => log(`Alarme non renvoyée : ${(e as Error).message}`));
  }

  /** The strap answered GET_ALARM_TIME: the alarm just sent is stored if it holds the same time. */
  private confirmAlarm(raw: number[]) {
    if (!this.pendingAlarm || alarmInStrap(raw) !== this.pendingAlarm.at) return;
    log(`Alarme de ${clockText(this.pendingAlarm.at)} confirmée par le bracelet`);
    this.pendingAlarm = null;
  }

  /** After a smart wake: the planned wake time goes back into the strap's single alarm slot. */
  private async restoreBackup(why: string, attempt = 1) {
    this.earlyAlarmAt = null;
    const at = getState().alarmArmed;
    if (at === null || at * 1000 <= Date.now() + 30_000) return;
    try {
      await this.storeAlarm(at, attempt, (n) => this.restoreBackup(why, n));
      log(`Alarme de secours envoyée pour ${clockText(at)} (${why})`);
    } catch (e) {
      log(`Alarme de secours non reprogrammée : ${(e as Error).message}`);
    }
  }

  /** The strap finished an alarm buzz (event 100 / 57). */
  private onAlarmRang() {
    const now = Date.now() / 1000;
    const armed = getState().alarmArmed;
    if (this.earlyAlarmAt !== null && now >= this.earlyAlarmAt - 5 && now - this.earlyAlarmAt < 600) {
      log('Réveil intelligent : le bracelet a vibré');
      this.later(3000, () => this.restoreBackup('après le réveil intelligent'));
    } else if (armed !== null && now >= armed && now - armed < 600) {
      log('Réveil : le bracelet a vibré');
      this.dismissedFor = armed;
      this.later(5000, () => this.armAlarm());
    }
  }

  /** The user is up (opened the app after a smart wake): drop the backup alarm, arm the next one. */
  private onAwake() {
    const armed = getState().alarmArmed;
    if (armed !== null && this.smartWokeFor === armed && this.earlyAlarmAt === null) {
      this.dismissedFor = armed;
      this.armAlarm();
    }
  }

  // ── Native events ───────────────────────────────────────────────────────────

  private async onReady() {
    log('Bracelet prêt, appairage…');
    recordConnect();
    setState({ conn: 'connected', pairingLost: false });
    onStrapConnected();
    this.lastDataAt = Date.now();
    try {
      // THE BOND: one confirmed write. iOS pairs (just-works) as it is acknowledged.
      await this.send(Cmd.GET_BATTERY_LEVEL, [0x00], true);
    } catch (e) {
      log(`Appairage échoué : ${(e as Error).message}`);
      return;
    }
    this.bonded = true;
    setState({ bonded: true });
    if (this.handshakeDone) return;
    this.handshakeDone = true;

    this.send(Cmd.GET_HELLO_HARVARD).catch(() => undefined);
    // Read the strap clock BEFORE setting it: a reset RTC (dead battery) dates its stored records
    // in 1970, and the difference is what lets us re-date them. Firmware 41.x ignores an empty
    // GET_CLOCK and only answers the [0] form (verified on a real strap).
    this.send(Cmd.GET_CLOCK, [0x00]).catch(() => undefined);
    this.send(Cmd.SET_CLOCK, setClockPayload()).catch(() => undefined);
    this.send(Cmd.SEND_R10_R11_REALTIME, [0x00]).catch(() => undefined); // stop the ~2/s type-43 raw flood
    this.send(Cmd.REPORT_VERSION_INFO).catch(() => undefined);
    this.send(Cmd.GET_DATA_RANGE).catch(() => undefined);
    this.later(1500, () => this.requestSync('connect'));
    // Live R-R once the first offload is done (setRealtime defers while it runs).
    this.wantRealtime = RNAppState.currentState === 'active';

    this.armAlarm();
    this.periodic = setInterval(() => {
      this.requestSync('periodic');
      const armed = getState().alarmArmed;
      if (getState().alarm.enabled && (armed === null || armed < Date.now() / 1000)) this.armAlarm();
    }, PERIODIC_SYNC_S * 1000);

    this.keepAlive = setInterval(() => this.keepAliveTick(), KEEPALIVE_MS);
    this.liveFlushTimer = setInterval(() => this.flushLive(), LIVE_FLUSH_MS);
  }

  /**
   * The strap's clock, read before SET_CLOCK. A clock before 2020 means its RTC reset: records it
   * stored since then need `now − strapClock` added. That skew is persisted, because those records
   * may only be offloaded on a later connection, after the clock has been fixed.
   */
  private async onStrapClock(strapClock: number) {
    const now = Math.floor(Date.now() / 1000);
    const db = await openDb('bloop.db');
    if (strapClock < MIN_PLAUSIBLE_TS) {
      const skew = now - strapClock;
      this.backfill.skew = skew;
      await kvSet(db, 'clockSkew', skew);
      log(`Horloge du bracelet réinitialisée : décalage ${Math.round(skew / 86400)} j, mesures redatées`);
    } else {
      this.backfill.skew = (await kvGet<number>(db, 'clockSkew')) ?? null;
      log(`Horloge du bracelet : dérive ${strapClock - now} s`);
    }
  }

  private onDisconnected(error: string | null) {
    // CBError.peerRemovedPairingInformation: iOS keeps a stale bond the strap has dropped.
    const pairingLost = !!error && /pairing information/i.test(error);
    if (!(pairingLost && getState().pairingLost)) log(`Déconnecté${error ? ` (${error})` : ''}`);
    this.flushLive();
    this.reset();
    if (!this.intentional) onStrapDisconnected();
    setState({ conn: 'idle', bonded: false, hr: null, pairingLost });
    // iOS keeps a pending connect alive: re-issue it so we reconnect whenever the strap is back.
    // A stale bond only clears once the user forgets the device in Settings: retry slowly.
    if (!this.intentional && getState().device) setTimeout(() => this.connect(), pairingLost ? 10_000 : 3000);
  }

  private reset() {
    this.generation++;
    this.bonded = false;
    this.handshakeDone = false;
    this.pendingAlarm = null;
    this.realtimeOn = null;
    this.realtimeLogged = false;
    this.reassemblers.clear();
    this.backfill.stop();
    this.drain = [];
    if (this.periodic) clearInterval(this.periodic);
    if (this.keepAlive) clearInterval(this.keepAlive);
    if (this.liveFlushTimer) clearInterval(this.liveFlushTimer);
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.periodic = this.keepAlive = this.liveFlushTimer = this.idleTimer = null;
    this.hrWindow = [];
    this.liveGap = false;
    setState({ syncing: null, liveHrv: null, liveHrvAt: null });
  }

  /** `at`: when the phone received the notification (ms). */
  private onNotify(channel: Channel, bytes: Uint8Array, at: number) {
    this.runDue();
    this.lastDataAt = Date.now();
    countNotification();
    if (channel === 'hr') return this.onStandardHR(bytes, at);
    if (channel === 'battery') {
      if (bytes.length) setState({ battery: bytes[0] });
      return;
    }
    // One reassembler PER CHANNEL: the strap interleaves command responses (0003), live events
    // (0004) and the offload stream (0005); a shared buffer splices them mid-frame and both fail CRC.
    for (const frame of this.reassemblerFor(channel).feedMarked(bytes)) {
      const p = frame && parseFrame(frame);
      if (!frame || !p) {
        // Queued, not applied now: the corruption belongs to the chunk being received, which may
        // still sit behind a queued START/END in the drain.
        if (channel === 'data' && this.backfill.active) {
          this.drain.push('lost');
          this.pump();
        }
        continue;
      }
      this.route(p, channel, at);
      if (p.kind === 'realtime' && this.realtimeSamples.length < 40) {
        this.realtimeSamples.push(hex(frame));
        if (this.realtimeSamples.length === 40) {
          openDb('bloop.db').then((db) => kvSet(db, 'diagRealtimeSample', this.realtimeSamples));
        }
      }
      if (this.backfill.active && p.kind === 'historical' && this.histSamples.length < 30) {
        this.histSamples.push(hex(frame));
      }
      if (this.backfill.active && isOffloadFrame(frame)) {
        this.armIdle();
        this.drain.push(p);
        this.pump();
      }
    }
  }

  private reassemblers = new Map<Channel, Reassembler>();
  private reassemblerFor(channel: Channel): Reassembler {
    let r = this.reassemblers.get(channel);
    if (!r) this.reassemblers.set(channel, (r = new Reassembler()));
    return r;
  }

  private route(p: Parsed, channel: Channel, at: number) {
    switch (p.kind) {
      case 'response':
        if (p.raw) log(`← ${cmdName(p.cmd)} ${p.raw.map((b) => b.toString(16).padStart(2, '0')).join(' ')}`);
        if (p.cmd === Cmd.GET_ALARM_TIME && p.raw) {
          this.confirmAlarm(p.raw);
          this.restartOffload();
        }
        if (p.batteryPct !== undefined) setState({ battery: Math.round(p.batteryPct) });
        if (p.firmware) setState({ firmware: p.firmware });
        if (p.clock !== undefined) this.onStrapClock(p.clock);
        if (p.range) log(`Historique strap: ${dayKeyOfTs(p.range.oldest)} → ${dayKeyOfTs(p.range.newest)}`);
        break;
      case 'event':
        // Events replayed from the offload (data channel) are history: they must not overwrite
        // the strap's current state (an April battery event once showed 49 % for a 71 % strap).
        if (channel !== 'event') break;
        if (p.event !== EventNum.BATTERY_LEVEL && p.event !== EventNum.EXTENDED_BATTERY_INFORMATION) {
          log(`Événement bracelet ${p.event}`);
        }
        // WHOOP 4.0 reports a fired alarm as "haptics terminated" (event 100) once the buzz ends.
        if (p.event === EventNum.ALARM_FIRED || p.event === EventNum.HAPTICS_TERMINATED) this.onAlarmRang();
        if (p.event === EventNum.WRIST_ON) setState({ worn: true });
        if (p.event === EventNum.WRIST_OFF) setState({ worn: false });
        if (p.event === EventNum.CHARGING_ON) setState({ charging: true });
        if (p.event === EventNum.CHARGING_OFF) setState({ charging: false });
        if (p.battery?.pct !== undefined) setState({ battery: Math.round(p.battery.pct) });
        if (p.battery?.charging !== undefined) setState({ charging: p.battery.charging });
        // Strap-as-clock: any event means "I may have new data".
        if (!this.backfill.active) this.requestSync('strap');
        break;
      case 'realtime':
        this.realtimeAt = at;
        if (!this.realtimeLogged) {
          this.realtimeLogged = true;
          log(`Temps réel : FC ${p.hr}, R-R [${p.rr.join(', ')}]`);
        }
        if (p.hr >= 30 && p.hr <= 220) this.ingestHr(p.hr, p.rr, at);
        break;
      case 'log':
        break;
      default:
        break;
    }
  }

  // ── Live HR (standard 0x2A37 profile) ──────────────────────────────────────

  private onStandardHR(bytes: Uint8Array, at: number) {
    const m = parseStandardHR(bytes);
    if (!m) return;
    // The realtime stream carries the same beats plus R-R: don't count them twice.
    if (at - this.realtimeAt < 3000) return;
    if (m.hr >= 30 && m.hr <= 220) this.ingestHr(m.hr, m.rr, at);
  }

  /**
   * `now`: when the beat reached the phone, not when it is handled. An analysis after a sync holds the
   * JS thread for seconds; stamped on handling, the beats queued meanwhile fell in one second and left
   * a hole in the live trace.
   */
  private ingestHr(hr: number, rr: number[], now: number) {
    const ts = Math.floor(now / 1000);
    this.hrWindow.push({ t: now, v: hr });
    this.hrWindow = this.hrWindow.filter((s) => now - s.t <= 10_000).slice(-40);
    const { beats, endsDropped } = anchorLive(rr, hr, ts, this.liveGap);
    this.liveGap = endsDropped;
    if (rr.length) countLiveRr(rr.length, beats.length);
    this.liveHr.push({ ts, bpm: hr });
    this.nightHr.push({ ts, bpm: hr });
    // Smart alarm runs off the beat stream, not timers: iOS may freeze JS timers in the
    // background, while BLE notifications keep waking the app (bluetooth-central).
    if (now - this.lastSmartCheck >= SMART_WAKE_CHECK_MS) {
      this.lastSmartCheck = now;
      this.smartWakeTick();
    }
    sampleDevices();
    if (this.nightHr[0].ts < ts - NIGHT_HR_S) this.nightHr = this.nightHr.filter((s) => s.ts >= ts - NIGHT_HR_S);
    for (const ms of rr) this.liveRr.push({ ts, ms });
    // The synced window ages between syncs (every 15 min, longer if one fails): drop it once too old,
    // so neither the tile nor the live stress keeps using it.
    const hrvAt = getState().liveHrvAt;
    const hrvExpired = hrvAt !== null && ts - hrvAt > RECENT_MAX_AGE_S;
    setState({
      hr: Math.round(median(this.hrWindow.map((s) => s.v))!),
      hrAt: now,
      ...(hrvExpired ? { liveHrv: null, liveHrvAt: null } : {}),
      worn: true,
    });
  }

  /** Live HRV from the strap's synced beats: call after a sync and at start. */
  private async refreshHistoryHrv() {
    try {
      const { rr, hr } = await recentRrHr(await openDb('bloop.db'), RECENT_WINDOW_S);
      const r = recentHrv(rr, hr, Math.floor(Date.now() / 1000));
      // Live beats can't stand in: the realtime stream loses most of them (≈14 R-R/min at 88 bpm
      // measured), so their successive differences span skipped beats. No fresh window → "—".
      setState({ liveHrv: r?.value ?? null, liveHrvAt: r?.at ?? null });
    } catch {
      // keep the previous value
    }
  }

  /** Writes the buffered live HR now (also called when a timed activity ends, before it is scored). */
  async flushLive() {
    // Live R-R are NOT stored: the strap's history carries the same beats, and both copies
    // (stamped a second apart) would corrupt beat-to-beat HRV. They only feed the live HRV.
    this.liveRr = [];
    if (this.liveHr.length === 0) return;
    const hr = this.liveHr;
    this.liveHr = [];
    try {
      await insertStreams(await openDb('bloop.db'), { hr });
    } catch (e) {
      // Keep the samples for the next flush rather than losing them.
      this.liveHr = [...hr, ...this.liveHr];
      log(`Écriture live échouée : ${(e as Error).message}`);
    }
  }

  // ── Historical offload ─────────────────────────────────────────────────────

  private requestSync(trigger: SyncTrigger) {
    if (!this.bonded || !this.handshakeDone || this.backfill.active) return;
    const now = Date.now() / 1000;
    const elapsed = now - this.lastSyncAttempt;
    const floor = trigger === 'manual' ? 0 : trigger === 'periodic' ? PERIODIC_SYNC_S - 30 : EVENT_SYNC_FLOOR_S;
    if (elapsed < floor) return;
    this.lastSyncAttempt = now;
    openDb('bloop.db').then((db) => kvSet(db, 'lastSyncAttempt', now));
    log(`Synchro (${trigger})`);
    this.syncStartedAt = Date.now();
    this.histSamples = [];
    this.backfill.begin();
    setState({ syncing: { records: 0 } });
    // Payload MUST be [0x00]: an empty payload yields no records.
    this.send(Cmd.SEND_HISTORICAL_DATA, [0x00], true).catch(() => this.endSync('write failed'));
    this.armIdle();
  }

  /**
   * An alarm command sent during an offload stops the history stream for good (reproduced on a
   * strap, firmware 41.17): the sync then sat idle until it timed out. The alarm is never held back;
   * the history is asked for again once the strap has answered.
   */
  private restartOffload() {
    if (!this.backfill.active) return;
    this.backfill.restart();
    this.drain = [];
    this.reassemblers.delete('data');
    log('Alarme envoyée pendant la synchro : transfert relancé');
    this.send(Cmd.SEND_HISTORICAL_DATA, [0x00], true).catch(() => this.endSync('write failed'));
    this.armIdle();
  }

  private armIdle() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.endSync('timeout'), BACKFILL_IDLE_MS);
  }

  /** Serial drain: preserves START → records → END ordering across awaits. */
  private async pump() {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.drain.length) {
        const p = this.drain.shift()!;
        if (p === 'lost') {
          this.backfill.markCorrupt();
          continue;
        }
        let done = false;
        try {
          done = await this.backfill.ingest(p);
        } catch (e) {
          log(`Chunk non sauvegardé (pas d'ack) : ${(e as Error).message}`);
          this.endSync('error');
          return;
        }
        setState({ syncing: this.backfill.active ? { records: this.backfill.received } : null });
        if (done) {
          await this.endSync('complete');
          return;
        }
      }
    } finally {
      this.draining = false;
    }
  }

  private async endSync(reason: 'complete' | 'timeout' | 'error' | 'write failed') {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    const records = this.backfill.records;
    const oldest = this.backfill.oldestTs;
    const st = this.backfill.stats;
    this.backfill.stop();
    this.drain = [];
    setState({ syncing: null, lastSyncRecords: records });
    const pct = (n: number) => (st.hist ? Math.round((n / st.hist) * 100) : 0);
    log(
      `Synchro terminée (${reason}) : ${records} enregistrements` +
        (st.hist ? ` · FC ${pct(st.withHr)} % · R-R ${pct(st.withRr)} % des secondes (${(st.rr / st.hist).toFixed(2)}/s)` : ''),
    );
    recordSync({ records, ...st, durationS: (Date.now() - this.syncStartedAt) / 1000 });
    if (this.histSamples.length) {
      openDb('bloop.db').then((db) => kvSet(db, 'diagHistSample', this.histSamples));
    }
    if (this.wantRealtime !== this.realtimeOn) this.setRealtime(this.wantRealtime);
    await this.flushLive();
    if (reason === 'complete' || records > 0) {
      const now = Math.floor(Date.now() / 1000);
      setState({ lastSync: now, ...(reason === 'complete' ? { lastFullSync: now } : {}) });
      await saveSetting('lastSync', now);
      await recompute(oldest !== null ? dayKeyOfTs(oldest) : undefined);
    }
    await this.refreshHistoryHrv();
  }

  private keepAliveTick() {
    if (!this.bonded) return;
    if (Date.now() - this.lastDataAt > STALL_S * 1000) {
      log('Aucune donnée depuis 2 min, relance du lien');
      WhoopBle?.disconnect(); // onDisconnected → auto-reconnect
      return;
    }
    if (!this.backfill.active) this.send(Cmd.GET_BATTERY_LEVEL, []).catch(() => undefined);
    sampleDevices();
  }

  /** Strap realtime stream (live HR + R-R) on/off; deferred until a running offload ends. */
  private setRealtime(on: boolean) {
    this.wantRealtime = on;
    if (!this.bonded || !this.handshakeDone || this.backfill.active || on === this.realtimeOn) return;
    this.realtimeOn = on;
    this.send(Cmd.TOGGLE_REALTIME_HR, [on ? 0x01 : 0x00], true)
      .then(() => log(`Temps réel ${on ? 'activé' : 'coupé'} (R-R en direct)`))
      .catch(() => {
        this.realtimeOn = null;
      });
  }

  // ── Writes ─────────────────────────────────────────────────────────────────

  /** Serialized writes (strict order on the wire). */
  private send(cmd: CmdCode, payload: number[] = [0x00], withResponse = false): Promise<void> {
    const ble = WhoopBle;
    if (!ble) return Promise.reject(new Error('BLE unavailable'));
    const gen = this.generation;
    const run = async () => {
      // Queued before a disconnect: a handshake step or history ACK from the old session must not
      // reach the new one (an ACK for records not yet stored would let the strap delete them).
      if (gen !== this.generation) throw new Error(`${cmdName(cmd)} abandonné : connexion changée`);
      this.seq = (this.seq + 1) & 0xff;
      const frame = commandFrame(cmd, this.seq, payload);
      if (cmd !== Cmd.GET_BATTERY_LEVEL && cmd !== Cmd.HISTORICAL_DATA_RESULT) log(`→ ${cmdName(cmd)}`);
      await ble.write(toBase64(frame), withResponse);
      // A write-without-response resolves as soon as iOS queues it. Firmware 41.x silently drops
      // commands that arrive back to back (a real strap answered only 1 of 6 handshake commands
      // sent in the same millisecond), so pace them like the validated Mac capture (0.3 s).
      if (!withResponse) await this.wait(COMMAND_GAP_MS);
      if (gen !== this.generation) throw new Error(`${cmdName(cmd)} : connexion changée pendant l'envoi`);
    };
    const p = this.writeChain.then(run, run);
    this.writeChain = p.catch(() => undefined);
    return p;
  }
}

export const strap = new StrapClient();

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
