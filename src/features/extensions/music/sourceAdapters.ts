import { musicHttpRequest, normalizeMusicHttpsUrl } from './nativeMusicBridge';
import { getOrBootLxSandbox } from './lxSandboxRunner';
import type { LxPlatformCode, MusicQuality, MusicSourceConfig, MusicTrack } from './types';

export interface ResolvedAudioStream {
  url: string;
  headers?: Record<string, string>;
  quality: MusicQuality;
  ext: string;
}

/** 纯 TypeScript RFC1321 MD5（专用于 OpenSubsonic / Navidrome token = md5(password + salt)，零外部依赖） */
export function md5Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const len = bytes.length;
  const wordCount = (((len + 8) >>> 6) + 1) * 16;
  const words = new Uint32Array(wordCount);
  for (let i = 0; i < len; i += 1) {
    words[i >>> 2] |= bytes[i] << ((i & 3) * 8);
  }
  words[len >>> 2] |= 0x80 << ((len & 3) * 8);
  words[wordCount - 2] = (len * 8) >>> 0;
  words[wordCount - 1] = Math.floor((len * 8) / 0x100000000);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i += 1) {
    K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  }

  for (let offset = 0; offset < wordCount; offset += 16) {
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let i = 0; i < 64; i += 1) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) & 15;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) & 15;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) & 15;
      }
      const sum = (A + F + K[i] + words[offset + g]) >>> 0;
      const rot = ((sum << s[i]) | (sum >>> (32 - s[i]))) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + rot) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out: number[] = [a0, b0, c0, d0];
  let hex = '';
  for (const w of out) {
    for (let b = 0; b < 4; b += 1) {
      const byte = (w >>> (b * 8)) & 0xff;
      hex += (byte < 16 ? '0' : '') + byte.toString(16);
    }
  }
  return hex;
}

export function getSupportedQualities(source: MusicSourceConfig | undefined, platform?: LxPlatformCode): MusicQuality[] {
  if (!source) return ['128k', '320k'];
  if (source.kind === 'lx_script' && source.lxSources) {
    const entry = platform ? source.lxSources[platform] : Object.values(source.lxSources)[0];
    if (entry && entry.qualitys.length > 0) return entry.qualitys;
  }
  return ['128k', '320k', 'flac'];
}

export function buildQualityFallbackOrder(preferred: MusicQuality, supported: MusicQuality[]): MusicQuality[] {
  const rank: MusicQuality[] =
    preferred === 'flac'
      ? ['flac', '320k', '128k']
      : preferred === '320k'
        ? ['320k', '128k', 'flac']
        : ['128k', '320k', 'flac'];
  const filtered = rank.filter((q) => supported.includes(q));
  return filtered.length > 0 ? filtered : rank;
}

export function fillUrlTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k: string) =>
    vars[k] !== undefined ? encodeURIComponent(vars[k]) : '',
  );
}

function buildSubsonicAuthParams(source: MusicSourceConfig): URLSearchParams {
  const salt = 'smncr8';
  const token = md5Hex(`${source.password || ''}${salt}`);
  const params = new URLSearchParams({
    u: source.username || '',
    t: token,
    s: salt,
    v: '1.16.1',
    c: 'SomnaCare',
    f: 'json',
  });
  return params;
}

function inferExtFromUrl(url: string, quality: MusicQuality): string {
  if (quality === 'flac' || /\.flac(\?|$)/i.test(url)) return 'flac';
  if (/\.m4a(\?|$)/i.test(url)) return 'm4a';
  if (/\.ogg(\?|$)/i.test(url)) return 'ogg';
  return 'mp3';
}

function normalizeTrackList(
  rawItems: unknown[],
  sourceId: string,
  platform: LxPlatformCode,
): MusicTrack[] {
  const out: MusicTrack[] = [];
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, any>;
    const rawId = String(o.id ?? o.songmid ?? o.mid ?? o.hash ?? o.copyrightId ?? o.rid ?? '');
    const title = String(o.title ?? o.name ?? o.songname ?? '').trim();
    if (!rawId || !title) continue;
    const artist = String(
      o.artist ??
        o.singer ??
        (Array.isArray(o.artists) ? o.artists.map((a: any) => a?.name || a).join(' / ') : '') ??
        (Array.isArray(o.ar) ? o.ar.map((a: any) => a?.name || a).join(' / ') : '') ??
        '未知艺人',
    ).trim();
    const album = String(o.album ?? o.albumName ?? o.al?.name ?? '').trim() || undefined;
    const durRaw = Number(o.durationSec ?? o.duration ?? o.interval ?? (o.dt ? Number(o.dt) / 1000 : NaN));
    const durationSec = Number.isFinite(durRaw) && durRaw > 0 ? Math.round(durRaw > 10000 ? durRaw / 1000 : durRaw) : undefined;
    const coverUrl = typeof (o.coverUrl ?? o.pic ?? o.img ?? o.al?.picUrl) === 'string'
      ? String(o.coverUrl ?? o.pic ?? o.img ?? o.al?.picUrl)
      : undefined;
    const directUrl = typeof (o.url ?? o.directUrl ?? o.playUrl) === 'string'
      ? String(o.url ?? o.directUrl ?? o.playUrl)
      : undefined;

    out.push({
      id: `${sourceId}:${platform}:${rawId}`,
      rawId,
      sourceId,
      platform,
      title,
      artist: artist || '未知艺人',
      album,
      durationSec,
      coverUrl,
      directUrl,
      extra: {
        songmid: o.songmid ?? rawId,
        id: rawId,
        hash: o.hash ?? rawId,
        copyrightId: o.copyrightId ?? rawId,
        name: title,
        singer: artist || '未知艺人',
        albumName: album ?? '',
      },
    });
  }
  return out;
}

// ── 标准洛雪脚本配套的公开曲目元信息检索适配层（按声明的平台代码自动匹配） ──
async function searchPublicMetadataForPlatform(
  query: string,
  sourceId: string,
  platform: LxPlatformCode,
): Promise<MusicTrack[]> {
  if (platform === 'wy') {
    const url = `https://music.163.com/api/search/get/web?s=${encodeURIComponent(query)}&type=1&offset=0&limit=20`;
    const res = await musicHttpRequest({
      url,
      headers: { Referer: 'https://music.163.com/' },
    });
    const json = JSON.parse(res.body);
    const songs: any[] = json?.result?.songs || [];
    return songs.map((s) => {
      const rawId = String(s.id);
      const artist = Array.isArray(s.artists) ? s.artists.map((a: any) => a.name).join(' / ') : '未知艺人';
      return {
        id: `${sourceId}:wy:${rawId}`,
        rawId,
        sourceId,
        platform: 'wy',
        title: String(s.name || ''),
        artist,
        album: s.album?.name ? String(s.album.name) : undefined,
        durationSec: s.duration ? Math.round(Number(s.duration) / 1000) : undefined,
        coverUrl: s.album?.picUrl ? String(s.album.picUrl).replace(/^http:/i, 'https:') : undefined,
        extra: {
          songmid: rawId,
          id: rawId,
          name: String(s.name || ''),
          singer: artist,
          albumName: s.album?.name ? String(s.album.name) : '',
        },
      };
    });
  }

  if (platform === 'kw') {
    const url = `https://search.kuwo.cn/r.s?all=${encodeURIComponent(query)}&ft=music&rformat=json&encoding=utf8&rn=20&pn=0&vipver=1`;
    const res = await musicHttpRequest({ url });
    const normalizedBody = res.body.replace(/'/g, '"');
    const json = JSON.parse(normalizedBody);
    const list: any[] = json?.abslist || [];
    return list.map((s) => {
      const rawId = String(s.MUSICRID || '').replace(/^MUSIC_/i, '');
      const title = String(s.SONGNAME || s.NAME || '').trim();
      const artist = String(s.ARTIST || '未知艺人').trim();
      return {
        id: `${sourceId}:kw:${rawId}`,
        rawId,
        sourceId,
        platform: 'kw' as const,
        title,
        artist,
        album: s.ALBUM ? String(s.ALBUM) : undefined,
        durationSec: s.DURATION ? Number(s.DURATION) : undefined,
        extra: {
          songmid: rawId,
          id: rawId,
          name: title,
          singer: artist,
          albumName: s.ALBUM ? String(s.ALBUM) : '',
        },
      };
    }).filter((t) => t.rawId && t.title);
  }

  if (platform === 'kg') {
    const url = `https://songsearch.kugou.com/song_search_v2?keyword=${encodeURIComponent(query)}&page=1&pagesize=20&platform=WebFilter`;
    const res = await musicHttpRequest({ url });
    const json = JSON.parse(res.body);
    const list: any[] = json?.data?.lists || [];
    return list.map((s) => {
      const hash = String(s.FileHash || s.HQFileHash || '');
      const title = String(s.SongName || '').replace(/<\/?em>/g, '').trim();
      const artist = String(s.SingerName || '未知艺人').replace(/<\/?em>/g, '').trim();
      return {
        id: `${sourceId}:kg:${hash}`,
        rawId: hash,
        sourceId,
        platform: 'kg' as const,
        title,
        artist,
        album: s.AlbumName ? String(s.AlbumName) : undefined,
        durationSec: s.Duration ? Number(s.Duration) : undefined,
        extra: {
          hash,
          songmid: hash,
          id: hash,
          albumId: s.AlbumID ? String(s.AlbumID) : '',
          name: title,
          singer: artist,
        },
      };
    }).filter((t) => t.rawId && t.title);
  }

  // tx / mg 及兜底：优先查 iTunes / 公开搜索接口返回通用元数据
  const url = `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=${encodeURIComponent(query)}&p=1&n=20&format=json`;
  const res = await musicHttpRequest({
    url,
    headers: { Referer: 'https://y.qq.com/' },
  });
  const json = JSON.parse(res.body);
  const list: any[] = json?.data?.song?.list || [];
  return list.map((s) => {
    const mid = String(s.songmid || s.songid || '');
    const title = String(s.songname || '').trim();
    const artist = Array.isArray(s.singer) ? s.singer.map((a: any) => a.name).join(' / ') : '未知艺人';
    return {
      id: `${sourceId}:${platform}:${mid}`,
      rawId: mid,
      sourceId,
      platform,
      title,
      artist,
      album: s.albumname ? String(s.albumname) : undefined,
      durationSec: s.interval ? Number(s.interval) : undefined,
      extra: {
        songmid: mid,
        strMediaMid: s.strMediaMid || mid,
        id: String(s.songid || mid),
        name: title,
        singer: artist,
        albumName: s.albumname ? String(s.albumname) : '',
      },
    };
  }).filter((t) => t.rawId && t.title);
}

/** 统一曲目搜索入口 */
export async function searchTracks(
  source: MusicSourceConfig,
  query: string,
  platform?: LxPlatformCode,
): Promise<MusicTrack[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  if (source.kind === 'subsonic') {
    const base = normalizeMusicHttpsUrl(source.serverUrl || '');
    if (!base) throw new Error('Subsonic 服务器地址需为有效 HTTPS 地址');
    const cleanBase = base.replace(/\/+$/, '');
    const params = buildSubsonicAuthParams(source);
    params.set('query', trimmed);
    params.set('songCount', '25');
    params.set('albumCount', '0');
    params.set('artistCount', '0');
    const res = await musicHttpRequest({ url: `${cleanBase}/rest/search3.view?${params.toString()}` });
    const json = JSON.parse(res.body);
    const resp = json?.['subsonic-response'];
    if (resp?.status === 'failed') {
      throw new Error(resp?.error?.message || 'Subsonic 鉴权或查询失败');
    }
    const songs: any[] = resp?.searchResult3?.song || [];
    return songs.map((s) => {
      const rawId = String(s.id);
      const streamParams = buildSubsonicAuthParams(source);
      streamParams.set('id', rawId);
      const coverParams = buildSubsonicAuthParams(source);
      if (s.coverArt) coverParams.set('id', String(s.coverArt));
      return {
        id: `${source.id}:custom:${rawId}`,
        rawId,
        sourceId: source.id,
        platform: 'custom',
        title: String(s.title || '未知曲目'),
        artist: String(s.artist || '未知艺人'),
        album: s.album ? String(s.album) : undefined,
        durationSec: s.duration ? Number(s.duration) : undefined,
        coverUrl: s.coverArt ? `${cleanBase}/rest/getCoverArt.view?${coverParams.toString()}` : undefined,
        directUrl: `${cleanBase}/rest/stream.view?${streamParams.toString()}`,
      };
    });
  }

  if (source.kind === 'custom_http') {
    if (!source.searchUrlTemplate) throw new Error('请先配置自定义搜索接口模板 URL');
    const url = fillUrlTemplate(source.searchUrlTemplate, {
      query: trimmed,
      platform: platform || 'custom',
    });
    const headers: Record<string, string> = {};
    if (source.authHeader) headers.Authorization = source.authHeader;
    const res = await musicHttpRequest({ url, headers });
    const json = JSON.parse(res.body);
    const list: unknown[] = Array.isArray(json)
      ? json
      : Array.isArray(json?.data)
        ? json.data
        : Array.isArray(json?.list)
          ? json.list
          : Array.isArray(json?.songs)
            ? json.songs
            : Array.isArray(json?.result?.songs)
              ? json.result.songs
              : [];
    return normalizeTrackList(list, source.id, 'custom');
  }

  // lx_script 模式
  if (!source.scriptCode) throw new Error('洛雪音源脚本内容为空');
  const declaredKeys = Object.keys(source.lxSources || {}) as LxPlatformCode[];
  const targetPlatform: LxPlatformCode = platform && declaredKeys.includes(platform)
    ? platform
    : declaredKeys[0] || 'wy';

  // 1) 若用户手动填写了自定义搜索覆盖 URL，优先走自定义搜索接口
  if (source.customSearchUrl) {
    const url = fillUrlTemplate(source.customSearchUrl, { query: trimmed, platform: targetPlatform });
    const res = await musicHttpRequest({ url });
    const json = JSON.parse(res.body);
    const list = Array.isArray(json) ? json : json?.data || json?.list || json?.songs || [];
    if (Array.isArray(list)) return normalizeTrackList(list, source.id, targetPlatform);
  }

  // 2) 若洛雪脚本自身声明并实现了 search 动作，优先调用脚本搜索
  const declaredMeta = source.lxSources?.[targetPlatform];
  if (declaredMeta?.actions?.includes('search')) {
    const sandbox = await getOrBootLxSandbox(source.id, source.scriptCode);
    const raw = await sandbox.invokeRequest<any>({
      source: targetPlatform,
      action: 'search',
      info: { keyword: trimmed, page: 1, limit: 20 },
    });
    const list = Array.isArray(raw) ? raw : raw?.list || raw?.data || [];
    if (Array.isArray(list)) return normalizeTrackList(list, source.id, targetPlatform);
  }

  // 3) 标准仅提供 musicUrl 的洛雪脚本：按声明平台走公开曲目元信息检索
  return searchPublicMetadataForPlatform(trimmed, source.id, targetPlatform);
}

/** 解析可播放音频流地址（带音质自动降级） */
export async function resolveTrackStream(
  source: MusicSourceConfig,
  track: MusicTrack,
  preferredQuality: MusicQuality,
): Promise<ResolvedAudioStream> {
  if (source.kind === 'subsonic') {
    const base = normalizeMusicHttpsUrl(source.serverUrl || '');
    if (!base) throw new Error('Subsonic 服务器地址无效');
    const cleanBase = base.replace(/\/+$/, '');
    const params = buildSubsonicAuthParams(source);
    params.set('id', track.rawId);
    if (preferredQuality === '128k') {
      params.set('maxBitRate', '128');
      params.set('format', 'mp3');
    } else if (preferredQuality === '320k') {
      params.set('maxBitRate', '320');
      params.set('format', 'mp3');
    }
    const url = `${cleanBase}/rest/stream.view?${params.toString()}`;
    return {
      url,
      quality: preferredQuality,
      ext: preferredQuality === 'flac' ? 'flac' : 'mp3',
    };
  }

  if (source.kind === 'custom_http') {
    if (track.directUrl) {
      const safe = normalizeMusicHttpsUrl(track.directUrl);
      if (safe) {
        return {
          url: safe,
          headers: source.authHeader ? { Authorization: source.authHeader } : undefined,
          quality: preferredQuality,
          ext: inferExtFromUrl(safe, preferredQuality),
        };
      }
    }
    if (!source.playUrlTemplate) throw new Error('请配置自定义播放解析模板 URL');
    const endpoint = fillUrlTemplate(source.playUrlTemplate, {
      id: track.rawId,
      quality: preferredQuality,
      platform: track.platform,
    });
    const headers: Record<string, string> = {};
    if (source.authHeader) headers.Authorization = source.authHeader;
    const res = await musicHttpRequest({ url: endpoint, headers });
    let resolvedUrl = '';
    try {
      const json = JSON.parse(res.body);
      resolvedUrl = String(json?.url ?? json?.data?.url ?? json?.playUrl ?? '');
    } catch {
      resolvedUrl = res.body.trim();
    }
    const safe = normalizeMusicHttpsUrl(resolvedUrl);
    if (!safe) throw new Error('自定义接口未返回合法 HTTPS 音频链接');
    return {
      url: safe,
      headers: source.authHeader ? { Authorization: source.authHeader } : undefined,
      quality: preferredQuality,
      ext: inferExtFromUrl(safe, preferredQuality),
    };
  }

  // lx_script：通过隔离沙箱调用 action: 'musicUrl'，音质逐级回退
  if (!source.scriptCode) throw new Error('洛雪音源脚本缺失');
  const sandbox = await getOrBootLxSandbox(source.id, source.scriptCode);
  const supported = getSupportedQualities(source, track.platform);
  const order = buildQualityFallbackOrder(preferredQuality, supported);

  let lastErr = '音源未能解析播放链接';
  for (const q of order) {
    try {
      const result = await sandbox.invokeRequest<unknown>({
        source: track.platform,
        action: 'musicUrl',
        info: {
          type: q,
          musicInfo: {
            ...(track.extra || {}),
            id: track.rawId,
            songmid: track.extra?.songmid ?? track.rawId,
            hash: track.extra?.hash ?? track.rawId,
            name: track.title,
            singer: track.artist,
            albumName: track.album || '',
          },
        },
      });
      const urlStr =
        typeof result === 'string'
          ? result
          : result && typeof result === 'object' && typeof (result as any).url === 'string'
            ? String((result as any).url)
            : '';
      const safe = normalizeMusicHttpsUrl(urlStr);
      if (safe) {
        const hdrs =
          result && typeof result === 'object' && (result as any).headers && typeof (result as any).headers === 'object'
            ? ((result as any).headers as Record<string, string>)
            : undefined;
        return {
          url: safe,
          headers: hdrs,
          quality: q,
          ext: inferExtFromUrl(safe, q),
        };
      }
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
  }
  throw new Error(lastErr);
}

/** 静默获取 LRC 歌词（找不到时返回空串，优雅留白不报错） */
export async function fetchTrackLyric(source: MusicSourceConfig | undefined, track: MusicTrack): Promise<string> {
  if (!source) return '';
  try {
    if (source.kind === 'subsonic') {
      const base = normalizeMusicHttpsUrl(source.serverUrl || '');
      if (!base) return '';
      const cleanBase = base.replace(/\/+$/, '');
      const params = buildSubsonicAuthParams(source);
      params.set('artist', track.artist);
      params.set('title', track.title);
      const res = await musicHttpRequest({ url: `${cleanBase}/rest/getLyrics.view?${params.toString()}` });
      const json = JSON.parse(res.body);
      return String(json?.['subsonic-response']?.lyrics?.value || '');
    }

    if (source.kind === 'custom_http' && source.lyricUrlTemplate) {
      const url = fillUrlTemplate(source.lyricUrlTemplate, {
        id: track.rawId,
        query: `${track.title} ${track.artist}`,
      });
      const headers: Record<string, string> = {};
      if (source.authHeader) headers.Authorization = source.authHeader;
      const res = await musicHttpRequest({ url, headers });
      try {
        const json = JSON.parse(res.body);
        return String(json?.lyric ?? json?.lrc ?? json?.data?.lyric ?? '');
      } catch {
        return res.body;
      }
    }

    if (source.kind === 'lx_script' && source.scriptCode) {
      const declared = source.lxSources?.[track.platform];
      if (declared?.actions?.includes('lyric')) {
        const sandbox = await getOrBootLxSandbox(source.id, source.scriptCode);
        const raw = await sandbox.invokeRequest<any>({
          source: track.platform,
          action: 'lyric',
          info: { musicInfo: { ...(track.extra || {}), id: track.rawId, name: track.title, singer: track.artist } },
        });
        if (typeof raw === 'string') return raw;
        if (raw && typeof raw.lyric === 'string') return raw.lyric;
      }
      // 标准平台公开 LRC 歌词轻量回退
      if (track.platform === 'wy') {
        const res = await musicHttpRequest({
          url: `https://music.163.com/api/song/lyric?id=${encodeURIComponent(track.rawId)}&lv=1&tv=-1`,
          headers: { Referer: 'https://music.163.com/' },
        });
        const json = JSON.parse(res.body);
        return String(json?.lrc?.lyric || '');
      }
    }
  } catch {
    // 歌词获取失败安静留白
  }
  return '';
}
