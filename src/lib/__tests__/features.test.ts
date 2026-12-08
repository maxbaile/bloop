/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import { DEFAULT_ALARM, goodMomentToWake, nextWake } from '@/lib/alarm';
import { journalImpacts, type JournalAnswer } from '@/lib/analytics/journal';
import { ACTIVITY, NO_DATA, stressDay, stressLevel, stressValue } from '@/lib/analytics/stress';
import type { HRSample } from '@/lib/analytics/types';
import { setAlarmPayload } from '@/lib/protocol/commands';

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
});

describe('journal', () => {
  test('impact = mean recovery with − without, only with enough answers', () => {
    const days = Array.from({ length: 8 }, (_, i) => `2026-12-0${i + 1}`);
    const answers: JournalAnswer[] = days.map((day, i) => ({ day, key: 'alcohol', value: i < 4 ? 1 : 0 }));
    answers.push({ day: days[0], key: 'reading', value: 1 });
    const outcomes = days.map((day, i) => ({ day, recovery: i < 4 ? 40 : 70, sleepPerformance: 80 }));
    const imp = journalImpacts(answers, outcomes);
    const alcohol = imp.find((x) => x.key === 'alcohol')!;
    expect(alcohol.recovery).toBe(-30);
    expect(alcohol.sleep).toBe(0);
    expect(alcohol.yes).toBe(4);
    expect(imp.find((x) => x.key === 'reading')!.recovery).toBeNull();
  });
});

describe('smart alarm', () => {
  test('SET_ALARM_TIME is the 9-byte WHOOP 4.0 form', () => {
    expect(setAlarmPayload(0x01020304)).toEqual([1, 4, 3, 2, 1, 0, 0, 0, 0]);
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
