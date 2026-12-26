/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import { alarmInStrap, DEFAULT_ALARM, goodMomentToWake, nextWake, wakeToArm } from '@/lib/alarm';
import { journalImpacts, type JournalAnswer } from '@/lib/analytics/journal';
import { ACTIVITY, awakeRestingHr, NO_DATA, stressDay, stressLevel, stressValue } from '@/lib/analytics/stress';
import { DEFAULT_PROFILE, type GravitySample, type HRSample, type SleepSession } from '@/lib/analytics/types';
import { activityMessage, batteryAlert, batteryAtWake, bedtimeFor, bedtimeMessage, morningMessage } from '@/lib/notifications/messages';
import { setAlarmPayload } from '@/lib/protocol/commands';
import { anchorLive, anchorRR } from '@/lib/analytics/hrv';
import { detectSleep } from '@/lib/analytics/sleep';
import { breakdown, change, curve, curveRuns, labelledTicks, summary } from '@/lib/analytics/stress-view';
import { strainBand, strainInsight } from '@/lib/analytics/strain-view';
import { eveningMinutes, highStressShare, levelOf, nightWindow, sleepInsight, THRESHOLDS, typicalRange, wakeSpans } from '@/lib/analytics/sleep-view';
import { plausibleSleeps, sleepNeedParts } from '@/lib/analytics/engine';
import { detectWorkouts, MIN_BOUT_STRAIN, walkingByMinute } from '@/lib/analytics/workouts';
import { clockOf, lastStress, outlook, tonight, usualWake } from '@/lib/analytics/home-view';
import { breakdownCounts, periodAverage, periodRange, rangeLabel, trendPoints } from '@/lib/analytics/trend-view';
import { type Deviation, deviation, recoveryInsight } from '@/lib/analytics/recovery-view';
import { calories, zoneSeconds } from '@/lib/analytics/strain';
import { buildFrame } from '@/lib/protocol/framing';
import { parseFrame } from '@/lib/protocol/parse';
import { withSeq } from '@/lib/db/seq';
import { drainRate, hoursLeft } from '@/lib/diagnostics/drain';
import { minuteHr, nightVitals, sleepSpans } from '@/lib/health/spans';
import { nightRespRate, nightSkinRaw, vitalStatus, windowRespRate } from '@/lib/analytics/vitals';

describe('stress', () => {
  test('resting values give ~0, elevated HR and low HRV give high', () => {
    expect(stressValue(55, 60, 55, 60)).toBe(0);
    expect(stressValue(79, 30, 55, 60)).toBeGreaterThanOrEqual(1.5);
    expect(stressValue(120, 10, 55, 60)).toBe(3);
    expect(stressLevel(0.5)).toBe('low');
    expect(stressLevel(1.4)).toBe('medium');
    expect(stressLevel(2.1)).toBe('high');
  });

  test('day series: calm, stressed, exercise and gaps', () => {
    const from = 1_796_000_000;
    const hr: HRSample[] = [];
    // 0–30 min calm at 60, 30–60 min stressed at 85, 60–90 min exercise at 150, then nothing.
    for (let t = 0; t < 5400; t += 5) hr.push({ ts: from + t, bpm: t < 1800 ? 60 : t < 3600 ? 85 : 150 });
    const d = stressDay({ from, to: from + 7200, hr, rr: [], gravity: [], restingHr: 58, baselineHrv: 60, maxHr: 190 });
    expect(d.series).toHaveLength(24);
    expect(d.series[0]).toBeLessThan(1);
    expect(d.series[8]).toBeGreaterThanOrEqual(2);
    expect(d.series[14]).toBe(ACTIVITY);
    expect(d.series[20]).toBe(NO_DATA);
    expect(d.low).toBe(30);
    expect(d.high).toBe(30);
    expect(d.active).toBe(30);
  });

  test('a few seconds of data never count as whole 5-min buckets', () => {
    // Audit case: 6 samples over 301 s gave 10 min of "low stress".
    const from = 1_796_000_000;
    const hr = [0, 1, 2, 298, 299, 300].map((t) => ({ ts: from + t, bpm: 60 }));
    const d = stressDay({ from, to: from + 301, hr, rr: [], gravity: [], restingHr: 58, baselineHrv: 60, maxHr: 190 });
    expect(d.low + d.medium + d.high).toBe(0);
  });
});

describe('sleep edges', () => {
  test('lying still but awake in bed is trimmed off; short dozes are naps', () => {
    const t0 = 1_796_000_000;
    const hr: HRSample[] = [];
    const g: { ts: number; x: number; y: number; z: number }[] = [];
    // 2 h awake moving, 6 h still asleep at 55 bpm, then 40 min still but awake at 80 bpm, 30 min moving.
    for (let t = 0; t < 9.2 * 3600; t++) {
      const asleep = t >= 7200 && t < 7200 + 6 * 3600;
      const stillAwake = t >= 7200 + 6 * 3600 && t < 7200 + 6 * 3600 + 2400;
      hr.push({ ts: t0 + t, bpm: asleep ? 55 : stillAwake ? 80 : 95 });
      const moving = !asleep && !stillAwake;
      g.push({ ts: t0 + t, x: moving ? Math.sin(t) * 0.3 : 0, y: 0, z: 1 });
    }
    const s = detectSleep(t0, t0 + 9.2 * 3600, hr, [], g);
    expect(s).toHaveLength(1);
    expect(s[0].isNap).toBe(false);
    // Ends within 10 min of the real wake (2 h + 6 h), not 40 min later.
    expect(Math.abs(s[0].end - (t0 + 8 * 3600))).toBeLessThanOrEqual(600);
    const doze = detectSleep(t0 + 6 * 3600, t0 + 9.2 * 3600, hr, [], g);
    expect(doze.every((x) => x.isNap)).toBe(true);
  });
});

describe('sleep worn evidence', () => {
  test('a night broken by a long awakening keeps its restless half', () => {
    const t0 = 1_796_000_000;
    const hr: HRSample[] = [];
    const g: { ts: number; x: number; y: number; z: number }[] = [];
    for (let t = 0; t < 8 * 3600; t++) {
      const up = t >= 3.5 * 3600 && t < 4 * 3600;
      hr.push({ ts: t0 + t, bpm: up ? 80 : t < 3.5 * 3600 ? 58 : 50 });
      g.push({ ts: t0 + t, x: up ? Math.sin(t) * 0.3 : 0, y: 0, z: 1 });
    }
    const found = detectSleep(t0, t0 + 8 * 3600, hr, [], g);
    expect(found.reduce((m, s) => m + s.inBed, 0)).toBeGreaterThan(7 * 60);
  });
  test('a hand on the chest, moved by breathing, does not cut a night in two', () => {
    const t0 = 1_796_000_000;
    const hr: HRSample[] = [];
    const g: { ts: number; x: number; y: number; z: number }[] = [];
    for (let t = 0; t < 10 * 3600; t++) {
      const up = t >= 8.5 * 3600;
      const breathing = t >= 3.5 * 3600 && t < 4 * 3600;
      hr.push({ ts: t0 + t, bpm: up ? 90 : 58 + Math.round(3 * Math.sin(t / 900)) });
      g.push({ ts: t0 + t, x: up ? Math.sin(t) * 0.3 : breathing ? Math.sin(t * 1.5) * 0.013 : 0, y: 0, z: 1 });
    }
    const found = detectSleep(t0, t0 + 10 * 3600, hr, [], g);
    expect(found).toHaveLength(1);
    expect(found[0].isNap).toBe(false);
    expect(found[0].inBed).toBeGreaterThan(8 * 60);
  });
  test('a short doze before bed stays apart from the night', () => {
    const t0 = 1_796_000_000;
    const hr: HRSample[] = [];
    const g: { ts: number; x: number; y: number; z: number }[] = [];
    for (let t = 0; t < 9 * 3600; t++) {
      const up = (t >= 2700 && t < 2700 + 2400) || t >= 8.5 * 3600;
      hr.push({ ts: t0 + t, bpm: up ? 85 : 58 });
      g.push({ ts: t0 + t, x: up ? Math.sin(t) * 0.3 : 0, y: 0, z: 1 });
    }
    const nights = detectSleep(t0, t0 + 9 * 3600, hr, [], g).filter((s) => !s.isNap);
    expect(nights).toHaveLength(1);
    expect(nights[0].start).toBeGreaterThan(t0 + 2700 + 1200);
  });
  test('a night worn alone is found, even with a restless half at a higher HR', () => {
    const t0 = 1_796_000_000;
    const hr: HRSample[] = [];
    const g: { ts: number; x: number; y: number; z: number }[] = [];
    for (let t = 0; t < 7 * 3600; t++) {
      hr.push({ ts: t0 + t, bpm: t < 4 * 3600 ? 50 : 58 });
      g.push({ ts: t0 + t, x: 0, y: 0, z: 1 });
    }
    expect(detectSleep(t0, t0 + 7 * 3600, hr, [], g).filter((s) => !s.isNap)).toHaveLength(1);
  });
  test('a still strap without heart rate (off-wrist on a table) is not sleep', () => {
    const t0 = 1_796_000_000;
    const hr: HRSample[] = [];
    const g: { ts: number; x: number; y: number; z: number }[] = [];
    for (let t = 0; t < 9 * 3600; t++) {
      g.push({ ts: t0 + t, x: 0, y: 0, z: 1 });
      if (t >= 8 * 3600) hr.push({ ts: t0 + t, bpm: 75 }); // put back on for the last hour
    }
    expect(detectSleep(t0, t0 + 9 * 3600, hr, [], g).filter((s) => !s.isNap)).toHaveLength(0);
  });
});

describe('protocol hardening', () => {
  test('a short history frame never reads its CRC as data', () => {
    // [type 47, version 24, …] cut before the HR byte, CRCs valid.
    const f = buildFrame([47, 24, 0, 0, 0, 0, 0, 0x80, 0x5c, 0x0d, 0x6b]);
    const p = parseFrame(f)!;
    expect(p.kind).toBe('other');
  });
  test('trailing bytes after the CRC are rejected', () => {
    const f = buildFrame([40, 2, 0, 0, 0, 0, 0, 0, 70, 0]);
    expect(parseFrame(Uint8Array.from([...f, 0]))).toBeNull();
  });
  test('zones: exact thresholds land in the upper zone', () => {
    const hr = [120, 140].map((bpm, i) => ({ ts: i * 10, bpm }));
    expect(zoneSeconds(hr, 200)).toEqual([0, 1, 1, 0, 0]);
  });
});

describe('journal', () => {
  test('impact = mean recovery with − without, once unlocked', () => {
    const days = Array.from({ length: 10 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);
    const answers: JournalAnswer[] = days.map((day, i) => ({ day, key: 'alcohol', value: i < 5 ? 1 : 0 }));
    answers.push({ day: days[0], key: 'reading', value: 1 });
    const outcomes = days.map((day, i) => ({ day, recovery: i < 5 ? 40 : 70, sleepPerformance: 80 }));
    const imp = journalImpacts(['alcohol', 'reading'], answers, outcomes, days[9]);
    const alcohol = imp.find((x) => x.key === 'alcohol')!;
    expect(alcohol.recovery).toBe(-30);
    expect(alcohol.sleep).toBe(0);
    expect(alcohol.yes).toBe(5);
    expect(imp.find((x) => x.key === 'reading')!.recovery).toBeNull();
  });
});

describe('smart alarm', () => {
  test('SET_ALARM_TIME is the 9-byte WHOOP 4.0 form', () => {
    expect(setAlarmPayload(0x01020304)).toEqual([1, 4, 3, 2, 1, 0, 0, 0, 0]);
  });

  test('re-arming in the last minute keeps the imminent wake, not tomorrow\'s', () => {
    const s = { ...DEFAULT_ALARM, enabled: true, hour: 7, minute: 0 };
    const seven = new Date(2026, 11, 9, 7, 0).getTime() / 1000;
    const tomorrow = new Date(2026, 11, 10, 7, 0).getTime() / 1000;
    expect(wakeToArm(s, seven - 30, seven, 0)).toBe(seven); // reconnect at 06:59:30
    expect(wakeToArm(s, seven + 5, seven, seven)).toBe(tomorrow); // it rang: next one
    expect(wakeToArm(s, seven - 30, null, 0)).toBe(tomorrow); // nothing armed: as before
    expect(wakeToArm({ ...s, hour: 8 }, seven - 30, seven, 0)).toBe(seven + 3600); // settings changed
  });

  test('reads the wake time held by the strap', () => {
    const answer = [0x09, 0x01, 0x01, 0x01, 0x80, 0x0a, 0x19, 0x6b, 0x00, 0x00, 0x04, 0x00, 0x20];
    expect(alarmInStrap(answer)).toBe(0x6b190a80);
    expect(alarmInStrap([0x09, 0x01, 0x01, 0x01, 0, 0, 0, 0, 0, 0, 4, 0, 32])).toBeNull();
    expect(alarmInStrap([0x09, 0x01])).toBeNull();
  });

  test('next wake skips inactive days and times already past', () => {
    const now = new Date(2026, 11, 8, 22, 0); // Tuesday 22:00
    const s = { ...DEFAULT_ALARM, enabled: true, hour: 7, minute: 15 };
    expect(new Date(nextWake(s, now)! * 1000)).toEqual(new Date(2026, 11, 9, 7, 15));
    const weekendOff = { ...s, days: [false, true, true, true, true, true, false] };
    const friday = new Date(2026, 11, 11, 22, 0);
    expect(new Date(nextWake(weekendOff, friday)! * 1000)).toEqual(new Date(2026, 11, 14, 7, 15));
    expect(nextWake({ ...s, enabled: false }, now)).toBeNull();
  });

  test('wakes on a heart-rate rise from the night floor, not in steady deep sleep', () => {
    const now = 1_796_000_000;
    const night: HRSample[] = [];
    for (let t = now - 3600; t <= now; t++) night.push({ ts: t, bpm: 52 });
    expect(goodMomentToWake(night, now)).toBe(false);
    const rising = night.map((s) => (s.ts > now - 180 ? { ...s, bpm: 60 } : s));
    expect(goodMomentToWake(rising, now)).toBe(true);
    expect(goodMomentToWake(rising.slice(-100), now)).toBe(false); // too little data
  });
});

describe('notifications', () => {
  const base = {
    day: '2026-12-09', strain: 3, sleepNeed: 470, hrv: 61, restingHr: 52, calories: 900, avgHr: 70, maxHr: 120,
    zones: [0, 0, 0, 0, 0], baselineStatus: 'trusted' as const, nightsOfData: 10,
  };

  test('morning: recovery, sleep, HRV and strain target', () => {
    const m = morningMessage({ ...base, recovery: 74, sleepPerformance: 92, sleepMinutes: 432 });
    expect(m!.title).toBe('Recovery 74 % · verte');
    expect(m!.body).toContain('VFC 61 ms');
    expect(m!.body).toContain('objectif de Strain : 14 à 18');
    expect(m!.url).toBe('/recovery');
  });

  test('morning while calibrating, and nothing without a night', () => {
    const m = morningMessage({ ...base, recovery: null, sleepPerformance: 88, sleepMinutes: 420, nightsOfData: 1 });
    expect(m!.body).toContain('dans 3 nuits');
    expect(morningMessage({ ...base, recovery: null, sleepPerformance: null, sleepMinutes: null })).toBeNull();
  });

  test('the bedtime reminder gives the bedtime of the sleep planner', () => {
    const wake = new Date(2026, 11, 9, 7, 0).getTime() / 1000;
    expect(new Date(bedtimeFor(wake, 450, 0.9) * 1000)).toEqual(new Date(2026, 11, 8, 22, 40));
    const profile = { sleepNeedHours: 8 } as Parameters<typeof tonight>[0];
    for (const efficiency of [null, 0.6, 0.87, 0.913, 1]) {
      const plan = tonight(profile, null, 7 * 60, efficiency, 15 * 60);
      expect(bedtimeMessage(wake, plan.sleep, efficiency).body).toContain(`vers ${clockOf(plan.bedtime)} `);
    }
  });

  test('stress chart: no hour written over the times of its ends', () => {
    const at = (h: number, m = 0) => new Date(2026, 11, 23, h, m).getTime() / 1000;
    const hours = [at(1), at(3), at(5)];
    expect(labelledTicks(hours, at(0, 27), at(7, 22), 290)).toEqual([at(3), at(5)]);
    expect(labelledTicks([...hours, at(7)], at(0, 27), at(7, 22), 290)).toEqual([at(3), at(5)]);
  });

  test('battery: low by day, ahead of a night it will not last, never during the night', () => {
    const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).getTime() / 1000;
    const bedtime = at(18, 1);
    const wake = at(18, 9);
    expect(batteryAtWake(24, at(17, 21), wake)).toBe(13);
    expect(batteryAlert(24, at(17, 21), bedtime, wake)).toBe('tonight');
    expect(batteryAlert(24, at(17, 15), bedtime, wake)).toBeNull(); // too early to plan the night
    expect(batteryAlert(60, at(17, 21), bedtime, wake)).toBeNull(); // lasts the night
    expect(batteryAlert(19, at(17, 15), bedtime, wake)).toBe('low');
    expect(batteryAlert(19, at(18, 2), bedtime, wake)).toBeNull(); // asleep
    expect(batteryAlert(12, at(18, 9, 1), at(19, 1), at(19, 9))).toBe('low'); // after waking
    expect(batteryAtWake(3, at(17, 21), wake)).toBe(0);
  });

  test('activity summary', () => {
    const start = new Date(2026, 11, 9, 18, 7).getTime() / 1000;
    const msg = activityMessage({ start, end: start + 600, avgHr: 125, maxHr: 150, strain: 2.1, calories: 90, zones: [] });
    expect(msg.body).toBe('18:07 – 18:17 · 10 min · Strain 2.1 · 125 bpm de moyenne');
  });
});

describe('health monitor', () => {
  // Deterministic R-R with breathing at `br`/min (respiratory sinus arrhythmia) plus jitter.
  const tachogram = (br: number, seconds: number, jitter = 15) => {
    const out: { ts: number; ms: number }[] = [];
    let t = 0;
    let k = 0;
    while (t < seconds) {
      const ms = 1000 + 40 * Math.sin(2 * Math.PI * (br / 60) * t) + jitter * Math.sin(k++ * 2.399);
      t += ms / 1000;
      out.push({ ts: Math.floor(t), ms });
    }
    return out;
  };

  test('respiratory rate from heart rhythm', () => {
    for (const br of [9, 12, 15, 20]) {
      expect(Math.abs(windowRespRate(tachogram(br, 120).map((b) => b.ms))! - br)).toBeLessThan(0.8);
    }
    expect(nightRespRate(tachogram(14, 1800), 0, 1800)).toBeCloseTo(14, 0);
    // Finer than the 0.6 /min of the 0.01 Hz scan.
    for (const br of [13.5, 14.1, 14.7]) {
      expect(Math.abs(nightRespRate(tachogram(br, 1800), 0, 1800)! - br)).toBeLessThan(0.2);
    }
    let seed = 7;
    const noise = Array.from({ length: 120 }, () => {
      seed = (seed * 16807) % 2147483647;
      return 1000 + ((seed / 2147483647) - 0.5) * 80;
    });
    expect(windowRespRate(noise)).toBeNull();
  });

  test('skin: worn band only, median', () => {
    const skin = [500, 830, 828, 2047, 832].flatMap((raw, i) => Array.from({ length: 30 }, (_, j) => ({ ts: i * 30 + j, raw })));
    expect(nightSkinRaw(skin, 0, 150)).toBe(830);
  });

  test('personal ranges, calibration and skin deviation', () => {
    expect(vitalStatus('restingHr', 52, [50, 51]).range).toBeNull();
    const rhr = vitalStatus('restingHr', 60, [50, 51, 52, 50, 51, 52]);
    expect(rhr.inRange).toBe(false);
    expect(vitalStatus('restingHr', 52, [50, 51, 52, 50, 51, 52]).inRange).toBe(true);
    // Limits 47.67 and 53.67, shown 48 and 54: 54 is in range, 55 is not.
    const edge = vitalStatus('restingHr', 54, [50, 51, 51, 50, 51, 51]);
    expect(edge.range).toEqual([48, 54]);
    expect(edge.inRange).toBe(true);
    expect(vitalStatus('restingHr', 55, [50, 51, 51, 50, 51, 51]).inRange).toBe(false);
    const skin = vitalStatus('skinTemp', 846, [826, 826, 826, 826, 826]);
    expect(skin.value).toBe(1); // +20 raw × 0.05 °C
    expect(skin.inRange).toBe(false);
  });
});

describe('apple health spans', () => {
  test('heart rate averaged per minute, zeros dropped', () => {
    const hr = [
      { ts: 120, bpm: 60 },
      { ts: 150, bpm: 64 },
      { ts: 170, bpm: 0 },
      { ts: 185, bpm: 70 },
    ];
    expect(minuteHr(hr)).toEqual([
      [120, 180, 62],
      [180, 240, 70],
    ]);
  });

  test('sleep: in-bed span then stages', () => {
    const s = { start: 0, end: 600, stages: [{ stage: 'light', start: 0, end: 300 }, { stage: 'rem', start: 300, end: 600 }] };
    expect(sleepSpans([s as never])).toEqual([
      [0, 600, 0],
      [0, 300, 2],
      [300, 600, 4],
    ]);
  });

  test('night vitals stamped at the main sleep end, naps ignored', () => {
    const days = [{ day: 'd', restingHr: 50, hrv: 70, respRate: 14.2 }] as never[];
    const sleeps = [
      { day: 'd', start: 0, end: 25000, isNap: false },
      { day: 'd', start: 40000, end: 42000, isNap: true },
    ] as never[];
    const v = nightVitals(days, sleeps);
    expect(v.restingHeartRate).toEqual([[25000, 25000, 50]]);
    expect(v.respiratoryRate).toEqual([[25000, 25000, 14.2]]);
  });
});

describe('battery drain', () => {
  const pts = (vals: [number, number][]) => vals.map(([h, v]) => ({ ts: h * 3600, value: v }));

  test('slope of the latest discharge, ignoring before a charge', () => {
    // Charged at h=2 (level jumps 40 → 90), then 90 → 86 over 4 h.
    const level = pts([[0, 50], [1, 45], [2, 40], [3, 90], [5, 88], [7, 86]]);
    const d = drainRate(level, [], 7 * 3600)!;
    expect(d.perHour).toBeCloseTo(1, 1);
    expect(d.spanH).toBe(4);
    expect(hoursLeft(86, d)).toBeCloseTo(86, 0);
  });

  test('charging flag cuts the segment; too short → null', () => {
    const level = pts([[0, 80], [0.25, 79], [0.5, 78]]);
    expect(drainRate(level, [], 1800)).toBeNull();
    const charging = [{ ts: 0, value: 1 }];
    expect(drainRate(pts([[0, 80], [1, 79], [2, 78]]), charging, 7200)).toBeNull();
  });
});

describe('R-R quality', () => {
  test('anchored to the strap HR of the same second (±25 %)', () => {
    const hr = [
      { ts: 10, bpm: 60 },
      { ts: 11, bpm: 60 },
    ];
    const rr = [
      { ts: 10, ms: 1000 }, // 60 bpm: kept
      { ts: 10, ms: 2000 }, // missed beat (30 bpm): dropped
      { ts: 11, ms: 420 }, // fragment (143 bpm): dropped
      { ts: 11, ms: 900 }, // 67 bpm: kept
      { ts: 30, ms: 1000 }, // no HR nearby: dropped
    ];
    expect(anchorRR(rr, hr).map((r) => [r.ms, !!r.gap])).toEqual([
      [1000, false],
      [900, true],
    ]);
    const live = anchorLive([684, 1400, 691], 97, 50);
    expect(live.beats).toEqual([
      { ts: 50, ms: 684 },
      { ts: 50, ms: 691, gap: true },
    ]);
    expect(live.endsDropped).toBe(false);
  });

  test('beats of one second keep their arrival order', () => {
    expect(withSeq([{ ts: 5, ms: 900 }, { ts: 5, ms: 700 }, { ts: 6, ms: 800 }])).toEqual([
      [5, 0, 900],
      [5, 1, 700],
      [6, 0, 800],
    ]);
  });
});

describe('stress monitor view', () => {
  const t0 = 1_796_000_000 - (1_796_000_000 % 300);
  const day = (vals: number[]) => ({ series: vals, avg: null, low: 0, medium: 0, high: 0, active: 0 });

  test('breakdown splits sleep from the rest and skips activity / missing buckets', () => {
    const s = day([0.5, 0.5, 1.5, 2.5, -2, -1, 2.2]);
    const b = breakdown(s, t0, [{ start: t0, end: t0 + 600 }]);
    expect(b.sleep).toEqual({ low: 10, medium: 0, high: 0 });
    expect(b.nonActivity).toEqual({ low: 0, medium: 5, high: 10 });
    expect(b.total).toEqual({ low: 10, medium: 5, high: 10 });
    expect(breakdown(s, t0, [], 900).total).toEqual({ low: 10, medium: 5, high: 0 });
  });

  test('summary: dominant level and longest high period', () => {
    const s = day([0.2, 2.1, 2.4, 0.3, 2.5, 2.6, 2.9, 0.1, 0.1, 0.1]);
    const r = summary(s, t0)!;
    expect(r.level).toBe('low');
    expect(r.pct).toBe(50);
    expect(r.longestHigh).toEqual({ start: t0 + 4 * 300, minutes: 15 });
  });

  test('curve spans two days and leaves gaps empty', () => {
    const y = day(Array(288).fill(1));
    y.series[287] = -1;
    const pts = curve([{ start: t0 - 86400, stress: y }, { start: t0, stress: day([2, 2]) }], t0 - 600, t0 + 600);
    expect(pts.map((p) => p.v)).toEqual([1, null, 2, 2]);
  });

  test('curve tells movement from missing data', () => {
    const pts = curve([{ start: t0, stress: day([1, -2, -1]) }], t0, t0 + 900);
    expect(pts).toEqual([{ ts: t0, v: 1 }, { ts: t0 + 300, v: null, moving: true }, { ts: t0 + 600, v: null }]);
  });

  describe('curve runs', () => {
    const pts = (vals: number[]) => curve([{ start: t0, stress: day(vals) }], t0, t0 + vals.length * 300);
    const shape = (vals: number[], workouts: { start: number; end: number }[] = []) =>
      curveRuns(pts(vals), workouts).map((r) => r.points.map((p) => Math.round(p.v * 100) / 100).join(','));

    test('movement and workouts are crossed: one continuous line', () => {
      expect(shape([1, -2, -2, -2, -2, -2, -2, 1])).toEqual(['1,1']);
      expect(shape([1, 2, 2, 1], [{ start: t0 + 300, end: t0 + 900 }])).toEqual(['1,1']);
    });

    test('a short hole in the data is crossed, a long one breaks the line', () => {
      expect(shape([1, -1, -1, 1])).toEqual(['1,1']);
      expect(shape([1, ...Array(25).fill(-1), 1])).toEqual(['1', '1']);
    });

    test('values are smoothed over neighbours and stay within 0–3', () => {
      const [r] = curveRuns(pts([0, 3, 0, 3, 3]), []);
      expect(r.points.map((p) => p.v)).toEqual([0.75, 1.5, 1.5, 2.25, 3]);
      expect(r.points.every((p) => p.v >= 0 && p.v <= 3)).toBe(true);
    });
  });

  test('change vs typical', () => {
    expect(change(107, 100)).toBe(7);
    expect(change(0, 60)).toBe(-100);
    expect(change(30, 0)).toBeNull();
  });
});

describe('strain view', () => {
  test('bands and insight', () => {
    expect(strainBand(14.2).name).toBe('intense');
    expect(strainBand(13.95).name).toBe('modéré');
    expect(strainBand(21).name).toBe('maximal');
    expect(strainInsight(14.2, null)).toBe(
      'Un effort compris entre 14,0 et 17,9 est considéré comme intense. Ton système cardiovasculaire a travaillé dur.',
    );
    expect(strainInsight(8, [10, 14])).toContain('en dessous de ton objectif du jour (10,0 à 14,0)');
  });
});

describe('sleep and recovery views', () => {
  test('levels', () => {
    expect(levelOf(74, THRESHOLDS.hours)).toBe('ok');
    expect(levelOf(0, THRESHOLDS.highStress, true)).toBe('optimal');
    expect(levelOf(89, THRESHOLDS.consistency)).toBe('ok');
    expect(levelOf(90, THRESHOLDS.consistency)).toBe('optimal');
  });

  test('high stress share in the night', () => {
    const series = [0.5, 2.5, -1, 1, 2.2, 0];
    expect(highStressShare([{ start: 0, series }], { start: 300, end: 1500 })).toBe(67);
    expect(highStressShare([{ start: 0, series }], { start: 2000, end: 3000 })).toBe(null);
  });

  test('insights', () => {
    expect(
      sleepInsight('ok', [
        { level: 'ok', better: 'plus d’heures de sommeil' },
        { level: 'low', better: 'une meilleure régularité du sommeil' },
      ]),
    ).toBe(
      "Ta performance de sommeil est suffisante, mais peut encore s'améliorer : une meilleure régularité du sommeil pourrait t'aider à atteindre un sommeil optimal.",
    );
    const vfc = (dev: Deviation | null) => ({ name: 'ta VFC', dev, good: 'up' as const });
    const fcr = (dev: Deviation | null) => ({ name: 'ta FCR', dev, good: 'down' as const });
    const resp = (dev: Deviation | null) => ({ name: 'ta fréquence respiratoire', dev, good: null });
    const perf = (dev: Deviation | null) => ({ name: 'ta performance de sommeil', dev, good: 'up' as const });
    expect(recoveryInsight([vfc(deviation(124, 100, 5)), fcr(deviation(49, 49, 1)), resp('usual'), perf(null)], 'green')).toBe(
      'Ta VFC est élevée tandis que ta FCR est dans sa plage habituelle, il en résulte une récupération plus élevée.',
    );
    // Breathing rate is not part of Recovery; a good night is not why it is low.
    expect(recoveryInsight([vfc('low'), fcr('high'), resp('low'), perf('high')], 'red')).toBe(
      'Ta FCR est élevée et ta VFC est basse, il en résulte une récupération plus basse, malgré ta performance de sommeil élevée.',
    );
    expect(recoveryInsight([vfc('usual'), fcr('low'), resp('low'), perf('low')], 'yellow')).toBe(
      'Ta FCR et ta performance de sommeil sont basses tandis que ta VFC est dans sa plage habituelle, il en résulte une récupération moyenne.',
    );
    expect(recoveryInsight([vfc('usual'), fcr('usual'), resp(null), perf('high')], 'red')).toBe(
      'Ta VFC et ta FCR sont dans leurs plages habituelles, il en résulte une récupération plus basse, malgré ta performance de sommeil élevée.',
    );
    expect(recoveryInsight([vfc(null), resp('low')], 'green')).toBe('Il en résulte une récupération plus élevée.');
  });
});

describe('sleep details', () => {
  test('need by source', () => {
    const profile = { sleepNeedHours: 7.5 } as Parameters<typeof sleepNeedParts>[0];
    expect(sleepNeedParts(profile, { strain: 14, sleepNeed: 480, sleepMinutes: 380 })).toEqual({ base: 450, learned: false, strain: 20, debt: 30, naps: 0 });
    expect(sleepNeedParts(profile, undefined)).toEqual({ base: 450, learned: false, strain: 0, debt: 0, naps: 0 });
  });

  test('usual range, asleep / awake spans, evening clock', () => {
    expect(typicalRange([1, 2])).toBe(null);
    expect(typicalRange([10, 20, 30, 40, 50])).toEqual([20, 40]);
    const spans = wakeSpans([
      { stage: 'light', start: 0, end: 60 },
      { stage: 'deep', start: 60, end: 120 },
      { stage: 'wake', start: 120, end: 150 },
      { stage: 'rem', start: 150, end: 200 },
    ]);
    expect(spans).toEqual([
      { awake: false, start: 0, end: 120 },
      { awake: true, start: 120, end: 150 },
      { awake: false, start: 150, end: 200 },
    ]);
    const at = (h: number, m = 0) => new Date(2026, 11, 9, h, m).getTime() / 1000;
    expect(eveningMinutes(at(23))).toBe(300);
    expect(eveningMinutes(at(7))).toBe(780);
  });
});

describe('trend view', () => {
  test('pages, points, averages, breakdown', () => {
    expect(periodRange('2026-12-09', 'W', 0)).toEqual({ from: '2026-12-03', to: '2026-12-09' });
    expect(periodRange('2026-12-09', 'M', 1)).toEqual({ from: '2026-10-11', to: '2026-11-09' });
    const r = periodRange('2026-12-09', '6M', 0);
    expect(r.from).toBe('2026-06-11');

    const values = new Map([
      ['2026-12-03', 40],
      ['2026-12-04', 80],
      ['2026-12-09', 90],
    ]);
    const week = periodRange('2026-12-09', 'W', 0);
    const pts = trendPoints(values, week, 'W');
    expect(pts).toHaveLength(7);
    expect(pts[0].value).toBe(40);
    expect(pts[2].value).toBe(null);
    expect(periodAverage(values, week)).toBe(70);
    expect(breakdownCounts(values, week, (v) => (v >= 67 ? 'green' : 'yellow'))).toEqual({ yellow: 1, green: 2 });

    const weeks = trendPoints(values, r, '6M');
    expect(weeks).toHaveLength(26);
    expect(weeks[25]).toEqual({ from: '2026-12-03', to: '2026-12-09', value: 70 });
    expect(rangeLabel({ from: '2026-08-31', to: '2026-09-29' })).toBe('31 août – 29 sept. 2026');
  });
});

describe('home view', () => {
  const profile = { sleepNeedHours: 7.5 } as Parameters<typeof tonight>[0];

  test('tonight: need counted back from the wake time, stretched by efficiency', () => {
    const t = tonight(profile, { strain: 14, sleepNeed: 480, sleepMinutes: 480 }, 7 * 60, 0.9, 15 * 60);
    expect(t.need).toBe(470); // 450 base + 20 strain, no debt
    expect(clockOf(t.bedtime)).toBe('22:18'); // 7:00 − 470 / 0.9 min
    expect(t.now).toBe(false);
    expect(tonight(profile, null, 7 * 60, 0.9, 23 * 60).now).toBe(true);
    expect(tonight(profile, null, 7 * 60, 0.9, 6 * 60).now).toBe(true);
    expect(tonight(profile, null, 7 * 60, 0.9, 8 * 60).now).toBe(false);
  });

  test('usual wake, last stress, outlook', () => {
    const at = (h: number, m = 0) => new Date(2026, 11, 9, h, m).getTime() / 1000;
    expect(usualWake([at(6), at(7)])).toBe(null);
    expect(usualWake([at(6), at(7), at(6, 30)])).toBe(390);
    const stress = { series: [0.5, 1.2, -1, -1], avg: 0.8, low: 0, medium: 0, high: 0, active: 0 };
    expect(lastStress(stress, 1000)).toEqual({ value: 1.2, ts: 1300 });
    expect(lastStress(null, 0)).toBe(null);
    const text = outlook({ recovery: 80, strain: 9, evening: true, tonight: null });
    expect(text).toContain('Recovery de 80 %');
    expect(text).toContain('sous ton objectif (14,0 à 18,0)');
  });
});

describe('activity and nap detection', () => {
  const hr = Array.from({ length: 30 * 60 }, (_, i) => ({ ts: i, bpm: 125 }));
  const still = hr.map((h) => ({ ts: h.ts, x: 0, y: 0, z: 1 }));
  const swinging = hr.map((h) => ({ ts: h.ts, x: h.ts % 2 ? 0.3 : -0.3, y: 0, z: 0.9 }));
  test('high HR with a still wrist (driving) is not an activity', () => {
    expect(detectWorkouts(hr, 55, 187, DEFAULT_PROFILE, still, 0)).toEqual([]);
  });
  test('high HR with a moving wrist for 30 min is one activity', () => {
    const w = detectWorkouts(hr, 55, 187, DEFAULT_PROFILE, swinging, 0);
    expect(w.length).toBe(1);
    expect(w[0].end - w[0].start).toBe(30 * 60);
  });
  test('under 15 min of effort is not an activity', () => {
    expect(detectWorkouts(hr.slice(0, 14 * 60), 55, 187, DEFAULT_PROFILE, swinging, 0)).toEqual([]);
  });
  test('a nap at an awake heart rate is dropped, a real one kept', () => {
    const s = (restingHr: number, isNap: boolean) => ({ start: restingHr, end: 0, isNap, restingHr, efficiency: 0.9 }) as unknown as SleepSession;
    const kept = plausibleSleeps([s(53, false), s(90, true), s(75, true), s(62, true)], 53);
    expect(kept.map((x) => x.restingHr)).toEqual([53, 62]);
    expect(plausibleSleeps([s(90, true)], null).length).toBe(1);
  });
  test('a nap mostly scored awake (still in front of a film) is dropped, unless the user made it', () => {
    const s = (efficiency: number, isNap: boolean, edited?: boolean) =>
      ({ start: efficiency, end: 0, isNap, restingHr: 60, efficiency, edited }) as unknown as SleepSession;
    const kept = plausibleSleeps([s(0.06, true), s(0.05, true), s(0.7, true), s(0.3, false), s(0.1, true, true)], 57);
    expect(kept.map((x) => x.efficiency)).toEqual([0.7, 0.3, 0.1]);
    expect(plausibleSleeps([s(0.06, true)], null)).toEqual([]);
  });
});

describe('awake stress reference and calories', () => {
  test('stress 0 is the awake resting HR: a calm evening at 90 bpm is not "high"', () => {
    // Sleeping floor 53, still and awake at ~88–92 most of the evening.
    const from = 0;
    const hr = Array.from({ length: 3 * 3600 }, (_, i) => ({ ts: i, bpm: 88 + (i % 5) }));
    const still = hr.map((h) => ({ ts: h.ts, x: 0, y: 0, z: 1 }));
    const ref = awakeRestingHr(hr, still, from, 3 * 3600, [], 53 + 0.5 * (191 - 53));
    expect(ref).toBe(90); // every 5-min mean of 88–92
    const day = stressDay({ from, to: 3 * 3600, hr, rr: [], gravity: still, restingHr: 53, stressRef: ref!, baselineHrv: null, maxHr: 191 });
    expect(day.high).toBe(0);
    const old = stressDay({ from, to: 3 * 3600, hr, rr: [], gravity: still, restingHr: 53, baselineHrv: null, maxHr: 191 });
    expect(old.high).toBeGreaterThan(0);
  });
  test('a high HR with a still wrist is billed at rest, not as exercise', () => {
    const hr = Array.from({ length: 3600 }, (_, i) => ({ ts: i, bpm: 115 }));
    const moving = calories(hr, DEFAULT_PROFILE, 53, 191, 3600);
    const still = calories(hr, DEFAULT_PROFILE, 53, 191, 3600, () => false);
    expect(still).toBeLessThan(moving / 2);
  });
});

describe('pauses inside a walk', () => {
  const day = 1_700_000_000 - (1_700_000_000 % 86400);
  const build = (stillHr: number) => {
    const hr: HRSample[] = [];
    const gravity: { ts: number; x: number; y: number; z: number }[] = [];
    for (let t = day; t < day + 3 * 3600; t++) {
      const m = Math.floor((t - day) / 60);
      const inBout = m >= 60 && m < 85;
      const still = !inBout || m % 6 === 5; // a still minute every 6 inside the bout (crossings)
      hr.push({ ts: t, bpm: !inBout ? 70 : still ? stillHr : 125 });
      gravity.push({ ts: t, x: still ? 0 : (t % 2) * 0.4, y: 0, z: 1 });
    }
    return detectWorkouts(hr, 53, 191, DEFAULT_PROFILE, gravity, 0);
  };
  // The HR no longer has to drop in the pauses (followsMovement is gone): the walk rule rejects a
  // drive minute by minute, and waiting at a crossing keeps the HR up.
  test('HR drops in the pauses → one bout', () => {
    expect(build(108)).toHaveLength(1);
  });
  test('HR stays up in the pauses → still one bout', () => {
    const w = build(122);
    expect(w).toHaveLength(1);
    expect([w[0].start, w[0].end]).toEqual([day + 60 * 60, day + 85 * 60]);
  });
});

describe('walk detection', () => {
  const t0 = 1_700_000_000 - (1_700_000_000 % 86400);
  /** Per-second |Δg| patterns (g), repeated: alternating sign, so each step is exactly the change. */
  const STILL = [0];
  const WALK = [0.25, 0.3, 0.4, 0.35, 0.2, 0.05]; // median ≈ .28, fast 83 %
  const DRIVE = [0.04, 0.05, 0.06, 0.08, 0.1, 0.11, 0.12, 0.13, 0.15, 0.2]; // moving wrist: median ≈ .1, fast 50 %
  const FIDGET = [0, 0.01, 0.01, 0.02, 0.03, 0.05, 0.06, 0.2, 0.25, 0.3]; // home, near p90: median .04, fast 30 %
  type Segment = { minutes: number; bpm: number; steps: number[] };
  const build = (...segments: Segment[]) => {
    const hr: HRSample[] = [];
    const gravity: { ts: number; x: number; y: number; z: number }[] = [];
    let t = t0;
    let x = 0;
    for (const { minutes, bpm, steps } of segments) {
      for (let i = 0; i < minutes * 60; i++, t++) {
        x += (t % 2 ? 1 : -1) * steps[i % steps.length];
        hr.push({ ts: t, bpm });
        gravity.push({ ts: t, x, y: 0, z: 1 });
      }
    }
    return { hr, gravity, workouts: detectWorkouts(hr, 53, 191, DEFAULT_PROFILE, gravity, 0) };
  };
  const rest = (minutes: number): Segment => ({ minutes, bpm: 70, steps: STILL });

  test('a 15-min walk is one 15-min bout', () => {
    const { workouts } = build(rest(20), { minutes: 15, bpm: 120, steps: WALK }, rest(20));
    expect(workouts).toHaveLength(1);
    expect([workouts[0].start, workouts[0].end]).toEqual([t0 + 20 * 60, t0 + 35 * 60]);
  });
  test('a 12-min walk (or a hot shower) is no activity, yet its walking minutes are billed as effort', () => {
    const { hr, gravity, workouts } = build(rest(20), { minutes: 12, bpm: 120, steps: WALK }, rest(20));
    expect(workouts).toEqual([]);
    const walking = walkingByMinute(gravity, t0, t0 + 52 * 60);
    const billed = calories(hr, DEFAULT_PROFILE, 53, 191, 52 * 60, walking);
    const atRest = calories(hr, DEFAULT_PROFILE, 53, 191, 52 * 60, () => false);
    expect(billed).toBeGreaterThan(atRest + 50);
  });
  test('a 30-min drive with a moving wrist and a high HR is no activity, nor exercise calories', () => {
    // Mean |Δg| ≈ .1 g: every minute passed the old "wrist moving" gate (> .06 g).
    const { gravity, workouts } = build({ minutes: 30, bpm: 120, steps: DRIVE });
    expect(workouts).toEqual([]);
    const walking = walkingByMinute(gravity, t0, t0 + 30 * 60);
    expect(gravity.some((g) => walking(g.ts))).toBe(false);
  });
  test('a drive then a walk: the bout covers the walk only', () => {
    const { workouts } = build({ minutes: 20, bpm: 120, steps: DRIVE }, { minutes: 16, bpm: 125, steps: WALK });
    expect(workouts).toHaveLength(1);
    expect([workouts[0].start, workouts[0].end]).toEqual([t0 + 20 * 60, t0 + 36 * 60]);
  });
  test('fidgeting at home with a raised HR is no activity', () => {
    expect(build({ minutes: 60, bpm: 115, steps: FIDGET }).workouts).toEqual([]);
  });
});

describe('stress buckets while fidgeting', () => {
  test('small couch movements are scored as stress, not blanked as activity', () => {
    const hr = Array.from({ length: 3600 }, (_, i) => ({ ts: i, bpm: 80 }));
    // Mean per-second change ≈ 0.08 g: above the workout motion bar, below real activity.
    const g = hr.map((h) => ({ ts: h.ts, x: (h.ts % 2) * 0.08, y: 0, z: 1 }));
    const day = stressDay({ from: 0, to: 3600, hr, rr: [], gravity: g, restingHr: 53, stressRef: 76, baselineHrv: null, maxHr: 191 });
    expect(day.active).toBe(0);
    expect(day.low).toBe(60);
  });
});

describe('WHOOP strain floor on detected activities', () => {
  test('a walk below an activity Strain of 8 is billed in the day but not listed', () => {
    const t0 = 1_796_857_200;
    const hr: HRSample[] = [];
    const gravity: GravitySample[] = [];
    for (let t = t0; t < t0 + 3600; t++) {
      const walking = t >= t0 + 600 && t < t0 + 600 + 20 * 60;
      hr.push({ ts: t, bpm: walking ? 118 : 70 });
      gravity.push({ ts: t, x: (t % 2) * (walking ? 0.4 : 0.05), y: 0, z: 1 });
    }
    const shape = detectWorkouts(hr, 55, 187, DEFAULT_PROFILE, gravity, 0);
    expect(shape).toHaveLength(1);
    expect(shape[0].strain).toBeLessThan(MIN_BOUT_STRAIN);
    expect(detectWorkouts(hr, 55, 187, DEFAULT_PROFILE, gravity)).toEqual([]);
  });
});

describe('night stress chart window', () => {
  const night = { start: 100_000, end: 130_000 };
  test('30 min either side of a past night', () => {
    expect(nightWindow(night, 200_000)).toEqual({ from: 98_200, to: 131_800 });
  });
  test('stops at the current time just after waking up', () => {
    expect(nightWindow(night, 130_780).to).toBe(130_780);
    expect(nightWindow(night, 129_000).to).toBe(130_000);
  });
});
