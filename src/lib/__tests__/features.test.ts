/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import { DEFAULT_ALARM, goodMomentToWake, nextWake } from '@/lib/alarm';
import { journalImpacts, type JournalAnswer } from '@/lib/analytics/journal';
import { ACTIVITY, NO_DATA, stressDay, stressLevel, stressValue } from '@/lib/analytics/stress';
import type { HRSample } from '@/lib/analytics/types';
import { activityMessage, bedtimeFor, bedtimeMessage, morningMessage } from '@/lib/notifications/messages';
import { setAlarmPayload } from '@/lib/protocol/commands';
import { anchorLive, anchorRR } from '@/lib/analytics/hrv';
import { detectSleep } from '@/lib/analytics/sleep';
import { breakdown, change, curve, summary } from '@/lib/analytics/stress-view';
import { strainBand, strainInsight } from '@/lib/analytics/strain-view';
import { zoneSeconds } from '@/lib/analytics/strain';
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

describe('notifications', () => {
  const base = {
    day: '2026-12-09', strain: 3, sleepNeed: 470, hrv: 61, restingHr: 52, calories: 900, avgHr: 70, maxHr: 120,
    zones: [0, 0, 0, 0, 0], baselineStatus: 'trusted' as const, nightsOfData: 10,
  };

  test('morning: recovery, sleep, HRV and strain target', () => {
    const m = morningMessage({ ...base, recovery: 74, sleepPerformance: 92, sleepMinutes: 432 });
    expect(m!.title).toBe('Recovery 74 % · verte');
    expect(m!.body).toContain('VFC 61 ms');
    expect(m!.body).toContain('objectif de Strain 14–18');
    expect(m!.url).toBe('/recovery');
  });

  test('morning while calibrating, and nothing without a night', () => {
    const m = morningMessage({ ...base, recovery: null, sleepPerformance: 88, sleepMinutes: 420, nightsOfData: 1 });
    expect(m!.body).toContain('dans 3 nuits');
    expect(morningMessage({ ...base, recovery: null, sleepPerformance: null, sleepMinutes: null })).toBeNull();
  });

  test('bedtime = wake − need − 15 min latency', () => {
    const wake = new Date(2026, 11, 9, 7, 0).getTime() / 1000;
    expect(new Date(bedtimeFor(wake, 480) * 1000)).toEqual(new Date(2026, 11, 8, 22, 45));
    expect(bedtimeMessage(wake, 480).body).toContain('22:45');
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
