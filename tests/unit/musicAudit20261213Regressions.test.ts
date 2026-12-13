import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MusicSourceConfig, MusicTrack } from '../../src/features/extensions/music/types';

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

describe('music audit 2026-12-13 regressions (M01–M06 + quality resume + stop-after-track)', () => {
  let prevStorage: unknown;
  let storage: MemoryStorage;

  beforeEach(() => {
    vi.resetModules();
    vi.useRealTimers();
    prevStorage = (globalThis as any).localStorage;
    storage = new MemoryStorage();
    (globalThis as any).localStorage = storage;
    if ((globalThis as any).window) {
      delete (globalThis as any).window.Capacitor;
    }
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 200 }));
  });

  afterEach(async () => {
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

  it('M01a: 旧歌单中缺失或为 null 的非关键元数据（artist）兼容加载为空串，不丢失收藏', async () => {
    storage.setItem(
      MUSIC_KEY,
      JSON.stringify({
        sources: [makeSubsonicSource()],
        activeSourceId: 'sub_1',
        favorites: [
          {
            id: 'sub_1:custom:legacy1',
            rawId: 'legacy1',
            sourceId: 'sub_1',
            platform: 'custom',
            title: 'Null Artist Song',
            artist: null,
          },
          {
            id: 'sub_1:custom:legacy2',
            rawId: 'legacy2',
            sourceId: 'sub_1',
            platform: 'custom',
            title: 'Missing Artist Song',
          },
        ],
        recentTracks: [],
        quality: '320k',
        loopMode: 'list',
      }),
    );

    const storeMod = await import('../../src/features/extensions/music/musicStore');
    const st = storeMod.musicStore.getState();

    expect(st.loadFault).toBeNull();
    expect(st.favorites).toHaveLength(2);
    expect(st.favorites[0].artist).toBe('');
    expect(st.favorites[1].artist).toBe('');
    expect(storeMod.getLastValidMusicSnapshot()?.favorites).toHaveLength(2);
  });

  it('M01b: 原始非空歌单或音源经校验全部失效时强制进入只读保护，修改音质/设置绝不覆写原盘', async () => {
    const rawInvalidFavs = JSON.stringify({
      sources: [makeSubsonicSource()],
      activeSourceId: 'sub_1',
      favorites: [
        {
          id: 'sub_1:broken:1',
          rawId: '1',
          sourceId: 'sub_1',
          // 缺失 platform，导致所有收藏曲目校验失败
          title: 'Corrupted Schema Track',
          artist: 'A',
        },
      ],
      recentTracks: [],
      quality: '320k',
      loopMode: 'list',
    });
    storage.setItem(MUSIC_KEY, rawInvalidFavs);

    const storeMod = await import('../../src/features/extensions/music/musicStore');
    expect(storeMod.musicStore.getState().loadFault?.kind).toBe('corrupted');
    expect(storeMod.musicStore.getState().favorites).toEqual([]);

    // 尝试改动音质、循环模式、自动缓存、收藏等写盘操作：原盘必须逐字节保持不动
    storeMod.setMusicQuality('flac');
    storeMod.cycleLoopMode();
    storeMod.setAutoCacheEnabled(false);
    expect(storeMod.toggleFavoriteTrackSafe(makeTrack(99)).ok).toBe(false);
    expect(storage.getItem(MUSIC_KEY)).toBe(rawInvalidFavs);

    // 对照：真正的空歌单（favorites: []）不触发只读保护
    storage.setItem(
      MUSIC_KEY,
      JSON.stringify({
        sources: [],
        activeSourceId: null,
        favorites: [],
        recentTracks: [],
        quality: '320k',
        loopMode: 'list',
      }),
    );
    expect(storeMod.retryLoadMusicStore()).toBe(true);
    expect(storeMod.musicStore.getState().loadFault).toBeNull();
  });

  it('M02: 音乐备份导入预检精确统计数量，全部无效时中止音乐模块恢复并保住本机已有收藏', async () => {
    const storeMod = await import('../../src/features/extensions/music/musicStore');
    const backupMod = await import('../../src/shared/storage/backup');

    const src = makeSubsonicSource();
    const existingTrack = makeTrack(1);
    expect(storeMod.addOrUpdateSource(src)).toBe(true);
    expect(storeMod.toggleFavoriteTrackSafe(existingTrack).ok).toBe(true);
    const beforeRaw = storage.getItem(MUSIC_KEY);

    const badMusicSlice = {
      sources: [src],
      favorites: [
        { id: 'bad:1', rawId: '1', sourceId: 'sub_1', title: 'No Platform', artist: 'X' },
        { id: 'bad:2', rawId: '2', sourceId: 'sub_1', platform: 'kw', title: 'Bad Album', artist: 'Y', album: { x: 1 } },
      ],
    };

    const previewBad = storeMod.previewMusicBackupImport(badMusicSlice);
    expect(previewBad.present).toBe(true);
    expect(previewBad.currentFavorites).toBe(1);
    expect(previewBad.backupFavorites).toBe(2);
    expect(previewBad.validFavorites).toBe(0);
    expect(previewBad.invalidFavorites).toBe(2);
    expect(previewBad.expectedFavorites).toBe(1);
    expect(previewBad.abortedReason).toBe('all-favorites-invalid');

    const previewMixed = storeMod.previewMusicBackupImport({
      favorites: [badMusicSlice.favorites[0], makeTrack(2), makeTrack(3)],
    });
    expect(previewMixed.backupFavorites).toBe(3);
    expect(previewMixed.validFavorites).toBe(2);
    expect(previewMixed.invalidFavorites).toBe(1);
    expect(previewMixed.expectedFavorites).toBe(2);
    expect(previewMixed.abortedReason).toBeNull();

    // 通过全量备份恢复包含全部无效音乐曲目的备份：
    // 1. 音乐模块中止恢复，本机原有 1 首收藏与磁盘记录完整保留；
    // 2. restoreFullBackup 不将 music_extension 列入已恢复 slices，而是记入 skippedSlices。
    const fullBackup = {
      app: 'somnacare' as const,
      schema: 3 as const,
      exportedAt: '2026-12-13T12:00:00.000Z',
      records: [],
      profile: null,
      travel: null,
      moments: [],
      chat: [],
      petPrefs: {},
      slices: {
        music_extension: badMusicSlice,
      },
    };
    const res = backupMod.restoreFullBackup(fullBackup);
    expect(res.slices).not.toContain('music_extension');
    expect(res.skippedSlices).toContain('music_extension');
    expect(storeMod.musicStore.getState().favorites.map((t) => t.id)).toEqual([existingTrack.id]);
    expect(storage.getItem(MUSIC_KEY)).toBe(beforeRaw);
  });

  it('M03: 501 / 1000 / 2000 首歌单洗牌与原生同步零截断，2500 首启用滑动窗口且前台回并无损', async () => {
    const syncedPayloads: Array<{ queueLen: number; shuffleLen: number; ids: string[]; shuffleOrder: string[] }> = [];
    const mockPlugin = {
      play: vi.fn(async () => ({ ok: true })),
      pause: vi.fn(async () => ({ ok: true })),
      resume: vi.fn(async () => ({ ok: true })),
      stop: vi.fn(async () => ({ ok: true })),
      getStatus: vi.fn(async () => ({ status: 'idle', trackId: '', positionMs: 0, durationMs: 0, sleepTimerEndAt: 0 })),
      syncPlaybackQueue: vi.fn(async (opts: any) => {
        syncedPayloads.push({
          queueLen: opts.queue.length,
          shuffleLen: opts.shuffleOrder?.length ?? 0,
          ids: opts.queue.map((t: any) => t.id),
          shuffleOrder: opts.shuffleOrder ?? [],
        });
        return { ok: true, count: opts.queue.length };
      }),
      syncLxScript: vi.fn(async () => ({ ok: true })),
      setLyrics: vi.fn(async () => ({ ok: true })),
      listCachedTracks: vi.fn(async () => ({ items: [], totalBytes: 0 })),
      addListener: vi.fn(() => Promise.resolve({ remove: async () => {} })),
    };
    (globalThis as any).window = (globalThis as any).window || {};
    (globalThis as any).window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: { MusicPlayer: mockPlugin },
    };

    const storeMod = await import('../../src/features/extensions/music/musicStore');
    const ctrl = await import('../../src/features/extensions/music/musicController');
    const deckMod = await import('../../src/features/extensions/music/shuffleDeck');

    expect(storeMod.addOrUpdateSource(makeSubsonicSource())).toBe(true);

    for (const total of [501, 1000, 2000]) {
      ctrl.__resetMusicControllerCacheForTest();
      syncedPayloads.length = 0;
      const tracks = Array.from({ length: total }, (_, i) => makeTrack(i + 1));
      storeMod.musicStore.setState({
        favorites: tracks,
        queue: tracks,
        currentTrack: tracks[total - 1],
        loopMode: 'shuffle',
      });
      await ctrl.syncNativePlaybackEngine(true);

      const deck = ctrl.__getShuffleOrderForTest();
      expect(deck).toHaveLength(total);
      expect(new Set(deck).size).toBe(total);
      expect(deck).toContain(tracks[total - 1].id); // 第 501 / 1000 / 2000 首均在洗牌范围内

      const lastSync = syncedPayloads[syncedPayloads.length - 1];
      expect(lastSync.queueLen).toBe(total);
      expect(lastSync.shuffleLen).toBe(total);
      expect(lastSync.ids).toContain(tracks[total - 1].id);
    }

    // 超出 2000 首（2500 首）：前端完整牌堆保留全部 2500 首，原生按当前曲目滑动窗口同步 2000 首，
    // 推进接近窗口尾部自动重锚滑窗，前台回收原生窗口顺序时绝不丢失窗口外 500 首。
    ctrl.__resetMusicControllerCacheForTest();
    syncedPayloads.length = 0;
    const hugeTracks = Array.from({ length: 2500 }, (_, i) => makeTrack(i + 1));
    storeMod.musicStore.setState({
      favorites: hugeTracks,
      queue: hugeTracks,
      currentTrack: hugeTracks[0],
      loopMode: 'shuffle',
    });
    await ctrl.syncNativePlaybackEngine(true);
    const fullDeck = ctrl.__getShuffleOrderForTest();
    expect(fullDeck).toHaveLength(2500);
    expect(new Set(fullDeck).size).toBe(2500);

    const firstWin = syncedPayloads[syncedPayloads.length - 1];
    expect(firstWin.queueLen).toBe(deckMod.NATIVE_QUEUE_WINDOW_SIZE);
    expect(firstWin.shuffleLen).toBe(deckMod.NATIVE_QUEUE_WINDOW_SIZE);
    expect(firstWin.ids).toContain(hugeTracks[0].id);

    // 切到窗口外曲目 → 滑动窗口自动推进并包含目标曲目
    const outsideId = fullDeck.find((id) => !firstWin.ids.includes(id))!;
    const outsideTrack = hugeTracks.find((t) => t.id === outsideId)!;
    storeMod.musicStore.setState({ currentTrack: outsideTrack });
    await ctrl.syncNativePlaybackEngine(false);
    const slidWin = syncedPayloads[syncedPayloads.length - 1];
    expect(slidWin.queueLen).toBe(deckMod.NATIVE_QUEUE_WINDOW_SIZE);
    expect(slidWin.ids).toContain(outsideId);

    // 前台从原生回并 2000 首窗口洗牌顺序：完整 2500 首零丢失，原生未重洗时完整牌堆顺序稳定不漂移，仅记录真实跨过的历史
    const anchorInSlid = slidWin.shuffleOrder.indexOf(outsideId);
    const nativeMovedId = slidWin.shuffleOrder[anchorInSlid + 3];
    mockPlugin.getStatus.mockResolvedValueOnce({
      status: 'playing',
      trackId: nativeMovedId,
      positionMs: 12000,
      durationMs: 200000,
      sleepTimerEndAt: 0,
      shuffleOrder: slidWin.shuffleOrder,
    } as any);
    await ctrl.syncPlaybackStateFromNative();
    const mergedDeck = ctrl.__getShuffleOrderForTest();
    expect(mergedDeck).toHaveLength(2500);
    expect(new Set(mergedDeck).size).toBe(2500);
    expect(mergedDeck).toEqual(fullDeck);
    expect(ctrl.__getShuffleHistoryForTest()).toEqual(
      slidWin.shuffleOrder.slice(anchorInSlid, anchorInSlid + 3),
    );
  });

  it('M04: 删除缓存返回 removed=false 时回扫真实文件，残留时不假删，已不存在时正常收敛', async () => {
    const tA = makeTrack(1);
    let diskItems = [{ trackId: tA.id, sizeBytes: 8200 }];
    let removeResult = false;
    let clearResult = false;

    const mockPlugin = {
      removeCachedTrack: vi.fn(async () => ({ removed: removeResult })),
      clearCache: vi.fn(async () => ({ ok: clearResult })),
      listCachedTracks: vi.fn(async () => ({
        items: diskItems,
        totalBytes: diskItems.reduce((s, it) => s + it.sizeBytes, 0),
      })),
      syncPlaybackQueue: vi.fn(async () => ({ ok: true, count: 0 })),
      syncLxScript: vi.fn(async () => ({ ok: true })),
      addListener: vi.fn(() => Promise.resolve({ remove: async () => {} })),
    };
    (globalThis as any).window = (globalThis as any).window || {};
    (globalThis as any).window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: { MusicPlayer: mockPlugin },
    };

    const storeMod = await import('../../src/features/extensions/music/musicStore');
    const ctrl = await import('../../src/features/extensions/music/musicController');

    storeMod.musicStore.setState({ cachedMap: { [tA.id]: 8200 } });

    // 删除失败且磁盘文件仍在（8200 字节）：绝不假成功置 0
    const failedRemove = await ctrl.removeTrackOfflineCache(tA.id);
    expect(failedRemove).toBe(false);
    expect(storeMod.musicStore.getState().cachedMap[tA.id]).toBe(8200);

    // 清空缓存失败且磁盘仍有残留：绝不假清空
    const failedClear = await ctrl.clearAllOfflineMusicCache();
    expect(failedClear).toBe(false);
    expect(storeMod.musicStore.getState().cachedMap[tA.id]).toBe(8200);

    // 若原生返回 removed=false 但回扫确认磁盘文件已不存在：收敛清空并返回 true
    diskItems = [];
    const converged = await ctrl.removeTrackOfflineCache(tA.id);
    expect(converged).toBe(true);
    expect(storeMod.musicStore.getState().cachedMap[tA.id]).toBeUndefined();
  });

  it('M05 & M06: 关闭播放器/自然到期作废在途定时设置；原生返回 ok=false 时绝不假成功显示倒计时', async () => {
    let resolveDelayedTimer!: (v: any) => void;
    const setTimerPayloads: Array<{ durationSec: number; stopAfterCurrentTrack?: boolean }> = [];
    let nextTimerMode: 'delay' | 'fail' | 'ok' = 'delay';

    const mockPlugin = {
      play: vi.fn(async () => ({ ok: true })),
      pause: vi.fn(async () => ({ ok: true })),
      resume: vi.fn(async () => ({ ok: true })),
      stop: vi.fn(async () => ({ ok: true })),
      setSleepTimer: vi.fn((opts: { durationSec: number; stopAfterCurrentTrack?: boolean }) => {
        setTimerPayloads.push(opts);
        if (nextTimerMode === 'delay' && opts.durationSec === 1800) {
          return new Promise((r) => {
            resolveDelayedTimer = r;
          });
        }
        if (nextTimerMode === 'fail') {
          return Promise.resolve({ ok: false, sleepTimerEndAt: 0, stopAfterCurrentTrack: false });
        }
        return Promise.resolve({
          ok: true,
          sleepTimerEndAt: opts.durationSec > 0 ? 1899999999000 : 0,
          stopAfterCurrentTrack: Boolean(opts.stopAfterCurrentTrack),
        });
      }),
      syncPlaybackQueue: vi.fn(async () => ({ ok: true, count: 1 })),
      syncLxScript: vi.fn(async () => ({ ok: true })),
      setLyrics: vi.fn(async () => ({ ok: true })),
      listCachedTracks: vi.fn(async () => ({ items: [], totalBytes: 0 })),
      addListener: vi.fn(() => Promise.resolve({ remove: async () => {} })),
    };
    (globalThis as any).window = (globalThis as any).window || {};
    (globalThis as any).window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: { MusicPlayer: mockPlugin },
    };

    const storeMod = await import('../../src/features/extensions/music/musicStore');
    const ctrl = await import('../../src/features/extensions/music/musicController');
    const bridge = await import('../../src/features/extensions/music/nativeMusicBridge');

    expect(storeMod.addOrUpdateSource(makeSubsonicSource())).toBe(true);
    const t1 = makeTrack(1);
    await ctrl.playTrack(t1, [t1]);

    // M05：发起 30 分钟定时尚未返回时立即关闭播放器 → 延迟回执不得复活定时器
    const delayedP = ctrl.setMusicSleepTimer(30);
    await ctrl.stopAndDismissMusic();
    resolveDelayedTimer({ ok: true, sleepTimerEndAt: Date.now() + 1800000, stopAfterCurrentTrack: false });
    const delayedOk = await delayedP;

    expect(delayedOk).toBe(false);
    expect(storeMod.musicStore.getState().currentTrack).toBeNull();
    expect(storeMod.musicStore.getState().status).toBe('idle');
    expect(storeMod.musicStore.getState().sleepTimerMinutes).toBeNull();
    expect(storeMod.musicStore.getState().sleepTimerEndAt).toBeNull();
    expect(storeMod.musicStore.getState().sleepTimerStopAfterTrack).toBe(false);
    // 补发了一次原生清零确保原生侧也没有幽灵定时器
    expect(setTimerPayloads.some((p) => p.durationSec === 0 && !p.stopAfterCurrentTrack)).toBe(true);

    // M06：原生服务未启动/指令发送失败返回 ok: false → 前端绝不写入假倒计时
    nextTimerMode = 'fail';
    expect(await ctrl.setMusicSleepTimer(30)).toBe(false);
    expect(storeMod.musicStore.getState().sleepTimerEndAt).toBeNull();
    expect(storeMod.musicStore.getState().sleepTimerMinutes).toBeNull();
    expect(await ctrl.setMusicSleepTimer('after_track')).toBe(false);
    expect(storeMod.musicStore.getState().sleepTimerStopAfterTrack).toBe(false);

    // 原生确认成功时使用原生返回的权威 sleepTimerEndAt，且自然到期作废旧在途请求
    nextTimerMode = 'ok';
    await ctrl.playTrack(t1, [t1]);
    expect(await ctrl.setMusicSleepTimer(15)).toBe(true);
    expect(storeMod.musicStore.getState().sleepTimerEndAt).toBe(1899999999000);

    nextTimerMode = 'delay';
    const pendingBeforeExpire = ctrl.setMusicSleepTimer(30);
    bridge.__emitMusicActionForTest({ action: 'sleepTimerEnded' });
    resolveDelayedTimer({ ok: true, sleepTimerEndAt: Date.now() + 1800000 });
    expect(await pendingBeforeExpire).toBe(false);
    expect(storeMod.musicStore.getState().sleepTimerEndAt).toBeNull();
  });

  it('轻优化 1 & 2: 在线切换音质保留播放进度（播放中与暂停续播）；「播完本曲」阻止切下一首并自动停止', async () => {
    const playCalls: Array<{ trackId: string; url: string; startPositionMs?: number }> = [];
    const timerCalls: Array<{ durationSec: number; stopAfterCurrentTrack?: boolean }> = [];

    const mockPlugin = {
      httpRequest: vi.fn(async (opts: { url: string }) => ({
        statusCode: 200,
        body: JSON.stringify({ url: opts.url }),
        headers: {},
        finalUrl: opts.url,
      })),
      play: vi.fn(async (opts: any) => {
        playCalls.push({ trackId: opts.trackId, url: opts.url, startPositionMs: opts.startPositionMs });
        return { ok: true };
      }),
      pause: vi.fn(async () => ({ ok: true })),
      resume: vi.fn(async () => ({ ok: true })),
      stop: vi.fn(async () => ({ ok: true })),
      setSleepTimer: vi.fn(async (opts: any) => {
        timerCalls.push(opts);
        return { ok: true, sleepTimerEndAt: 0, stopAfterCurrentTrack: Boolean(opts.stopAfterCurrentTrack) };
      }),
      syncPlaybackQueue: vi.fn(async () => ({ ok: true, count: 2 })),
      syncLxScript: vi.fn(async () => ({ ok: true })),
      setLyrics: vi.fn(async () => ({ ok: true })),
      listCachedTracks: vi.fn(async () => ({ items: [], totalBytes: 0 })),
      addListener: vi.fn(() => Promise.resolve({ remove: async () => {} })),
    };
    (globalThis as any).window = (globalThis as any).window || {};
    (globalThis as any).window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: { MusicPlayer: mockPlugin },
    };

    const storeMod = await import('../../src/features/extensions/music/musicStore');
    const ctrl = await import('../../src/features/extensions/music/musicController');
    const bridge = await import('../../src/features/extensions/music/nativeMusicBridge');

    const httpSrc: MusicSourceConfig = {
      id: 'http_q',
      kind: 'custom_http',
      name: 'HTTP',
      enabled: true,
      addedAt: 1,
      playUrlTemplate: 'https://cdn.example.com/stream?id={id}&q={quality}',
    };
    expect(storeMod.addOrUpdateSource(httpSrc)).toBe(true);
    const t1: MusicTrack = {
      id: 'http_q:custom:s1',
      rawId: 's1',
      sourceId: 'http_q',
      sourceKind: 'custom_http',
      platform: 'custom',
      title: 'Track 1',
      artist: 'Artist',
      durationSec: 200,
    };
    const t2: MusicTrack = {
      id: 'http_q:custom:s2',
      rawId: 's2',
      sourceId: 'http_q',
      sourceKind: 'custom_http',
      platform: 'custom',
      title: 'Track 2',
      artist: 'Artist',
      durationSec: 210,
    };

    // 1a. 播放中切换音质 → 保留当前进度 68400ms
    await ctrl.playTrack(t1, [t1, t2]);
    bridge.__emitMusicStateForTest({
      status: 'playing',
      trackId: t1.id,
      positionMs: 68400,
      durationMs: 200000,
      sleepTimerEndAt: 0,
    });
    await ctrl.changeMusicQuality('flac');
    const flacPlay = playCalls[playCalls.length - 1];
    expect(flacPlay.url).toContain('q=flac');
    expect(flacPlay.startPositionMs).toBe(68400);
    expect(storeMod.musicStore.getState().positionMs).toBe(68400);

    // 1b. 暂停态切换音质 → 不自动出声（守住 F13），点击续播后按新音质从 92000ms 续播
    bridge.__emitMusicStateForTest({
      status: 'playing',
      trackId: t1.id,
      positionMs: 92000,
      durationMs: 200000,
      sleepTimerEndAt: 0,
    });
    await ctrl.togglePlayPause();
    expect(storeMod.musicStore.getState().status).toBe('paused');
    const playsBeforePausedSwitch = playCalls.length;
    await ctrl.changeMusicQuality('128k');
    expect(playCalls.length).toBe(playsBeforePausedSwitch);
    expect(storeMod.musicStore.getState().status).toBe('paused');

    await ctrl.togglePlayPause();
    const resumedPlay = playCalls[playCalls.length - 1];
    expect(resumedPlay.url).toContain('q=128k');
    expect(resumedPlay.startPositionMs).toBe(92000);

    // 2. 助眠定时「播完本曲后停止」：曲终停播、不切到 t2、状态归位
    bridge.__emitMusicStateForTest({
      status: 'playing',
      trackId: t1.id,
      positionMs: 198000,
      durationMs: 200000,
      sleepTimerEndAt: 0,
    });
    expect(await ctrl.setMusicSleepTimer('after_track')).toBe(true);
    expect(timerCalls[timerCalls.length - 1]).toEqual({ durationSec: 0, stopAfterCurrentTrack: true });
    expect(storeMod.musicStore.getState().sleepTimerStopAfterTrack).toBe(true);
    expect(storeMod.musicStore.getState().sleepTimerEndAt).toBeNull();

    const playsBeforeEnd = playCalls.length;
    bridge.__emitMusicActionForTest({ action: 'ended' });
    await ctrl.__flushMusicControllerTasksForTest({ cancelLyrics: true });

    expect(playCalls.length).toBe(playsBeforeEnd); // 绝不切播 t2
    expect(storeMod.musicStore.getState().currentTrack?.id).toBe(t1.id);
    expect(storeMod.musicStore.getState().status).toBe('paused');
    expect(storeMod.musicStore.getState().sleepTimerStopAfterTrack).toBe(false);
  });
});
