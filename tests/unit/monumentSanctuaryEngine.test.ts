import { describe, expect, it } from 'vitest';
import type { SleepRecord } from '../../src/shared/types/sleep';
import {
  buildSanctuarySlots,
  computeMoonPhase,
  computePedestalHeight,
  formatShortDateWithWeekday,
  formatShortDuration,
  minToClockRad,
  SANCTUARY_PALETTES,
  shortestAngleDelta,
  slotIndicesForCount,
} from '../../src/features/trends/monumentSanctuaryEngine';

const mkRecord = (
  date: string,
  bedtime: string,
  wakeTime: string,
  sleepScore: number,
  durationMinutes = 460,
): SleepRecord => ({
  id: `r-${date}`,
  date,
  bedtime,
  wakeTime,
  durationMinutes,
  deepSleepMinutes: 96,
  lightSleepMinutes: 260,
  remSleepMinutes: 94,
  awakeMinutes: 10,
  sleepScore,
  sleepEfficiency: 92,
  latencyMinutes: 12,
  wakeCount: 1,
  wakingMood: 'refreshed',
  preSleepHabits: [],
});

describe('monumentSanctuaryEngine', () => {
  it('四套内置主题均有完整水宫色境映射', () => {
    for (const mode of ['midnight', 'pure_dark', 'warm_amber', 'serene_blue'] as const) {
      expect(SANCTUARY_PALETTES[mode]).toBeDefined();
      expect(SANCTUARY_PALETTES[mode].skyTop).toMatch(/^#[0-9a-f]{6}$/i);
      expect(SANCTUARY_PALETTES[mode].waterfall).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('1~7 晚月台分配严格左至右递增且 1 晚居中主殿之巅', () => {
    expect(slotIndicesForCount(0)).toEqual([]);
    expect(slotIndicesForCount(1)).toEqual([3]);
    for (let n = 1; n <= 7; n += 1) {
      const idxs = slotIndicesForCount(n);
      expect(idxs).toHaveLength(n);
      for (let i = 1; i < idxs.length; i += 1) {
        expect(idxs[i]).toBeGreaterThan(idxs[i - 1]);
      }
    }
  });

  it('月相盈亏与机关月台高度随得分与时长单调递增', () => {
    expect(computeMoonPhase(100)).toBeGreaterThan(computeMoonPhase(86));
    expect(computeMoonPhase(86)).toBeGreaterThan(computeMoonPhase(62));
    expect(computeMoonPhase(100)).toBeLessThanOrEqual(1);
    expect(computeMoonPhase(50)).toBeGreaterThan(0.1);

    expect(computePedestalHeight(96, 480)).toBeGreaterThan(computePedestalHeight(78, 420));
    expect(computePedestalHeight(78, 420)).toBeGreaterThan(computePedestalHeight(61, 340));
  });

  it('跨午夜双指针角度差走最短路径（23:35 → 00:25 为顺时针小幅扫动）', () => {
    const bedA = minToClockRad('23:35');
    const bedB = minToClockRad('00:25');
    const delta = shortestAngleDelta(bedA, bedB);
    const expected = (50 / 1440) * Math.PI * 2;
    expect(delta).toBeCloseTo(expected, 5);
  });

  it('buildSanctuarySlots 正确识别晚睡偏离与 90+ 尖塔资格', () => {
    const records = [
      mkRecord('2026-11-28', '23:25', '07:25', 94, 470),
      mkRecord('2026-11-29', '00:45', '07:35', 74, 395),
    ];
    const { slots, targetBedRad, targetWakeRad } = buildSanctuarySlots(records, '23:30', '07:30');
    expect(slots).toHaveLength(2);
    expect(slots[0].offTarget).toBe(false);
    expect(slots[0].hasSpire).toBe(true);
    expect(slots[1].offTarget).toBe(true);
    expect(slots[1].hasSpire).toBe(false);
    expect(targetBedRad).not.toBeNull();
    expect(targetWakeRad).not.toBeNull();
  });

  it('时长与日期星期格式化简洁准确', () => {
    expect(formatShortDuration(480)).toBe('8h');
    expect(formatShortDuration(468)).toBe('7h 48m');
    expect(formatShortDateWithWeekday('2026-11-30')).toBe('11/30 周一');
  });
});
