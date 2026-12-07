import { describe, it, expect, beforeEach, vi } from 'vitest';
import { installMemoryStorage } from './_helpers';
import { clearUsageData, cachedUsageDays } from '../../src/features/sleep/utils/usageSignal';
import { forceRefreshUsage, getCachedUsageDays } from '../../src/features/sleep/utils/usageStore';
import { computeCbtiPrescription } from '../../src/features/intervention/utils/cbtiEngine';
import { isRegenCoolingDown, markRegenDone } from '../../src/features/pet/utils/petMoments';
import { applyEyeCare, resetEyeCareDedupCache } from '../../src/features/eyecare/utils/eyeCare';
import { parseBackup, restoreFullBackup } from '../../src/shared/storage/backup';
import { getTravelProgress, processDailySleepScore, saveTravelState } from '../../src/features/pet/services/travelService';
import { DEFAULT_EYE_CARE, type SleepRecord, type UserProfile } from '../../src/shared/types/sleep';

const storage = installMemoryStorage();

function installUsagePlugin(queryDailyUsage: (...args: any[]) => Promise<any>) {
  (globalThis as any).window = {
    ...(globalThis as any).window,
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        UsageSignal: { queryDailyUsage },
      },
    },
  };
}

describe('Round 2 全项目审查回归单测', () => {
  beforeEach(() => {
    storage.clear();
    clearUsageData();
    delete (globalThis as any).window?.Capacitor;
  });

  it('clearUsageData 在 forceRefreshUsage 在途期间调用，过期响应不回写内存与磁盘缓存', async () => {
    let resolveDaily!: (v: any) => void;
    const queryDailyUsage = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveDaily = resolve;
        }),
    );
    installUsagePlugin(queryDailyUsage);

    const inflight = forceRefreshUsage(7, 'night');
    expect(queryDailyUsage).toHaveBeenCalledTimes(1);

    // 在途期间用户清除手机使用缓存
    clearUsageData();

    resolveDaily({
      days: [{ date: '2026-11-28', lastActive: '23:20', firstActive: '07:10', nightPickups: 1 }],
    });

    const out = await inflight;
    expect(out).toEqual([]);
    expect(getCachedUsageDays()).toEqual([]);
    expect(cachedUsageDays()).toEqual([]);
  });

  it('cbtiEngine 尊重 0 分钟入睡耗时与 0% 睡眠效率，不因 || 误替换成默认值', () => {
    const profile: UserProfile = {
      name: '测试',
      age: 28,
      targetBedtime: '23:00',
      targetWakeTime: '07:00',
      targetDurationHours: 8,
      smartAlarmEnabled: false,
      smartWakeWindowMinutes: 20,
      soundDetectionSensitivity: 'medium',
      brightnessLevel: 50,
      warmthFilter: false,
      alarms: [],
    };
    const mk = (id: string, date: string): SleepRecord => ({
      id,
      date,
      bedtime: '23:00',
      wakeTime: '07:00',
      durationMinutes: 480,
      deepSleepMinutes: 90,
      lightSleepMinutes: 300,
      remSleepMinutes: 90,
      awakeMinutes: 0,
      sleepScore: 85,
      sleepEfficiency: 0,
      latencyMinutes: 0,
      wakeCount: 0,
      wakingMood: 'refreshed',
      preSleepHabits: [],
      stages: [],
    });
    const res = computeCbtiPrescription(
      [mk('1', '2026-11-28'), mk('2', '2026-11-27'), mk('3', '2026-11-26')],
      profile,
    );
    expect(res.ready).toBe(true);
    expect(res.metrics.avgLatencyMin).toBe(0);
    expect(res.metrics.avgEfficiencyPct).toBe(0);
  });

  it('petMoments 的 isRegenCoolingDown / markRegenDone 使用传入的 now 时间并免疫时钟回拨', () => {
    const t0 = new Date('2026-11-28T10:00:00Z');
    const tBack = new Date('2026-11-28T09:50:00Z');
    const t5m = new Date('2026-11-28T10:05:00Z');
    const t11m = new Date('2026-11-28T10:11:00Z');
    expect(isRegenCoolingDown(t0)).toBe(false);
    expect(isRegenCoolingDown(new Date(1000))).toBe(false);
    markRegenDone(t0);
    expect(isRegenCoolingDown(tBack)).toBe(false);
    expect(isRegenCoolingDown(t5m)).toBe(true);
    expect(isRegenCoolingDown(t11m)).toBe(false);
  });

  it('eyeCare applyEyeCare(cfg, true) 取消已排队的旧节流定时器，且 syncSchedule 失败后允许重试', async () => {
    vi.useFakeTimers();
    try {
      resetEyeCareDedupCache();
      let failOnce = true;
      const eyeCareSyncSchedule = vi.fn(async () => {
        if (failOnce) {
          failOnce = false;
          throw new Error('transient');
        }
      });
      const eyeCareSaveParams = vi.fn(async () => ({ ok: true }));
      const eyeCareStart = vi.fn(async () => ({ ok: true }));
      const eyeCareStop = vi.fn(async () => ({ ok: true }));
      (globalThis as any).window = {
        ...(globalThis as any).window,
        Capacitor: {
          isNativePlatform: () => true,
          Plugins: {
            EyeCare: { eyeCareSyncSchedule, eyeCareSaveParams, eyeCareStart, eyeCareStop },
          },
        },
      };

      // 先跑一次强制生效建立 lastApplyAt，随后紧跟一次节流旧配置（会挂入 150ms 定时器）
      await applyEyeCare({ ...DEFAULT_EYE_CARE, enabled: true, warmStrength: 30 }, true);
      expect(eyeCareSyncSchedule).toHaveBeenCalledTimes(1);

      // 节流排入旧配置（enabled: false）
      void applyEyeCare({ ...DEFAULT_EYE_CARE, enabled: false, warmStrength: 30 }, false);
      // 150ms 内用户立刻强制开启高档位（必须清掉上面的 pendingApply）
      await applyEyeCare({ ...DEFAULT_EYE_CARE, enabled: true, warmStrength: 80 }, true);

      // 推进时间超过 150ms：旧节流回调绝不能反盖并误调 eyeCareStop
      await vi.advanceTimersByTimeAsync(300);
      expect(eyeCareStop).not.toHaveBeenCalled();

      // 首次 syncSchedule 失败后重置了 lastScheduleSig，再次应用会重试成功
      expect(eyeCareSyncSchedule).toHaveBeenCalledTimes(2);
    } finally {
      resetEyeCareDedupCache();
      vi.useRealTimers();
    }
  });

  it('backup 容忍缺失 moments 与数组伪造的 profile/travel/slices，不抛出 TypeError', () => {
    const raw = JSON.stringify({
      app: 'somnacare',
      schema: 3,
      exportedAt: '2026-12-01T00:00:00Z',
      records: [],
      profile: [],
      travel: [],
      slices: [],
    });
    const parsed = parseBackup(raw);
    expect(parsed.kind).toBe('full');
    if (parsed.kind !== 'full') throw new Error('expected full');
    const summary = restoreFullBackup(parsed.data);
    expect(summary.moments).toBe(0);
    expect(summary.profile).toBe(false);
    expect(summary.travel).toBe(false);
    expect(summary.slices).toEqual([]);
  });

  it('travelService 对 NaN 分数不污染能量池，重复 unlockedCardIds 不让进度超过 100%', () => {
    const res = processDailySleepScore(Number.NaN, '2026-12-01');
    expect(Number.isFinite(res.state.currentEnergy)).toBe(true);
    expect(res.state.currentEnergy).toBe(0);

    const dupIds = Array.from({ length: 40 }, () => 'tokyo');
    saveTravelState({
      currentEnergy: 0,
      targetEnergy: 200,
      totalTrips: 1,
      unlockedCardIds: dupIds,
      souvenirInventory: [],
      goldStars: {},
      countedScores: {},
      pendingArrival: null,
    });
    const prog = getTravelProgress();
    expect(prog.unlockedCount).toBeLessThanOrEqual(prog.totalCount);
    expect(prog.percentage).toBeLessThanOrEqual(100);
  });
});
