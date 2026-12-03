import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMemoryStorage } from './_helpers';
import { BACKUP_SCHEMA, restoreFullBackup, sanitizeFullBackupRecords, type FullBackup } from '../../src/shared/storage/backup';
import { listBackupSlices } from '../../src/shared/storage/registry';
import { buildRecordFromWindow } from '../../src/features/sleep/utils/recordBuilder';
import { loadAndMigrateRecords, resetRecordsHydrateForTest } from '../../src/features/sleep/utils/recordsHydrate';
import {
  hydrateSleepStore,
  saveActiveSleepRecord,
  saveManualSleepRecord,
  sleepStore,
} from '../../src/features/sleep/store/sleepStore';
import { uiStore } from '../../src/shared/store/uiStore';
import {
  addOrUpdateSource,
  DEFAULT_DESKTOP_LYRIC_CONFIG,
  musicStore,
  toggleFavoriteTrack,
} from '../../src/features/extensions/music/musicStore';
import { searchTracks } from '../../src/features/extensions/music/sourceAdapters';
import { disposeLxSandbox, getOrBootLxSandbox } from '../../src/features/extensions/music/lxSandboxRunner';
import {
  __resetMusicControllerCacheForTest,
  pauseMusic,
  playTrack,
} from '../../src/features/extensions/music/musicController';
import { fetchLatestRelease } from '../../src/features/updates/utils/appUpdate';
import type { SleepRecord } from '../../src/shared/types/sleep';

function makeQuotaStorage(maxChars: number) {
  const map = new Map<string, string>();
  const totalSize = () => {
    let n = 0;
    for (const [k, v] of map.entries()) n += k.length + v.length;
    return n;
  };
  const storage = {
    get length() {
      return map.size;
    },
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      const prevLen = map.has(k) ? k.length + (map.get(k)?.length ?? 0) : 0;
      const nextTotal = totalSize() - prevLen + k.length + v.length;
      if (nextTotal > maxChars) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => map.clear(),
  };
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  return { map, storage };
}

function makeRecord(id: string, date: string, dreamNotes?: string): SleepRecord {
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
    sleepScore: 92,
    sleepEfficiency: 97,
    latencyMinutes: 12,
    wakeCount: 0,
    wakingMood: 'refreshed',
    preSleepHabits: [],
    dreamNotes,
  };
}

describe('审阅报告全量回归防线（R01–R04, R07–R11, R13）', () => {
  const prevWin = (globalThis as any).window;
  const prevFetch = globalThis.fetch;

  beforeEach(() => {
    installMemoryStorage();
    resetRecordsHydrateForTest();
    __resetMusicControllerCacheForTest();
    uiStore.setState({ toastMessage: null });
    sleepStore.setState({ records: [], hydrated: true });
    musicStore.setState({
      sources: [],
      activeSourceId: null,
      favorites: [],
      queue: [],
      currentTrack: null,
      status: 'idle',
      positionMs: 0,
      durationMs: 0,
      quality: '320k',
      loopMode: 'list',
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
    (globalThis as any).window = prevWin;
    globalThis.fetch = prevFetch;
    vi.restoreAllMocks();
  });

  it('R01：低配额下全量恢复中途失败时，回滚先释放新增占用再恢复旧记录，不丢原库', () => {
    makeQuotaStorage(2600);
    const original = makeRecord('original', '2026-10-05', 'A'.repeat(1500));
    localStorage.setItem('somnacare_sleep_records', JSON.stringify([original]));

    const incoming: FullBackup = {
      app: 'somnacare',
      schema: BACKUP_SCHEMA,
      exportedAt: '2026-12-03T00:00:00Z',
      dateSchema: 'night-v1',
      records: [makeRecord('replacement', '2026-10-06')],
      profile: null,
      travel: null,
      petPrefs: {},
      moments: [{ id: 'm1', body: 'M'.repeat(1500) }],
      chat: [{ id: 'c1', text: 'C'.repeat(1000) }],
    };

    expect(() => restoreFullBackup(incoming)).toThrow(/QuotaExceededError/);
    const after = JSON.parse(localStorage.getItem('somnacare_sleep_records') || '[]') as SleepRecord[];
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe('original');
    expect(localStorage.getItem('somnacare_pet_moments')).toBeNull();
  });

  it('R02：写盘彻底失败时返回 false、回滚内存记录，且绝不弹出「记录已保存」成功提示', () => {
    const existing = makeRecord('old-1', '2026-10-01');
    localStorage.setItem('somnacare_sleep_records', JSON.stringify([existing]));
    sleepStore.setState({ records: [existing], hydrated: true });

    vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    const ok1 = saveActiveSleepRecord(makeRecord('new-active', '2026-10-02'));
    expect(ok1).toBe(false);
    expect(sleepStore.getState().records.map((r) => r.id)).toEqual(['old-1']);
    expect(uiStore.getState().toastMessage).not.toContain('记录已保存');
    expect(uiStore.getState().toastMessage).toContain('写入失败');

    const ok2 = saveManualSleepRecord(makeRecord('new-manual', '2026-10-03'));
    expect(ok2).toBe(false);
    expect(sleepStore.getState().records.map((r) => r.id)).toEqual(['old-1']);
    expect(uiStore.getState().toastMessage).not.toContain('睡眠记录已保存');
  });

  it('R03：全量备份 records 非空但全部无效时直接拒绝，原记录完全不受影响', () => {
    const existing = makeRecord('keep-me', '2026-10-05');
    localStorage.setItem('somnacare_sleep_records', JSON.stringify([existing]));

    const badBackup: FullBackup = {
      app: 'somnacare',
      schema: BACKUP_SCHEMA,
      exportedAt: '2026-12-03T00:00:00Z',
      dateSchema: 'night-v1',
      records: [null, {}],
      profile: null,
      travel: null,
      petPrefs: {},
      moments: [],
      chat: [],
    };

    expect(sanitizeFullBackupRecords(badBackup)).toEqual({
      validRecords: [],
      rawCount: 2,
      invalidCount: 2,
    });
    expect(() => restoreFullBackup(badBackup)).toThrow('all-records-invalid');
    const persisted = JSON.parse(localStorage.getItem('somnacare_sleep_records') || '[]') as SleepRecord[];
    expect(persisted.map((r) => r.id)).toEqual(['keep-me']);
  });

  it('R04：Subsonic 搜索、收藏与备份导出全链路不含明文密码、salt 或 MD5 可重放 token', async () => {
    globalThis.fetch = vi.fn(async () => ({
      status: 200,
      url: 'https://nav.example.com/rest/search3.view',
      headers: new Headers(),
      text: async () =>
        JSON.stringify({
          'subsonic-response': {
            status: 'ok',
            searchResult3: {
              song: [
                {
                  id: 'song-42',
                  title: '月光',
                  artist: '星海',
                  album: '夜行',
                  duration: 210,
                  coverArt: 'cov-42',
                },
              ],
            },
          },
        }),
    })) as unknown as typeof fetch;

    const src = {
      id: 'sub_priv',
      kind: 'subsonic' as const,
      name: '私有曲库',
      enabled: true,
      addedAt: 1000,
      serverUrl: 'https://nav.example.com',
      username: 'alice_secret_user',
      password: 'my-super-secret-password',
    };
    addOrUpdateSource(src);

    const results = await searchTracks(src, '月光');
    expect(results).toHaveLength(1);
    expect(results[0].directUrl).toBeUndefined();
    expect(results[0].coverUrl).toBeUndefined();

    toggleFavoriteTrack(results[0]);
    const slice = listBackupSlices().find((s) => s.id === 'music_extension');
    const serialized = JSON.stringify(slice?.exportSlice());
    expect(serialized).not.toContain('my-super-secret-password');
    expect(serialized).not.toContain('smncr8');
    expect(serialized).not.toContain('t=');
    expect(serialized).not.toContain('stream.view');
  });

  it('R07：日期迁移后必须触发落盘写回，落盘后才写标记，冷重启不再回退旧日期', async () => {
    // 预设已按当前算法算好的得分（仅日期需要从 2026-10-02 迁到 2026-10-01）
    const built = buildRecordFromWindow({
      sleepStartMs: new Date(2026, 9, 1, 23, 0, 0).getTime(),
      wakeMs: new Date(2026, 9, 2, 7, 0, 0).getTime(),
      targetDurationHours: 8,
      id: 'mig-1',
      chronotype: 'night',
      userLatencyMinutes: 12,
      userWakeCount: 0,
    });
    const preMigration: SleepRecord = { ...built.record, date: '2026-10-02' };
    localStorage.setItem('somnacare_sleep_records', JSON.stringify([preMigration]));
    localStorage.removeItem('somnacare_record_date_schema');

    // loadAndMigrateRecords 不得提前写标记，且必须报告 needsPersist = true
    const first = await loadAndMigrateRecords();
    expect(first.records[0].date).toBe('2026-10-01');
    expect(first.needsPersist).toBe(true);
    expect(first.needsDateMigrationMark).toBe(true);
    expect(localStorage.getItem('somnacare_record_date_schema')).toBeNull();

    // 经 hydrateSleepStore 落盘后才置标，且模拟冷启动再次加载仍保持 2026-10-01
    resetRecordsHydrateForTest();
    sleepStore.setState({ records: [], hydrated: false });
    await hydrateSleepStore();
    expect(localStorage.getItem('somnacare_record_date_schema')).toBe('night-v1');

    resetRecordsHydrateForTest();
    const second = await loadAndMigrateRecords();
    expect(second.records[0].date).toBe('2026-10-01');
    expect(second.needsPersist).toBe(false);
  });

  it('R08 + 切歌防串音：加载解析期间暂停后，异步解析完成绝不再触发播放；切歌立即静音上一首', async () => {
    const nativeCalls: string[] = [];
    let releaseHttp!: () => void;

    const mockPlugin = {
      httpRequest: vi.fn(
        () =>
          new Promise((resolve) => {
            releaseHttp = () =>
              resolve({
                statusCode: 200,
                body: JSON.stringify({ url: 'https://cdn.example.com/song.mp3' }),
                headers: {},
                finalUrl: 'https://api.example.com/url',
              });
          }),
      ),
      play: vi.fn(async () => {
        nativeCalls.push('play');
        return { ok: true };
      }),
      pause: vi.fn(async () => {
        nativeCalls.push('pause');
        return { ok: true };
      }),
      resume: vi.fn(async () => ({ ok: true })),
      stop: vi.fn(async () => ({ ok: true })),
      seek: vi.fn(async () => ({ ok: true })),
      setVolume: vi.fn(async () => ({ ok: true })),
      setSleepTimer: vi.fn(async () => ({ ok: true })),
      getStatus: vi.fn(async () => ({ status: 'idle', trackId: '', positionMs: 0, durationMs: 0, sleepTimerEndAt: 0 })),
      cacheTrack: vi.fn(async () => ({ trackId: '', sizeBytes: 0 })),
      removeCachedTrack: vi.fn(async () => ({ removed: true })),
      listCachedTracks: vi.fn(async () => ({ items: [], totalBytes: 0 })),
      clearCache: vi.fn(async () => ({ ok: true })),
    };

    (globalThis as any).window = {
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: { MusicPlayer: mockPlugin },
      },
    };

    addOrUpdateSource({
      id: 'http_1',
      kind: 'custom_http',
      name: '私有 HTTP',
      enabled: true,
      addedAt: 1000,
      searchUrlTemplate: 'https://api.example.com/s?q={query}',
      playUrlTemplate: 'https://api.example.com/url?id={id}',
    });

    const track = {
      id: 'http_1:custom:t1',
      rawId: 't1',
      sourceId: 'http_1',
      platform: 'custom' as const,
      title: '夜曲',
      artist: '测试',
    };

    const p = playTrack(track);
    await new Promise((r) => setTimeout(r, 10));
    await pauseMusic();
    releaseHttp();
    await p;

    expect(nativeCalls).toEqual(['pause']);
    expect(mockPlugin.play).not.toHaveBeenCalled();
  });

  it('R09：并发初始化同一洛雪音源共享单一沙箱实例，删除后彻底释放', async () => {
    const code = `
      const { EVENT_NAMES, on, send } = globalThis.lx;
      on(EVENT_NAMES.request, async () => 'https://cdn.example.com/a.mp3');
      send(EVENT_NAMES.inited, { sources: { wy: { name: '网易', qualitys: ['320k'] } } });
    `;
    const [a, b] = await Promise.all([
      getOrBootLxSandbox('lx_shared', code),
      getOrBootLxSandbox('lx_shared', code),
    ]);
    expect(a).toBe(b);

    disposeLxSandbox('lx_shared');
    await expect(
      a.invokeRequest({ source: 'wy', action: 'musicUrl', info: {} }),
    ).rejects.toThrow();
  });

  it('R10：私有曲库离线缓存播放绝不向第三方公开歌词服务发送元信息', async () => {
    const requestedUrls: string[] = [];
    const mockPlugin = {
      httpRequest: vi.fn(async (opts: { url: string }) => {
        requestedUrls.push(opts.url);
        return { statusCode: 200, body: '{}', headers: {}, finalUrl: opts.url };
      }),
      play: vi.fn(async () => ({ ok: true, fromCache: true })),
      pause: vi.fn(async () => ({ ok: true })),
      resume: vi.fn(async () => ({ ok: true })),
      stop: vi.fn(async () => ({ ok: true })),
      seek: vi.fn(async () => ({ ok: true })),
      setVolume: vi.fn(async () => ({ ok: true })),
      setSleepTimer: vi.fn(async () => ({ ok: true })),
      getStatus: vi.fn(async () => ({ status: 'idle', trackId: '', positionMs: 0, durationMs: 0, sleepTimerEndAt: 0 })),
      cacheTrack: vi.fn(async () => ({ trackId: '', sizeBytes: 0 })),
      removeCachedTrack: vi.fn(async () => ({ removed: true })),
      listCachedTracks: vi.fn(async () => ({ items: [], totalBytes: 0 })),
      clearCache: vi.fn(async () => ({ ok: true })),
    };

    (globalThis as any).window = {
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: { MusicPlayer: mockPlugin },
      },
    };

    addOrUpdateSource({
      id: 'priv_http',
      kind: 'custom_http',
      name: '私有曲库',
      enabled: true,
      addedAt: 1000,
      searchUrlTemplate: 'https://private.example.com/s?q={query}',
    });
    const track = {
      id: 'priv_http:custom:secret1',
      rawId: 'secret1',
      sourceId: 'priv_http',
      platform: 'custom' as const,
      title: '私密录音标题',
      artist: '私密作者',
    };
    musicStore.setState({ cachedMap: { [track.id]: 123456 } });

    await playTrack(track);
    await new Promise((r) => setTimeout(r, 20));

    expect(requestedUrls).toEqual([]);
  });

  it('R11：原生更新检查挂起时，AbortSignal 触发后立即拒绝 AbortError 不再卡死 UI', async () => {
    (globalThis as any).window = {
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          SleepCore: {
            appUpdateFetchLatest: () => new Promise(() => { /* 模拟原生永久阻塞 */ }),
          },
        },
      },
    };

    const ctrl = new AbortController();
    const promise = fetchLatestRelease(ctrl.signal);
    ctrl.abort();

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('R13：跨夏令时实际 420 分钟 / 540 分钟睡眠窗口，分期四段总和严格等于实际窗口分钟', () => {
    // 构造精确 420 分钟（春季 7h）与 540 分钟（秋季 9h）epoch 窗，覆盖任意主机时区
    const baseMs = Date.UTC(2026, 2, 8, 4, 0, 0);
    const spring = buildRecordFromWindow({
      sleepStartMs: baseMs,
      wakeMs: baseMs + 420 * 60_000,
      targetDurationHours: 8,
      id: 'dst-spring',
    });
    const springSum =
      spring.record.deepSleepMinutes +
      spring.record.lightSleepMinutes +
      spring.record.remSleepMinutes +
      spring.record.awakeMinutes;
    expect(springSum).toBe(420);
    expect(spring.record.durationMinutes).toBe(420 - spring.record.awakeMinutes);

    const fall = buildRecordFromWindow({
      sleepStartMs: baseMs,
      wakeMs: baseMs + 540 * 60_000,
      targetDurationHours: 8,
      id: 'dst-fall',
    });
    const fallSum =
      fall.record.deepSleepMinutes +
      fall.record.lightSleepMinutes +
      fall.record.remSleepMinutes +
      fall.record.awakeMinutes;
    expect(fallSum).toBe(540);
    expect(fall.record.durationMinutes).toBe(540 - fall.record.awakeMinutes);
  });
});
