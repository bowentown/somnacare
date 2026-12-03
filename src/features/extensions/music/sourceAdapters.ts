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

  if (platform === 'mg') {
    const time = String(Date.now());
    const deviceId = '963B7AA0D21511ED807EE5846EC87D20';
    const sign = md5Hex(`${query}6cdc72a439cef99a3418d2a78aa28c73yyapp2d16148780a1dcc7408e06336b98cfd50${deviceId}${time}`);
    const url = `https://jadeite.migu.cn/music_search/v3/search/searchAll?isCorrect=0&isCopyright=1&searchSwitch=%7B%22song%22%3A1%7D&pageSize=20&text=${encodeURIComponent(query)}&pageNo=1&sort=0&sid=USS`;
    const res = await musicHttpRequest({
      url,
      headers: {
        uiVersion: 'A_music_3.6.1',
        deviceId,
        timestamp: time,
        sign,
        channel: '0146921',
      },
    });
    const json = JSON.parse(res.body);
    const rawNested: any[] = json?.songResultData?.resultList || [];
    const list: any[] = [];
    for (const group of rawNested) {
      if (Array.isArray(group)) {
        for (const item of group) list.push(item);
      } else if (group && typeof group === 'object') {
        list.push(group);
      }
    }
    const seen = new Set<string>();
    const tracks: MusicTrack[] = [];
    for (const s of list) {
      const copyrightId = String(s.copyrightId || s.songId || s.id || '');
      const songId = String(s.songId || s.id || copyrightId);
      const title = String(s.name || '').trim();
      if (!copyrightId || !title || seen.has(copyrightId)) continue;
      seen.add(copyrightId);
      const artist = Array.isArray(s.singerList)
        ? s.singerList.map((a: any) => a.name).filter(Boolean).join(' / ')
        : Array.isArray(s.singers)
          ? s.singers.map((a: any) => a.name).filter(Boolean).join(' / ')
          : '未知艺人';
      const coverRaw = s.img3 || s.img2 || s.img1 || s.imgItems?.[0]?.img || '';
      const coverUrl = coverRaw
        ? String(coverRaw).startsWith('http')
          ? String(coverRaw).replace(/^http:/i, 'https:')
          : `https://d.musicapp.migu.cn${coverRaw}`
        : undefined;
      tracks.push({
        id: `${sourceId}:mg:${copyrightId}`,
        rawId: copyrightId,
        sourceId,
        platform: 'mg',
        title,
        artist: artist || '未知艺人',
        album: s.album ? String(s.album) : s.albums?.[0]?.name ? String(s.albums[0].name) : undefined,
        durationSec: s.duration ? Number(s.duration) : undefined,
        coverUrl,
        extra: {
          copyrightId,
          songmid: songId,
          id: songId,
          name: title,
          singer: artist || '未知艺人',
          albumName: s.album ? String(s.album) : '',
          lrcUrl: s.lyricUrl ? String(s.lyricUrl).replace(/^http:/i, 'https:') : undefined,
        },
      });
    }
    return tracks;
  }

  // tx (QQ 音乐) 及兜底：走音乐网关签名搜索
  const payload = {
    comm: {
      _channelid: '0',
      ct: '19',
      cv: '2151',
      guid: '1F70E520B2EAA7D25E11760783C53CA9',
      patch: '118',
      tmeAppID: 'qqmusic',
      tmeLoginType: 0,
      uin: '0',
    },
    'music.search.SearchCgiService': {
      module: 'music.search.SearchCgiService',
      method: 'DoSearchForQQMusicDesktop',
      param: {
        grp: 1,
        num_per_page: 20,
        page_num: 1,
        query,
        remoteplace: 'txt.newclient.top',
        search_type: 0,
        searchid: makeTxSearchId(),
      },
    },
  };
  const bodyStr = JSON.stringify(payload);
  const sign = await computeTxSign(bodyStr);
  const res = await musicHttpRequest({
    url: `https://u.y.qq.com/cgi-bin/musics.fcg?sign=${sign}`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Referer: 'https://y.qq.com/',
      'User-Agent': 'QQMusic 14090508(android 12)',
    },
    body: bodyStr,
  });
  const json = JSON.parse(res.body);
  const list: any[] = json?.['music.search.SearchCgiService']?.data?.body?.song?.list || [];
  return list.map((s) => {
    const mid = String(s.mid || s.songmid || s.id || '');
    const title = String(s.name || s.title || s.songname || '').trim();
    const artist = Array.isArray(s.singer) ? s.singer.map((a: any) => a.name).join(' / ') : '未知艺人';
    const albumMid = String(s.album?.mid || '');
    return {
      id: `${sourceId}:${platform}:${mid}`,
      rawId: mid,
      sourceId,
      platform,
      title,
      artist,
      album: s.album?.name ? String(s.album.name) : s.albumname ? String(s.albumname) : undefined,
      durationSec: s.interval ? Number(s.interval) : undefined,
      coverUrl: albumMid ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${albumMid}.jpg` : undefined,
      extra: {
        songmid: mid,
        strMediaMid: s.file?.media_mid || s.strMediaMid || mid,
        id: String(s.id || s.songid || mid),
        name: title,
        singer: artist,
        albumName: s.album?.name ? String(s.album.name) : '',
      },
    };
  }).filter((t) => t.rawId && t.title);
}

function makeTxSearchId(): string {
  let guid = '';
  for (let i = 0; i < 32; i += 1) guid += Math.floor(Math.random() * 16).toString(16);
  return guid.toUpperCase() + String(Math.floor(Math.random() * 100000)).padStart(5, '0');
}

function sha1BytesFallback(input: Uint8Array): Uint8Array {
  const len = input.length;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const paddedLen = (((len + 9 + 63) >>> 6) << 6);
  const msg = new Uint8Array(paddedLen);
  msg.set(input);
  msg[len] = 0x80;
  const dv = new DataView(msg.buffer);
  dv.setUint32(paddedLen - 8, bitLenHi, false);
  dv.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  const rotl = (n: number, s: number) => ((n << s) | (n >>> (32 - s))) >>> 0;

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 80; i += 1) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    for (let i = 0; i < 80; i += 1) {
      let f: number;
      let k: number;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rotl(a, 5) + f + e + k + w[i]) >>> 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  const out = new Uint8Array(20);
  const outDv = new DataView(out.buffer);
  outDv.setUint32(0, h0, false);
  outDv.setUint32(4, h1, false);
  outDv.setUint32(8, h2, false);
  outDv.setUint32(12, h3, false);
  outDv.setUint32(16, h4, false);
  return out;
}

async function computeTxSign(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  let hashBytes: Uint8Array;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-1', bytes);
    hashBytes = new Uint8Array(digest);
  } else {
    hashBytes = sha1BytesFallback(bytes);
  }
  let hash = '';
  for (let i = 0; i < hashBytes.length; i += 1) {
    hash += (hashBytes[i] < 16 ? '0' : '') + hashBytes[i].toString(16);
  }
  const p1Idx = [23, 14, 6, 36, 16, 40, 7, 19];
  const p2Idx = [16, 1, 32, 12, 19, 27, 8, 5];
  const scramble = [89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179];
  const part1 = p1Idx.map((i) => hash[i] ?? '').join('');
  const part2 = p2Idx.map((i) => hash[i] ?? '').join('');
  let bin = '';
  for (let i = 0; i < scramble.length; i += 1) {
    bin += String.fromCharCode(scramble[i] ^ hashBytes[i]);
  }
  const b64 = btoa(bin).replace(/[\\/+=]/g, '');
  return `zzc${part1}${b64}${part2}`.toLowerCase();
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
      // 安全边界（R04）：绝不把含用户名/salt/md5(password+salt) 的签权 URL 写入 Track 对象，
      // 防止收藏与 JSON 备份携带可重放凭据；播放时由 resolveTrackStream 实时签名。
      return {
        id: `${source.id}:custom:${rawId}`,
        rawId,
        sourceId: source.id,
        platform: 'custom',
        title: String(s.title || '未知曲目'),
        artist: String(s.artist || '未知艺人'),
        album: s.album ? String(s.album) : undefined,
        durationSec: s.duration ? Number(s.duration) : undefined,
        extra: s.coverArt ? { coverArt: String(s.coverArt) } : undefined,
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

/** 将 Base64 字符串安全解码为 UTF-8 文本（支持中文 LRC，避免 atob 乱码） */
export function decodeBase64Utf8(b64: string): string {
  const clean = b64.replace(/\s+/g, '');
  if (!clean) return '';
  try {
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return '';
  }
}

/** 解码 QQ 音乐等接口返回的常见 HTML 字符实体 */
export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#(\d+);/g, (_, num: string) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** 将酷我 lrclist（[{ time: "12.34", lineLyric: "..." }]）转换为标准 LRC 文本 */
export function formatKuwoLrclistToLrc(
  lrclist: Array<{ time?: string | number; lineLyric?: string }> | null | undefined,
): string {
  if (!Array.isArray(lrclist) || lrclist.length === 0) return '';
  const lines: string[] = [];
  for (const item of lrclist) {
    if (!item || typeof item !== 'object') continue;
    const text = String(item.lineLyric ?? '').trim();
    if (!text) continue;
    const secNum = Number(item.time);
    if (!Number.isFinite(secNum) || secNum < 0) continue;
    const mins = Math.floor(secNum / 60);
    const secs = secNum - mins * 60;
    const wholeSec = Math.floor(secs);
    const centis = Math.round((secs - wholeSec) * 100);
    const mm = String(mins).padStart(2, '0');
    const ss = String(wholeSec).padStart(2, '0');
    const cc = String(Math.min(99, centis)).padStart(2, '0');
    lines.push(`[${mm}:${ss}.${cc}]${text}`);
  }
  return lines.join('\n');
}

async function fetchKuwoLyric(rawId: string): Promise<string> {
  const cleanId = rawId.replace(/^MUSIC_/i, '').trim();
  if (!cleanId) return '';
  const endpoints = [
    `https://kuwo.cn/openapi/v1/www/lyric/getlyric?musicId=${encodeURIComponent(cleanId)}`,
    `https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${encodeURIComponent(cleanId)}&httpsStatus=1`,
  ];
  for (const url of endpoints) {
    try {
      const res = await musicHttpRequest({
        url,
        headers: { Referer: 'https://www.kuwo.cn/' },
        timeoutMs: 8000,
      });
      if (res.statusCode < 200 || res.statusCode >= 300 || !res.body) continue;
      const json = JSON.parse(res.body.trim());
      const lrc = formatKuwoLrclistToLrc(json?.data?.lrclist);
      if (lrc) return lrc;
    } catch {
      // try next endpoint
    }
  }
  return '';
}

async function fetchNeteaseLyric(rawId: string): Promise<string> {
  if (!rawId) return '';
  try {
    const res = await musicHttpRequest({
      url: `https://music.163.com/api/song/lyric?os=pc&id=${encodeURIComponent(rawId)}&lv=-1&kv=-1&tv=-1`,
      headers: { Referer: 'https://music.163.com/' },
      timeoutMs: 8000,
    });
    if (res.statusCode < 200 || res.statusCode >= 300 || !res.body) return '';
    const json = JSON.parse(res.body);
    return String(json?.lrc?.lyric || '').trim();
  } catch {
    return '';
  }
}

async function fetchKugouLyric(opts: { hash?: string; keyword?: string; durationMs?: number }): Promise<string> {
  try {
    const params = new URLSearchParams({
      ver: '1',
      man: 'yes',
      client: 'mobi',
      keyword: opts.keyword || '',
      duration: opts.durationMs && opts.durationMs > 0 ? String(opts.durationMs) : '',
    });
    if (opts.hash) params.set('hash', opts.hash);
    const searchRes = await musicHttpRequest({
      url: `https://krcs.kugou.com/search?${params.toString()}`,
      timeoutMs: 8000,
    });
    if (searchRes.statusCode < 200 || searchRes.statusCode >= 300 || !searchRes.body) return '';
    const searchJson = JSON.parse(searchRes.body);
    const candidates: any[] = Array.isArray(searchJson?.candidates) ? searchJson.candidates : [];
    const best = candidates[0];
    if (!best?.id || !best?.accesskey) return '';

    const dlRes = await musicHttpRequest({
      url: `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(String(best.id))}&accesskey=${encodeURIComponent(String(best.accesskey))}&fmt=lrc&charset=utf8`,
      timeoutMs: 8000,
    });
    if (dlRes.statusCode < 200 || dlRes.statusCode >= 300 || !dlRes.body) return '';
    const dlJson = JSON.parse(dlRes.body);
    const content = String(dlJson?.content || '');
    if (!content) return '';
    return decodeBase64Utf8(content).trim();
  } catch {
    return '';
  }
}

async function fetchQqLyric(songmid: string): Promise<string> {
  if (!songmid) return '';
  try {
    const res = await musicHttpRequest({
      url: `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(songmid)}&format=json&nobase64=1`,
      headers: { Referer: 'https://y.qq.com/' },
      timeoutMs: 8000,
    });
    if (res.statusCode < 200 || res.statusCode >= 300 || !res.body) return '';
    const json = JSON.parse(res.body);
    const raw = String(json?.lyric || '').trim();
    if (!raw) return '';
    // nobase64=1 通常返回带 HTML 实体的明文 LRC；若无时间标签且为 Base64 则自动解码
    if (raw.includes('[')) return decodeHtmlEntities(raw).trim();
    const decoded = decodeBase64Utf8(raw);
    return decodeHtmlEntities(decoded || raw).trim();
  } catch {
    return '';
  }
}

async function fetchLrclibFallback(title: string, artist: string): Promise<string> {
  if (!title.trim()) return '';
  try {
    const params = new URLSearchParams({ track_name: title.trim() });
    if (artist.trim() && artist.trim() !== '未知艺人') {
      params.set('artist_name', artist.trim());
    }
    const res = await musicHttpRequest({
      url: `https://lrclib.net/api/search?${params.toString()}`,
      timeoutMs: 8000,
    });
    if (res.statusCode < 200 || res.statusCode >= 300 || !res.body) return '';
    const list = JSON.parse(res.body);
    if (!Array.isArray(list) || list.length === 0) return '';
    const withSynced = list.find((item: any) => typeof item?.syncedLyrics === 'string' && item.syncedLyrics.trim());
    if (withSynced) return String(withSynced.syncedLyrics).trim();
    const withPlain = list.find((item: any) => typeof item?.plainLyrics === 'string' && item.plainLyrics.trim());
    return withPlain ? String(withPlain.plainLyrics).trim() : '';
  } catch {
    return '';
  }
}

export interface FetchLyricOptions {
  /** 是否正从本地离线缓存播放：私有源缓存播放不触发外部网络请求 */
  isCached?: boolean;
  /** 是否允许跨平台公开词库兜底（私有源默认关闭，仅公开洛雪源或用户主动点击匹配时允许） */
  allowPublicFallback?: boolean;
}

/** 静默获取 LRC 歌词（严格遵守私有源边界：私有曲库默认不向第三方公开词库泄露收听元信息） */
export async function fetchTrackLyric(
  source: MusicSourceConfig | undefined,
  track: MusicTrack,
  opts: FetchLyricOptions = {},
): Promise<string> {
  const isPrivateSource = source?.kind === 'subsonic' || source?.kind === 'custom_http';
  // 私有曲库在离线缓存模式下默认不发出任何外部网络请求（除非用户主动点击获取歌词）
  if (isPrivateSource && opts.isCached && !opts.allowPublicFallback) {
    return '';
  }

  try {
    // 1) 音源自带歌词通道（Subsonic / custom_http / 声明了 lyric 动作的洛雪脚本）
    if (source?.kind === 'subsonic') {
      const base = normalizeMusicHttpsUrl(source.serverUrl || '');
      if (base) {
        const cleanBase = base.replace(/\/+$/, '');
        const params = buildSubsonicAuthParams(source);
        params.set('artist', track.artist);
        params.set('title', track.title);
        const res = await musicHttpRequest({ url: `${cleanBase}/rest/getLyrics.view?${params.toString()}` });
        const json = JSON.parse(res.body);
        const subLrc = String(json?.['subsonic-response']?.lyrics?.value || '').trim();
        if (subLrc) return subLrc;
      }
      if (!opts.allowPublicFallback) return '';
    } else if (source?.kind === 'custom_http') {
      if (source.lyricUrlTemplate) {
        const url = fillUrlTemplate(source.lyricUrlTemplate, {
          id: track.rawId,
          query: `${track.title} ${track.artist}`,
        });
        const headers: Record<string, string> = {};
        if (source.authHeader) headers.Authorization = source.authHeader;
        const res = await musicHttpRequest({ url, headers });
        let customLrc = '';
        try {
          const json = JSON.parse(res.body);
          customLrc = String(json?.lyric ?? json?.lrc ?? json?.data?.lyric ?? '').trim();
        } catch {
          customLrc = res.body.trim();
        }
        if (customLrc) return customLrc;
      }
      if (!opts.allowPublicFallback) return '';
    } else if (source?.kind === 'lx_script' && source.scriptCode) {
      const declared = source.lxSources?.[track.platform];
      if (declared?.actions?.includes('lyric')) {
        try {
          const sandbox = await getOrBootLxSandbox(source.id, source.scriptCode);
          const raw = await sandbox.invokeRequest<any>({
            source: track.platform,
            action: 'lyric',
            info: { musicInfo: { ...(track.extra || {}), id: track.rawId, name: track.title, singer: track.artist } },
          });
          if (typeof raw === 'string' && raw.trim()) return raw.trim();
          if (raw && typeof raw.lyric === 'string' && raw.lyric.trim()) return raw.lyric.trim();
        } catch {
          // 脚本歌词失败后继续走标准平台兜底
        }
      }
    } else if (!source && track.platform === 'custom' && !opts.allowPublicFallback) {
      // 无源且非公开平台的离线自定义曲目，默认不外发元信息
      return '';
    }

    // 2) 全平台标准公开 LRC 歌词接口（适配 fish_music 等仅提供 musicUrl 的洛雪自定义源）
    const durationMs = track.durationSec ? Math.round(track.durationSec * 1000) : 0;
    const kwKeyword = `${track.artist && track.artist !== '未知艺人' ? `${track.artist} - ` : ''}${track.title}`.trim();

    if (track.platform === 'kw') {
      const lrc = await fetchKuwoLyric(track.rawId);
      if (lrc) return lrc;
    } else if (track.platform === 'wy') {
      const lrc = await fetchNeteaseLyric(track.rawId);
      if (lrc) return lrc;
    } else if (track.platform === 'kg') {
      const hash = String(track.extra?.hash || track.rawId || '');
      const lrc = await fetchKugouLyric({ hash, keyword: kwKeyword, durationMs });
      if (lrc) return lrc;
    } else if (track.platform === 'tx') {
      const songmid = String(track.extra?.songmid || track.rawId || '');
      const lrc = await fetchQqLyric(songmid);
      if (lrc) return lrc;
    } else if (track.platform === 'mg') {
      const lrcUrl = typeof track.extra?.lrcUrl === 'string' ? normalizeMusicHttpsUrl(track.extra.lrcUrl) : null;
      if (lrcUrl) {
        try {
          const res = await musicHttpRequest({ url: lrcUrl, timeoutMs: 8000 });
          if (res.statusCode >= 200 && res.statusCode < 300 && res.body.trim()) {
            return res.body.trim();
          }
        } catch {
          // fall through to universal fallback
        }
      }
    }

    // 3) 跨平台统一兜底（覆盖 mg 咪咕、主平台无词或未内嵌歌词的私有曲库）
    const kgFallback = await fetchKugouLyric({ keyword: kwKeyword, durationMs });
    if (kgFallback) return kgFallback;

    const lrcLibFallback = await fetchLrclibFallback(track.title, track.artist);
    if (lrcLibFallback) return lrcLibFallback;
  } catch {
    // 歌词获取失败安静留白
  }
  return '';
}
