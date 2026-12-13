import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MusicSourceConfig, MusicTrack } from '../../src/features/extensions/music/types';
import type { CustomAlarmSetting, SleepRecord } from '../../src/shared/types/sleep';

const SLEEP_RECORDS_KEY = 'somnacare_sleep_records';
const SLEEP_MIGRATED_KEY = 'somnacare_record_date_schema';
const MUSIC_KEY = 'somnacare_music_state_v1';
const MOMENTS_KEY = 'somnacare_pet_moments';
const CHAT_KEY = 'somnacare_chat_history';

class MemoryStorage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

function makeSleepRecord(
  id: string,
  date: string,
  overrides: Partial<SleepRecord> = {},
): SleepRecord {
  return {
    id,
    date,
    bedtime: '23:00',
    wakeTime: '07:00',
    durationMinutes: 480,
    deepSleepMinutes: 100,
    lightSleepMinutes: 280,
    remSleepMinutes: 100,
    awakeMinutes: 15,
    sleepScore: 88,
    sleepEfficiency: 92,
    latencyMinutes: 10,
    wakeCount: 1,
    wakingMood: 'refreshed',
    preSleepHabits: [],
    stages: [],
    dateSchema: 'night-v1',
    ...overrides,
  };
}

function makeSubsonicSource(id = 'sub_1'): MusicSourceConfig {
  return {
    id,
    kind: 'subsonic',
    name: 'Test Subsonic',
    enabled: true,
    addedAt: 1700000000000,
    serverUrl: 'https://music.example.com',
    username: 'u',
    password: 'p',
  };
}

function makeTrack(index: number, sourceId = 'sub_1'): MusicTrack {
  return {
    id: `${sourceId}:custom:t${index}`,
    rawId: `t${index}`,
    sourceId,
    sourceKind: 'subsonic',
    platform: 'custom',
    title: `Song ${index}`,
    artist: `Artist ${index}`,
  };
}

function makeAlarm(id: string, time: string, enabled = true, repeatDays: number[] = []): CustomAlarmSetting {
  return {
    id,
    time,
    label: `闹钟 ${time}`,
    enabled,
    repeatDays,
    tone: 'gentle_chime',
    vibrate: true,
    smartWakeEnabled: false,
    smartWakeWindowMinutes: 20,
  };
}

function createDeferred<T = void>() {
  let resolve!: (val: T) => void;
  let reject!: (err?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('2026-12-13 第二轮全面复审回归（R01–R10）', () => {
  let prevStorage: unknown;
  let storage: MemoryStorage;

  beforeEach(() => {
    vi.resetModules();
    vi.useRealTimers();
    prevStorage = (globalThis as any).localStorage;
    storage = new MemoryStorage();
    (globalThis as any).localStorage = storage;
    (globalThis as any).window = (globalThis as any).window || {};
    delete (globalThis as any).window.Capacitor;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 200 }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if ((globalThis as any).window) {
      delete (globalThis as any).window.Capacitor;
    }
    if (prevStorage === undefined) {
      delete (globalThis as any).localStorage;
    } else {
      (globalThis as any).localStorage = prevStorage;
    }
  });

  it('R01: 确认清空只读故障音乐库时，音乐键写盘失败必须整批回滚睡眠/聊天/朋友圈与内存状态', async () => {
    const beforeRecord = makeSleepRecord('before-rec', '2026-12-10');
    const beforeMoments = [{ id: 'm-before', date: '2026-12-10', ts: 1, text: 'before' }];
    const beforeChat = { sessions: [{ id: 'c-before', title: 'before', updatedAt: 1, messages: [] }], activeId: 'c-before' };
    const brokenMusicRaw = JSON.stringify({
      sources: [makeSubsonicSource()],
      activeSourceId: 'sub_1',
      favorites: [{ id: '', rawId: 'bad', sourceId: 'sub_1', platform: 'custom', title: '空ID', artist: 'A' }],
      recentTracks: [],
      quality: '320k',
      loopMode: 'list',
    });

    storage.setItem(SLEEP_RECORDS_KEY, JSON.stringify([beforeRecord]));
    storage.setItem(MOMENTS_KEY, JSON.stringify(beforeMoments));
    storage.setItem(CHAT_KEY, JSON.stringify(beforeChat));
    storage.setItem(MUSIC_KEY, brokenMusicRaw);

    const musicMod = await import('../../src/features/extensions/music/musicStore');
    const backupMod = await import('../../src/shared/storage/backup');

    expect(musicMod.musicStore.getState().loadFault?.kind).toBe('corrupted');

    // 模拟仅在写入音乐存储键时触发空间不足
    const origSetItem = storage.setItem.bind(storage);
    storage.setItem = (key: string, value: string) => {
      if (key === MUSIC_KEY) {
        const quotaErr = new Error('QuotaExceededError');
        quotaErr.name = 'QuotaExceededError';
        throw quotaErr;
      }
      origSetItem(key, value);
    };

    const incomingBackup = {
      app: 'somnacare' as const,
      schema: 3 as const,
      exportedAt: '2026-12-13T12:00:00.000Z',
      records: [makeSleepRecord('after-rec', '2026-12-12')],
      profile: null,
      travel: null,
      moments: [{ id: 'm-after', date: '2026-12-12', ts: 2, text: 'after' }],
      chat: { sessions: [{ id: 'c-after', title: 'after', updatedAt: 2, messages: [] }], activeId: 'c-after' },
      petPrefs: {},
      slices: { music_extension: { favorites: [] } },
    };

    expect(() =>
      backupMod.restoreFullBackup(incomingBackup, {
        sliceOptions: { music_extension: { allowClearFaulted: true } },
      }),
    ).toThrow(/QuotaExceededError/);

    // 所有已先写入的模块均已回滚到 before，音乐原文与只读保护态均完好
    expect(JSON.parse(storage.getItem(SLEEP_RECORDS_KEY)!).map((r: SleepRecord) => r.id)).toEqual(['before-rec']);
    expect(JSON.parse(storage.getItem(MOMENTS_KEY)!)).toEqual(beforeMoments);
    expect(JSON.parse(storage.getItem(CHAT_KEY)!)).toEqual(beforeChat);
    expect(storage.getItem(MUSIC_KEY)).toBe(brokenMusicRaw);
    expect(musicMod.musicStore.getState().loadFault?.kind).toBe('corrupted');
  });

  it('R02: 混合旧记录清理后立即完成夜归属日期迁移，直接重载 / 先补录再重载 / 写入次日主睡结果完全一致', async () => {
    const legacyWakeDateRecord: SleepRecord = {
      ...makeSleepRecord('legacy-1', '2026-12-12', { bedtime: '23:00', wakeTime: '07:00' }),
    };
    delete legacyWakeDateRecord.dateSchema;

    const setupMixedLegacy = async () => {
      vi.resetModules();
      storage.clear();
      storage.setItem(
        SLEEP_RECORDS_KEY,
        JSON.stringify([legacyWakeDateRecord, { id: 'bad', date: 'invalid-date' }]),
      );
      const hydrateMod = await import('../../src/features/sleep/utils/recordsHydrate');
      const sleepStoreMod = await import('../../src/features/sleep/store/sleepStore');
      hydrateMod.resetRecordsHydrateCache();
      await sleepStoreMod.hydrateSleepStore();
      expect(sleepStoreMod.sleepStore.getState().loadFault?.kind).toBe('partial-invalid');
      expect(await sleepStoreMod.confirmCleanInvalidSleepRecords()).toBe(true);
      expect(storage.getItem(SLEEP_MIGRATED_KEY)).toBe('night-v1');
      // 清理完毕当下，旧 23:00–07:00 记录已按就寝夜归属迁移为 2026-12-11
      expect(sleepStoreMod.sleepStore.getState().records.map((r) => `${r.id}:${r.date}`)).toEqual([
        'legacy-1:2026-12-11',
      ]);
      return { hydrateMod, sleepStoreMod };
    };

    // 路径 A：清理后直接重载
    {
      const { hydrateMod, sleepStoreMod } = await setupMixedLegacy();
      hydrateMod.resetRecordsHydrateCache();
      await sleepStoreMod.hydrateSleepStore();
      expect(sleepStoreMod.sleepStore.getState().records.map((r) => `${r.id}:${r.date}`)).toEqual([
        'legacy-1:2026-12-11',
      ]);
    }

    // 路径 B：清理后先补录 2026-12-13，再重载
    {
      const { hydrateMod, sleepStoreMod } = await setupMixedLegacy();
      expect(sleepStoreMod.saveManualSleepRecord(makeSleepRecord('new-13', '2026-12-13'))).toBe(true);
      hydrateMod.resetRecordsHydrateCache();
      await sleepStoreMod.hydrateSleepStore();
      expect(
        sleepStoreMod.sleepStore.getState().records.map((r) => `${r.id}:${r.date}`).sort(),
      ).toEqual(['legacy-1:2026-12-11', 'new-13:2026-12-13']);
    }

    // 路径 C：清理后保存 2026-12-12 的新主睡记录——不误覆盖原属于 2026-12-11 晚的旧记录
    {
      const { sleepStoreMod } = await setupMixedLegacy();
      expect(sleepStoreMod.saveManualSleepRecord(makeSleepRecord('new-12', '2026-12-12'))).toBe(true);
      expect(
        sleepStoreMod.sleepStore.getState().records.map((r) => `${r.id}:${r.date}`).sort(),
      ).toEqual(['legacy-1:2026-12-11', 'new-12:2026-12-12']);
    }
  });

  it('R03: 整库读取故障时分字段拦截空收藏/空音源覆盖；瞬时故障恢复后重载可显示真实收藏数量', async () => {
    const existingRaw = JSON.stringify({
      sources: [makeSubsonicSource()],
      activeSourceId: 'sub_1',
      favorites: [makeTrack(1)],
      recentTracks: [],
      quality: '320k',
      loopMode: 'list',
    });
    storage.setItem(MUSIC_KEY, existingRaw);

    // 仅在初始化加载音乐库时模拟一次读取异常，随后恢复正常读取
    const origGetItem = storage.getItem.bind(storage);
    let failOnce = true;
    storage.getItem = (key: string) => {
      if (key === MUSIC_KEY && failOnce) {
        failOnce = false;
        throw new Error('transient-read-error');
      }
      return origGetItem(key);
    };

    const musicMod = await import('../../src/features/extensions/music/musicStore');
    const backupMod = await import('../../src/shared/storage/backup');

    expect(musicMod.musicStore.getState().loadFault?.kind).toBe('read-error');
    expect(musicMod.musicStore.getState().loadFault?.faultedFields).toEqual(['all']);

    const makeV3 = (musicSlice: unknown) => ({
      app: 'somnacare' as const,
      schema: 3 as const,
      exportedAt: '2026-12-13T12:00:00.000Z',
      records: [],
      profile: null,
      travel: null,
      moments: [],
      chat: [],
      petPrefs: {},
      slices: { music_extension: musicSlice },
    });

    // 1) 仅收藏为空、音源有效 → 必须触发 empty-backup-under-fault 并保护原盘
    const pFavEmpty = musicMod.previewMusicBackupImport({ sources: [makeSubsonicSource('s2')], favorites: [] });
    expect(pFavEmpty.abortedReason).toBe('empty-backup-under-fault');
    expect(pFavEmpty.emptyFaultedFields).toEqual(['favorites']);
    const rFavEmpty = backupMod.restoreFullBackup(makeV3({ sources: [makeSubsonicSource('s2')], favorites: [] }));
    expect(rFavEmpty.skippedSlices).toContain('music_extension');
    expect(origGetItem(MUSIC_KEY)).toBe(existingRaw);

    // 2) 仅音源为空、收藏有效 → 同样必须触发 empty-backup-under-fault
    const pSrcEmpty = musicMod.previewMusicBackupImport({ sources: [], favorites: [makeTrack(2)] });
    expect(pSrcEmpty.abortedReason).toBe('empty-backup-under-fault');
    expect(pSrcEmpty.emptyFaultedFields).toEqual(['sources']);

    // 3) 两者均为空 → 标明双字段均为空
    const pBothEmpty = musicMod.previewMusicBackupImport({ sources: [], favorites: [] });
    expect(pBothEmpty.abortedReason).toBe('empty-backup-under-fault');
    expect(pBothEmpty.emptyFaultedFields).toEqual(['favorites', 'sources']);

    // 4) 缺失其一字段 → missing-faulted-field
    expect(musicMod.previewMusicBackupImport({ sources: [makeSubsonicSource('s2')] }).abortedReason).toBe(
      'missing-faulted-field',
    );
    expect(musicMod.previewMusicBackupImport({ favorites: [makeTrack(2)] }).abortedReason).toBe(
      'missing-faulted-field',
    );

    // 5) 两者均有效 → 可直接通过预检
    expect(
      musicMod.previewMusicBackupImport({ sources: [makeSubsonicSource('s2')], favorites: [makeTrack(2)] })
        .abortedReason,
    ).toBeNull();

    // 6) 读取已恢复：调用 retryLoadMusicStore() 后恢复真实数量（1 首收藏、1 个音源），解除只读
    expect(musicMod.retryLoadMusicStore()).toBe(true);
    expect(musicMod.musicStore.getState().loadFault).toBeNull();
    expect(musicMod.musicStore.getState().favorites).toHaveLength(1);
    expect(musicMod.previewMusicBackupImport({ sources: [makeSubsonicSource('s2')], favorites: [] }).currentFavorites).toBe(
      1,
    );
  });

  it('R04 & R10: 辅助通知失败不阻断原生响铃更新；最后闹钟取消失败如实上报且重试可清、独立贪睡不受影响', async () => {
    const alarmRingSchedule = vi.fn(async () => ({ ok: true }));
    const alarmRingCancel = vi.fn(async () => ({ ok: true }));
    const deleteChannel = vi.fn(async () => ({}));
    const createChannel = vi.fn(async () => ({}));
    const getPending = vi.fn(async () => ({ notifications: [] }));
    const cancel = vi.fn(async () => ({}));
    const schedule = vi.fn(async () => ({}));

    (globalThis as any).window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        SleepCore: { alarmRingSchedule, alarmRingCancel },
        LocalNotifications: { deleteChannel, createChannel, getPending, cancel, schedule },
      },
    };

    const schedMod = await import('../../src/features/sleep/utils/nativeAlarmScheduler');

    // 1) 初始同步 07:00 正常
    const initRes = await schedMod.syncAlarmsToNative([makeAlarm('a1', '07:00', true)]);
    expect(initRes.success).toBe(true);
    expect(initRes.ringStatus).toBe('synced');
    expect(initRes.bannerStatus).toBe('synced');

    // 2) R04：修改时间为 07:45，且辅助 LocalNotifications.schedule 抛错 → alarmRingSchedule 仍收到 07:45！
    alarmRingSchedule.mockClear();
    schedule.mockRejectedValueOnce(new Error('banner-schedule-failed'));
    const partialRes = await schedMod.syncAlarmsToNative([makeAlarm('a1', '07:45', true)]);
    expect(alarmRingSchedule).toHaveBeenCalledTimes(1);
    const sentAlarms = JSON.parse((alarmRingSchedule.mock.calls[0] as any)[0].alarmsJson);
    expect(sentAlarms[0].time).toBe('07:45');
    expect(partialRes.ringStatus).toBe('synced');
    expect(partialRes.bannerStatus).toBe('failed');
    expect(partialRes.success).toBe(false);
    expect(partialRes.nativeScheduledCount).toBe(1);

    // 3) 主响铃服务失败、辅助通知成功 → 明确报告 ringStatus: 'failed'
    alarmRingSchedule.mockRejectedValueOnce(new Error('ring-service-error'));
    const ringFailRes = await schedMod.syncAlarmsToNative([makeAlarm('a1', '08:00', true)]);
    expect(ringFailRes.ringStatus).toBe('failed');
    expect(ringFailRes.bannerStatus).toBe('synced');
    expect(ringFailRes.success).toBe(false);

    // 4) R10：关闭最后一个闹钟，alarmRingCancel 抛错一次 → success 必须为 false、ringStatus 为 failed，且透传 includeSnooze: false
    alarmRingCancel.mockRejectedValueOnce(new Error('cancel-failed'));
    const cancelFailRes = await schedMod.syncAlarmsToNative([makeAlarm('a1', '08:00', false)]);
    expect(alarmRingCancel).toHaveBeenLastCalledWith({ includeSnooze: false });
    expect(cancelFailRes.success).toBe(false);
    expect(cancelFailRes.ringStatus).toBe('failed');
    expect(cancelFailRes.bannerStatus).toBe('cleared');

    // 5) 重试关闭成功 → ringStatus: 'cleared', bannerStatus: 'cleared', success: true，仍不误杀贪睡
    const cancelRetryRes = await schedMod.syncAlarmsToNative([makeAlarm('a1', '08:00', false)]);
    expect(alarmRingCancel).toHaveBeenLastCalledWith({ includeSnooze: false });
    expect(cancelRetryRes.success).toBe(true);
    expect(cancelRetryRes.ringStatus).toBe('cleared');
    expect(cancelRetryRes.bannerStatus).toBe('cleared');
  });

  it('R05: 混合收藏（1 正常 + 1 待修复）连续两次完整导出→解析→恢复往返，正常行与待修复行计数保持稳定', async () => {
    const validTrack = makeTrack(1);
    const recoverableRow = {
      rawId: 'rec_r05',
      sourceId: 'sub_1',
      platform: 'custom',
      title: '往返保留曲目',
      artist: '旧版歌手',
    };
    storage.setItem(
      MUSIC_KEY,
      JSON.stringify({
        sources: [makeSubsonicSource()],
        activeSourceId: 'sub_1',
        favorites: [validTrack, recoverableRow],
        recentTracks: [],
        quality: '320k',
        loopMode: 'list',
      }),
    );

    const musicMod = await import('../../src/features/extensions/music/musicStore');
    const backupMod = await import('../../src/shared/storage/backup');

    expect(musicMod.musicStore.getState().favorites).toHaveLength(1);
    expect(musicMod.musicStore.getState().skippedInvalidFavoritesCount).toBe(1);

    for (let round = 1; round <= 2; round += 1) {
      const built = backupMod.buildFullBackupWithReport();
      expect(built.status).toBe('complete');
      const json = JSON.stringify(built.backup);
      expect(json).toContain('往返保留曲目');

      const parsed = backupMod.parseBackup(json);
      expect(parsed.kind).toBe('full');
      if (parsed.kind !== 'full') throw new Error('expected full');

      const preview = musicMod.previewMusicBackupImport(parsed.data.slices?.music_extension);
      expect(preview.abortedReason).toBeNull();
      expect(preview.validFavorites).toBe(1);
      expect(preview.invalidFavorites).toBe(1);

      const restored = backupMod.restoreFullBackup(parsed.data);
      expect(restored.slices).toContain('music_extension');
      expect(musicMod.musicStore.getState().favorites).toHaveLength(1);
      expect(musicMod.musicStore.getState().skippedInvalidFavoritesCount).toBe(1);
    }
  });

  it('R06: 删除最后一首正常收藏后重启不进入只读保护，可继续收藏新歌、导出原文或显式清理待修复行', async () => {
    const validTrack = makeTrack(1);
    const recoverableRow = {
      rawId: 'rec_r06',
      sourceId: 'sub_1',
      platform: 'custom',
      title: '缺ID残留曲目',
      artist: '未知',
    };
    storage.setItem(
      MUSIC_KEY,
      JSON.stringify({
        sources: [makeSubsonicSource()],
        activeSourceId: 'sub_1',
        favorites: [validTrack, recoverableRow],
        recentTracks: [],
        quality: '320k',
        loopMode: 'list',
      }),
    );

    const mod1 = await import('../../src/features/extensions/music/musicStore');
    expect(mod1.musicStore.getState().favorites).toHaveLength(1);
    expect(mod1.musicStore.getState().skippedInvalidFavoritesCount).toBe(1);

    // 1) 删除最后一首正常收藏
    expect(mod1.removeFavoriteTracksSafe([validTrack.id])).toEqual({ ok: true, removed: 1 });
    expect(mod1.musicStore.getState().favorites).toHaveLength(0);

    // 2) 模拟冷重启：必须保持可写（loadFault === null），待修复原文仍在
    vi.resetModules();
    const mod2 = await import('../../src/features/extensions/music/musicStore');
    expect(mod2.musicStore.getState().loadFault).toBeNull();
    expect(mod2.musicStore.getState().favorites).toHaveLength(0);
    expect(mod2.musicStore.getState().skippedInvalidFavoritesCount).toBe(1);
    expect(mod2.readRawMusicStateForRecovery()).toContain('缺ID残留曲目');

    // 3) 可继续收藏新歌
    expect(mod2.toggleFavoriteTrackSafe(makeTrack(2))).toEqual({ ok: true, added: true });
    expect(mod2.musicStore.getState().favorites.map((t) => t.id)).toEqual([makeTrack(2).id]);

    // 4) 可显式清理待修复条目
    expect(mod2.confirmCleanInvalidMusicItems()).toBe(true);
    expect(mod2.musicStore.getState().skippedInvalidFavoritesCount).toBe(0);
    expect(mod2.readRawMusicStateForRecovery()).not.toContain('缺ID残留曲目');

    // 5) 真正整库损坏进入只读保护时，支持读取原文后再由用户显式重置解除保护
    vi.resetModules();
    storage.setItem(MUSIC_KEY, '{corrupted-music-json');
    const mod3 = await import('../../src/features/extensions/music/musicStore');
    expect(mod3.musicStore.getState().loadFault?.kind).toBe('corrupted');
    expect(mod3.readRawMusicStateForRecovery()).toBe('{corrupted-music-json');
    expect(mod3.confirmResetFaultedMusicStore()).toBe(true);
    expect(mod3.musicStore.getState().loadFault).toBeNull();
    expect(mod3.toggleFavoriteTrackSafe(makeTrack(3))).toEqual({ ok: true, added: true });
  });

  it('R07: 2500 首随机队列后台切 3 首后，事件先到 / 查询先到 / 重复回执 / 未切歌四种时序按上一首均精确回退', async () => {
    const listenerBox: { fn: ((ev: { action: string; trackId?: string }) => void) | null } = { fn: null };
    const mockPlugin = {
      play: vi.fn(async () => ({ ok: true })),
      pause: vi.fn(async () => ({ ok: true })),
      resume: vi.fn(async () => ({ ok: true })),
      stop: vi.fn(async () => ({ ok: true })),
      seek: vi.fn(async () => ({ ok: true })),
      syncQueue: vi.fn(async () => ({ ok: true })),
      syncLxScript: vi.fn(async () => ({ ok: true })),
      setLyrics: vi.fn(async () => ({ ok: true })),
      setLyricOffset: vi.fn(async () => ({ ok: true })),
      setAutoCache: vi.fn(async () => ({ ok: true })),
      setSleepTimer: vi.fn(async () => ({ ok: true })),
      preloadNext: vi.fn(async () => ({ ok: true })),
      listCache: vi.fn(async () => ({ items: [], totalBytes: 0 })),
      getStatus: vi.fn(async () => ({
        status: 'playing',
        trackId: '',
        positionMs: 12000,
        durationMs: 200000,
        sleepTimerEndAt: 0,
        shuffleOrder: [] as string[],
      })),
      addListener: vi.fn(async (eventName: string, cb: any) => {
        if (eventName === 'musicAction') listenerBox.fn = cb;
        return { remove: vi.fn() };
      }),
    };
    (globalThis as any).window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: { MusicPlayer: mockPlugin },
    };

    const storeMod = await import('../../src/features/extensions/music/musicStore');
    const ctrlMod = await import('../../src/features/extensions/music/musicController');
    ctrlMod.__resetMusicControllerCacheForTest();

    const source = makeSubsonicSource();
    const queue = Array.from({ length: 2500 }, (_, i) => makeTrack(i + 1));
    const cachedMap: Record<string, number> = {};
    for (const t of queue) cachedMap[t.id] = 4096;

    const resetAtFirstTrack = async () => {
      ctrlMod.__resetMusicControllerCacheForTest();
      storeMod.musicStore.setState({
        sources: [source],
        activeSourceId: source.id,
        favorites: queue,
        queue,
        loopMode: 'shuffle',
        currentTrack: null,
        status: 'idle',
        cachedMap,
      });
      await ctrlMod.playTrack(queue[0], queue, { freshShuffleDeck: true });
      await ctrlMod.__flushMusicControllerTasksForTest({ cancelLyrics: true });
      const deck = ctrlMod.__getShuffleOrderForTest();
      expect(deck).toHaveLength(2500);
      return deck;
    };

    // 情况 1：trackChanged(deck[3]) 先于 getStatus 到达（复现 R07 原场景）
    {
      const deck = await resetAtFirstTrack();
      const windowOrder = deck.slice(0, 2000);
      mockPlugin.getStatus.mockResolvedValueOnce({
        status: 'playing',
        trackId: deck[3],
        positionMs: 15000,
        durationMs: 200000,
        sleepTimerEndAt: 0,
        shuffleOrder: windowOrder,
      });
      listenerBox.fn?.({ action: 'trackChanged', trackId: deck[3] });
      // 重复到达同一 trackChanged 也必须幂等
      listenerBox.fn?.({ action: 'trackChanged', trackId: deck[3] });
      await ctrlMod.syncPlaybackStateFromNative();
      // 重复查询也必须幂等
      mockPlugin.getStatus.mockResolvedValueOnce({
        status: 'playing',
        trackId: deck[3],
        positionMs: 16000,
        durationMs: 200000,
        sleepTimerEndAt: 0,
        shuffleOrder: windowOrder,
      });
      await ctrlMod.syncPlaybackStateFromNative();

      expect(ctrlMod.__getShuffleHistoryForTest()).toEqual([deck[0], deck[1], deck[2]]);
      await ctrlMod.playPrevTrack();
      expect(storeMod.musicStore.getState().currentTrack?.id).toBe(deck[2]);
      await ctrlMod.playPrevTrack();
      expect(storeMod.musicStore.getState().currentTrack?.id).toBe(deck[1]);
      await ctrlMod.playPrevTrack();
      expect(storeMod.musicStore.getState().currentTrack?.id).toBe(deck[0]);
    }

    // 情况 2：getStatus 先到达，随后迟到重复 trackChanged(deck[3])
    {
      const deck = await resetAtFirstTrack();
      mockPlugin.getStatus.mockResolvedValueOnce({
        status: 'playing',
        trackId: deck[3],
        positionMs: 15000,
        durationMs: 200000,
        sleepTimerEndAt: 0,
        shuffleOrder: deck.slice(0, 2000),
      });
      await ctrlMod.syncPlaybackStateFromNative();
      listenerBox.fn?.({ action: 'trackChanged', trackId: deck[3] });
      expect(ctrlMod.__getShuffleHistoryForTest()).toEqual([deck[0], deck[1], deck[2]]);
      await ctrlMod.playPrevTrack();
      expect(storeMod.musicStore.getState().currentTrack?.id).toBe(deck[2]);
    }

    // 情况 3：未发生切歌（仍在 deck[0]）→ 零假历史
    {
      const deck = await resetAtFirstTrack();
      const shiftedWindow = [...deck.slice(2400, 2500), ...deck.slice(0, 1900)];
      mockPlugin.getStatus.mockResolvedValueOnce({
        status: 'playing',
        trackId: deck[0],
        positionMs: 15000,
        durationMs: 200000,
        sleepTimerEndAt: 0,
        shuffleOrder: shiftedWindow,
      });
      await ctrlMod.syncPlaybackStateFromNative();
      expect(ctrlMod.__getShuffleHistoryForTest()).toEqual([]);
    }

    // 情况 4：getStatus 在途期间原生先补发 trackChanged(deck[3])，且后台发生跨轮重洗 → getStatus 抵达后按原生序权威校准
    {
      const deck = await resetAtFirstTrack();
      const reshuffledRound = [deck[10], deck[11], deck[3], ...deck.slice(12, 2009)];
      const statusGate = createDeferred<{
        status: string;
        trackId: string;
        positionMs: number;
        durationMs: number;
        sleepTimerEndAt: number;
        shuffleOrder: string[];
      }>();
      mockPlugin.getStatus.mockImplementationOnce(() => statusGate.promise);
      const syncPromise = ctrlMod.syncPlaybackStateFromNative();
      listenerBox.fn?.({ action: 'trackChanged', trackId: deck[3] });
      statusGate.resolve({
        status: 'playing',
        trackId: deck[3],
        positionMs: 17000,
        durationMs: 200000,
        sleepTimerEndAt: 0,
        shuffleOrder: reshuffledRound,
      });
      await syncPromise;
      expect(ctrlMod.__getShuffleHistoryForTest()).toEqual([deck[0], deck[10], deck[11]]);
      await ctrlMod.playPrevTrack();
      expect(storeMod.musicStore.getState().currentTrack?.id).toBe(deck[11]);
      await ctrlMod.playPrevTrack();
      expect(storeMod.musicStore.getState().currentTrack?.id).toBe(deck[10]);
      await ctrlMod.playPrevTrack();
      expect(storeMod.musicStore.getState().currentTrack?.id).toBe(deck[0]);
    }
  });

  it('R08: 晨间与断记提醒关闭后立即重开，迟到的旧排程回执不得撤销新通知或抹除去重键；最终关闭则清零', async () => {
    const pending = new Map<number, any>();
    const scheduleGates: Array<ReturnType<typeof createDeferred<void>>> = [];

    const mockLocalNotif = {
      checkPermissions: vi.fn(async () => ({ display: 'granted' })),
      requestPermissions: vi.fn(async () => ({ display: 'granted' })),
      createChannel: vi.fn(async () => ({})),
      getPending: vi.fn(async () => ({ notifications: Array.from(pending.values()) })),
      schedule: vi.fn(async ({ notifications }: { notifications: any[] }) => {
        const gate = scheduleGates.shift();
        for (const n of notifications) pending.set(n.id, n);
        if (gate) await gate.promise;
        return {};
      }),
      cancel: vi.fn(async ({ notifications }: { notifications: Array<{ id: number }> }) => {
        for (const n of notifications) pending.delete(n.id);
        return {};
      }),
    };
    (globalThis as any).window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: { LocalNotifications: mockLocalNotif },
    };

    const careMod = await import('../../src/features/sleep/utils/careNotifications');

    // A) 晨间确认提醒：排程 #1 延迟在途 → 关开关撤销 → 立即开开关并排程 #2 成功 → 排程 #1 晚到结算
    storage.setItem('somnacare_bedtime_start', String(Date.now()));
    storage.setItem('somnacare_notify_morning', '1');
    const morningGate1 = createDeferred<void>();
    scheduleGates.push(morningGate1);

    const morningP1 = careMod.scheduleMorningConfirmNotify('2026-12-13', new Date(2026, 11, 13, 23, 0), true);
    await vi.waitFor(() => expect(mockLocalNotif.schedule).toHaveBeenCalledTimes(1));

    // 关闭并撤销
    storage.setItem('somnacare_notify_morning', '0');
    await careMod.cancelAllMorningConfirmNotifies();
    expect(pending.size).toBe(0);

    // 立即重新开启并成功排程 #2
    storage.setItem('somnacare_notify_morning', '1');
    const morningOk2 = await careMod.scheduleMorningConfirmNotify('2026-12-13', new Date(2026, 11, 13, 23, 1), true);
    expect(morningOk2).toBe(true);
    expect(pending.size).toBe(1);
    expect(storage.getItem('somnacare_morning_notified')).toBe('2026-12-13');

    // 旧排程 #1 迟到返回：严禁撤掉新通知或删除去重键
    morningGate1.resolve();
    expect(await morningP1).toBe(false);
    expect(pending.size).toBe(1);
    expect(storage.getItem('somnacare_morning_notified')).toBe('2026-12-13');

    // 对照：若最后一步保持关闭，旧排程返回必须清零
    await careMod.cancelAllMorningConfirmNotifies();
    const morningGateOff = createDeferred<void>();
    scheduleGates.push(morningGateOff);
    const morningPOff = careMod.scheduleMorningConfirmNotify('2026-12-13', new Date(2026, 11, 13, 23, 2), true);
    await vi.waitFor(() => expect(pending.size).toBe(1));
    storage.setItem('somnacare_notify_morning', '0');
    await careMod.cancelAllMorningConfirmNotifies();
    morningGateOff.resolve();
    await morningPOff;
    expect(pending.size).toBe(0);
    expect(storage.getItem('somnacare_morning_notified')).toBeNull();

    // B) 断记召回提醒：同样验证「关闭后重开」保留 1 条且去重键完好、「最终关闭」归零
    pending.clear();
    const oldRecords = [makeSleepRecord('old-1', '2026-12-08')];
    const now = new Date(2026, 11, 13, 10, 0);
    storage.setItem('somnacare_notify_recall', '1');

    const recallGate1 = createDeferred<void>();
    scheduleGates.push(recallGate1);
    const recallP1 = careMod.syncRecallNotify(oldRecords, now, true);
    await vi.waitFor(() => expect(pending.size).toBe(1));

    storage.setItem('somnacare_notify_recall', '0');
    await careMod.cancelRecallNotify();
    expect(pending.size).toBe(0);

    storage.setItem('somnacare_notify_recall', '1');
    const recallRes2 = await careMod.syncRecallNotify(oldRecords, now, true);
    expect(recallRes2).toBe('scheduled');
    expect(pending.size).toBe(1);
    const expectedWeek = careMod.weekKeyOf(now);
    expect(storage.getItem('somnacare_recall_week')).toBe(expectedWeek);

    recallGate1.resolve();
    expect(await recallP1).toBe('noop');
    expect(pending.size).toBe(1);
    expect(storage.getItem('somnacare_recall_week')).toBe(expectedWeek);

    // 最终关闭场景
    await careMod.cancelRecallNotify();
    const recallGateOff = createDeferred<void>();
    scheduleGates.push(recallGateOff);
    const recallPOff = careMod.syncRecallNotify(oldRecords, now, true);
    await vi.waitFor(() => expect(pending.size).toBe(1));
    storage.setItem('somnacare_notify_recall', '0');
    await careMod.cancelRecallNotify();
    recallGateOff.resolve();
    await recallPOff;
    expect(pending.size).toBe(0);
    expect(storage.getItem('somnacare_recall_week')).toBeNull();
  });

  it('R09: 睡眠混合记录导出部分备份时提供精确过滤计数，且不将睡眠记录误列为缺失模块', async () => {
    const valid = makeSleepRecord('ok-r09', '2026-12-12');
    storage.setItem(SLEEP_RECORDS_KEY, JSON.stringify([valid, { id: 'bad-r09', date: 'broken-date' }]));

    const backupMod = await import('../../src/shared/storage/backup');
    const built = backupMod.buildFullBackupWithReport();

    expect(built.status).toBe('partial');
    expect(built.recordsSummary).toEqual({
      rawCount: 2,
      validCount: 1,
      skippedInvalidCount: 1,
    });
    // 睡眠有效记录已导出，绝不能出现在 omittedModules 或 omittedModuleLabels 中
    expect(built.omittedModuleLabels).toEqual([]);
    expect(built.backup?.omittedModules).toBeUndefined();
    expect(built.backup?.records).toHaveLength(1);
    expect(built.backup?.recordsExportSummary).toEqual({
      rawCount: 2,
      validCount: 1,
      skippedInvalidCount: 1,
    });

    // 序列化往返后过滤计数仍完好供恢复阶段提示
    const parsed = backupMod.parseBackup(JSON.stringify(built.backup));
    expect(parsed.kind).toBe('full');
    if (parsed.kind !== 'full') throw new Error('expected full');
    expect(parsed.data.recordsExportSummary).toEqual({
      rawCount: 2,
      validCount: 1,
      skippedInvalidCount: 1,
    });
  });
});
