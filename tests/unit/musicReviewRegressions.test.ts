import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __flushMusicControllerTasksForTest,
  __resetMusicControllerCacheForTest,
  cacheTrackOffline,
  changeMusicQuality,
  clearAllOfflineMusicCache,
  playNextTrack,
  playPrevTrack,
  playTrack,
  refreshOfflineCacheIndex,
  removeTrackOfflineCache,
  setMusicSleepTimer,
  stopAndDismissMusic,
  syncNativePlaybackEngine,
  syncPlaybackStateFromNative,
} from '../../src/features/extensions/music/musicController';
import {
  addOrUpdateSource,
  clearRecentTracks,
  DEFAULT_DESKTOP_LYRIC_CONFIG,
  importFavoriteTracksSafe,
  musicStore,
  removeFavoriteTracksSafe,
  removeSource,
  sanitizeTrackForBackup,
  toggleFavoriteTrackSafe,
} from '../../src/features/extensions/music/musicStore';
import {
  __emitMusicActionForTest,
  musicBridgeClearCache,
  normalizeMusicHttpsUrl,
} from '../../src/features/extensions/music/nativeMusicBridge';
import {
  normalizeTrackList,
  pickBestCrossPlatformMatch,
  searchPublicMetadataForPlatform,
} from '../../src/features/extensions/music/platformSearch';
import { fetchExternalPlaylist } from '../../src/features/extensions/music/playlistImporter';
import {
  fetchTrackLyricBundle,
  resolveTrackStream,
  searchTracks,
} from '../../src/features/extensions/music/sourceAdapters';
import { listBackupSlices } from '../../src/shared/storage/registry';
import type { MusicSourceConfig, MusicTrack } from '../../src/features/extensions/music/types';

function makeTrack(overrides: Partial<MusicTrack> & { id: string }): MusicTrack {
  return {
    rawId: overrides.rawId ?? overrides.id,
    sourceId: overrides.sourceId ?? 'src_1',
    platform: overrides.platform ?? 'kw',
    title: overrides.title ?? `Track ${overrides.id}`,
    artist: overrides.artist ?? 'Artist',
    ...overrides,
  };
}

describe('music review regressions (M03–M21 & R03/R05/R07/R09)', () => {
  beforeEach(async () => {
    vi.useRealTimers();
    await __flushMusicControllerTasksForTest({ cancelLyrics: true });
    vi.restoreAllMocks();
    delete (globalThis as any).window?.Capacitor;
    __resetMusicControllerCacheForTest();
    await musicBridgeClearCache();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 200 }));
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
      engineDiagnostic: null,
      cachedMap: {},
      cachingIds: {},
      batchCacheProgress: null,
      playerSheetOpen: false,
      queueSheetOpen: false,
      desktopLyricSheetOpen: false,
      miniDismissed: false,
    });
  });

  afterEach(async () => {
    vi.useRealTimers();
    await __flushMusicControllerTasksForTest({ cancelLyrics: true });
    __resetMusicControllerCacheForTest();
    vi.restoreAllMocks();
    if ((globalThis as any).window) {
      delete (globalThis as any).window.Capacitor;
    }
  });

  it('M03: 备份导出全面脱敏 LX scriptUrl/customSearchUrl、封面 userinfo/签名参数与嵌套 extra 凭据', () => {
    const lxSrc: MusicSourceConfig = {
      id: 'lx_sec',
      kind: 'lx_script',
      name: 'LX Source',
      enabled: true,
      addedAt: 1,
      scriptCode: '// @name LX',
      scriptUrl: 'https://user:pw@cdn.example.com/source.js?token=SECRET_DL_TOK#frag',
      customSearchUrl: 'https://api.example.com/search?q={query}&api_key=SECRET_SEARCH_KEY&limit=20',
    };
    expect(addOrUpdateSource(lxSrc)).toBe(true);

    const dirtyTrack: MusicTrack = {
      id: 'lx_sec:tx:mid1',
      rawId: 'mid1',
      sourceId: 'lx_sec',
      platform: 'tx',
      title: 'Night',
      artist: 'Aurora',
      coverUrl: 'https://alice:pw@img.example.com/a.jpg?access_token=SECRET_COVER&sig=SIG123',
      directUrl: 'https://cdn.example.com/play.mp3?signature=SECRET_SIG',
      extra: {
        songmid: 'mid1',
        id: '987',
        lrcUrl: 'https://cdn.example.com/lrc?access_token=SECRET_LRC',
        metadata: { accessToken: 'NESTED_SECRET_TOKEN' },
      } as Record<string, unknown>,
    };
    expect(toggleFavoriteTrackSafe(dirtyTrack).ok).toBe(true);

    const slice = listBackupSlices().find((s) => s.id === 'music_extension');
    const exported = slice?.exportSlice();
    const rawJson = JSON.stringify(exported);

    expect(rawJson).not.toContain('SECRET_DL_TOK');
    expect(rawJson).not.toContain('SECRET_SEARCH_KEY');
    expect(rawJson).not.toContain('SECRET_COVER');
    expect(rawJson).not.toContain('SIG123');
    expect(rawJson).not.toContain('SECRET_SIG');
    expect(rawJson).not.toContain('SECRET_LRC');
    expect(rawJson).not.toContain('NESTED_SECRET_TOKEN');
    expect(rawJson).not.toContain('alice:pw');
    expect(rawJson).not.toContain('user:pw');

    // 必要的非敏感 LX 元数据仍保留
    const expSources = (exported as any).sources as MusicSourceConfig[];
    expect(expSources[0].scriptUrl).toBe('https://cdn.example.com/source.js');
    expect(expSources[0].customSearchUrl).toContain('{query}');
    expect(expSources[0].customSearchUrl).toContain('limit=20');
    const expFav = (exported as any).favorites[0] as MusicTrack;
    expect(expFav.extra?.songmid).toBe('mid1');
    expect(expFav.extra?.id).toBe('987');
  });

  it('M04: localStorage 写盘失败时不提交内存脏状态并明确返回失败', () => {
    const storeMap = new Map<string, string>();
    let failWrites = false;
    const prevStorage = (globalThis as any).localStorage;
    (globalThis as any).localStorage = {
      getItem: (k: string) => storeMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (failWrites) throw new Error('QuotaExceededError');
        storeMap.set(k, v);
      },
      removeItem: (k: string) => storeMap.delete(k),
      clear: () => storeMap.clear(),
    };

    try {
      const src: MusicSourceConfig = {
        id: 'sub_ok',
        kind: 'subsonic',
        name: 'Home',
        enabled: true,
        addedAt: 1,
        serverUrl: 'https://music.example.com',
        username: 'u',
        password: 'p',
      };
      expect(addOrUpdateSource(src)).toBe(true);
      const fav = makeTrack({ id: 'sub_ok:custom:1', sourceId: 'sub_ok', platform: 'custom' });
      expect(toggleFavoriteTrackSafe(fav).ok).toBe(true);

      failWrites = true;

      // 新增音源失败：内存不变
      expect(addOrUpdateSource({ ...src, id: 'sub_fail', name: 'Fail' })).toBe(false);
      expect(musicStore.getState().sources.map((s) => s.id)).toEqual(['sub_ok']);

      // 删除音源失败：内存不变
      expect(removeSource('sub_ok')).toBe(false);
      expect(musicStore.getState().sources.map((s) => s.id)).toEqual(['sub_ok']);

      // 收藏/导入/移出失败：内存均不变
      const fav2 = makeTrack({ id: 'sub_ok:custom:2', sourceId: 'sub_ok', platform: 'custom' });
      expect(toggleFavoriteTrackSafe(fav2).ok).toBe(false);
      expect(musicStore.getState().favorites.length).toBe(1);

      const imp = importFavoriteTracksSafe([fav2]);
      expect(imp.ok).toBe(false);
      expect(imp.added).toBe(0);
      expect(musicStore.getState().favorites.length).toBe(1);

      const rem = removeFavoriteTracksSafe(['sub_ok:custom:1']);
      expect(rem.ok).toBe(false);
      expect(musicStore.getState().favorites.length).toBe(1);

      musicStore.setState({ recentTracks: [fav] });
      expect(clearRecentTracks()).toBe(false);
      expect(musicStore.getState().recentTracks.length).toBe(1);
    } finally {
      if (prevStorage === undefined) delete (globalThis as any).localStorage;
      else (globalThis as any).localStorage = prevStorage;
    }
  });

  it('M15: 备份导入拒收非字符串 album 或缺失 platform 的畸形曲目，防止渲染层崩溃', () => {
    const slice = listBackupSlices().find((s) => s.id === 'music_extension');
    slice?.importSlice({
      favorites: [
        {
          id: 'bad:1',
          rawId: '1',
          sourceId: 's1',
          platform: 'kw',
          title: 'Bad Album',
          artist: 'A',
          album: { title: '错误类型' },
        },
        {
          id: 'bad:2',
          rawId: '2',
          sourceId: 's1',
          title: 'Missing Platform',
          artist: 'A',
        },
        {
          id: 'good:3',
          rawId: '3',
          sourceId: 's1',
          platform: 'kw',
          title: 'Valid Song',
          artist: 'Valid Artist',
          album: 'Valid Album',
        },
      ],
    });
    const favs = musicStore.getState().favorites;
    expect(favs.map((f) => f.id)).toEqual(['good:3']);
    expect(sanitizeTrackForBackup({ ...favs[0], album: { bad: 1 } as unknown as string }).album).toBeUndefined();
  });

  it('M05 & M06 & M08 & M14: 旧 stop/getStatus/setSleepTimer 回执与同步失败不污染新会话，sleepTimerEnded 收敛 loading', async () => {
    let resolveStop!: () => void;
    let resolveStatus!: (v: any) => void;
    let resolveTimer15!: (v: any) => void;
    let queueSyncCalls = 0;

    const mockPlugin = {
      play: vi.fn(async () => ({ ok: true })),
      pause: vi.fn(async () => ({ ok: true })),
      resume: vi.fn(async () => ({ ok: true })),
      stop: vi.fn(() => new Promise<{ ok: boolean }>((r) => { resolveStop = () => r({ ok: true }); })),
      getStatus: vi.fn(() => new Promise((r) => { resolveStatus = r; })),
      setSleepTimer: vi.fn(({ durationSec }: { durationSec: number }) => {
        if (durationSec === 900) {
          return new Promise<{ ok: boolean }>((r) => { resolveTimer15 = r; });
        }
        return Promise.resolve({ ok: true });
      }),
      syncPlaybackQueue: vi.fn(async () => {
        queueSyncCalls += 1;
        if (queueSyncCalls === 1) throw new Error('bridge busy');
        return { ok: true, count: 1 };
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

    const src: MusicSourceConfig = {
      id: 'sub_race',
      kind: 'subsonic',
      name: 'Sub',
      enabled: true,
      addedAt: 1,
      serverUrl: 'https://music.example.com',
      username: 'u',
      password: 'p',
    };
    addOrUpdateSource(src);
    const tA = makeTrack({ id: 'sub_race:custom:a', rawId: 'a', sourceId: 'sub_race', platform: 'custom', title: 'Song A' });
    const tB = makeTrack({ id: 'sub_race:custom:b', rawId: 'b', sourceId: 'sub_race', platform: 'custom', title: 'Song B' });
    musicStore.setState({ queue: [tA, tB] });

    // M08: 第一次 syncPlaybackQueue 抛错后，二次调用应自动重试而非跳过
    await syncNativePlaybackEngine(false);
    expect(queueSyncCalls).toBe(1);
    await syncNativePlaybackEngine(false);
    expect(queueSyncCalls).toBe(2);

    // M05: stop 挂起期间点播 B，旧 stop 返回不得清空 B
    await playTrack(tA, [tA, tB]);
    const stopP = stopAndDismissMusic();
    await playTrack(tB, [tA, tB]);
    resolveStop();
    await stopP;
    expect(musicStore.getState().currentTrack?.id).toBe(tB.id);

    // M06: 前台 getStatus 查询挂起期间点播 A，旧 B 快照不得覆盖 A
    const statusP = syncPlaybackStateFromNative();
    await playTrack(tA, [tA, tB]);
    resolveStatus({ status: 'playing', trackId: tB.id, positionMs: 1000, durationMs: 60000, sleepTimerEndAt: 0 });
    await statusP;
    expect(musicStore.getState().currentTrack?.id).toBe(tA.id);

    // M14a: 设置 15 分钟挂起，随后取消成功，旧 15 分钟回执返回不得恢复假倒计时
    const timer15P = setMusicSleepTimer(15);
    await setMusicSleepTimer(null);
    resolveTimer15({ ok: true });
    await timer15P;
    expect(musicStore.getState().sleepTimerEndAt).toBeNull();
    expect(musicStore.getState().sleepTimerMinutes).toBeNull();

    // M14b: loading 状态收到 sleepTimerEnded 时应收敛为 paused 且结束 lyricsLoading
    musicStore.setState({ status: 'loading', lyricsLoading: true, sleepTimerEndAt: Date.now() + 1000 });
    __emitMusicActionForTest({ action: 'sleepTimerEnded' });
    expect(musicStore.getState().status).toBe('paused');
    expect(musicStore.getState().lyricsLoading).toBe(false);
    expect(musicStore.getState().sleepTimerEndAt).toBeNull();
  });

  it('M07 & R09: 旧 listCache 不复活已删除条目，清空缓存阻止在途下载回填', async () => {
    let resolveList!: (v: any) => void;
    let resolveDownload!: (v: any) => void;
    const removeSpy = vi.fn(async () => ({ removed: true }));

    const mockPlugin = {
      listCachedTracks: vi.fn(() => new Promise((r) => { resolveList = r; })),
      removeCachedTrack: removeSpy,
      clearCache: vi.fn(async () => ({ ok: true })),
      cacheTrack: vi.fn(() => new Promise((r) => { resolveDownload = r; })),
      syncPlaybackQueue: vi.fn(async () => ({ ok: true, count: 0 })),
      syncLxScript: vi.fn(async () => ({ ok: true })),
      addListener: vi.fn(() => Promise.resolve({ remove: async () => {} })),
    };
    (globalThis as any).window = (globalThis as any).window || {};
    (globalThis as any).window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: { MusicPlayer: mockPlugin },
    };

    const src: MusicSourceConfig = {
      id: 'sub_c',
      kind: 'subsonic',
      name: 'Sub',
      enabled: true,
      addedAt: 1,
      serverUrl: 'https://music.example.com',
      username: 'u',
      password: 'p',
    };
    addOrUpdateSource(src);
    const tA = makeTrack({ id: 'sub_c:custom:a', rawId: 'a', sourceId: 'sub_c', platform: 'custom' });
    musicStore.setState({ cachedMap: { [tA.id]: 10240 } });

    // M07: 旧 listCache 发起后删除 A，旧回执返回不得复活 A
    const refreshP = refreshOfflineCacheIndex();
    await removeTrackOfflineCache(tA.id);
    resolveList({ items: [{ trackId: tA.id, sizeBytes: 10240 }], totalBytes: 10240 });
    await refreshP;
    expect(musicStore.getState().cachedMap[tA.id]).toBeUndefined();

    // R09: 下载挂起期间清空缓存，下载完成后不得回填 cachedMap
    const cacheP = cacheTrackOffline(tA, { silentToast: true });
    await Promise.resolve();
    await Promise.resolve();
    await clearAllOfflineMusicCache();
    resolveDownload({ trackId: tA.id, sizeBytes: 20480 });
    const ok = await cacheP;
    expect(ok).toBe(false);
    expect(musicStore.getState().cachedMap[tA.id]).toBeUndefined();
    expect(removeSpy).toHaveBeenCalledWith({ trackId: tA.id });
  });

  it('M12 & M13 & R03: 保留 QQ 数字 songid、加载中切换音质生效、非法模板下 directUrl fail-closed', async () => {
    // R03: 非法 playUrlTemplate/searchUrlTemplate 时绝不给第三方 directUrl 附带 Authorization
    const badHttpSrc: MusicSourceConfig = {
      id: 'http_bad',
      kind: 'custom_http',
      name: 'Bad',
      enabled: true,
      addedAt: 1,
      searchUrlTemplate: 'not-a-valid-url',
      authHeader: 'Bearer TOP_SECRET',
    };
    const directRes = await resolveTrackStream(
      badHttpSrc,
      makeTrack({
        id: 'http_bad:custom:1',
        sourceId: 'http_bad',
        platform: 'custom',
        directUrl: 'https://thirdparty.cdn.example/song.mp3',
      }),
      '320k',
    );
    expect(directRes.headers).toBeUndefined();

    // M12: QQ extra.id (数字 987) 不应被 songmid (SYNTHMID) 覆写
    const seenIds: string[] = [];
    const seenQualities: string[] = [];
    const lxScript = `
      const { EVENT_NAMES, on, send } = globalThis.lx;
      on(EVENT_NAMES.request, async ({ action, info }) => {
        if (action === 'musicUrl') {
          globalThis.__lastMusicInfo = info.musicInfo;
          globalThis.__lastQual = info.type;
          return 'https://stream.example.com/' + info.musicInfo.id + '/' + info.type + '.mp3';
        }
      });
      send(EVENT_NAMES.inited, { sources: { tx: { actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'] } } });
    `;
    const lxSrc: MusicSourceConfig = {
      id: 'lx_qq',
      kind: 'lx_script',
      name: 'LX QQ',
      enabled: true,
      addedAt: 1,
      scriptCode: lxScript,
      lxSources: { tx: { name: 'QQ', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'] } },
    };
    const qqTrack = makeTrack({
      id: 'lx_qq:tx:SYNTHMID',
      rawId: 'SYNTHMID',
      sourceId: 'lx_qq',
      platform: 'tx',
      extra: { id: '987', songmid: 'SYNTHMID' },
    });
    const stream = await resolveTrackStream(lxSrc, qqTrack, '320k');
    seenIds.push((globalThis as any).__lastMusicInfo?.id);
    seenQualities.push((globalThis as any).__lastQual);
    expect(seenIds[0]).toBe('987');
    expect((globalThis as any).__lastMusicInfo?.songmid).toBe('SYNTHMID');
    expect(stream.url).toBe('https://stream.example.com/987/320k.mp3');

    // M13: loading 状态下切换音质应按新音质重新拉流
    addOrUpdateSource(lxSrc);
    const playCalls: string[] = [];
    const mockPlugin = {
      play: vi.fn(async (opts: any) => {
        playCalls.push(opts.url);
        return { ok: true };
      }),
      pause: vi.fn(async () => ({ ok: true })),
      syncPlaybackQueue: vi.fn(async () => ({ ok: true, count: 1 })),
      syncLxScript: vi.fn(async () => ({ ok: true })),
      setLyrics: vi.fn(async () => ({ ok: true })),
      addListener: vi.fn(() => Promise.resolve({ remove: async () => {} })),
    };
    (globalThis as any).window = (globalThis as any).window || {};
    (globalThis as any).window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: { MusicPlayer: mockPlugin },
    };
    musicStore.setState({ quality: '320k', currentTrack: qqTrack, queue: [qqTrack], status: 'loading' });
    await playTrack(qqTrack, [qqTrack]);
    // 仍在 loading 时切换为 flac
    musicStore.setState({ status: 'loading' });
    await changeMusicQuality('flac');
    expect(playCalls[playCalls.length - 1]).toBe('https://stream.example.com/987/flac.mp3');
    // 停止后台歌词拉取，避免泄漏 fetch 到后续用例
    mockPlugin.pause.mockClear();
    __resetMusicControllerCacheForTest();
  });

  it('M16, M17, M18, M20, M21 & R05: 歌词拒收错误页、元数据不出现 [object Object]、错误分类准确、拒收翻唱/现场、歌单保序与 IPv6 回环阻断', async () => {
    // R05: 阻断十六进制 IPv4-mapped IPv6 回环
    expect(normalizeMusicHttpsUrl('https://[::ffff:7f00:1]/secret')).toBeNull();
    expect(normalizeMusicHttpsUrl('https://[::ffff:a9fe:a9fe]/meta')).toBeNull();
    expect(normalizeMusicHttpsUrl('https://sub.localhost/api')).toBeNull();

    // M17: ar 分支可达且 singer 数组 / album 对象绝不变成 [object Object]
    const norm = normalizeTrackList(
      [
        { id: '1', name: 'Song 1', ar: [{ name: 'Artist A' }, { name: 'Artist B' }], album: { name: 'Album X' } },
        { id: '2', name: 'Song 2', singer: [{ name: 'Singer C' }], album: { title: 'Album Y' } },
      ],
      's1',
      'wy',
    );
    expect(norm[0].artist).toBe('Artist A / Artist B');
    expect(norm[0].album).toBe('Album X');
    expect(norm[1].artist).toBe('Singer C');
    expect(norm[1].album).toBe('Album Y');

    // M20: 拒收 Live / Cover / Tribute Band 变体，仅接受原版/专辑版
    const origTarget = makeTrack({
      id: 't:0',
      title: 'Synthetic Song',
      artist: 'Fixture Singer',
      durationSec: 210,
    });
    expect(
      pickBestCrossPlatformMatch(origTarget, [
        makeTrack({
          id: 't:live',
          title: 'Synthetic Song (Live)',
          artist: 'Fixture Singer Tribute Band',
          durationSec: 211,
        }),
        makeTrack({
          id: 't:live2',
          title: 'Synthetic Song (Live)',
          artist: 'Fixture Singer',
          durationSec: 210,
        }),
      ]),
    ).toBeNull();

    // M16: Subsonic 500/failed 与 custom_http 401 HTML 错误页绝不作为正常歌词返回
    const subSrc: MusicSourceConfig = {
      id: 'sub_lrc',
      kind: 'subsonic',
      name: 'Sub',
      enabled: true,
      addedAt: 1,
      serverUrl: 'https://music.example.com',
      username: 'u',
      password: 'p',
    };
    const httpSrc: MusicSourceConfig = {
      id: 'http_lrc',
      kind: 'custom_http',
      name: 'Http',
      enabled: true,
      addedAt: 1,
      searchUrlTemplate: 'https://api.example.com/s?q={query}',
      lyricUrlTemplate: 'https://api.example.com/lrc?id={id}',
    };
    // M16–M21: 按 URL 精确路由 fetch 替身，杜绝后台异步歌词竞态串味
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/rest/getLyrics.view')) {
        return new Response(JSON.stringify({ 'subsonic-response': { status: 'failed', lyrics: { value: 'leaked' } } }), { status: 200 });
      }
      if (url.includes('api.example.com/lrc')) {
        return new Response('<html><body>401 Unauthorized</body></html>', { status: 401 });
      }
      if (url.includes('music.163.com/api/search/get/web')) {
        return new Response(JSON.stringify({ code: 401 }), { status: 200 });
      }
      if (url.includes('/rest/search3.view')) {
        return new Response(JSON.stringify({ 'subsonic-response': { status: 'ok', searchResult3: { song: 'malformed' } } }), { status: 200 });
      }
      if (url.includes('c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg') || url.includes('u.y.qq.com/cgi-bin/musics.fcg')) {
        return new Response('Service Unavailable', { status: 503 });
      }
      if (url.includes('music.163.com/api/v6/playlist/detail')) {
        return new Response(
          JSON.stringify({
            playlist: {
              name: 'Order Test',
              trackCount: 3,
              tracks: [{ id: 2, name: 'Second', ar: [{ name: 'A' }] }],
              trackIds: [{ id: 1 }, { id: 2 }, { id: 3 }],
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('music.163.com/api/v3/song/detail')) {
        return new Response(
          JSON.stringify({
            songs: [
              { id: 3, name: 'Third', ar: [{ name: 'A' }] },
              { id: 1, name: 'First', ar: [{ name: 'A' }] },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const subLrc = await fetchTrackLyricBundle(subSrc, makeTrack({ id: 'sub_lrc:custom:1', sourceId: 'sub_lrc', platform: 'custom' }));
    expect(subLrc.main).toBe('');

    const httpLrc = await fetchTrackLyricBundle(httpSrc, makeTrack({ id: 'http_lrc:custom:1', sourceId: 'http_lrc', platform: 'custom' }));
    expect(httpLrc.main).toBe('');

    // M18a: 公共搜索 HTTP 200 业务错误码抛出可读异常，不冒充空列表
    await expect(searchPublicMetadataForPlatform('test', 's1', 'wy')).rejects.toThrow(/401/);

    // M18b: Subsonic 异常 song 结构不抛裸 TypeError
    await expect(searchTracks(subSrc, 'test')).resolves.toEqual([]);

    // M18c: QQ 歌单双通道均 HTTP 503 时报服务不可用，不误导公开个人主页
    await expect(fetchExternalPlaylist('12345678', 's1', { preferredPlatform: 'tx' })).rejects.toThrow(/503/);

    // M21: 网易云歌单补全缺项后严格恢复原始 trackIds 曲序 (1, 2, 3)
    const pl = await fetchExternalPlaylist('99988877', 's1', { preferredPlatform: 'wy' });
    expect(pl.tracks.map((t) => t.rawId)).toEqual(['1', '2', '3']);
    fetchSpy.mockRestore();
  });

  it('M19: 随机播放跨轮后点击「上一首」精准退回旧轮刚刚听完的一首，再点「下一首」可前进回来', async () => {
    const src: MusicSourceConfig = {
      id: 'sub_shuf',
      kind: 'subsonic',
      name: 'Sub',
      enabled: true,
      addedAt: 1,
      serverUrl: 'https://music.example.com',
      username: 'u',
      password: 'p',
    };
    addOrUpdateSource(src);
    const tracks = ['a', 'b', 'c', 'd'].map((k) =>
      makeTrack({ id: `sub_shuf:custom:${k}`, rawId: k, sourceId: 'sub_shuf', platform: 'custom', title: `Song ${k}` }),
    );
    musicStore.setState({ loopMode: 'shuffle', queue: tracks });

    // 完整播放第 1 轮 4 首，再推进至第 2 轮首曲
    await playTrack(tracks[0], tracks, { freshShuffleDeck: true });
    const played: string[] = [musicStore.getState().currentTrack!.id];
    for (let i = 0; i < 4; i += 1) {
      await playNextTrack();
      played.push(musicStore.getState().currentTrack!.id);
    }
    const lastOfRound1 = played[3];
    const firstOfRound2 = played[4];
    expect(firstOfRound2).not.toBe(lastOfRound1);

    // 跨轮后点「上一首」，必须严格返回旧轮刚刚听完的 lastOfRound1
    await playPrevTrack();
    expect(musicStore.getState().currentTrack?.id).toBe(lastOfRound1);

    // 再点「下一首」，精准回到 firstOfRound2
    await playNextTrack();
    expect(musicStore.getState().currentTrack?.id).toBe(firstOfRound2);
  });
});
