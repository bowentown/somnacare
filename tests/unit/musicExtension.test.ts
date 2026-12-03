import { beforeEach, describe, expect, it } from 'vitest';
import { findActiveLyricIndex, parseLrc } from '../../src/features/extensions/music/lrcParser';
import { bootLxSandbox, parseLxScriptMeta } from '../../src/features/extensions/music/lxSandboxRunner';
import {
  addOrUpdateSource,
  musicStore,
  removeSource,
  toggleFavoriteTrack,
} from '../../src/features/extensions/music/musicStore';
import { normalizeMusicHttpsUrl } from '../../src/features/extensions/music/nativeMusicBridge';
import {
  buildQualityFallbackOrder,
  decodeBase64Utf8,
  decodeHtmlEntities,
  fillUrlTemplate,
  formatKuwoLrclistToLrc,
  md5Hex,
} from '../../src/features/extensions/music/sourceAdapters';
import { listBackupSlices } from '../../src/shared/storage/registry';
import { claimAudioFocus, onAudioFocusClaimed } from '../../src/shared/utils/audioFocusBus';

describe('music extension core', () => {
  beforeEach(() => {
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
      errorMessage: null,
      cachedMap: {},
      cachingIds: {},
      playerSheetOpen: false,
      miniDismissed: false,
    });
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
});
