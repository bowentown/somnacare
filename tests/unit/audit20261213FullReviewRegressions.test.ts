import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MusicSourceConfig, MusicTrack } from '../../src/features/extensions/music/types';
import type { SleepRecord } from '../../src/shared/types/sleep';

const SLEEP_RECORDS_KEY = 'somnacare_sleep_records';
const SLEEP_CORRUPT_BACKUP_KEY = 'somnacare_sleep_records_backup_corrupted';
const MUSIC_KEY = 'somnacare_music_state_v1';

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

function makeSleepRecord(id: string, date: string): SleepRecord {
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

describe('2026-12-13 全面复审回归（D1、D2、M1–M4、N1、N2）', () => {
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

  it('D1: 睡眠记录空数组 / 全部无效 / 混合数据 / 正常数据在加载、导出、保存、重启下口径完全一致', async () => {
    const backupMod = await import('../../src/shared/storage/backup');
    const hydrateMod = await import('../../src/features/sleep/utils/recordsHydrate');
    const sleepStoreMod = await import('../../src/features/sleep/store/sleepStore');

    // 1) 非空且全部无效：导出不能标为 complete（必须 failed），加载进入只读，保存被拦截且原文 recoverable 完好
    const allInvalidRaw = JSON.stringify([{ id: 'a', date: 'broken', note: 'recoverable' }]);
    storage.setItem(SLEEP_RECORDS_KEY, allInvalidRaw);
    const expAllBad = backupMod.buildFullBackupWithReport();
    expect(expAllBad.status).toBe('failed');
    expect(expAllBad.backup).toBeNull();

    hydrateMod.resetRecordsHydrateCache();
    await sleepStoreMod.hydrateSleepStore();
    expect(sleepStoreMod.sleepStore.getState().loadFault?.kind).toBe('corrupted');
    expect(storage.getItem(SLEEP_CORRUPT_BACKUP_KEY)).toBe(allInvalidRaw);
    expect(sleepStoreMod.saveManualSleepRecord(makeSleepRecord('new-1', '2026-12-12'))).toBe(false);
    expect(storage.getItem(SLEEP_RECORDS_KEY)).toBe(allInvalidRaw);

    // 2) 混合有效与无效：导出标为 partial（有效条数=1），加载保留原文并进入 partial-invalid 只读；用户确认清理后才覆盖并恢复可写
    const validRec = makeSleepRecord('ok-1', '2026-12-11');
    const mixedRaw = JSON.stringify([validRec, { id: 'bad-row', date: 'not-a-date', note: 'recoverable-mixed' }]);
    storage.setItem(SLEEP_RECORDS_KEY, mixedRaw);
    const expMixed = backupMod.buildFullBackupWithReport();
    expect(expMixed.status).toBe('partial');
    expect(expMixed.backup?.records).toHaveLength(1);

    hydrateMod.resetRecordsHydrateCache();
    await sleepStoreMod.hydrateSleepStore();
    expect(sleepStoreMod.sleepStore.getState().records).toHaveLength(1);
    expect(sleepStoreMod.sleepStore.getState().loadFault?.kind).toBe('partial-invalid');
    expect(sleepStoreMod.sleepStore.getState().loadFault?.invalidCount).toBe(1);
    expect(storage.getItem(SLEEP_RECORDS_KEY)).toContain('recoverable-mixed');
    expect(storage.getItem(SLEEP_CORRUPT_BACKUP_KEY)).toContain('recoverable-mixed');
    // 未确认清理前，直接保存不得静默擦除原始异常行
    expect(sleepStoreMod.saveManualSleepRecord(makeSleepRecord('blocked-1', '2026-12-12'))).toBe(false);
    expect(storage.getItem(SLEEP_RECORDS_KEY)).toContain('recoverable-mixed');

    // 用户显式确认清理后，保留有效记录、移除异常行并恢复正常可写
    expect(await sleepStoreMod.confirmCleanInvalidSleepRecords()).toBe(true);
    expect(sleepStoreMod.sleepStore.getState().loadFault).toBeNull();
    expect(storage.getItem(SLEEP_CORRUPT_BACKUP_KEY)).toBeNull();
    expect(sleepStoreMod.saveManualSleepRecord(makeSleepRecord('after-clean', '2026-12-12'))).toBe(true);
    expect(sleepStoreMod.sleepStore.getState().records).toHaveLength(2);

    // 3) 合法空数组 []：正常加载、正常导出 complete、可正常新增
    storage.setItem(SLEEP_RECORDS_KEY, '[]');
    expect(backupMod.buildFullBackupWithReport().status).toBe('complete');
    hydrateMod.resetRecordsHydrateCache();
    await sleepStoreMod.hydrateSleepStore();
    expect(sleepStoreMod.sleepStore.getState().loadFault).toBeNull();
    expect(sleepStoreMod.saveManualSleepRecord(makeSleepRecord('fresh-1', '2026-12-13'))).toBe(true);
    expect(sleepStoreMod.sleepStore.getState().records).toHaveLength(1);
    expect(backupMod.buildFullBackupWithReport().status).toBe('complete');
  });

  it('D2: 部分备份随文件记录 omittedModules，恢复时跳过读取失败项并保留目标端数据，同时保留空数组与正常覆盖语义', async () => {
    const backupMod = await import('../../src/shared/storage/backup');

    // 1) 来源端：正常睡眠记录 + 朋友圈与聊天 JSON 损坏 → 产出 partial 备份且带 omittedModules
    storage.setItem(SLEEP_RECORDS_KEY, JSON.stringify([makeSleepRecord('s1', '2026-12-12')]));
    storage.setItem('somnacare_pet_moments', '{broken-moments');
    storage.setItem('somnacare_chat_history', '{broken-chat');

    const builtPartial = backupMod.buildFullBackupWithReport();
    expect(builtPartial.status).toBe('partial');
    expect(builtPartial.backup?.omittedModules).toEqual(expect.arrayContaining(['moments', 'chat']));

    const serializedPartial = JSON.stringify(builtPartial.backup);
    const parsedPartial = backupMod.parseBackup(serializedPartial);
    expect(parsedPartial.kind).toBe('full');
    if (parsedPartial.kind !== 'full') throw new Error('expected full');

    // 切换到目标端：目标端原本有 1 条朋友圈和 1 条聊天
    storage.clear();
    const targetMoment = [{ id: 'm-target', date: '2026-12-12', ts: 1, text: '目标端朋友圈' }];
    const targetChat = { sessions: [{ id: 'c-target', title: '目标端会话', updatedAt: 1, messages: [] }], activeId: 'c-target' };
    storage.setItem('somnacare_pet_moments', JSON.stringify(targetMoment));
    storage.setItem('somnacare_chat_history', JSON.stringify(targetChat));

    const partialRestore = backupMod.restoreFullBackup(parsedPartial.data);
    expect(partialRestore.preservedModules).toEqual(expect.arrayContaining(['桌宠朋友圈', 'AI 聊天记录']));
    expect(JSON.parse(storage.getItem('somnacare_pet_moments')!)).toEqual(targetMoment);
    expect(JSON.parse(storage.getItem('somnacare_chat_history')!)).toEqual(targetChat);

    // 2) 来源端键不存在（首次空库）：status='complete'，无 omittedModules
    storage.clear();
    storage.setItem(SLEEP_RECORDS_KEY, JSON.stringify([makeSleepRecord('s2', '2026-12-12')]));
    const builtMissing = backupMod.buildFullBackupWithReport();
    expect(builtMissing.status).toBe('complete');
    expect(builtMissing.backup?.omittedModules).toBeUndefined();

    // 3) 来源端明确为空数组 []：保留清空语义，恢复时可将目标端覆盖为 []
    storage.setItem('somnacare_pet_moments', '[]');
    storage.setItem('somnacare_chat_history', '[]');
    const builtEmpty = backupMod.buildFullBackupWithReport();
    expect(builtEmpty.status).toBe('complete');
    expect(builtEmpty.backup?.omittedModules).toBeUndefined();

    storage.setItem('somnacare_pet_moments', JSON.stringify(targetMoment));
    storage.setItem('somnacare_chat_history', JSON.stringify(targetChat));
    backupMod.restoreFullBackup(builtEmpty.backup!);
    expect(JSON.parse(storage.getItem('somnacare_pet_moments')!)).toEqual([]);
    expect(JSON.parse(storage.getItem('somnacare_chat_history')!)).toEqual([]);

    // 4) 来源端有正常内容：正常覆盖目标端
    const sourceMoment = [{ id: 'm-src', date: '2026-12-12', ts: 2, text: '来源端朋友圈' }];
    storage.setItem('somnacare_pet_moments', JSON.stringify(sourceMoment));
    const builtNormal = backupMod.buildFullBackupWithReport();
    storage.setItem('somnacare_pet_moments', JSON.stringify(targetMoment));
    backupMod.restoreFullBackup(builtNormal.backup!);
    expect(JSON.parse(storage.getItem('somnacare_pet_moments')!)).toEqual(sourceMoment);
  });

  it('M1: 混合收藏（1 条正常 + 1 条缺 ID 可修复行）修改音质、重启、导出后仍能找回原始行', async () => {
    const validTrack = makeTrack(1);
    const recoverableRaw = {
      rawId: 'rec_2',
      sourceId: 'sub_1',
      platform: 'custom',
      title: '可修复旧曲目',
      artist: '未知歌手',
      directUrl: 'https://secret.example.com/a.mp3?token=LEAK_ME',
    };
    storage.setItem(
      MUSIC_KEY,
      JSON.stringify({
        sources: [makeSubsonicSource()],
        activeSourceId: 'sub_1',
        favorites: [validTrack, recoverableRaw],
        recentTracks: [],
        quality: '320k',
        loopMode: 'list',
      }),
    );

    const storeMod = await import('../../src/features/extensions/music/musicStore');
    const backupMod = await import('../../src/shared/storage/backup');

    expect(storeMod.musicStore.getState().loadFault).toBeNull();
    expect(storeMod.musicStore.getState().favorites).toHaveLength(1);
    expect(storeMod.musicStore.getState().skippedInvalidFavoritesCount).toBe(1);

    // 切换音质至 flac：磁盘中可播放列表与待修复原文分字段保留，最近有效快照同样保全 1 条待修复行
    storeMod.setMusicQuality('flac');
    const afterQualityDisk = JSON.parse(storage.getItem(MUSIC_KEY)!);
    expect(afterQualityDisk.quality).toBe('flac');
    expect(afterQualityDisk.favorites).toHaveLength(1);
    expect(afterQualityDisk.unparsedFavorites).toHaveLength(1);
    expect(JSON.stringify(afterQualityDisk.unparsedFavorites)).toContain('可修复旧曲目');
    expect(storeMod.getLastValidMusicSnapshot()?.skippedRawFavorites).toHaveLength(1);

    // 导出备份：包含可修复旧曲目原文且脱敏不泄露 directUrl 令牌
    const exported = backupMod.buildFullBackupWithReport();
    const expMusicJson = JSON.stringify(exported.backup?.slices?.music_extension);
    expect(expMusicJson).toContain('可修复旧曲目');
    expect(expMusicJson).not.toContain('LEAK_ME');

    // 模拟冷重启：可修复原始行依然在磁盘与计数中保留
    vi.resetModules();
    const reloadedMod = await import('../../src/features/extensions/music/musicStore');
    expect(reloadedMod.musicStore.getState().favorites).toHaveLength(1);
    expect(reloadedMod.musicStore.getState().skippedInvalidFavoritesCount).toBe(1);
    expect(storage.getItem(MUSIC_KEY)).toContain('可修复旧曲目');

    // 用户显式确认清理后才移除异常行
    expect(reloadedMod.confirmCleanInvalidMusicItems()).toBe(true);
    expect(reloadedMod.musicStore.getState().skippedInvalidFavoritesCount).toBe(0);
    expect(JSON.parse(storage.getItem(MUSIC_KEY)!).favorites).toHaveLength(1);
  });

  it('M2: 本机故障只读态下，缺字段/空数组/全无效备份均不得解除保护或覆盖原盘，仅有效替代或显式确认清空可解除', async () => {
    const brokenRaw = JSON.stringify({
      sources: [makeSubsonicSource()],
      activeSourceId: 'sub_1',
      favorites: [
        { id: '', rawId: 'r1', sourceId: 'sub_1', platform: 'custom', title: '空 ID 收藏', artist: 'A' },
      ],
      recentTracks: [],
      quality: '320k',
      loopMode: 'list',
    });
    storage.setItem(MUSIC_KEY, brokenRaw);

    const storeMod = await import('../../src/features/extensions/music/musicStore');
    const backupMod = await import('../../src/shared/storage/backup');

    expect(storeMod.musicStore.getState().loadFault?.kind).toBe('corrupted');
    expect(storeMod.musicStore.getState().loadFault?.faultedFields).toEqual(['favorites']);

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

    // 分支 1：仅含 {"quality":"flac"}（缺失故障字段 favorites）→ 中止恢复，只读态与原盘不变
    expect(storeMod.previewMusicBackupImport({ quality: 'flac' }).abortedReason).toBe('missing-faulted-field');
    const rMissing = backupMod.restoreFullBackup(makeV3({ quality: 'flac' }));
    expect(rMissing.slices).not.toContain('music_extension');
    expect(rMissing.skippedSlices).toContain('music_extension');
    expect(storeMod.musicStore.getState().loadFault).not.toBeNull();
    expect(storage.getItem(MUSIC_KEY)).toBe(brokenRaw);

    // 分支 2：明确空数组 {"favorites":[]} → 未经显式确认清空时默认中止，保护原盘；显式 allowClearFaulted=true 才解除
    expect(storeMod.previewMusicBackupImport({ favorites: [] }).abortedReason).toBe('empty-backup-under-fault');
    const rEmpty = backupMod.restoreFullBackup(makeV3({ favorites: [] }));
    expect(rEmpty.slices).not.toContain('music_extension');
    expect(storeMod.musicStore.getState().loadFault).not.toBeNull();
    expect(storage.getItem(MUSIC_KEY)).toBe(brokenRaw);

    // 分支 3：全部无效 → 中止，原盘不变
    const rAllBad = backupMod.restoreFullBackup(makeV3({ favorites: [{ id: '', title: 'bad' }] }));
    expect(rAllBad.slices).not.toContain('music_extension');
    expect(storage.getItem(MUSIC_KEY)).toBe(brokenRaw);

    // 分支 4：有效替代列表 → 成功恢复、解除只读保护并保留原有音源
    const replacement = makeTrack(99);
    const rValid = backupMod.restoreFullBackup(makeV3({ favorites: [replacement] }));
    expect(rValid.slices).toContain('music_extension');
    expect(storeMod.musicStore.getState().loadFault).toBeNull();
    expect(storeMod.musicStore.getState().favorites.map((t) => t.id)).toEqual([replacement.id]);
    expect(storeMod.musicStore.getState().sources).toHaveLength(1);

    // 再次验证故障态下用户显式确认清空（allowClearFaulted: true）可解除保护
    storage.setItem(MUSIC_KEY, brokenRaw);
    storeMod.retryLoadMusicStore();
    expect(storeMod.musicStore.getState().loadFault).not.toBeNull();
    expect(storeMod.applyMusicBackupSlice({ favorites: [] }, { allowClearFaulted: true })).toBe(true);
    expect(storeMod.musicStore.getState().loadFault).toBeNull();
    expect(storeMod.musicStore.getState().favorites).toEqual([]);
  });

  it('M3 & M4: 2500 首超长歌单指定第 2200 首为下一首同步更新原生队列；未切歌返前台零假历史，真切 3 首精确可回退', async () => {
    const syncedPayloads: Array<{ ids: string[]; shuffleOrder: string[]; loopMode: string }> = [];
    const mockPlugin = {
      play: vi.fn(async () => ({ ok: true })),
      pause: vi.fn(async () => ({ ok: true })),
      resume: vi.fn(async () => ({ ok: true })),
      stop: vi.fn(async () => ({ ok: true })),
      getStatus: vi.fn(async () => ({
        status: 'playing',
        trackId: '',
        positionMs: 1000,
        durationMs: 180000,
        sleepTimerEndAt: 0,
      })),
      syncPlaybackQueue: vi.fn(async (opts: any) => {
        syncedPayloads.push({
          ids: opts.queue.map((t: any) => t.id),
          shuffleOrder: opts.shuffleOrder ?? [],
          loopMode: opts.loopMode,
        });
        return { ok: true, count: opts.queue.length };
      }),
      syncLxScript: vi.fn(async () => ({ ok: true })),
      setLyrics: vi.fn(async () => ({ ok: true })),
      listCachedTracks: vi.fn(async () => ({ items: [], totalBytes: 0 })),
      addListener: vi.fn(() => Promise.resolve({ remove: async () => {} })),
    };
    (globalThis as any).window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: { MusicPlayer: mockPlugin },
    };

    const storeMod = await import('../../src/features/extensions/music/musicStore');
    const ctrl = await import('../../src/features/extensions/music/musicController');

    expect(storeMod.addOrUpdateSource(makeSubsonicSource())).toBe(true);
    const tracks = Array.from({ length: 2500 }, (_, i) => makeTrack(i + 1));

    // M3（顺序模式）：2500 首播放 t1 并同步后，指定 t2200 为下一首 → 原生队列紧邻 t1 之后必须是 t2200
    storeMod.musicStore.setState({
      favorites: tracks,
      queue: tracks,
      currentTrack: tracks[0],
      loopMode: 'list',
    });
    await ctrl.syncNativePlaybackEngine(true);
    const beforeSync = syncedPayloads[syncedPayloads.length - 1];
    const t1IdxBefore = beforeSync.ids.indexOf(tracks[0].id);
    expect(beforeSync.ids[t1IdxBefore + 1]).toBe(tracks[1].id);

    ctrl.playNextInQueue(tracks[2199]);
    await ctrl.syncNativePlaybackEngine(false);
    const afterPlayNext = syncedPayloads[syncedPayloads.length - 1];
    const t1IdxAfter = afterPlayNext.ids.indexOf(tracks[0].id);
    expect(storeMod.musicStore.getState().queue[1].id).toBe(tracks[2199].id);
    expect(afterPlayNext.ids[t1IdxAfter + 1]).toBe(tracks[2199].id);

    // M4（随机模式）：2500 首从首曲 t1 开播，未切歌返前台时索引保持 0 且真实历史仍为 []
    ctrl.__resetMusicControllerCacheForTest();
    syncedPayloads.length = 0;
    storeMod.musicStore.setState({
      favorites: tracks,
      queue: tracks,
      currentTrack: tracks[0],
      loopMode: 'shuffle',
    });
    await ctrl.syncNativePlaybackEngine(true);
    const initialDeck = ctrl.__getShuffleOrderForTest();
    expect(initialDeck).toHaveLength(2500);
    expect(initialDeck[0]).toBe(tracks[0].id);

    const initialWin = syncedPayloads[syncedPayloads.length - 1];
    expect(initialWin.shuffleOrder).toHaveLength(2000);
    expect(initialWin.shuffleOrder[0]).toBe(tracks[0].id); // 首曲不前置 100 首未听曲目

    // 连续两次未切歌返前台：索引不变，历史保持空
    for (let i = 0; i < 2; i += 1) {
      mockPlugin.getStatus.mockResolvedValueOnce({
        status: 'playing',
        trackId: tracks[0].id,
        positionMs: 5000 + i * 1000,
        durationMs: 180000,
        sleepTimerEndAt: 0,
        shuffleOrder: initialWin.shuffleOrder,
      } as any);
      await ctrl.syncPlaybackStateFromNative();
      expect(ctrl.__getShuffleOrderForTest().indexOf(tracks[0].id)).toBe(0);
      expect(ctrl.__getShuffleHistoryForTest()).toEqual([]);
    }

    // 后台真实连续推进 3 首（initialDeck[0] -> [1] -> [2] -> [3]），返前台后历史恰好为前 3 首，按上一首逐首回退
    mockPlugin.getStatus.mockResolvedValueOnce({
      status: 'playing',
      trackId: initialDeck[3],
      positionMs: 9000,
      durationMs: 180000,
      sleepTimerEndAt: 0,
      shuffleOrder: initialWin.shuffleOrder,
    } as any);
    await ctrl.syncPlaybackStateFromNative();
    expect(storeMod.musicStore.getState().currentTrack?.id).toBe(initialDeck[3]);
    expect(ctrl.__getShuffleHistoryForTest()).toEqual([initialDeck[0], initialDeck[1], initialDeck[2]]);

    await ctrl.playPrevTrack();
    expect(storeMod.musicStore.getState().currentTrack?.id).toBe(initialDeck[2]);
    await ctrl.playPrevTrack();
    expect(storeMod.musicStore.getState().currentTrack?.id).toBe(initialDeck[1]);
    await ctrl.playPrevTrack();
    expect(storeMod.musicStore.getState().currentTrack?.id).toBe(initialDeck[0]);
  });

  it('N1 & N2: 晨间提醒在途关闭/撤销零幽灵排程；断记提醒并发双调合并为单条、途中关闭为 0、失败可重试', async () => {
    let resolvePerm!: (v: any) => void;
    let permDeferred = true;
    let scheduleShouldFail = false;
    let scheduleHold: Promise<void> | null = null;
    let releaseScheduleHold!: () => void;

    const scheduledList: any[] = [];
    const cancelledIds: number[] = [];

    const mockNotifPlugin = {
      checkPermissions: vi.fn(() => {
        if (permDeferred) {
          return new Promise((r) => {
            resolvePerm = r;
          });
        }
        return Promise.resolve({ display: 'granted' });
      }),
      requestPermissions: vi.fn(async () => ({ display: 'granted' })),
      createChannel: vi.fn(async () => {}),
      schedule: vi.fn(async ({ notifications }: { notifications: any[] }) => {
        if (scheduleShouldFail) throw new Error('schedule-temp-fail');
        if (scheduleHold) await scheduleHold;
        scheduledList.push(...notifications);
      }),
      cancel: vi.fn(async ({ notifications }: { notifications: Array<{ id: number }> }) => {
        for (const n of notifications) {
          cancelledIds.push(n.id);
          const idx = scheduledList.findIndex((item) => item.id === n.id);
          if (idx >= 0) scheduledList.splice(idx, 1);
        }
      }),
      getPending: vi.fn(async () => ({ notifications: [...scheduledList] })),
    };

    (globalThis as any).window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: { LocalNotifications: mockNotifPlugin },
    };

    const notifMod = await import('../../src/features/sleep/utils/careNotifications');
    const now = new Date(2026, 11, 13, 22, 0, 0, 0);

    // N1a: 权限检查挂起期间关闭开关并撤销全部晨间通知 → 权限返回后绝不排程也不写去重键
    storage.setItem('somnacare_notify_morning', '1');
    const morningP = notifMod.scheduleMorningConfirmNotify('2026-12-13', now);
    storage.setItem('somnacare_notify_morning', '0');
    await notifMod.cancelAllMorningConfirmNotifies();
    resolvePerm({ display: 'granted' });
    expect(await morningP).toBe(false);
    expect(mockNotifPlugin.schedule).not.toHaveBeenCalled();
    expect(scheduledList).toHaveLength(0);
    expect(storage.getItem('somnacare_morning_notified')).toBeNull();

    // N1b: 取消发生在原生 schedule 挂起期间 → 排程落回后立即补撤销且去重键保持为空
    storage.setItem('somnacare_notify_morning', '1');
    permDeferred = false;
    scheduleHold = new Promise<void>((r) => {
      releaseScheduleHold = r;
    });
    const inScheduleP = notifMod.scheduleMorningConfirmNotify('2026-12-14', now);
    await Promise.resolve();
    await Promise.resolve();
    notifMod.cancelMorningConfirmNotify('2026-12-14');
    releaseScheduleHold();
    scheduleHold = null;
    expect(await inScheduleP).toBe(false);
    expect(scheduledList).toHaveLength(0);
    expect(storage.getItem('somnacare_morning_notified')).toBeNull();

    // N2a: 满足断记条件的样本并发调用两次 syncRecallNotify → 共享在途任务，最终精准排程 1 条（不互相抵消成 0）
    const staleRec = makeSleepRecord('old-1', '2026-12-08');
    storage.setItem('somnacare_notify_recall', '1');
    mockNotifPlugin.schedule.mockClear();
    permDeferred = true;
    const p1 = notifMod.syncRecallNotify([staleRec], now);
    const p2 = notifMod.syncRecallNotify([staleRec], now);
    resolvePerm({ display: 'granted' });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe('scheduled');
    expect(r2).toBe('scheduled');
    expect(mockNotifPlugin.schedule).toHaveBeenCalledTimes(1);
    expect(storage.getItem('somnacare_recall_week')).toBe(notifMod.weekKeyOf(now));

    // N2b: 途中关闭召回开关 → 最终排程 0 条且周标记为空
    await notifMod.cancelRecallNotify();
    mockNotifPlugin.schedule.mockClear();
    permDeferred = true;
    const pCancelRace = notifMod.syncRecallNotify([staleRec], now);
    storage.setItem('somnacare_notify_recall', '0');
    await notifMod.cancelRecallNotify();
    resolvePerm({ display: 'granted' });
    expect(await pCancelRace).toBe('noop');
    expect(mockNotifPlugin.schedule).not.toHaveBeenCalled();
    expect(storage.getItem('somnacare_recall_week')).toBeNull();

    // N2c: 排程失败时不提前写周标记，后续重试可正常成功
    storage.setItem('somnacare_notify_recall', '1');
    permDeferred = false;
    scheduleShouldFail = true;
    expect(await notifMod.syncRecallNotify([staleRec], now)).toBe('noop');
    expect(storage.getItem('somnacare_recall_week')).toBeNull();

    scheduleShouldFail = false;
    expect(await notifMod.syncRecallNotify([staleRec], now)).toBe('scheduled');
    expect(mockNotifPlugin.schedule).toHaveBeenCalledTimes(2); // 1 次失败 + 1 次重试成功
    expect(storage.getItem('somnacare_recall_week')).toBe(notifMod.weekKeyOf(now));
  });
});
