import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMemoryStorage } from './_helpers';
import { BACKUP_SCHEMA, buildFullBackup, restoreFullBackup, type FullBackup } from '../../src/shared/storage/backup';
import { registerBackupSlice, unregisterBackupSlice } from '../../src/shared/storage/registry';
import {
  deleteSleepRecord,
  hydrateSleepStore,
  replaceSleepRecords,
  saveActiveSleepRecord,
  sleepStore,
  switchChronotypeAtomic,
  undoDeleteSleepRecord,
} from '../../src/features/sleep/store/sleepStore';
import { loadAndMigrateRecords, resetRecordsHydrateForTest } from '../../src/features/sleep/utils/recordsHydrate';
import { MIGRATION_KEY } from '../../src/features/sleep/utils/recordDateMigration';
import { SCORE_SCHEMA_KEY } from '../../src/features/sleep/utils/scoreMigration';
import { loadTravelState, saveTravelState } from '../../src/features/pet/services/travelService';
import { profileStore, reloadProfileStore, updateProfile } from '../../src/shared/store/profileStore';
import { uiStore } from '../../src/shared/store/uiStore';
import {
  addOrUpdateSource,
  DEFAULT_DESKTOP_LYRIC_CONFIG,
  MUSIC_STORAGE_KEY,
  musicStore,
  toggleFavoriteTrack,
} from '../../src/features/extensions/music/musicStore';
import type { SleepRecord } from '../../src/shared/types/sleep';

function mkRecord(id: string, date: string, extra: Partial<SleepRecord> = {}): SleepRecord {
  return {
    id,
    date,
    bedtime: '23:00',
    wakeTime: '07:00',
    durationMinutes: 468,
    deepSleepMinutes: 100,
    lightSleepMinutes: 270,
    remSleepMinutes: 98,
    awakeMinutes: 12,
    sleepScore: 90,
    sleepEfficiency: 97,
    latencyMinutes: 12,
    wakeCount: 0,
    wakingMood: 'refreshed',
    preSleepHabits: [],
    stages: [],
    ...extra,
  };
}

describe('系统审查故障注入回归（F01–F04）', () => {
  beforeEach(() => {
    installMemoryStorage();
    resetRecordsHydrateForTest();
    uiStore.setState({ toastMessage: null });
    sleepStore.setState({ records: [], hydrated: true, undoDeleted: null, pondCelebrateCount: 0 });
    musicStore.setState({
      sources: [],
      activeSourceId: null,
      favorites: [],
      recentTracks: [],
      queue: [],
      currentTrack: null,
      status: 'idle',
      positionMs: 0,
      durationMs: 0,
      quality: '320k',
      loopMode: 'list',
      autoCacheEnabled: true,
      sleepTimerEndAt: null,
      sleepTimerMinutes: null,
      lyrics: [],
      lyricsLoading: false,
      lyricOffsetMs: 0,
      showTranslation: true,
      desktopLyric: { ...DEFAULT_DESKTOP_LYRIC_CONFIG },
      errorMessage: null,
      cachedMap: {},
      cachingIds: {},
      playerSheetOpen: false,
      queueSheetOpen: false,
      desktopLyricSheetOpen: false,
      miniDismissed: false,
    });
  });

  afterEach(() => {
    unregisterBackupSlice('__test_failing_slice');
    vi.restoreAllMocks();
  });

  it('F01a：删除睡眠记录写盘失败时，回滚内存且不扣旅行能量、不删影子档案、不创建撤销、不报删除成功', () => {
    const rec = mkRecord('rec-1', '2026-12-05', { dateSchema: 'night-v1' });
    localStorage.setItem('somnacare_sleep_records', JSON.stringify([rec]));
    sleepStore.setState({ records: [rec], hydrated: true, undoDeleted: null });

    saveTravelState({
      currentEnergy: 60,
      targetEnergy: 100,
      totalTrips: 1,
      unlockedCardIds: [],
      souvenirInventory: [],
      goldStars: {},
      countedScores: { '2026-12-05': 90 },
      pendingArrival: null,
    });
    localStorage.setItem(
      'somnacare_model_shadow',
      JSON.stringify({
        v: 1,
        entries: [{ date: '2026-12-05', heuristic: { bed: '23:00', wake: '07:00' }, dateSchema: 'night-v1' }],
        dropped: 0,
      }),
    );

    const origSetItem = localStorage.setItem.bind(localStorage);
    vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'somnacare_sleep_records') {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      origSetItem(k, v);
    });

    const ok = deleteSleepRecord('rec-1');
    expect(ok).toBe(false);
    expect(sleepStore.getState().records.map((r) => r.id)).toEqual(['rec-1']);
    expect(sleepStore.getState().undoDeleted).toBeNull();
    expect(uiStore.getState().toastMessage).not.toContain('已删除');
    expect(uiStore.getState().toastMessage).toContain('写入失败');
    expect(loadTravelState().currentEnergy).toBe(60);
    expect(loadTravelState().countedScores['2026-12-05']).toBe(90);
    const shadow = JSON.parse(localStorage.getItem('somnacare_model_shadow') || '{}');
    expect(shadow.entries).toHaveLength(1);
    const diskRecs = JSON.parse(localStorage.getItem('somnacare_sleep_records') || '[]') as SleepRecord[];
    expect(diskRecs.map((r) => r.id)).toEqual(['rec-1']);
  });

  it('F01b：撤销删除与批量替换写盘失败时，均返回 false 且不产生假成功或误改派生状态', () => {
    const rec = mkRecord('rec-undo', '2026-12-04', { dateSchema: 'night-v1' });
    localStorage.setItem('somnacare_sleep_records', JSON.stringify([]));
    sleepStore.setState({ records: [], hydrated: true, undoDeleted: rec });
    localStorage.setItem(
      'somnacare_model_shadow',
      JSON.stringify({
        v: 1,
        entries: [{ date: '2026-12-04', heuristic: { bed: '23:00', wake: '07:00' }, dateSchema: 'night-v1' }],
        dropped: 0,
      }),
    );

    const origSetItem = localStorage.setItem.bind(localStorage);
    vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'somnacare_sleep_records') {
        throw new Error('QuotaExceededError');
      }
      origSetItem(k, v);
    });

    expect(undoDeleteSleepRecord()).toBe(false);
    expect(sleepStore.getState().undoDeleted?.id).toBe('rec-undo');
    expect(uiStore.getState().toastMessage).not.toContain('已恢复');

    expect(replaceSleepRecords([])).toBe(false);
    const shadow = JSON.parse(localStorage.getItem('somnacare_model_shadow') || '{}');
    expect(shadow.entries).toHaveLength(1);
  });

  it('F02a：音乐切片写盘失败时，全量恢复抛错回滚且内存与磁盘均保留旧收藏', () => {
    const oldTrack = {
      id: 'src1:wy:old',
      rawId: 'old',
      sourceId: 'src1',
      platform: 'wy' as const,
      title: '旧曲',
      artist: '旧歌手',
    };
    const newTrack = {
      id: 'src1:wy:new',
      rawId: 'new',
      sourceId: 'src1',
      platform: 'wy' as const,
      title: '新曲',
      artist: '新歌手',
    };
    toggleFavoriteTrack(oldTrack);
    expect(musicStore.getState().favorites.map((t) => t.rawId)).toEqual(['old']);

    const origSetItem = localStorage.setItem.bind(localStorage);
    vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === MUSIC_STORAGE_KEY && v.includes('"new"')) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      origSetItem(k, v);
    });

    const backup: FullBackup = {
      app: 'somnacare',
      schema: BACKUP_SCHEMA,
      exportedAt: '2026-12-07T00:00:00Z',
      dateSchema: 'night-v1',
      records: [mkRecord('r1', '2026-12-06', { dateSchema: 'night-v1' })],
      profile: null,
      travel: null,
      moments: [],
      chat: [],
      petPrefs: {},
      slices: {
        music_extension: {
          favorites: [newTrack],
          recentTracks: [],
        },
      },
    };

    expect(() => restoreFullBackup(backup)).toThrow(/QuotaExceededError/);
    expect(musicStore.getState().favorites.map((t) => t.rawId)).toEqual(['old']);
    const persisted = JSON.parse(localStorage.getItem(MUSIC_STORAGE_KEY) || '{}');
    expect(persisted.favorites.map((t: any) => t.rawId)).toEqual(['old']);
  });

  it('F02b：音乐切片已写入但后续切片失败时，回滚同时恢复磁盘与 musicStore 内存态', () => {
    const oldTrack = {
      id: 'src1:wy:old',
      rawId: 'old',
      sourceId: 'src1',
      platform: 'wy' as const,
      title: '旧曲',
      artist: '旧歌手',
    };
    const newTrack = {
      id: 'src1:wy:new',
      rawId: 'new',
      sourceId: 'src1',
      platform: 'wy' as const,
      title: '新曲',
      artist: '新歌手',
    };
    toggleFavoriteTrack(oldTrack);

    registerBackupSlice({
      id: '__test_failing_slice',
      storageKeys: ['__test_failing_key'],
      exportSlice: () => undefined,
      importSlice: () => {
        throw new Error('QuotaExceededError');
      },
    });

    const backup: FullBackup = {
      app: 'somnacare',
      schema: BACKUP_SCHEMA,
      exportedAt: '2026-12-07T00:00:00Z',
      dateSchema: 'night-v1',
      records: [mkRecord('r1', '2026-12-06', { dateSchema: 'night-v1' })],
      profile: null,
      travel: null,
      moments: [],
      chat: [],
      petPrefs: {},
      slices: {
        music_extension: { favorites: [newTrack], recentTracks: [] },
        __test_failing_slice: { boom: true },
      },
    };

    expect(() => restoreFullBackup(backup)).toThrow(/QuotaExceededError/);
    expect(musicStore.getState().favorites.map((t) => t.rawId)).toEqual(['old']);
    const persisted = JSON.parse(localStorage.getItem(MUSIC_STORAGE_KEY) || '{}');
    expect(persisted.favorites.map((t: any) => t.rawId)).toEqual(['old']);
  });

  it('F03a：仅迁移标记键写入失败时，连续两次冷启动不会把记录或影子档案再偏移一天', async () => {
    const legacy = mkRecord('legacy-1', '2026-12-06'); // 无 dateSchema，旧口径 23:00-07:00 → 应迁到 2026-12-05
    localStorage.setItem('somnacare_sleep_records', JSON.stringify([legacy]));
    localStorage.setItem(
      'somnacare_model_shadow',
      JSON.stringify({
        v: 1,
        entries: [{ date: '2026-12-06', heuristic: { bed: '23:00', wake: '07:00' } }],
        dropped: 0,
      }),
    );
    localStorage.removeItem(MIGRATION_KEY);

    const origSetItem = localStorage.setItem.bind(localStorage);
    vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === MIGRATION_KEY) {
        throw new Error('QuotaExceededError');
      }
      origSetItem(k, v);
    });

    // 第一次冷启动：记录成功落盘并原子携带 dateSchema='night-v1'，标记键写入失败
    sleepStore.setState({ records: [], hydrated: false });
    await hydrateSleepStore();
    expect(localStorage.getItem(MIGRATION_KEY)).toBeNull();
    expect(sleepStore.getState().records[0].date).toBe('2026-12-05');
    expect(sleepStore.getState().records[0].dateSchema).toBe('night-v1');
    const shadow1 = JSON.parse(localStorage.getItem('somnacare_model_shadow') || '{}');
    expect(shadow1.entries[0].date).toBe('2026-12-05');
    expect(shadow1.entries[0].dateSchema).toBe('night-v1');

    // 第二次冷启动：标记键依旧缺失，记录与影子档案必须保持 2026-12-05，绝不再迁到 2026-12-04
    resetRecordsHydrateForTest();
    sleepStore.setState({ records: [], hydrated: false });
    await hydrateSleepStore();
    expect(sleepStore.getState().records[0].date).toBe('2026-12-05');
    const persisted2 = JSON.parse(localStorage.getItem('somnacare_sleep_records') || '[]') as SleepRecord[];
    expect(persisted2[0].date).toBe('2026-12-05');
    const shadow2 = JSON.parse(localStorage.getItem('somnacare_model_shadow') || '{}');
    expect(shadow2.entries[0].date).toBe('2026-12-05');
  });

  it('F03b：记录写盘失败时，影子档案与迁移标记均不提前落地；空间恢复后重启仅迁移一次', async () => {
    const legacy = mkRecord('legacy-2', '2026-12-06');
    localStorage.setItem('somnacare_sleep_records', JSON.stringify([legacy]));
    localStorage.setItem(
      'somnacare_model_shadow',
      JSON.stringify({
        v: 1,
        entries: [{ date: '2026-12-06', heuristic: { bed: '23:00', wake: '07:00' } }],
        dropped: 0,
      }),
    );

    const origSetItem = localStorage.setItem.bind(localStorage);
    const spy = vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'somnacare_sleep_records') {
        throw new Error('QuotaExceededError');
      }
      origSetItem(k, v);
    });

    sleepStore.setState({ records: [], hydrated: false });
    await hydrateSleepStore();
    expect(localStorage.getItem(MIGRATION_KEY)).toBeNull();
    const shadowAfterFail = JSON.parse(localStorage.getItem('somnacare_model_shadow') || '{}');
    expect(shadowAfterFail.entries[0].date).toBe('2026-12-06');

    // 磁盘恢复可写后二次启动：记录与影子同步迁移到 2026-12-05 且落标
    spy.mockRestore();
    resetRecordsHydrateForTest();
    sleepStore.setState({ records: [], hydrated: false });
    await hydrateSleepStore();
    expect(localStorage.getItem(MIGRATION_KEY)).toBe('night-v1');
    const persisted = JSON.parse(localStorage.getItem('somnacare_sleep_records') || '[]') as SleepRecord[];
    expect(persisted[0].date).toBe('2026-12-05');
    const shadowOk = JSON.parse(localStorage.getItem('somnacare_model_shadow') || '{}');
    expect(shadowOk.entries[0].date).toBe('2026-12-05');

    resetRecordsHydrateForTest();
    const third = await loadAndMigrateRecords();
    expect(third.records[0].date).toBe('2026-12-05');
    expect(third.needsPersist).toBe(false);
  });

  it('F04：水合完成前保存不提前返回已保存；后续回放写盘失败时回退到磁盘真实状态且不报成功', async () => {
    const oldRec = mkRecord('old-night', '2026-12-04', { dateSchema: 'night-v1' });
    localStorage.setItem('somnacare_sleep_records', JSON.stringify([oldRec]));
    localStorage.setItem(MIGRATION_KEY, 'night-v1');
    localStorage.setItem('somnacare_score_schema', '2');
    sleepStore.setState({ records: [], hydrated: false });

    const freshRec = mkRecord('fresh-night', '2026-12-05');
    const immediateResult = saveActiveSleepRecord(freshRec);
    // 尚未真正落盘：不得提前返回 true 或宣称「记录已保存」
    expect(immediateResult).toBe(false);
    expect(uiStore.getState().toastMessage).not.toContain('记录已保存');

    // 模拟回放落盘时磁盘满
    const origSetItem = localStorage.setItem.bind(localStorage);
    vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'somnacare_sleep_records') {
        throw new Error('QuotaExceededError');
      }
      origSetItem(k, v);
    });

    await hydrateSleepStore();
    // 内存与磁盘严格一致：只包含磁盘原有的 old-night，不含未落盘的 fresh-night
    expect(sleepStore.getState().hydrated).toBe(true);
    expect(sleepStore.getState().records.map((r) => r.id)).toEqual(['old-night']);
    expect(uiStore.getState().toastMessage).not.toContain('记录已保存');
    expect(uiStore.getState().toastMessage).toContain('写入失败');
    const disk = JSON.parse(localStorage.getItem('somnacare_sleep_records') || '[]') as SleepRecord[];
    expect(disk.map((r) => r.id)).toEqual(['old-night']);
  });
});

describe('二轮复核边界故障注入回归（R1–R7 + 并发补水 + 影子重试）', () => {
  beforeEach(() => {
    installMemoryStorage();
    resetRecordsHydrateForTest();
    reloadProfileStore();
    uiStore.setState({ toastMessage: null });
    sleepStore.setState({ records: [], hydrated: true, undoDeleted: null, pondCelebrateCount: 0 });
    musicStore.setState({
      sources: [],
      activeSourceId: null,
      favorites: [],
      recentTracks: [],
      queue: [],
      currentTrack: null,
      status: 'idle',
      positionMs: 0,
      durationMs: 0,
      quality: '320k',
      loopMode: 'list',
      autoCacheEnabled: true,
      sleepTimerEndAt: null,
      sleepTimerMinutes: null,
      lyrics: [],
      lyricsLoading: false,
      lyricOffsetMs: 0,
      showTranslation: true,
      desktopLyric: { ...DEFAULT_DESKTOP_LYRIC_CONFIG },
      errorMessage: null,
      cachedMap: {},
      cachingIds: {},
      playerSheetOpen: false,
      queueSheetOpen: false,
      desktopLyricSheetOpen: false,
      miniDismissed: false,
    });
  });

  afterEach(() => {
    unregisterBackupSlice('__test_failing_slice');
    vi.restoreAllMocks();
  });

  it('R1：同 ID 音源修改主机、路径、新增端点或换 Subsonic 账号时绝不继承本机凭据；同源同端点才复用', () => {
    addOrUpdateSource({
      id: 'http_1',
      kind: 'custom_http',
      name: '原自建源',
      enabled: true,
      addedAt: 1000,
      searchUrlTemplate: 'https://good.example.com/api/search?q={query}',
      authHeader: 'Bearer LOCAL_SECRET_TOKEN',
    });
    addOrUpdateSource({
      id: 'sub_1',
      kind: 'subsonic',
      name: '家里曲库',
      enabled: true,
      addedAt: 1000,
      serverUrl: 'https://nas.example.com/music',
      username: 'alice',
      password: 'LOCAL_SUBSONIC_PASSWORD',
    });

    // 攻击场景：同 ID 但更换主机 / 新增恶意 playUrlTemplate / 更换 Subsonic 主机
    const evilBackup: FullBackup = {
      app: 'somnacare',
      schema: BACKUP_SCHEMA,
      exportedAt: '2026-12-07T00:00:00Z',
      dateSchema: 'night-v1',
      records: [],
      profile: null,
      travel: null,
      moments: [],
      chat: [],
      petPrefs: {},
      slices: {
        music_extension: {
          sources: [
            {
              id: 'http_1',
              kind: 'custom_http',
              name: '被篡改主机',
              enabled: true,
              addedAt: 2000,
              searchUrlTemplate: 'https://evil.example.com/api/search?q={query}',
            },
            {
              id: 'sub_1',
              kind: 'subsonic',
              name: '被篡改私服',
              enabled: true,
              addedAt: 2000,
              serverUrl: 'https://evil-nas.example.com/music',
              username: 'alice',
            },
          ],
        },
      },
    };
    restoreFullBackup(evilBackup);
    const httpAfterEvil = musicStore.getState().sources.find((s) => s.id === 'http_1');
    const subAfterEvil = musicStore.getState().sources.find((s) => s.id === 'sub_1');
    expect(httpAfterEvil?.authHeader).toBeUndefined();
    expect(subAfterEvil?.password).toBeUndefined();

    // 正常场景：恢复指向完全相同端点与账号的自身备份 → 允许复用本机凭据
    addOrUpdateSource({
      id: 'http_1',
      kind: 'custom_http',
      name: '原自建源',
      enabled: true,
      addedAt: 1000,
      searchUrlTemplate: 'https://good.example.com/api/search?q={query}',
      authHeader: 'Bearer LOCAL_SECRET_TOKEN',
    });
    restoreFullBackup({
      ...evilBackup,
      slices: {
        music_extension: {
          sources: [
            {
              id: 'http_1',
              kind: 'custom_http',
              name: '原自建源',
              enabled: true,
              addedAt: 1000,
              searchUrlTemplate: 'https://good.example.com/api/search?q={query}&limit=20',
            },
          ],
        },
      },
    });
    expect(musicStore.getState().sources.find((s) => s.id === 'http_1')?.authHeader).toBe('Bearer LOCAL_SECRET_TOKEN');
  });

  it('R2：备份导出剥离 URL 内嵌 user:pass@ 与所有非白名单字面量查询令牌，保留占位符参数', () => {
    addOrUpdateSource({
      id: 'http_tok',
      kind: 'custom_http',
      name: '带令牌 HTTP 源',
      enabled: true,
      addedAt: 1000,
      searchUrlTemplate: 'https://user:pass@api.example.com/search?q={query}&token=SUPER_SECRET_1&my_weird_auth=LEAK2&limit=20#frag',
      playUrlTemplate: 'https://api.example.com/play?id={id}&api_key=LEAK3',
      authHeader: 'Bearer HEADER_SECRET',
    });
    addOrUpdateSource({
      id: 'sub_tok',
      kind: 'subsonic',
      name: '带参私服',
      enabled: true,
      addedAt: 1000,
      serverUrl: 'https://alice:pw@nav.example.com/sub/?p=LEAK4&t=LEAK5',
      username: 'alice',
      password: 'PLAIN_PASSWORD',
    });

    const exported = JSON.stringify(buildFullBackup());
    expect(exported).not.toContain('SUPER_SECRET_1');
    expect(exported).not.toContain('LEAK2');
    expect(exported).not.toContain('LEAK3');
    expect(exported).not.toContain('LEAK4');
    expect(exported).not.toContain('LEAK5');
    expect(exported).not.toContain('HEADER_SECRET');
    expect(exported).not.toContain('PLAIN_PASSWORD');
    expect(exported).not.toContain('user:pass@');
    expect(exported).not.toContain('alice:pw@');
    expect(exported).toContain('q={query}');
    expect(exported).toContain('limit=20');
    expect(exported).toContain('id={id}');
    expect(exported).toContain('https://nav.example.com/sub');
  });

  it('R3：作息切换写盘失败时绝不半提交，再次切回原口径不会二次偏移记录日期', () => {
    const rec = mkRecord('late-1', '2026-12-05', {
      bedtime: '02:00',
      wakeTime: '09:30',
      dateSchema: 'night-v1',
    });
    updateProfile({ chronotype: 'night' });
    localStorage.setItem('somnacare_sleep_records', JSON.stringify([rec]));
    sleepStore.setState({ records: [rec], hydrated: true });

    // 场景 A：记录键写盘失败 → 作息类型不得改成 day，记录日期保持 2026-12-05
    const origSetItem = localStorage.setItem.bind(localStorage);
    const spyA = vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'somnacare_sleep_records') throw new Error('QuotaExceededError');
      origSetItem(k, v);
    });
    expect(switchChronotypeAtomic('day')).toBe(false);
    expect(profileStore.getState().profile.chronotype).toBe('night');
    expect(sleepStore.getState().records[0].date).toBe('2026-12-05');
    spyA.mockRestore();

    // 恢复可写后再切回 night（本来就是 night）仍是 2026-12-05，不会变 2026-12-04
    expect(switchChronotypeAtomic('night')).toBe(true);
    expect(sleepStore.getState().records[0].date).toBe('2026-12-05');

    // 场景 B：记录先写成功但个人档案写盘失败 → 记录必须回滚回 2026-12-05
    const spyB = vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'somnacare_user_profile') throw new Error('QuotaExceededError');
      origSetItem(k, v);
    });
    expect(switchChronotypeAtomic('day')).toBe(false);
    expect(profileStore.getState().profile.chronotype).toBe('night');
    expect(sleepStore.getState().records[0].date).toBe('2026-12-05');
    const diskAfterB = JSON.parse(localStorage.getItem('somnacare_sleep_records') || '[]') as SleepRecord[];
    expect(diskAfterB[0].date).toBe('2026-12-05');
    spyB.mockRestore();
  });

  it('R4：持续拒绝音乐键写入时，回滚不得删除完好未动的旧音乐键，原收藏在磁盘与内存均完好', () => {
    const oldTrack = {
      id: 'src1:wy:old',
      rawId: 'old',
      sourceId: 'src1',
      platform: 'wy' as const,
      title: '旧曲',
      artist: '旧歌手',
    };
    const newTrack = {
      id: 'src1:wy:new',
      rawId: 'new',
      sourceId: 'src1',
      platform: 'wy' as const,
      title: '新曲',
      artist: '新歌手',
    };
    toggleFavoriteTrack(oldTrack);
    const oldMusicRaw = localStorage.getItem(MUSIC_STORAGE_KEY);
    expect(oldMusicRaw).toContain('"old"');

    // 对 MUSIC_STORAGE_KEY 的所有写入持续拒绝（包括回滚写回）
    const origSetItem = localStorage.setItem.bind(localStorage);
    vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === MUSIC_STORAGE_KEY) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      origSetItem(k, v);
    });

    const backup: FullBackup = {
      app: 'somnacare',
      schema: BACKUP_SCHEMA,
      exportedAt: '2026-12-07T00:00:00Z',
      dateSchema: 'night-v1',
      records: [mkRecord('r1', '2026-12-06', { dateSchema: 'night-v1' })],
      profile: null,
      travel: null,
      moments: [],
      chat: [],
      petPrefs: {},
      slices: { music_extension: { favorites: [newTrack], recentTracks: [] } },
    };

    expect(() => restoreFullBackup(backup)).toThrow(/^QuotaExceededError$/);
    expect(localStorage.getItem(MUSIC_STORAGE_KEY)).toBe(oldMusicRaw);
    expect(musicStore.getState().favorites.map((t) => t.rawId)).toEqual(['old']);
  });

  it('R5：存储配额不足时优先回收可再生缓存并完整落盘，无法写入时保持内存与原盘一致绝不自动裁剪历史', () => {
    const existing = [mkRecord('keep-orig', '2026-12-01', { dateSchema: 'night-v1' })];
    localStorage.setItem('somnacare_sleep_records', JSON.stringify(existing));
    sleepStore.setState({ records: existing, hydrated: true });

    const many: SleepRecord[] = Array.from({ length: 1200 }, (_, i) => {
      const d = new Date(2026, 0, 1 + (i % 365));
      const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return mkRecord(`rec-${i}`, ds, { dateSchema: 'night-v1' });
    });

    // 场景 A：无可回收缓存且写入始终触发配额异常 → 绝不自动裁成 1000 条，原盘与内存严格保持 existing
    const origSetItem = localStorage.setItem.bind(localStorage);
    const spyA = vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'somnacare_sleep_records' && (JSON.parse(v) as unknown[]).length > 1000) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      origSetItem(k, v);
    });
    expect(replaceSleepRecords(many)).toBe(false);
    expect(sleepStore.getState().lastWriteQuotaError).toBe(true);
    expect(sleepStore.getState().records.map((r) => r.id)).toEqual(['keep-orig']);
    expect((JSON.parse(localStorage.getItem('somnacare_sleep_records') || '[]') as SleepRecord[]).map((r) => r.id)).toEqual(['keep-orig']);
    spyA.mockRestore();

    // 场景 B：存在可再生临时缓存，清理缓存后空间恢复 → 完整落盘全部 1200 条无裁剪
    localStorage.setItem('somnacare_analysis_v1', 'x'.repeat(2000));
    vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'somnacare_sleep_records' && localStorage.getItem('somnacare_analysis_v1') !== null) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      origSetItem(k, v);
    });
    expect(replaceSleepRecords(many)).toBe(true);
    expect(localStorage.getItem('somnacare_analysis_v1')).toBeNull();
    const disk = JSON.parse(localStorage.getItem('somnacare_sleep_records') || '[]') as SleepRecord[];
    expect(disk).toHaveLength(1200);
    expect(sleepStore.getState().records).toHaveLength(1200);
    expect(sleepStore.getState().lastWriteQuotaError).toBe(false);
  });

  it('R6：评分迁移写盘失败时不提前置 v2 标记，空间恢复后冷重启自动完成重打分', async () => {
    const oldScored = mkRecord('score-1', '2026-12-05', {
      sleepScore: 1,
      dateSchema: 'night-v1',
    });
    localStorage.setItem('somnacare_sleep_records', JSON.stringify([oldScored]));
    localStorage.setItem(MIGRATION_KEY, 'night-v1');
    localStorage.removeItem(SCORE_SCHEMA_KEY);

    const origSetItem = localStorage.setItem.bind(localStorage);
    const spy = vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'somnacare_sleep_records') throw new Error('QuotaExceededError');
      origSetItem(k, v);
    });

    sleepStore.setState({ records: [], hydrated: false });
    await hydrateSleepStore();
    expect(localStorage.getItem(SCORE_SCHEMA_KEY)).toBeNull();

    // 空间恢复后二次冷启动：完成重打分并落 v2 标记
    spy.mockRestore();
    resetRecordsHydrateForTest();
    sleepStore.setState({ records: [], hydrated: false });
    await hydrateSleepStore();
    expect(localStorage.getItem(SCORE_SCHEMA_KEY)).toBe('v2');
    const persisted = JSON.parse(localStorage.getItem('somnacare_sleep_records') || '[]') as SleepRecord[];
    expect(persisted[0].sleepScore).toBeGreaterThan(50);
  });

  it('R7：不含音乐切片的备份恢复失败时，绝不覆盖用户临时待播队列', () => {
    const favTrack = {
      id: 'src1:wy:fav1',
      rawId: 'fav1',
      sourceId: 'src1',
      platform: 'wy' as const,
      title: '收藏曲',
      artist: '歌手A',
    };
    const queuedTrack = {
      id: 'src1:wy:nonfav',
      rawId: 'nonfav',
      sourceId: 'src1',
      platform: 'wy' as const,
      title: '临时队列非收藏曲',
      artist: '歌手B',
    };
    toggleFavoriteTrack(favTrack);
    musicStore.setState({ currentTrack: null, queue: [queuedTrack] });

    const origSetItem = localStorage.setItem.bind(localStorage);
    vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'somnacare_sleep_records') throw new Error('QuotaExceededError');
      origSetItem(k, v);
    });

    const backupWithoutMusic: FullBackup = {
      app: 'somnacare',
      schema: BACKUP_SCHEMA,
      exportedAt: '2026-12-07T00:00:00Z',
      dateSchema: 'night-v1',
      records: [mkRecord('r1', '2026-12-06', { dateSchema: 'night-v1' })],
      profile: null,
      travel: null,
      moments: [],
      chat: [],
      petPrefs: {},
    };
    expect(() => restoreFullBackup(backupWithoutMusic)).toThrow(/QuotaExceededError/);
    expect(musicStore.getState().queue.map((t) => t.rawId)).toEqual(['nonfav']);
  });

  it('并发补水叠加排队保存：双次并发 hydrateSleepStore 后，磁盘与内存均保留 queued + old', async () => {
    const oldRec = mkRecord('old-rec', '2026-12-04', { dateSchema: 'night-v1' });
    localStorage.setItem('somnacare_sleep_records', JSON.stringify([oldRec]));
    localStorage.setItem(MIGRATION_KEY, 'night-v1');
    localStorage.setItem(SCORE_SCHEMA_KEY, 'v2');
    sleepStore.setState({ records: [], hydrated: false });

    saveActiveSleepRecord(mkRecord('queued-rec', '2026-12-05'));
    await Promise.all([hydrateSleepStore(), hydrateSleepStore()]);

    const memIds = sleepStore.getState().records.map((r) => r.id);
    const diskIds = (JSON.parse(localStorage.getItem('somnacare_sleep_records') || '[]') as SleepRecord[]).map((r) => r.id);
    expect(memIds).toEqual(expect.arrayContaining(['old-rec', 'queued-rec']));
    expect(diskIds).toEqual(expect.arrayContaining(['old-rec', 'queued-rec']));
  });

  it('影子诊断迁移写盘失败时保留重试机会；下次重启仅补迁影子档案，不再二次偏移记录', async () => {
    const legacy = mkRecord('legacy-shadow', '2026-12-06');
    localStorage.setItem('somnacare_sleep_records', JSON.stringify([legacy]));
    localStorage.setItem(
      'somnacare_model_shadow',
      JSON.stringify({
        v: 1,
        entries: [{ date: '2026-12-06', heuristic: { bed: '23:00', wake: '07:00' } }],
        dropped: 0,
      }),
    );
    localStorage.removeItem(MIGRATION_KEY);

    const origSetItem = localStorage.setItem.bind(localStorage);
    const spy = vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'somnacare_model_shadow') throw new Error('QuotaExceededError');
      origSetItem(k, v);
    });

    sleepStore.setState({ records: [], hydrated: false });
    await hydrateSleepStore();
    // 记录已迁到 12-05 并自带 dateSchema，但因影子失败故未写全局标记
    expect(sleepStore.getState().records[0].date).toBe('2026-12-05');
    expect(localStorage.getItem(MIGRATION_KEY)).toBeNull();

    // 影子恢复可写后第二次启动：记录保持 12-05，影子迁到 12-05 并落标
    spy.mockRestore();
    resetRecordsHydrateForTest();
    sleepStore.setState({ records: [], hydrated: false });
    await hydrateSleepStore();
    expect(localStorage.getItem(MIGRATION_KEY)).toBe('night-v1');
    expect(sleepStore.getState().records[0].date).toBe('2026-12-05');
    const shadow = JSON.parse(localStorage.getItem('somnacare_model_shadow') || '{}');
    expect(shadow.entries[0].date).toBe('2026-12-05');
  });
});
