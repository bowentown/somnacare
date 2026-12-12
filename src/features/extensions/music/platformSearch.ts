import { decodeHtmlEntities, normalizeTrackText } from './musicFormatters';
import { musicHttpRequest, type MusicHttpResponse } from './nativeMusicBridge';
import type { LxPlatformCode, MusicQuality, MusicSourceConfig, MusicSourceKind, MusicTrack } from './types';

/** 校验音源 HTTP 响应状态码（F16）：将 401/403/429/5xx 等错误明确区分于“零结果”，绝不在报错中泄露凭据 URL 或请求头 */
export function assertMusicHttpOk(res: MusicHttpResponse, label: string): void {
  const code = res?.statusCode;
  if (typeof code === 'number' && code >= 200 && code < 300) return;
  if (code === 401 || code === 403) {
    throw new Error(`${label}鉴权失败（HTTP ${code}），请检查音源凭据或访问令牌`);
  }
  if (code === 429) {
    throw new Error(`${label}请求过于频繁（HTTP 429），请稍后再试`);
  }
  if (typeof code === 'number' && code >= 500) {
    throw new Error(`${label}服务异常（HTTP ${code}），请稍后重试`);
  }
  throw new Error(`${label}请求失败（HTTP ${Number.isFinite(code) ? code : '未知状态'}）`);
}

/** 先校 HTTP 2xx 再解析 JSON，解析失败给出可读中文提示而非裸 SyntaxError */
export function parseJsonHttpResponse(res: MusicHttpResponse, label: string): any {
  assertMusicHttpOk(res, label);
  try {
    return JSON.parse(res.body);
  } catch {
    throw new Error(`${label}返回数据格式异常，请检查音源接口配置`);
  }
}

/**
 * 引号感知的酷我单引号类 JSON 规整器：
 * 仅将结构层单引号转换为双引号并转义内嵌双引号，避免盲目全局替换破坏合法双引号或歌名引号。
 */
export function normalizeKuwoJson(raw: string): string {
  if (!raw) return '{}';
  let out = '';
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw[i];
    if (inSingle) {
      if (c === '\\' && i + 1 < raw.length) {
        const next = raw[++i];
        if (next === "'") out += "'";
        else if (next === '"') out += '\\"';
        else out += `\\${next}`;
      } else if (c === '"') {
        out += '\\"';
      } else if (c === "'") {
        inSingle = false;
        out += '"';
      } else {
        out += c;
      }
    } else if (inDouble) {
      if (c === '\\' && i + 1 < raw.length) {
        out += `\\${raw[++i]}`;
      } else if (c === '"') {
        inDouble = false;
        out += '"';
      } else {
        out += c;
      }
    } else if (c === "'") {
      inSingle = true;
      out += '"';
    } else if (c === '"') {
      inDouble = true;
      out += '"';
    } else {
      out += c;
    }
  }
  return out;
}

export function parseKuwoJson(raw: string): any {
  try {
    return JSON.parse(raw);
  } catch {
    return JSON.parse(normalizeKuwoJson(raw));
  }
}

/** 纯 TypeScript RFC1321 MD5（专用于 OpenSubsonic / Navidrome 与咪咕检索签名，零外部依赖） */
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

export function buildSubsonicAuthParams(source: MusicSourceConfig): URLSearchParams {
  const salt = 'smncr8';
  const token = md5Hex(`${source.password || ''}${salt}`);
  return new URLSearchParams({
    u: source.username || '',
    t: token,
    s: salt,
    v: '1.16.1',
    c: 'SomnaCare',
    f: 'json',
  });
}

export function inferExtFromUrl(url: string, quality: MusicQuality): string {
  if (quality === 'flac' || /\.flac(\?|$)/i.test(url)) return 'flac';
  if (/\.m4a(\?|$)/i.test(url)) return 'm4a';
  if (/\.ogg(\?|$)/i.test(url)) return 'ogg';
  return 'mp3';
}

/** 从字符串 / 命名对象 / 数组安全提取艺人或专辑文本（M17：彻底杜绝 [object Object] 与空串短路） */
function extractEntityText(val: unknown): string {
  if (typeof val === 'string') return val.trim();
  if (Array.isArray(val)) {
    const names = val
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          if (typeof rec.name === 'string') return rec.name.trim();
          if (typeof rec.title === 'string') return rec.title.trim();
        }
        return '';
      })
      .filter(Boolean);
    return names.join(' / ');
  }
  if (val && typeof val === 'object') {
    const rec = val as Record<string, unknown>;
    if (typeof rec.name === 'string') return rec.name.trim();
    if (typeof rec.title === 'string') return rec.title.trim();
  }
  return '';
}

function pickFirstText(candidates: unknown[]): string {
  for (const c of candidates) {
    const text = extractEntityText(c);
    if (text) return text;
  }
  return '';
}

export function normalizeTrackList(
  rawItems: unknown[],
  sourceId: string,
  platform: LxPlatformCode,
  sourceKind?: MusicSourceKind,
): MusicTrack[] {
  const out: MusicTrack[] = [];
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, any>;
    const rawId = String(o.id ?? o.songmid ?? o.mid ?? o.hash ?? o.copyrightId ?? o.rid ?? '').trim();
    const title = String(o.title ?? o.name ?? o.songname ?? '').trim();
    if (!rawId || !title) continue;
    const artist =
      pickFirstText([o.artist, o.singer, o.artists, o.ar, o.singerList, o.singers]) || '未知艺人';
    const album =
      pickFirstText([o.album, o.albumName, o.al, Array.isArray(o.albums) ? o.albums[0] : undefined]) || undefined;
    const durRaw = Number(o.durationSec ?? o.duration ?? o.interval ?? (o.dt ? Number(o.dt) / 1000 : NaN));
    const durationSec = Number.isFinite(durRaw) && durRaw > 0 ? Math.round(durRaw > 10000 ? durRaw / 1000 : durRaw) : undefined;
    const coverCandidate = o.coverUrl ?? o.pic ?? o.img ?? o.al?.picUrl ?? o.album?.picUrl;
    const coverUrl = typeof coverCandidate === 'string' && coverCandidate.trim() ? coverCandidate.trim() : undefined;
    const directCandidate = o.url ?? o.directUrl ?? o.playUrl;
    const directUrl = typeof directCandidate === 'string' && directCandidate.trim() ? directCandidate.trim() : undefined;

    out.push({
      id: `${sourceId}:${platform}:${rawId}`,
      rawId,
      sourceId,
      ...(sourceKind ? { sourceKind } : {}),
      platform,
      title,
      artist,
      album,
      durationSec,
      coverUrl,
      directUrl,
      extra: {
        songmid: typeof o.songmid === 'string' && o.songmid.trim() ? o.songmid.trim() : rawId,
        id: rawId,
        hash: typeof o.hash === 'string' && o.hash.trim() ? o.hash.trim() : rawId,
        copyrightId: typeof o.copyrightId === 'string' && o.copyrightId.trim() ? o.copyrightId.trim() : rawId,
        name: title,
        singer: artist,
        albumName: album ?? '',
      },
    });
  }
  return out;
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

export async function computeTxSign(text: string): Promise<string> {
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

/** 标准洛雪脚本配套的五平台（wy / kw / kg / mg / tx）公开曲目元信息检索适配层 */
export async function searchPublicMetadataForPlatform(
  query: string,
  sourceId: string,
  platform: LxPlatformCode,
  signal?: AbortSignal,
): Promise<MusicTrack[]> {
  if (signal?.aborted) return [];
  if (platform === 'wy') {
    const url = `https://music.163.com/api/search/get/web?s=${encodeURIComponent(query)}&type=1&offset=0&limit=20`;
    const res = await musicHttpRequest({
      url,
      headers: { Referer: 'https://music.163.com/' },
      signal,
    });
    const json = parseJsonHttpResponse(res, '网易云搜索');
    // M18：区分 HTTP 200 下的业务鉴权/限流/异常码，绝不伪装成真实零结果
    if (typeof json?.code === 'number' && json.code !== 200) {
      if (json.code === 401 || json.code === 403 || json.code === 301) {
        throw new Error(`网易云搜索鉴权受限（code ${json.code}），请稍后重试或切换平台`);
      }
      if (json.code === 405 || json.code === 429 || json.code === 460 || json.code === -460) {
        throw new Error(`网易云搜索触发风控限流（code ${json.code}），请稍后再试`);
      }
      throw new Error(`网易云搜索接口返回异常（code ${json.code}）`);
    }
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
    assertMusicHttpOk(res, '酷我搜索');
    let json: any;
    try {
      json = parseKuwoJson(res.body);
    } catch {
      throw new Error('酷我搜索返回数据格式异常，请稍后重试');
    }
    const list: any[] = json?.abslist || [];
    return list.map((s) => {
      const rawId = String(s.MUSICRID || '').replace(/^MUSIC_/i, '');
      const title = decodeHtmlEntities(String(s.SONGNAME || s.NAME || '')).trim();
      const artist = decodeHtmlEntities(String(s.ARTIST || '未知艺人')).trim();
      const album = s.ALBUM ? decodeHtmlEntities(String(s.ALBUM)).trim() : '';
      const rawPic = String(s.hts_MVPIC || s.web_albumpic_short || '').trim();
      const coverUrl = rawPic
        ? rawPic.startsWith('http')
          ? rawPic.replace(/^http:/i, 'https:')
          : `https://img4.kuwo.cn/star/albumcover/${rawPic}`
        : undefined;
      return {
        id: `${sourceId}:kw:${rawId}`,
        rawId,
        sourceId,
        platform: 'kw' as const,
        title,
        artist,
        album: album || undefined,
        durationSec: s.DURATION ? Number(s.DURATION) : undefined,
        coverUrl,
        extra: {
          songmid: rawId,
          id: rawId,
          name: title,
          singer: artist,
          albumName: album,
        },
      };
    }).filter((t) => t.rawId && t.title);
  }

  if (platform === 'kg') {
    const url = `https://songsearch.kugou.com/song_search_v2?keyword=${encodeURIComponent(query)}&page=1&pagesize=20&platform=WebFilter`;
    const res = await musicHttpRequest({ url });
    const json = parseJsonHttpResponse(res, '酷狗搜索');
    if (
      (typeof json?.status === 'number' && json.status === 0) ||
      (typeof json?.errcode === 'number' && json.errcode !== 0)
    ) {
      const code = json?.errcode ?? json?.status;
      throw new Error(`酷狗搜索接口返回异常（code ${code}）`);
    }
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
    const json = parseJsonHttpResponse(res, '咪咕搜索');
    if (
      json?.code !== undefined &&
      String(json.code) !== '000000' &&
      String(json.code) !== '200' &&
      String(json.code) !== '0'
    ) {
      throw new Error(`咪咕搜索接口返回异常（code ${String(json.code)}）`);
    }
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
    signal,
  });
  const json = parseJsonHttpResponse(res, 'QQ 音乐搜索');
  const rootCode = typeof json?.code === 'number' ? json.code : 0;
  const svcCode = typeof json?.['music.search.SearchCgiService']?.code === 'number'
    ? json['music.search.SearchCgiService'].code
    : 0;
  if (rootCode !== 0 || svcCode !== 0) {
    const code = rootCode !== 0 ? rootCode : svcCode;
    throw new Error(`QQ 音乐搜索接口返回异常（code ${code}）`);
  }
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

const VERSION_TAG_PATTERNS: Array<{ tag: string; re: RegExp }> = [
  { tag: 'live', re: /(?:\blive\b|\bconcert\b|现场|演唱会|实况)/i },
  { tag: 'remix', re: /(?:\bremix\b|\bdj\b|电音版|混音)/i },
  { tag: 'cover', re: /(?:\bcover\b|\btribute\b|翻唱|翻弹|致敬)/i },
  { tag: 'instrumental', re: /(?:\binstrumental\b|\bkaraoke\b|\bktv\b|伴奏|纯音乐|消音)/i },
  { tag: 'acoustic', re: /(?:\bacoustic\b|\bunplugged\b|不插电|木吉他版|钢琴版)/i },
  { tag: 'speed', re: /(?:\bsped\s*up\b|\bslowed\b|\bnightcore\b|加速版|降调|升调)/i },
];
const ARTIST_TRIBUTE_RE = /(?:\btribute\b|\bcover\b|\bkaraoke\b|翻唱|致敬|伴奏)/i;

/** 提取曲目标题中的特殊录音版本标签（M20：拒收未声明的 Live / Remix / Cover / Tribute 变体） */
export function extractRecordingVersionTags(rawTitle: string): Set<string> {
  const tags = new Set<string>();
  const s = String(rawTitle || '').trim();
  if (!s) return tags;
  for (const { tag, re } of VERSION_TAG_PATTERNS) {
    if (re.test(s)) tags.add(tag);
  }
  return tags;
}

function splitArtistTokens(artist: string): string[] {
  const out: string[] = [];
  const parts = String(artist || '').split(/[/,&、，]|\bfeat\.?|\bft\.?/i);
  for (const p of parts) {
    const base = normalizeTrackText(p);
    if (base.length >= 1 && !out.includes(base)) out.push(base);
    const re = /[（(]([^）)]+)[）)]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(p)) !== null) {
      const aliasRaw = m[1] || '';
      if (!ARTIST_TRIBUTE_RE.test(aliasRaw)) {
        const aliasNorm = normalizeTrackText(aliasRaw);
        if (aliasNorm.length >= 1 && !out.includes(aliasNorm)) out.push(aliasNorm);
      }
    }
  }
  return out;
}

/** 严格评估并按匹配度降序返回跨平台候选曲目（M20：拒收翻唱/现场/致敬乐队误配，供换源与双语歌词跨库匹配共用） */
export function rankCrossPlatformMatches(
  target: MusicTrack,
  candidates: MusicTrack[],
  limit = 3,
): MusicTrack[] {
  const targetTitle = normalizeTrackText(target.title);
  if (!targetTitle || candidates.length === 0) return [];
  const targetVersionTags = extractRecordingVersionTags(target.title);
  const targetArtistIsTribute = ARTIST_TRIBUTE_RE.test(String(target.artist || ''));
  const targetArtists = splitArtistTokens(target.artist);
  const hasKnownArtist =
    targetArtists.length > 0 && targetArtists.some((a) => a !== '未知艺人' && a !== 'unknown');

  const scored: Array<{ track: MusicTrack; score: number }> = [];

  for (const cand of candidates) {
    const candTitle = normalizeTrackText(cand.title);
    if (!candTitle) continue;

    // M20：候选含目标曲目未声明的 Live / Remix / Cover / Tribute / 伴奏等录音版本标签时直接拒收
    const candVersionTags = extractRecordingVersionTags(cand.title);
    let unexpectedVersion = false;
    for (const tag of candVersionTags) {
      if (!targetVersionTags.has(tag)) {
        unexpectedVersion = true;
        break;
      }
    }
    if (unexpectedVersion) continue;

    // M20：候选艺人带有 Tribute / Cover / Karaoke / 翻唱标识（而原曲艺人没有）时直接拒收
    if (!targetArtistIsTribute && ARTIST_TRIBUTE_RE.test(String(cand.artist || ''))) {
      continue;
    }

    let score = 0;

    const exactTitle = candTitle === targetTitle;
    const partialTitle =
      !exactTitle &&
      targetTitle.length >= 2 &&
      candTitle.length >= 2 &&
      (candTitle.includes(targetTitle) || targetTitle.includes(candTitle));

    if (exactTitle) score += 60;
    else if (partialTitle) score += 30;
    else continue;

    const candArtists = splitArtistTokens(cand.artist);
    const artistMatched =
      targetArtists.length > 0 &&
      candArtists.some((ca) => targetArtists.some((ta) => ca === ta));
    if (artistMatched) score += 40;

    if (target.durationSec && cand.durationSec) {
      const diff = Math.abs(target.durationSec - cand.durationSec);
      if (diff <= 12) score += 10;
      else if (diff > 60) score -= 20;
    }

    const qualified = hasKnownArtist ? artistMatched && score >= 70 : exactTitle && score >= 60;
    if (qualified) {
      scored.push({ track: cand, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, limit)).map((s) => s.track);
}

/** 严格评估跨平台候选曲目匹配度，返回最佳命中项 */
export function pickBestCrossPlatformMatch(
  target: MusicTrack,
  candidates: MusicTrack[],
): MusicTrack | null {
  return rankCrossPlatformMatches(target, candidates, 1)[0] ?? null;
}
