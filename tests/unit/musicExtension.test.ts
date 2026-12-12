import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  countTranslatedLines,
  findActiveLyricIndex,
  isForeignLyricText,
  mergeBilingualLrc,
  parseLrc,
} from '../../src/features/extensions/music/lrcParser';
import { bootLxSandbox, parseLxScriptMeta } from '../../src/features/extensions/music/lxSandboxRunner';
import {
  __flushMusicControllerTasksForTest,
  __getShuffleOrderForTest,
  __resetMusicControllerCacheForTest,
  cacheTracksBatchOffline,
  pauseMusic,
  playFavoritePlaylist,
  playNextInQueue,
  playNextTrack,
  playPrevTrack,
  playTrack,
  removeTrackOfflineCache,
  syncFavoritesManifestToNative,
  syncNativePlaybackEngine,
  syncPlaybackStateFromNative,
  toggleAutoCacheEnabled,
  togglePlayPause,
  toggleTranslationDisplay,
} from '../../src/features/extensions/music/musicController';
import {
  getCachedTrackBytes,
  toMusicCacheKey,
} from '../../src/features/extensions/music/musicFormatters';
import { parseKuwoJson } from '../../src/features/extensions/music/platformSearch';
import {
  addOrUpdateSource,
  clearRecentTracks,
  clearUpcomingQueue,
  DEFAULT_DESKTOP_LYRIC_CONFIG,
  enqueuePlayNext,
  importFavoriteTracks,
  MAX_RECENT_TRACKS,
  musicStore,
  patchDesktopLyric,
  recordRecentTrack,
  removeFavoriteTracks,
  removeFromQueue,
  removeSource,
  sanitizeDesktopLyricConfig,
  toggleFavoriteTrack,
} from '../../src/features/extensions/music/musicStore';
import {
  __emitMusicActionForTest,
  __emitMusicStateForTest,
  musicBridgeCacheLyric,
  musicBridgeClearCache,
  normalizeMusicHttpsUrl,
} from '../../src/features/extensions/music/nativeMusicBridge';
import {
  fetchExternalPlaylist,
  parsePlaylistInput,
} from '../../src/features/extensions/music/playlistImporter';
import {
  buildQualityFallbackOrder,
  decodeBase64Utf8,
  decodeHtmlEntities,
  fetchTrackLyricBundle,
  fillUrlTemplate,
  formatKuwoLrclistToLrc,
  md5Hex,
  pickBestCrossPlatformMatch,
  resolveTrackStream,
} from '../../src/features/extensions/music/sourceAdapters';
import { listBackupSlices } from '../../src/shared/storage/registry';
import { handleDeepLink, resetUIStore, uiStore } from '../../src/shared/store/uiStore';
import { claimAudioFocus, onAudioFocusClaimed } from '../../src/shared/utils/audioFocusBus';

describe('music extension core', () => {
  beforeEach(async () => {
    vi.useRealTimers();
    await __flushMusicControllerTasksForTest({ cancelLyrics: true });
    __resetMusicControllerCacheForTest();
    await musicBridgeClearCache();
    // 统一离线兜底模拟全局 fetch，杜绝任何用例意外发真实网络请求或跨用例异步串味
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
  });

  it('parseLrc 与 findActiveLyricIndex 正确解析多时间戳、排序及纯文本兜底', () => {
    const lrc = [
      '[ti:测试曲目]',
      '[00:12.50][00:02.00]副歌回环',
      '[00:06.250]中间一行',
    ].join('\n');
    const lines = parseLrc(lrc);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toEqual({ timeSec: 2, text: '副歌回环' });
    expect(lines[1]).toEqual({ timeSec: 6.25, text: '中间一行' });
    expect(lines[2]).toEqual({ timeSec: 12.5, text: '副歌回环' });

    expect(findActiveLyricIndex(lines, 1.5)).toBe(0);
    expect(findActiveLyricIndex(lines, 2.5)).toBe(0);
    expect(findActiveLyricIndex(lines, 7.0)).toBe(1);
    expect(findActiveLyricIndex(lines, 20.0)).toBe(2);

    const plain = parseLrc('第一行无时间\n第二行无时间');
    expect(plain).toHaveLength(2);
    expect(plain[0].timeSec).toBe(-1);
    expect(findActiveLyricIndex(plain, 5)).toBe(-1);
  });

  it('全平台歌词格式转换（酷我 lrclist / 酷狗 UTF-8 Base64 / QQ HTML 实体）无乱码', () => {
    const kwLrc = formatKuwoLrclistToLrc([
      { time: '0.0', lineLyric: '晴天 - 周杰伦' },
      { time: '65.25', lineLyric: '故事的小黄花' },
    ]);
    expect(kwLrc).toBe('[00:00.00]晴天 - 周杰伦\n[01:05.25]故事的小黄花');
    expect(parseLrc(kwLrc)).toEqual([
      { timeSec: 0, text: '晴天 - 周杰伦' },
      { timeSec: 65.25, text: '故事的小黄花' },
    ]);

    const utf8Bytes = new TextEncoder().encode('[00:02.50]故事的小黄花');
    let bin = '';
    utf8Bytes.forEach((b) => {
      bin += String.fromCharCode(b);
    });
    expect(decodeBase64Utf8(btoa(bin))).toBe('[00:02.50]故事的小黄花');

    expect(decodeHtmlEntities('[00&#58;01.00]It&apos;s &amp; &quot;OK&quot;')).toBe('[00:01.00]It\'s & "OK"');
  });

  it('normalizeMusicHttpsUrl 自动升级 http→https 并拦截本地 SSRF 地址', () => {
    expect(normalizeMusicHttpsUrl('http://cdn.music.example/a.mp3')).toBe('https://cdn.music.example/a.mp3');
    expect(normalizeMusicHttpsUrl('https://music.example.com/track')).toBe('https://music.example.com/track');
    expect(normalizeMusicHttpsUrl('http://127.0.0.1:8080/x')).toBeNull();
    expect(normalizeMusicHttpsUrl('https://localhost/api')).toBeNull();
    expect(normalizeMusicHttpsUrl('https://169.254.169.254/meta')).toBeNull();
    expect(normalizeMusicHttpsUrl('javascript:alert(1)')).toBeNull();
  });

  it('RFC1321 md5Hex、URL 模板与音质逐级回退顺序准确', () => {
    expect(md5Hex('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5Hex('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');

    expect(fillUrlTemplate('https://api.example.com/s?q={query}&id={id}', { query: '月光 夜', id: '42' })).toBe(
      'https://api.example.com/s?q=%E6%9C%88%E5%85%89%20%E5%A4%9C&id=42',
    );

    expect(buildQualityFallbackOrder('flac', ['128k', '320k', 'flac'])).toEqual(['flac', '320k', '128k']);
    expect(buildQualityFallbackOrder('flac', ['128k', '320k'])).toEqual(['320k', '128k']);
  });

  it('parseLxScriptMeta 与 bootLxSandbox 完整兼容洛雪脚本握手及请求调度', async () => {
    const code = `
      /**
       * @name 夜航船音源
       * @description 测试自定义脚本
       * @version 2.1.0
       * @author SomnaLab
       */
      const { EVENT_NAMES, on, send } = globalThis.lx;
      on(EVENT_NAMES.request, async ({ source, action, info }) => {
        if (action === 'musicUrl') {
          return 'https://stream.example.com/' + source + '/' + info.musicInfo.id + '/' + info.type + '.mp3';
        }
        return null;
      });
      send(EVENT_NAMES.inited, {
        sources: {
          wy: { name: '网易云', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'] },
        },
      });
    `;

    const meta = parseLxScriptMeta(code);
    expect(meta.name).toBe('夜航船音源');
    expect(meta.version).toBe('2.1.0');
    expect(meta.author).toBe('SomnaLab');

    const sandbox = await bootLxSandbox(code);
    expect(sandbox.sources.wy.qualitys).toEqual(['128k', '320k', 'flac']);
    const url = await sandbox.invokeRequest<string>({
      source: 'wy',
      action: 'musicUrl',
      info: { type: '320k', musicInfo: { id: '9988' } },
    });
    expect(url).toBe('https://stream.example.com/wy/9988/320k.mp3');
    sandbox.dispose();
  });

  it('未触发 inited 握手的非法洛雪脚本会被安全拒绝', async () => {
    await expect(bootLxSandbox('const x = 1 + 1;')).rejects.toThrow(/inited/);
  });

  it('audioFocusBus 实现白噪音与自定义音乐双向互斥通知', () => {
    const events: string[] = [];
    const unsub = onAudioFocusClaimed((ch) => events.push(ch));
    claimAudioFocus('music');
    claimAudioFocus('soundscape');
    unsub();
    claimAudioFocus('music');
    expect(events).toEqual(['music', 'soundscape']);
  });

  it('musicStore 备份切片导出时自动脱敏密码与鉴权头，并在恢复时保留本地凭据', () => {
    addOrUpdateSource({
      id: 'sub_1',
      kind: 'subsonic',
      name: '私有 Navidrome',
      enabled: true,
      addedAt: 1000,
      serverUrl: 'https://nav.example.com',
      username: 'alice',
      password: 'super-secret-password',
      authHeader: 'Bearer top-secret',
    });
    toggleFavoriteTrack({
      id: 'sub_1:custom:t1',
      rawId: 't1',
      sourceId: 'sub_1',
      platform: 'custom',
      title: '静夜思',
      artist: '晚风',
    });

    const slice = listBackupSlices().find((s) => s.id === 'music_extension');
    expect(slice).toBeDefined();

    const exported = slice!.exportSlice() as any;
    expect(exported.sources).toHaveLength(1);
    expect(exported.sources[0].password).toBeUndefined();
    expect(exported.sources[0].authHeader).toBeUndefined();
    expect(exported.favorites).toHaveLength(1);

    // 模拟备份导入：本地已存凭据应保留，收藏与音源元数据正常恢复
    slice!.importSlice({
      ...exported,
      favorites: [
        ...exported.favorites,
        {
          id: 'sub_1:custom:t2',
          rawId: 't2',
          sourceId: 'sub_1',
          platform: 'custom',
          title: '星海',
          artist: '夜航',
        },
      ],
    });

    const after = musicStore.getState();
    expect(after.favorites).toHaveLength(2);
    expect(after.sources[0].password).toBe('super-secret-password');
    expect(after.sources[0].authHeader).toBe('Bearer top-secret');

    removeSource('sub_1');
    expect(musicStore.getState().sources).toHaveLength(0);
  });

  it('mergeBilingualLrc 精确对齐双语译文，findActiveLyricIndex 响应 ±offsetSec 偏移', () => {
    const main = '[00:05.00]Moonlight on the steps\n[00:12.00]Breathe slowly\n[00:18.00]Sleep well';
    const trans = '[00:05.20]台阶上的月光\n[00:12.05]Breathe slowly\n[00:17.85]今夜好眠';
    const merged = mergeBilingualLrc(main, trans);
    expect(merged).toHaveLength(3);
    expect(merged[0].translation).toBe('台阶上的月光');
    // 与主歌词完全一致的译文不重复展示
    expect(merged[1].translation).toBeUndefined();
    expect(merged[2].translation).toBe('今夜好眠');

    expect(findActiveLyricIndex(merged, 11.5, 0)).toBe(0);
    expect(findActiveLyricIndex(merged, 11.5, 0.8)).toBe(1);
    expect(findActiveLyricIndex(merged, 12.2, -0.5)).toBe(0);
  });

  it('待播队列插队（下一首播放）、单曲移除与清空待播行为准确', () => {
    const t1 = { id: 's:wy:1', rawId: '1', sourceId: 's', platform: 'wy' as const, title: '一', artist: 'A' };
    const t2 = { id: 's:wy:2', rawId: '2', sourceId: 's', platform: 'wy' as const, title: '二', artist: 'B' };
    const t3 = { id: 's:wy:3', rawId: '3', sourceId: 's', platform: 'wy' as const, title: '三', artist: 'C' };

    musicStore.setState({ queue: [t1, t2], currentTrack: t1 });
    enqueuePlayNext(t3);
    expect(musicStore.getState().queue.map((t) => t.id)).toEqual(['s:wy:1', 's:wy:3', 's:wy:2']);

    // 将队尾 t2 插队到 t1 之后应去重移动而非重复添加
    enqueuePlayNext(t2);
    expect(musicStore.getState().queue.map((t) => t.id)).toEqual(['s:wy:1', 's:wy:2', 's:wy:3']);

    removeFromQueue('s:wy:2');
    expect(musicStore.getState().queue.map((t) => t.id)).toEqual(['s:wy:1', 's:wy:3']);

    clearUpcomingQueue();
    expect(musicStore.getState().queue.map((t) => t.id)).toEqual(['s:wy:1']);
  });

  it('桌面歌词配置越界裁剪与全量备份导出/恢复闭环', () => {
    const clamped = sanitizeDesktopLyricConfig({
      enabled: true,
      locked: true,
      twoLines: false,
      style: 'capsule',
      fontSp: 99,
    });
    expect(clamped).toEqual({
      enabled: true,
      locked: true,
      twoLines: false,
      style: 'capsule',
      fontSp: 22,
    });

    patchDesktopLyric({ enabled: true, style: 'capsule', fontSp: 19, twoLines: false });
    const slice = listBackupSlices().find((s) => s.id === 'music_extension');
    const exported = slice!.exportSlice() as any;
    expect(exported.desktopLyric).toMatchObject({ enabled: true, style: 'capsule', fontSp: 19, twoLines: false });

    patchDesktopLyric({ ...DEFAULT_DESKTOP_LYRIC_CONFIG });
    slice!.importSlice(exported);
    expect(musicStore.getState().desktopLyric).toMatchObject({
      enabled: true,
      style: 'capsule',
      fontSp: 19,
      twoLines: false,
    });
  });

  it('离线缓存曲目优先读取本地 .lrc 双语歌词且零网络请求', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    fetchSpy.mockClear();
    const track = {
      id: 'offline:wy:100',
      rawId: '100',
      sourceId: 'offline',
      platform: 'wy' as const,
      title: '离线夜曲',
      artist: '静夜',
    };
    await musicBridgeCacheLyric(
      track.id,
      JSON.stringify({
        main: '[00:01.00]Silent night',
        translation: '[00:01.00]静谧之夜',
      }),
    );
    musicStore.setState({ cachedMap: { [track.id]: 4096 } });

    await playTrack(track);
    await __flushMusicControllerTasksForTest();

    const st = musicStore.getState();
    expect(st.lyrics).toEqual([{ timeSec: 1, text: 'Silent night', translation: '静谧之夜' }]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('桌宠音乐联动：handleDeepLink 直达自由音乐、脱敏同步收藏清单（防 R04 凭据泄露）与一键播收藏', async () => {
    resetUIStore();
    expect(handleDeepLink('settings/music')).toBe(true);
    expect(uiStore.getState().activeTab).toBe('settings');
    expect(uiStore.getState().subpageStack[0]).toEqual({ id: 'settings/music', params: undefined });

    expect(handleDeepLink('settings/music?autoplay=favorites')).toBe(true);
    expect(uiStore.getState().subpageStack[0]).toEqual({
      id: 'settings/music',
      params: { autoplay: 'favorites' },
    });

    // 空收藏调用 playFavoritePlaylist 给出温和提示且不报错
    await playFavoritePlaylist();
    expect(uiStore.getState().toastMessage).toContain('还没有收藏');

    // 脱敏清单同步必须剥离含鉴权参数的 coverUrl，仅保留安全字段
    musicStore.setState({
      favorites: [
        {
          id: 'sub:custom:s1',
          rawId: 's1',
          sourceId: 'sub',
          platform: 'custom',
          title: '私服夜曲',
          artist: '晚风',
          coverUrl: 'https://nav.example.com/rest/getCoverArt.view?id=1&t=secretmd5&s=salt',
          directUrl: 'https://nav.example.com/rest/stream.view?id=1&p=pass',
        },
        {
          id: 'wy:wy:2',
          rawId: '2',
          sourceId: 'wy',
          platform: 'wy',
          title: '月光水宫',
          artist: '极光乐团',
          coverUrl: 'https://cdn.example.com/moon.jpg',
        },
      ],
    });
    const synced = await syncFavoritesManifestToNative('#818cf8');
    expect(synced).toEqual([
      { id: 'sub:custom:s1', title: '私服夜曲', artist: '晚风' },
      { id: 'wy:wy:2', title: '月光水宫', artist: '极光乐团', coverUrl: 'https://cdn.example.com/moon.jpg' },
    ]);
    expect(JSON.stringify(synced)).not.toContain('secretmd5');
    expect(JSON.stringify(synced)).not.toContain('pass');
  });

  it('parsePlaylistInput 兼容 QQ/网易云分享文案、短链、长链与纯数字 ID 并拦截本地 SSRF 地址', () => {
    expect(
      parsePlaylistInput('分享歌单《静夜伴眠》https://c6.y.qq.com/base/fcgi-bin/u?__=AbCd123 @QQ音乐'),
    ).toEqual({
      platform: 'tx',
      shortUrl: 'https://c6.y.qq.com/base/fcgi-bin/u?__=AbCd123',
    });

    expect(parsePlaylistInput('https://y.qq.com/n/ryqq/playlist/7234567890')).toEqual({
      platform: 'tx',
      id: '7234567890',
    });

    expect(parsePlaylistInput('https://i.y.qq.com/n2/m/share/details/taoge.html?id=7234567890&hostUin=0')).toEqual({
      platform: 'tx',
      id: '7234567890',
    });

    expect(parsePlaylistInput('https://music.163.com/#/playlist?id=24381616')).toEqual({
      platform: 'wy',
      id: '24381616',
    });

    expect(parsePlaylistInput('分享歌单 https://163cn.tv/xyz999 @网易云音乐')).toEqual({
      platform: 'wy',
      shortUrl: 'https://163cn.tv/xyz999',
    });

    expect(parsePlaylistInput('88881234')).toEqual({ platform: 'tx', id: '88881234' });
    expect(parsePlaylistInput('88881234', 'wy')).toEqual({ platform: 'wy', id: '88881234' });
    expect(parsePlaylistInput('http://127.0.0.1/playlist/12345')).toBeNull();
  });

  it('fetchExternalPlaylist 免登录解析 QQ JSONP/短链、私密错误提示与网易云 v6+v3 分批补全', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    // 1. QQ 短链重定向 + JSONP 歌单详情
    fetchSpy.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('c6.y.qq.com')) {
        return {
          status: 200,
          url: 'https://i.y.qq.com/n2/m/share/details/taoge.html?id=90012345',
          headers: new Headers(),
          text: async () => '<html>ok</html>',
        } as unknown as Response;
      }
      if (url.includes('fcg_ucc_getcdinfo_byids_cp.fcg') && url.includes('90012345')) {
        const body = `jsonCallback(${JSON.stringify({
          cdlist: [
            {
              dissname: '深夜枕边曲',
              nickname: '小鲸鱼',
              logo: 'http://p.qpic.cn/music_cover/abc/300',
              total_song_num: 1,
              songlist: [
                {
                  mid: '0039MnYb0qxYhV',
                  id: 97773,
                  name: '晴天',
                  singer: [{ name: '周杰伦' }],
                  album: { name: '叶惠美', mid: '000MkMni19ClKG' },
                  interval: 269,
                },
              ],
            },
          ],
        })})`;
        return new Response(body, { status: 200 });
      }
      if (url.includes('fcg_ucc_getcdinfo_byids_cp.fcg') && url.includes('99999999')) {
        return new Response(JSON.stringify({ cdlist: [{ dissname: '私密', songlist: [] }] }), { status: 200 });
      }
      if (url.includes('u.y.qq.com/cgi-bin/musics.fcg')) {
        return new Response(JSON.stringify({ req_0: { data: { songlist: [] } } }), { status: 200 });
      }
      if (url.includes('music.163.com/api/v6/playlist/detail')) {
        return new Response(
          JSON.stringify({
            playlist: {
              name: '助眠纯音集',
              creator: { nickname: '极光编辑' },
              coverImgUrl: 'http://p1.music.126.net/cover.jpg',
              trackCount: 2,
              tracks: [{ id: 101, name: '夜雨', ar: [{ name: '白噪音社' }], al: { name: '雨季' }, dt: 180000 }],
              trackIds: [{ id: 101 }, { id: 202 }],
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('music.163.com/api/v3/song/detail')) {
        return new Response(
          JSON.stringify({
            songs: [{ id: 202, name: '海浪轻摇', ar: [{ name: '深海琴声' }], al: { name: '潮汐' }, dt: 210000 }],
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const qqRes = await fetchExternalPlaylist('分享 https://c6.y.qq.com/base/fcgi-bin/u?__=test123', 'src_1');
    expect(qqRes.platform).toBe('tx');
    expect(qqRes.name).toBe('深夜枕边曲');
    expect(qqRes.coverUrl).toBe('https://p.qpic.cn/music_cover/abc/300');
    expect(qqRes.tracks).toHaveLength(1);
    expect(qqRes.tracks[0]).toMatchObject({
      id: 'src_1:tx:0039MnYb0qxYhV',
      title: '晴天',
      artist: '周杰伦',
      durationSec: 269,
    });
    expect(qqRes.tracks[0].extra?.songmid).toBe('0039MnYb0qxYhV');

    // 2. QQ 私密空歌单抛出明确中文指引
    await expect(fetchExternalPlaylist('99999999', 'src_1')).rejects.toThrow(/设为私密/);

    // 3. 网易云自动调用 v3/song/detail 补全 trackIds 剩余歌曲
    const wyRes = await fetchExternalPlaylist('https://music.163.com/#/playlist?id=24381616', 'src_1');
    expect(wyRes.platform).toBe('wy');
    expect(wyRes.name).toBe('助眠纯音集');
    expect(wyRes.tracks.map((t) => t.title)).toEqual(['夜雨', '海浪轻摇']);

    fetchSpy.mockRestore();
  });

  it('pickBestCrossPlatformMatch 严格拒收无关翻唱，且 lx_script 原平台不可用时静默跨平台换源', async () => {
    const target = {
      id: 'lx_fb:tx:mid1',
      rawId: 'mid1',
      sourceId: 'lx_fb',
      platform: 'tx' as const,
      title: '晴天',
      artist: '周杰伦',
      durationSec: 269,
    };

    // 同名但歌手完全不匹配的翻唱必须被拒绝
    expect(
      pickBestCrossPlatformMatch(target, [
        {
          id: 'lx_fb:kw:bad1',
          rawId: 'bad1',
          sourceId: 'lx_fb',
          platform: 'kw',
          title: '晴天',
          artist: '翻唱路人',
          durationSec: 268,
        },
      ]),
    ).toBeNull();

    // 歌手与歌名匹配则精准命中
    const matched = pickBestCrossPlatformMatch(target, [
      {
        id: 'lx_fb:kw:good1',
        rawId: 'good1',
        sourceId: 'lx_fb',
        platform: 'kw',
        title: '晴天 (专辑版)',
        artist: '周杰伦',
        durationSec: 270,
      },
    ]);
    expect(matched?.rawId).toBe('good1');

    // lx_script 仅声明 kw 平台时，播放 tx 收藏曲目应静默检索 kw 并解析直链
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          abslist: [
            {
              MUSICRID: 'MUSIC_778899',
              SONGNAME: '晴天',
              ARTIST: '周杰伦',
              ALBUM: '叶惠美',
              DURATION: '269',
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const kwOnlyScript = `
      const { EVENT_NAMES, on, send } = globalThis.lx;
      on(EVENT_NAMES.request, async ({ source, action, info }) => {
        if (action === 'musicUrl' && source === 'kw') {
          return 'https://kw.stream.example/' + info.musicInfo.id + '.mp3';
        }
        throw new Error('unsupported');
      });
      send(EVENT_NAMES.inited, {
        sources: { kw: { name: '酷我', actions: ['musicUrl'], qualitys: ['128k', '320k'] } },
      });
    `;

    const resolved = await resolveTrackStream(
      {
        id: 'lx_fb',
        kind: 'lx_script',
        name: '仅酷我音源',
        enabled: true,
        addedAt: 1,
        scriptCode: kwOnlyScript,
        lxSources: { kw: { name: '酷我', actions: ['musicUrl'], qualitys: ['128k', '320k'] } },
      },
      target,
      '320k',
    );
    expect(resolved.url).toBe('https://kw.stream.example/778899.mp3');
    expect(resolved.matchedPlatform).toBe('kw');
    fetchSpy.mockRestore();
  });

  it('importFavoriteTracks 按 ID 与规范化歌名+歌手双重去重，并剥离凭据 URL（R04）', () => {
    toggleFavoriteTrack({
      id: 'src_a:wy:1',
      rawId: '1',
      sourceId: 'src_a',
      platform: 'wy',
      title: '月光水宫',
      artist: '极光乐团',
    });

    const summary = importFavoriteTracks([
      // 跨平台同名同歌手括号变体：应被判定为重复跳过
      {
        id: 'src_a:tx:qq1',
        rawId: 'qq1',
        sourceId: 'src_a',
        platform: 'tx',
        title: '月光水宫 (Live)',
        artist: '极光乐团',
      },
      // 含敏感凭据查询参数的新曲目：应导入并剥离凭据 URL
      {
        id: 'src_a:tx:qq2',
        rawId: 'qq2',
        sourceId: 'src_a',
        platform: 'tx',
        title: '晚风来信',
        artist: '林深见鹿',
        coverUrl: 'https://nav.example.com/cover?id=2&t=secretmd5&s=salt',
        directUrl: 'https://nav.example.com/stream?id=2&p=secretpass',
      },
    ]);

    expect(summary).toEqual({ added: 1, skipped: 1 });
    const favs = musicStore.getState().favorites;
    expect(favs).toHaveLength(2);
    const imported = favs.find((f) => f.title === '晚风来信');
    expect(imported).toBeDefined();
    expect(imported?.coverUrl).toBeUndefined();
    expect(imported?.directUrl).toBeUndefined();
  });

  it('最近播放历史自动去重置顶、上限 50 首、R04 脱敏及批量移出/串行批量离线缓存闭环', async () => {
    for (let i = 0; i < MAX_RECENT_TRACKS + 5; i += 1) {
      recordRecentTrack({
        id: `s:wy:${i}`,
        rawId: String(i),
        sourceId: 's',
        platform: 'wy',
        title: `夜曲 ${i}`,
        artist: '极光',
        directUrl: 'https://nav.example.com/s?p=secretpass',
      });
    }
    const recent = musicStore.getState().recentTracks;
    expect(recent).toHaveLength(MAX_RECENT_TRACKS);
    expect(recent[0].title).toBe(`夜曲 ${MAX_RECENT_TRACKS + 4}`);
    expect(recent[0].directUrl).toBeUndefined();

    // 重复播放旧曲目应去重并置顶
    recordRecentTrack({
      id: 's:wy:10',
      rawId: '10',
      sourceId: 's',
      platform: 'wy',
      title: '夜曲 10',
      artist: '极光',
    });
    expect(musicStore.getState().recentTracks[0].id).toBe('s:wy:10');
    expect(musicStore.getState().recentTracks).toHaveLength(MAX_RECENT_TRACKS);

    // 备份导出与恢复保留最近播放
    const slice = listBackupSlices().find((s) => s.id === 'music_extension');
    const exported = slice!.exportSlice() as any;
    expect(exported.recentTracks).toHaveLength(MAX_RECENT_TRACKS);
    clearRecentTracks();
    expect(musicStore.getState().recentTracks).toHaveLength(0);
    slice!.importSlice(exported);
    expect(musicStore.getState().recentTracks[0].id).toBe('s:wy:10');

    // 批量移出收藏
    const tA = { id: 's:wy:a', rawId: 'a', sourceId: 's', platform: 'wy' as const, title: '曲 A', artist: '甲' };
    const tB = { id: 's:wy:b', rawId: 'b', sourceId: 's', platform: 'wy' as const, title: '曲 B', artist: '乙' };
    const tC = { id: 's:wy:c', rawId: 'c', sourceId: 's', platform: 'wy' as const, title: '曲 C', artist: '丙' };
    importFavoriteTracks([tA, tB, tC]);
    expect(removeFavoriteTracks(['s:wy:a', 's:wy:c'])).toBe(2);
    expect(musicStore.getState().favorites.map((f) => f.id)).toEqual(['s:wy:b']);

    // 串行批量离线缓存自动跳过已缓存项
    addOrUpdateSource({
      id: 's',
      kind: 'custom_http',
      name: '测试直链源',
      enabled: true,
      addedAt: 1,
      playUrlTemplate: 'https://api.example.com/play?id={id}',
    });
    musicStore.setState({ cachedMap: { 's:wy:a': 2048 } });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('.mp3')) {
        return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
      }
      return new Response(JSON.stringify({ url: 'https://cdn.example.com/audio.mp3' }), { status: 200 });
    });

    const batchRes = await cacheTracksBatchOffline([tA, tB]);
    expect(batchRes).toEqual({ cached: 1, skipped: 1, failed: 0, cancelled: false });
    expect(musicStore.getState().batchCacheProgress).toBeNull();
    expect(musicStore.getState().cachedMap['s:wy:b']).toBeGreaterThan(0);
    fetchSpy.mockRestore();
  });

  it('修复 500ms 进度重置死循环：连续播放心跳不重置预解析定时器，下一首仅预解析一次', async () => {
    vi.useFakeTimers();
    try {
      const t1 = { id: 'pf:wy:1', rawId: '1', sourceId: 'pf', platform: 'wy' as const, title: '第一首', artist: '极光' };
      const t2 = { id: 'pf:wy:2', rawId: '2', sourceId: 'pf', platform: 'wy' as const, title: '第二首', artist: '极光' };
      addOrUpdateSource({
        id: 'pf',
        kind: 'custom_http',
        name: '预解析测试源',
        enabled: true,
        addedAt: 1,
        playUrlTemplate: 'https://api.example.com/stream/{id}',
      });

      const resolvedIds: string[] = [];
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        const m = url.match(/\/stream\/(\d+)/);
        if (m) resolvedIds.push(m[1]);
        return new Response(JSON.stringify({ url: `https://cdn.example.com/${m?.[1] ?? '0'}.mp3` }), { status: 200 });
      });

      await playTrack(t1, [t1, t2]);
      expect(resolvedIds).toEqual(['1']);

      // 模拟原生服务每 500ms 持续推送 playing 心跳（旧版本在此反复 clearTimeout 导致永不触发预解析）
      for (let i = 1; i <= 6; i += 1) {
        __emitMusicStateForTest({
          status: 'playing',
          trackId: t1.id,
          positionMs: i * 500,
          durationMs: 180_000,
          sleepTimerEndAt: 0,
        });
        await vi.advanceTimersByTimeAsync(500);
      }

      // 经过 3000ms（> 1500ms 预解析延迟）后，第二首应被精确预解析一次
      expect(resolvedIds.filter((id) => id === '2')).toHaveLength(1);

      // 模拟原生服务在息屏后台无缝切歌并回传 trackChanged 事件
      __emitMusicActionForTest({ action: 'trackChanged', trackId: t2.id });
      expect(musicStore.getState().currentTrack?.id).toBe(t2.id);
      expect(musicStore.getState().recentTracks[0]?.id).toBe(t2.id);
      fetchSpy.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });

  it('听过自动缓存默认开启、支持切换并随全量备份往返，且原生后台切歌可同步接管曲目', async () => {
    expect(musicStore.getState().autoCacheEnabled).toBe(true);
    await toggleAutoCacheEnabled(false);
    expect(musicStore.getState().autoCacheEnabled).toBe(false);

    const slice = listBackupSlices().find((s) => s.id === 'music_extension');
    const exported = slice!.exportSlice() as any;
    expect(exported.autoCacheEnabled).toBe(false);

    await toggleAutoCacheEnabled(true);
    expect(musicStore.getState().autoCacheEnabled).toBe(true);
    slice!.importSlice(exported);
    expect(musicStore.getState().autoCacheEnabled).toBe(false);

    // 模拟原生后台已无缝切至队列第二首，回到前台调用 syncPlaybackStateFromNative 后立即同步接管
    const t1 = { id: 'bg:wy:1', rawId: '1', sourceId: 'bg', platform: 'wy' as const, title: '月色', artist: '甲' };
    const t2 = { id: 'bg:wy:2', rawId: '2', sourceId: 'bg', platform: 'wy' as const, title: '晨光', artist: '乙' };
    addOrUpdateSource({
      id: 'bg',
      kind: 'custom_http',
      name: '后台切歌源',
      enabled: true,
      addedAt: 1,
      playUrlTemplate: 'https://api.example.com/bg/{id}',
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/bg/')) {
        return new Response(JSON.stringify({ url: 'https://cdn.example.com/bg.mp3' }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });

    await playTrack(t1, [t1, t2]);
    expect(musicStore.getState().currentTrack?.id).toBe('bg:wy:1');

    // Web 降级环境下 getStatus 返回当前曲目；先模拟 store 被切回 t1 而底层仍在 t2
    await playTrack(t2, [t1, t2]);
    musicStore.setState({ currentTrack: t1 });
    await syncPlaybackStateFromNative();
    expect(musicStore.getState().currentTrack?.id).toBe('bg:wy:2');
    expect(musicStore.getState().recentTracks[0]?.id).toBe('bg:wy:2');
    fetchSpy.mockRestore();
  });

  it('起播前严格等待原生队列与洛雪脚本同步落盘完成，消除冷启动竞态', async () => {
    const events: string[] = [];
    const prevCap = (globalThis as any).Capacitor;
    const prevWindow = (globalThis as any).window;
    const mockPlugin = {
      syncPlaybackQueue: vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 15));
        events.push('syncQueueDone');
        return { ok: true, count: 2 };
      }),
      syncLxScript: vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 15));
        events.push('syncLxDone');
        return { ok: true };
      }),
      play: vi.fn(async () => {
        events.push('playCalled');
        return { ok: true, fromCache: true };
      }),
      setLyrics: vi.fn(async () => ({ ok: true })),
      readCachedLyric: vi.fn(async () => ({ payload: '' })),
      httpRequest: vi.fn(async () => ({ statusCode: 200, body: '{}', headers: {}, finalUrl: '' })),
      addListener: vi.fn(async () => ({ remove: async () => {} })),
    };

    try {
      (globalThis as any).window = (globalThis as any).window || {};
      (globalThis as any).window.Capacitor = {
        isNativePlatform: () => true,
        Plugins: { MusicPlayer: mockPlugin },
      };

      const t1 = { id: 'race:wy:1', rawId: '1', sourceId: 'race', platform: 'wy' as const, title: '曲一', artist: '甲' };
      const t2 = { id: 'race:wy:2', rawId: '2', sourceId: 'race', platform: 'wy' as const, title: '曲二', artist: '乙' };
      addOrUpdateSource({
        id: 'race',
        kind: 'lx_script',
        name: '竞态验证源',
        enabled: true,
        addedAt: 1,
        scriptCode: '/* mock lx */',
      });
      musicStore.setState({ cachedMap: { [t1.id]: 10240 } });

      await playTrack(t1, [t1, t2]);
      const playIdx = events.indexOf('playCalled');
      expect(playIdx).toBeGreaterThan(-1);
      expect(events.indexOf('syncQueueDone')).toBeGreaterThan(-1);
      expect(events.indexOf('syncQueueDone')).toBeLessThan(playIdx);
      expect(events.indexOf('syncLxDone')).toBeGreaterThan(-1);
      expect(events.indexOf('syncLxDone')).toBeLessThan(playIdx);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as any).window;
      } else {
        (globalThis as any).window.Capacitor = prevCap;
      }
    }
  });

  it('兼容原生文件名清洗后的缓存主键：离线播放零网络、批量跳过与删除清理双键无残留', async () => {
    const track = {
      id: 'lx_1:kw:998877',
      rawId: '998877',
      sourceId: 'lx_1',
      platform: 'kw' as const,
      title: '离线夜航',
      artist: '极光',
    };
    const safeKey = toMusicCacheKey(track.id);
    expect(safeKey).toBe('lx_1_kw_998877');

    // 模拟升级前原生 listCachedTracks 回传清洗后的下划线主键，同时本地已有离线歌词
    await musicBridgeCacheLyric(track.id, JSON.stringify({ main: '[00:01.00]离线夜航' }));
    musicStore.setState({ cachedMap: { [safeKey]: 65536 } });
    expect(getCachedTrackBytes(musicStore.getState().cachedMap, track.id)).toBe(65536);

    // 即使未配置任何在线音源，命中历史清洗键也必须直接离线播放、零网络请求
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    fetchSpy.mockClear();
    await playTrack(track);
    await __flushMusicControllerTasksForTest();
    expect(musicStore.getState().status).not.toBe('error');
    expect(musicStore.getState().lyrics).toEqual([{ timeSec: 1, text: '离线夜航' }]);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 批量缓存自动跳过已命中的清洗键曲目
    const batch = await cacheTracksBatchOffline([track]);
    expect(batch).toEqual({ cached: 0, skipped: 1, failed: 0, cancelled: false });

    // 删除缓存同时清理原始键与清洗键
    await removeTrackOfflineCache(track.id);
    expect(getCachedTrackBytes(musicStore.getState().cachedMap, track.id)).toBe(0);
    expect(musicStore.getState().cachedMap).toEqual({});
  });

  it('修复远程恢复播放后 desiredPlaying 错位：通知栏/锁屏恢复后 App 内点暂停应直接暂停而非重播', async () => {
    const prevCap = (globalThis as any).Capacitor;
    const prevWindow = (globalThis as any).window;
    const playSpy = vi.fn(async () => ({ ok: true, fromCache: true }));
    const pauseSpy = vi.fn(async () => ({ ok: true }));
    const resumeSpy = vi.fn(async () => ({ ok: true }));
    const mockPlugin = {
      syncPlaybackQueue: vi.fn(async () => ({ ok: true, count: 1 })),
      syncLxScript: vi.fn(async () => ({ ok: true })),
      play: playSpy,
      pause: pauseSpy,
      resume: resumeSpy,
      setLyrics: vi.fn(async () => ({ ok: true })),
      readCachedLyric: vi.fn(async () => ({ payload: '' })),
      httpRequest: vi.fn(async () => ({ statusCode: 200, body: '{}', headers: {}, finalUrl: '' })),
      addListener: vi.fn(async () => ({ remove: async () => {} })),
    };

    try {
      (globalThis as any).window = (globalThis as any).window || {};
      (globalThis as any).window.Capacitor = {
        isNativePlatform: () => true,
        Plugins: { MusicPlayer: mockPlugin },
      };

      const track = {
        id: 'rem:wy:1',
        rawId: '1',
        sourceId: 'rem',
        platform: 'wy' as const,
        title: '月光',
        artist: '静夜',
      };
      musicStore.setState({ cachedMap: { [track.id]: 8192 } });

      await playTrack(track, [track]);
      expect(playSpy).toHaveBeenCalledTimes(1);

      __emitMusicStateForTest({
        status: 'playing',
        trackId: track.id,
        positionMs: 12000,
        durationMs: 180000,
        sleepTimerEndAt: 0,
      });

      // 用户在 App 内暂停（desiredPlaying -> false）
      await pauseMusic();
      expect(pauseSpy).toHaveBeenCalledTimes(1);
      __emitMusicStateForTest({
        status: 'paused',
        trackId: track.id,
        positionMs: 12000,
        durationMs: 180000,
        sleepTimerEndAt: 0,
      });

      // 用户通过通知栏 / 锁屏 / 桌宠恢复播放，原生回推 playing
      __emitMusicStateForTest({
        status: 'playing',
        trackId: track.id,
        positionMs: 15000,
        durationMs: 180000,
        sleepTimerEndAt: 0,
      });

      // 此时在 App 内再次点暂停：必须调用 pause，绝不能误判成未播放而重新调用 play 从头播放！
      await togglePlayPause();
      expect(pauseSpy).toHaveBeenCalledTimes(2);
      expect(playSpy).toHaveBeenCalledTimes(1);
      expect(resumeSpy).not.toHaveBeenCalled();
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as any).window;
      } else {
        (globalThis as any).window.Capacitor = prevCap;
      }
    }
  });

  it('洛雪沙箱支持 opts.form、opts.data、lx.utils.crypto.md5 与 URL-safe Base64', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      return new Response(
        JSON.stringify({
          url,
          method: init?.method,
          body: init?.body,
          ct: headers['Content-Type'] ?? headers['content-type'] ?? '',
        }),
        { status: 200 },
      );
    });

    const script = `
      const { EVENT_NAMES, on, send, request, utils } = globalThis.lx;
      on(EVENT_NAMES.request, async ({ info }) => {
        const sig = utils.crypto.md5('abc');
        const decoded = utils.buffer.bufToString(utils.buffer.from('5pyI5YWJ', 'base64'));
        return new Promise((resolve, reject) => {
          request('https://api.example.com/lx-form', {
            method: 'POST',
            form: { id: info.musicInfo.id, sig, tag: decoded },
          }, (err, resp, body) => {
            if (err) reject(err);
            else resolve({ sig, decoded, body });
          });
        });
      });
      send(EVENT_NAMES.inited, {
        sources: { kw: { name: '酷我', actions: ['musicUrl'], qualitys: ['320k'] } },
      });
    `;

    const sb = await bootLxSandbox(script);
    const res = await sb.invokeRequest<any>({
      source: 'kw',
      action: 'musicUrl',
      info: { type: '320k', musicInfo: { id: '42' } },
    });
    expect(res.sig).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(res.decoded).toBe('月光');
    expect(res.body.method).toBe('POST');
    expect(res.body.ct).toBe('application/x-www-form-urlencoded');
    expect(res.body.body).toContain('id=42');
    expect(res.body.body).toContain('sig=900150983cd24fb0d6963f7d28e17f72');
    sb.dispose();
    fetchSpy.mockRestore();
  });

  it('酷我单引号 JSON 含内嵌双引号时安全解析，且歌单解析严格校验域名防伪造子串', () => {
    const rawKuwo = "{'abslist':[{'MUSICRID':'MUSIC_12','SONGNAME':'It\\'s \"Moon\" &amp; Star','ARTIST':'A&apos;B'}]}";
    const parsed = parseKuwoJson(rawKuwo);
    expect(parsed.abslist[0].SONGNAME).toBe('It\'s "Moon" &amp; Star');

    // 域名严格校验：参数/路径中夹带 qq.com 或 163.com 的非官方域必须拒收
    expect(parsePlaylistInput('https://evil.example.com/?ref=y.qq.com&id=12345')).toBeNull();
    expect(parsePlaylistInput('https://fake-qq.com/playlist/7234567890')).toBeNull();
    expect(parsePlaylistInput('https://evil.example.com/music.163.com/playlist?id=24381616')).toBeNull();
  });

  it('无可用音源时 playFavoritePlaylist 返回 false，避免误设助眠定时器；备份恢复自动脱敏并刷新空队列', async () => {
    const track = {
      id: 'imp:wy:1',
      rawId: '1',
      sourceId: 'imp',
      platform: 'wy' as const,
      title: '无源收藏',
      artist: '夜风',
    };
    musicStore.setState({ favorites: [track], sources: [] });
    const started = await playFavoritePlaylist();
    expect(started).toBe(false);
    expect(musicStore.getState().status).toBe('error');

    // 备份导入含凭据 URL 时强制脱敏，且空闲状态下同步刷新待播队列
    musicStore.setState({ currentTrack: null, queue: [], favorites: [] });
    const slice = listBackupSlices().find((s) => s.id === 'music_extension')!;
    slice.importSlice({
      favorites: [
        {
          ...track,
          coverUrl: 'https://nav.example.com/cover?id=1&t=leak&s=salt',
          directUrl: 'https://nav.example.com/stream?id=1&p=secret',
        },
      ],
      recentTracks: [],
    });
    const after = musicStore.getState();
    expect(after.favorites).toHaveLength(1);
    expect(after.favorites[0].coverUrl).toBeUndefined();
    expect(after.favorites[0].directUrl).toBeUndefined();
    expect(after.queue.map((t) => t.id)).toEqual(['imp:wy:1']);
  });

  it('冷启动后台接管与原生停止对齐：currentTrack 为空时收到原生 playing 立即接管并可暂停，idle 时正确归零', async () => {
    const prevCap = (globalThis as any).Capacitor;
    const prevWindow = (globalThis as any).window;
    const pauseSpy = vi.fn(async () => ({ ok: true }));
    let nativeSnap: any = {
      status: 'playing',
      trackId: 'cold:kw:7',
      positionMs: 32000,
      durationMs: 210000,
      sleepTimerEndAt: 0,
    };
    const mockPlugin = {
      syncPlaybackQueue: vi.fn(async () => ({ ok: true, count: 1 })),
      syncLxScript: vi.fn(async () => ({ ok: true })),
      getStatus: vi.fn(async () => nativeSnap),
      pause: pauseSpy,
      listCachedTracks: vi.fn(async () => ({ items: [], totalBytes: 0 })),
      setLyrics: vi.fn(async () => ({ ok: true })),
      readCachedLyric: vi.fn(async () => ({ payload: '' })),
      httpRequest: vi.fn(async () => ({ statusCode: 200, body: '{}', headers: {}, finalUrl: '' })),
      addListener: vi.fn(async () => ({ remove: async () => {} })),
    };

    try {
      (globalThis as any).window = (globalThis as any).window || {};
      (globalThis as any).window.Capacitor = {
        isNativePlatform: () => true,
        Plugins: { MusicPlayer: mockPlugin },
      };

      const favTrack = {
        id: 'cold:kw:7',
        rawId: '7',
        sourceId: 'cold',
        platform: 'kw' as const,
        title: '桌宠后台起播',
        artist: '鲸鱼娘',
      };
      musicStore.setState({ favorites: [favTrack], queue: [favTrack], currentTrack: null, status: 'idle' });

      // 模拟 App 打开时尚未有 currentTrack，原生直接推来 playing 状态事件
      __emitMusicStateForTest(nativeSnap);
      expect(musicStore.getState().currentTrack?.id).toBe('cold:kw:7');
      expect(musicStore.getState().status).toBe('playing');

      // 接管后 App 内点暂停必须真正调用原生 pause
      await togglePlayPause();
      expect(pauseSpy).toHaveBeenCalledTimes(1);

      // 原生通知栏停止播放变为 idle 且 trackId 为空，回前台同步应正确归位 idle
      nativeSnap = { status: 'idle', trackId: '', positionMs: 0, durationMs: 0, sleepTimerEndAt: 0 };
      await syncPlaybackStateFromNative();
      expect(musicStore.getState().status).toBe('idle');
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as any).window;
      } else {
        (globalThis as any).window.Capacitor = prevCap;
      }
    }
  });

  it('非洛雪激活源不误杀后台 QuickJS，且 playPrevTrack 在当前曲不在队列时准确落到队尾', async () => {
    const prevCap = (globalThis as any).Capacitor;
    const prevWindow = (globalThis as any).window;
    const syncLxSpy = vi.fn(async () => ({ ok: true }));
    const mockPlugin = {
      syncPlaybackQueue: vi.fn(async () => ({ ok: true, count: 3 })),
      syncLxScript: syncLxSpy,
      play: vi.fn(async () => ({ ok: true, fromCache: true })),
      pause: vi.fn(async () => ({ ok: true })),
      setLyrics: vi.fn(async () => ({ ok: true })),
      readCachedLyric: vi.fn(async () => ({ payload: '' })),
      httpRequest: vi.fn(async () => ({ statusCode: 200, body: '{}', headers: {}, finalUrl: '' })),
      addListener: vi.fn(async () => ({ remove: async () => {} })),
    };

    try {
      (globalThis as any).window = (globalThis as any).window || {};
      (globalThis as any).window.Capacitor = {
        isNativePlatform: () => true,
        Plugins: { MusicPlayer: mockPlugin },
      };

      const lxSrc = {
        id: 'lx_keep',
        name: '洛雪源',
        kind: 'lx_script' as const,
        enabled: true,
        scriptCode: '/* lx */ send("inited", { sources: {} });',
        addedAt: 1,
      };
      const subSrc = {
        id: 'sub_active',
        name: 'Subsonic',
        kind: 'subsonic' as const,
        enabled: true,
        serverUrl: 'https://nav.example.com',
        addedAt: 2,
      };
      const mk = (n: number) => ({
        id: `lx_keep:kw:${n}`,
        rawId: String(n),
        sourceId: 'lx_keep',
        platform: 'kw' as const,
        title: `曲目${n}`,
        artist: '极光',
      });
      const q = [mk(1), mk(2), mk(3)];
      musicStore.setState({
        sources: [subSrc, lxSrc],
        activeSourceId: 'sub_active',
        queue: q,
        currentTrack: mk(99), // 不在队列中
        cachedMap: { [q[2].id]: 4096 },
      });

      await syncNativePlaybackEngine(true);
      expect(syncLxSpy).toHaveBeenCalledWith({
        sourceId: 'lx_keep',
        scriptCode: lxSrc.scriptCode,
      });

      await playPrevTrack();
      expect(musicStore.getState().currentTrack?.id).toBe('lx_keep:kw:3');
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as any).window;
      } else {
        (globalThis as any).window.Capacitor = prevCap;
      }
    }
  });

  it('自定义 HTTP 跨源音频流不泄露 Authorization、QQ 歌单解码 HTML 实体且洛雪沙箱容错尾随等号与 ArrayBuffer', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = String(input);
      if (u.includes('/play?id=cross')) {
        return new Response(JSON.stringify({ url: 'https://cdn.other-host.example/audio/1.mp3' }), { status: 200 });
      }
      if (u.includes('/play?id=same')) {
        return new Response(JSON.stringify({ url: 'https://api.my-music.example/stream/1.mp3' }), { status: 200 });
      }
      if (u.includes('fcg_ucc_getcdinfo_byids_cp.fcg')) {
        return new Response(
          JSON.stringify({
            cdlist: [
              {
                dissname: 'Night &amp; &quot;Moon&quot;',
                nickname: 'Alice &amp; Bob',
                logo: 'http://p.qpic.cn/music_cover/123/300',
                total_song_num: 1,
                songlist: [
                  {
                    mid: 'qq_html_1',
                    name: 'It&apos;s &quot;Quiet&quot;',
                    singer: [{ name: 'A &amp; B' }],
                    album: { name: 'Sleep &lt;Vol.1&gt;', mid: '' },
                    interval: 200,
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    });

    try {
      const httpSrc = {
        id: 'http_auth',
        name: '自建接口',
        kind: 'custom_http' as const,
        enabled: true,
        playUrlTemplate: 'https://api.my-music.example/play?id={id}',
        authHeader: 'Bearer secret-token-123',
        addedAt: 1,
      };
      const crossStream = await resolveTrackStream(
        httpSrc,
        { id: 'http_auth:custom:cross', rawId: 'cross', sourceId: 'http_auth', platform: 'custom', title: '跨源', artist: 'A' },
        '320k',
      );
      expect(crossStream.headers).toBeUndefined();

      const sameStream = await resolveTrackStream(
        httpSrc,
        { id: 'http_auth:custom:same', rawId: 'same', sourceId: 'http_auth', platform: 'custom', title: '同源', artist: 'A' },
        '320k',
      );
      expect(sameStream.headers).toEqual({ Authorization: 'Bearer secret-token-123' });

      const pl = await fetchExternalPlaylist('https://y.qq.com/n/ryqq/playlist/777888999', 'imp');
      expect(pl.name).toBe('Night & "Moon"');
      expect(pl.creator).toBe('Alice & Bob');
      expect(pl.coverUrl).toBe('https://p.qpic.cn/music_cover/123/300');
      expect(pl.tracks[0].title).toBe('It\'s "Quiet"');
      expect(pl.tracks[0].artist).toBe('A & B');
      expect(pl.tracks[0].album).toBe('Sleep <Vol.1>');

      const sb = await bootLxSandbox(`
        const { EVENT_NAMES, on, send, utils } = globalThis.lx;
        on(EVENT_NAMES.request, async () => {
          const fromPad = utils.buffer.bufToString(utils.buffer.from('YWJj===', 'base64'));
          const fromAb = utils.buffer.bufToString(new Uint8Array([104, 105]).buffer);
          return { fromPad, fromAb };
        });
        send(EVENT_NAMES.inited, { sources: { wy: { name: '网易云', actions: ['musicUrl'], qualitys: ['320k'] } } });
      `);
      const out = await sb.invokeRequest<{ fromPad: string; fromAb: string }>({
        source: 'wy',
        action: 'musicUrl',
        info: { type: '320k', musicInfo: { id: '1' } },
      });
      expect(out).toEqual({ fromPad: 'abc', fromAb: 'hi' });
      sb.dispose();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('真洗牌牌堆：一轮绝不重复、上一首精准回退历史、下一首插队生效并与原生双向同步', async () => {
    const prevCap = (globalThis as any).Capacitor;
    const prevWindow = (globalThis as any).window;
    const syncQueueSpy = vi.fn(async () => ({ ok: true, count: 5 }));
    const playSpy = vi.fn(async () => ({ ok: true, fromCache: true }));
    let nativeStatus: any = {
      status: 'playing',
      trackId: 'shuf:tx:3',
      positionMs: 12000,
      durationMs: 180000,
      sleepTimerEndAt: 0,
      shuffleOrder: ['shuf:tx:4', 'shuf:tx:2', 'shuf:tx:3', 'shuf:tx:1', 'shuf:tx:5'],
    };
    const mockPlugin = {
      syncPlaybackQueue: syncQueueSpy,
      syncLxScript: vi.fn(async () => ({ ok: true })),
      play: playSpy,
      pause: vi.fn(async () => ({ ok: true })),
      getStatus: vi.fn(async () => nativeStatus),
      listCachedTracks: vi.fn(async () => ({ items: [], totalBytes: 0 })),
      setLyrics: vi.fn(async () => ({ ok: true })),
      readCachedLyric: vi.fn(async () => ({ payload: '' })),
      httpRequest: vi.fn(async () => ({ statusCode: 200, body: '{}', headers: {}, finalUrl: '' })),
      addListener: vi.fn(async () => ({ remove: async () => {} })),
    };

    try {
      (globalThis as any).window = (globalThis as any).window || {};
      (globalThis as any).window.Capacitor = {
        isNativePlatform: () => true,
        Plugins: { MusicPlayer: mockPlugin },
      };

      const tracks = [1, 2, 3, 4, 5].map((n) => ({
        id: `shuf:tx:${n}`,
        rawId: String(n),
        sourceId: 'shuf',
        platform: 'tx' as const,
        title: `Song ${n}`,
        artist: 'Artist',
      }));
      const cachedMap = Object.fromEntries(tracks.map((t) => [t.id, 1024 * 1024]));
      musicStore.setState({
        queue: tracks,
        favorites: tracks,
        loopMode: 'shuffle',
        cachedMap,
        currentTrack: null,
        status: 'idle',
      });

      await playTrack(tracks[0], tracks, { freshShuffleDeck: true });
      const deck = __getShuffleOrderForTest();
      expect(deck).toHaveLength(5);
      expect(deck[0]).toBe('shuf:tx:1');
      expect(new Set(deck).size).toBe(5);
      // 同步原生时必须附带完整 shuffleOrder
      const lastSyncArgs = (syncQueueSpy.mock.calls.at(-1) as any[])?.[0];
      expect(lastSyncArgs?.shuffleOrder).toEqual(deck);

      // 连切 4 首跑完一整轮：严格按牌堆顺推、绝不重复
      const playedSeq = [musicStore.getState().currentTrack?.id];
      for (let i = 0; i < 4; i += 1) {
        await playNextTrack();
        playedSeq.push(musicStore.getState().currentTrack?.id);
      }
      expect(playedSeq).toEqual(deck);
      expect(new Set(playedSeq).size).toBe(5);

      // 点上一首应按随机历史精确退回 deck[3]，再退回 deck[2]
      await playPrevTrack();
      expect(musicStore.getState().currentTrack?.id).toBe(deck[3]);
      await playPrevTrack();
      expect(musicStore.getState().currentTrack?.id).toBe(deck[2]);

      // 随机模式下「下一首播放」插队生效
      const jumpTarget = tracks.find((t) => t.id === deck[0])!;
      playNextInQueue(jumpTarget);
      await playNextTrack();
      expect(musicStore.getState().currentTrack?.id).toBe(deck[0]);

      // 回前台同步原生后台洗牌历史后，点上一首应准确回退到原生牌堆中的前一首（shuf:tx:2）
      await syncPlaybackStateFromNative();
      expect(musicStore.getState().currentTrack?.id).toBe('shuf:tx:3');
      expect(__getShuffleOrderForTest()).toEqual(nativeStatus.shuffleOrder);
      await playPrevTrack();
      expect(musicStore.getState().currentTrack?.id).toBe('shuf:tx:2');
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as any).window;
      } else {
        (globalThis as any).window.Capacitor = prevCap;
      }
    }
  });

  it('外语歌自动跨平台匹配网易云官方双语译文（过滤 // 占位行），纯中文歌不误触发，无译文时点击「译」给清晰反馈', async () => {
    // 1. 纯逻辑验证：英/日/韩识别为外语，纯中文不识别为外语，// 占位行被过滤且 ±0.55s 可对齐
    expect(isForeignLyricText('[00:01.00]I remember everything about you\n[00:05.00]Cold shoulder at closing time')).toBe(true);
    expect(isForeignLyricText('[00:01.00]夜に駆ける 君の声が聞こえる')).toBe(true);
    expect(isForeignLyricText('[00:01.00]故事的小黄花 从出生那年就飘着\n[00:05.00]童年的荡秋千 随记忆一直晃到现在')).toBe(false);

    const mergedWithPlaceholder = mergeBilingualLrc(
      '[00:10.00]Picture of you\n[00:15.00]Still on my mind',
      '[00:10.45]//\n[00:15.48]依然萦绕心头',
    );
    expect(mergedWithPlaceholder[0].translation).toBeUndefined();
    expect(mergedWithPlaceholder[1].translation).toBe('依然萦绕心头');
    expect(countTranslatedLines(mergedWithPlaceholder)).toBe(1);

    // 2. QQ 英文歌官方 trans 为空/占位 → 自动跨平台匹配网易云 tlyric 官方人工译文
    let neteaseSearchHits = 0;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('fcg_query_lyric_new.fcg') && url.includes('qq_en_1')) {
        return new Response(
          JSON.stringify({
            lyric: '[00:05.00]I remember everything we said\n[00:10.00]Cold shoulder at closing time',
            trans: '[00:05.00]//\n[00:10.00]//',
          }),
          { status: 200 },
        );
      }
      if (url.includes('fcg_query_lyric_new.fcg') && url.includes('qq_zh_1')) {
        return new Response(
          JSON.stringify({
            lyric: '[00:05.00]故事的小黄花 从出生那年就飘着\n[00:10.00]童年的荡秋千 随记忆一直晃到现在',
            trans: '',
          }),
          { status: 200 },
        );
      }
      if (url.includes('music.163.com/api/search/get/web')) {
        neteaseSearchHits += 1;
        if (url.includes('Remember')) {
          return new Response(
            JSON.stringify({
              result: {
                songs: [
                  {
                    id: 998877,
                    name: 'I Remember Everything',
                    artists: [{ name: 'Zach Bryan' }, { name: 'Kacey Musgraves' }],
                    album: { name: 'Zach Bryan' },
                    duration: 227000,
                  },
                ],
              },
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ result: { songs: [] } }), { status: 200 });
      }
      if (url.includes('music.163.com/api/song/lyric') && url.includes('998877')) {
        return new Response(
          JSON.stringify({
            lrc: {
              lyric: '[00:05.00]I remember everything we said\n[00:10.00]Cold shoulder at closing time',
            },
            tlyric: {
              lyric: '[00:05.10]我记得我们说过的一切\n[00:10.20]打烊时分你的冷漠以待',
            },
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    });

    try {
      const enBundle = await fetchTrackLyricBundle(undefined, {
        id: 'qq:tx:qq_en_1',
        rawId: 'qq_en_1',
        sourceId: 'qq',
        platform: 'tx',
        title: 'I Remember Everything',
        artist: 'Zach Bryan / Kacey Musgraves',
        durationSec: 227,
      });
      const enMerged = mergeBilingualLrc(enBundle.main, enBundle.translation);
      expect(countTranslatedLines(enMerged)).toBe(2);
      expect(enMerged[0].translation).toBe('我记得我们说过的一切');
      expect(enMerged[1].translation).toBe('打烊时分你的冷漠以待');
      expect(neteaseSearchHits).toBe(1);

      // 纯中文歌绝不额外请求网易云跨平台搜索
      const zhBundle = await fetchTrackLyricBundle(undefined, {
        id: 'qq:tx:qq_zh_1',
        rawId: 'qq_zh_1',
        sourceId: 'qq',
        platform: 'tx',
        title: '晴天',
        artist: '周杰伦',
      });
      expect(zhBundle.main).toContain('故事的小黄花');
      expect(zhBundle.translation).toBeUndefined();
      expect(neteaseSearchHits).toBe(1);

      // 无官方译文的冷门外语歌：点击「译」触发按需检索，未命中后给出清晰轻提示而非静默无反应
      musicStore.setState({
        currentTrack: {
          id: 'rare:tx:none',
          rawId: 'none',
          sourceId: 'rare',
          platform: 'tx',
          title: 'Ultra Rare Obscure Song',
          artist: 'Unknown Indie',
        },
        lyrics: [{ timeSec: 5, text: 'Some obscure english lyrics here' }],
        lyricsLoading: false,
        showTranslation: true,
      });
      await toggleTranslationDisplay();
      expect(uiStore.getState().toastMessage).toBe('暂未找到该曲官方中文译文');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('NativeLxEngine QuickJS 引导层补齐 Web Worker 常用 API、支持顶层 return 且吸收孤儿 Promise 拒绝', async () => {
    const { readFileSync } = await import('node:fs');
    const vm = await import('node:vm');
    const javaSrc = readFileSync(
      'plugins/cap-music-player/android/src/main/java/com/somnacare/musicplayer/NativeLxEngine.java',
      'utf8',
    );
    const match = javaSrc.match(/private static final String BOOTSTRAP_JS =([\s\S]*?)\)\(\);";/);
    expect(match).not.toBeNull();
    const parts = [...`${match![1]})();"`.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) =>
      JSON.parse(`"${m[1]}"`),
    );
    const bootstrapJs = parts.join('');

    const emitted: Array<Record<string, any>> = [];
    const sandbox: Record<string, any> = {
      __somnaEmit: (raw: string) => {
        emitted.push(JSON.parse(raw));
      },
      __somnaMd5: (s: string) => `md5_${s.length}`,
      URL: undefined,
      URLSearchParams: undefined,
      crypto: undefined,
      performance: undefined,
      queueMicrotask: undefined,
      setTimeout: undefined,
      clearTimeout: undefined,
      setInterval: undefined,
      clearInterval: undefined,
      fetch: undefined,
    };
    const ctx = vm.createContext(sandbox);
    vm.runInContext(bootstrapJs, ctx);

    // 验证 URL / crypto / performance / fetch 全部就位
    const parsedUrl = vm.runInContext(
      `var u = new URL('/api/song?id=42&q=320k', 'https://music.example.com:8443/base/');
       JSON.stringify({ origin: u.origin, pathname: u.pathname, id: u.searchParams.get('id'), uuidLen: crypto.randomUUID().length, perfType: typeof performance.now() });`,
      ctx,
    );
    expect(JSON.parse(parsedUrl)).toEqual({
      origin: 'https://music.example.com:8443',
      pathname: '/api/song',
      id: '42',
      uuidLen: 36,
      perfType: 'number',
    });

    // 验证用户脚本含顶层 return、let/const、fetch + lx.request 及返回 rejected Promise 均能正常初始化并解析直链
    const userScript = `
      const BASE = 'https://api.example.com';
      if (lx.env !== 'mobile') return;
      lx.on(lx.EVENT_NAMES.request, async ({ source, action, info }) => {
        if (action !== 'musicUrl') return null;
        const u = new URL('/play', BASE);
        u.searchParams.set('id', info.musicInfo.id);
        const resp = await fetch(u.toString());
        const data = await resp.json();
        return data.url;
      });
      lx.send(lx.EVENT_NAMES.inited, { sources: { kw: { name: 'KW', qualitys: ['128k', '320k'] } } });
      return Promise.reject(new Error('detached update check failed'));
    `;
    vm.runInContext(`globalThis.__lxRunUserScript(${JSON.stringify(userScript)});`, ctx);
    expect(emitted.some((e) => e.kind === 'lx_send' && e.eventName === 'inited')).toBe(true);

    // 调用 __lxInvoke 并通过 __lxHttpRes 回注 HTTP 响应，确认拿到最终播放直链
    vm.runInContext(
      `globalThis.__lxInvoke(7, ${JSON.stringify(
        JSON.stringify({ source: 'kw', action: 'musicUrl', info: { type: '320k', musicInfo: { id: '9981' } } }),
      )});`,
      ctx,
    );
    await new Promise((r) => setTimeout(r, 0));
    const httpReq = emitted.find((e) => e.kind === 'http_req');
    expect(httpReq).toBeDefined();
    expect(httpReq!.payload.url).toBe('https://api.example.com/play?id=9981');

    vm.runInContext(
      `globalThis.__lxHttpRes(${httpReq!.id}, 200, {"content-type":"application/json"}, ${JSON.stringify(
        JSON.stringify({ url: 'https://cdn.example.com/9981.mp3' }),
      )}, null);`,
      ctx,
    );
    await new Promise((r) => setTimeout(r, 0));
    const callRes = emitted.find((e) => e.kind === 'call_res' && e.id === 7);
    expect(callRes).toBeDefined();
    expect(callRes!.result).toBe('https://cdn.example.com/9981.mp3');
  });

  it('熄屏后台切到第 2 首失败后回前台同步，完整保留原生错误文案与 engineDiagnostic 诊断', async () => {
    const t1 = {
      id: 'lx:kw:s1',
      rawId: 's1',
      sourceId: 'lx_1',
      platform: 'kw' as const,
      title: '第一首',
      artist: '歌手甲',
    };
    const t2 = {
      id: 'lx:kw:s2',
      rawId: 's2',
      sourceId: 'lx_1',
      platform: 'kw' as const,
      title: '第二首',
      artist: '歌手乙',
    };
    musicStore.setState({
      queue: [t1, t2],
      favorites: [t1, t2],
      currentTrack: t1,
      status: 'playing',
      errorMessage: null,
      engineDiagnostic: null,
    });

    const prevWin = (globalThis as any).window;
    (globalThis as any).window = {
      ...(prevWin || {}),
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          MusicPlayer: {
            getStatus: vi.fn(async () => ({
              status: 'error',
              trackId: t2.id,
              positionMs: 0,
              durationMs: 0,
              sleepTimerEndAt: 0,
              error: '后台切歌失败：音源暂未返回可用播放链接',
              engineDiagnostic: 'advance_failed:kw | quickjs:call_err:kw:320k:403',
            })),
            listCachedTracks: vi.fn(async () => ({ items: [], totalBytes: 0 })),
            syncPlaybackQueue: vi.fn(async () => ({ ok: true, count: 2 })),
            syncLxScript: vi.fn(async () => ({ ok: true })),
            addListener: vi.fn(async () => ({ remove: async () => {} })),
          },
        },
      },
    };

    try {
      await syncPlaybackStateFromNative();
      const after = musicStore.getState();
      expect(after.currentTrack?.id).toBe(t2.id);
      expect(after.status).toBe('error');
      expect(after.errorMessage).toBe('后台切歌失败：音源暂未返回可用播放链接');
      expect(after.engineDiagnostic).toBe('advance_failed:kw | quickjs:call_err:kw:320k:403');
    } finally {
      (globalThis as any).window = prevWin;
    }
  });
});
